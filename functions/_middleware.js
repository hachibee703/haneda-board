// ログインしていない人には何も見せない（案内板・ロゴ・データすべて）
// ログイン方法: Google アカウント（ALLOWED_EMAIL だけ）または 合言葉（LOGIN_PASSWORD）
// Cloudflare Pages の「環境変数」に入れるもの:
//   ALLOWED_EMAIL        ログインを許す Google アカウントのメールアドレス（複数ならカンマ区切り）
//   GOOGLE_CLIENT_ID     Google Cloud で作った OAuth クライアント ID
//   GOOGLE_CLIENT_SECRET 同じくクライアント シークレット（暗号化して保存）
//   LOGIN_PASSWORD       合言葉（暗号化して保存。12文字以上）
//   ODPT_KEY1 / ODPT_KEY2 ODPT のアクセストークン（暗号化して保存。api/odpt で使う）
const COOKIE = "hb_session", STATE = "hb_state", DAYS = 30;
const enc = new TextEncoder();

const b64u = buf => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const b64uText = s => b64u(enc.encode(s));
const unb64uText = s => new TextDecoder().decode(Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), c => c.charCodeAt(0)));

// 署名の鍵は秘密の値から作る（合言葉やシークレットを変えると、全端末のログインが切れる）
async function key(env) {
  const raw = await crypto.subtle.digest("SHA-256", enc.encode(`hb|${env.LOGIN_PASSWORD || ""}|${env.GOOGLE_CLIENT_SECRET || ""}|${env.SESSION_SALT || ""}`));
  return crypto.subtle.importKey("raw", raw, {name: "HMAC", hash: "SHA-256"}, false, ["sign", "verify"]);
}
async function sign(env, text) { return b64u(await crypto.subtle.sign("HMAC", await key(env), enc.encode(text))); }
function sameStr(a, b) {   // 時間で中身がわからない比較
  if (a.length !== b.length) return false;
  let x = 0; for (let i = 0; i < a.length; i++) x |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return x === 0;
}
async function makeSession(env, who) {
  const body = b64uText(JSON.stringify({who, exp: Date.now() + DAYS * 86400e3}));
  return `${body}.${await sign(env, body)}`;
}
async function readSession(env, value) {
  if (!value || !value.includes(".")) return null;
  const [body, sig] = value.split(".");
  if (!sameStr(sig, await sign(env, body))) return null;
  try { const s = JSON.parse(unb64uText(body)); return s.exp > Date.now() ? s : null; } catch (e) { return null; }
}
function cookies(req) {
  const out = {};
  for (const p of (req.headers.get("Cookie") || "").split(";")) { const i = p.indexOf("="); if (i > 0) out[p.slice(0, i).trim()] = p.slice(i + 1).trim(); }
  return out;
}
const setCookie = (name, value, maxAge) => `${name}=${value}; Path=/; Max-Age=${maxAge}; HttpOnly; Secure; SameSite=Lax`;
const allowed = env => (env.ALLOWED_EMAIL || "").split(",").map(s => s.trim().toLowerCase()).filter(Boolean);
const googleReady = env => !!(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET && allowed(env).length);
const passwordReady = env => (env.LOGIN_PASSWORD || "").length >= 12;

function redirect(to, extra = []) {
  const h = new Headers({Location: to, "Cache-Control": "no-store"});
  for (const c of extra) h.append("Set-Cookie", c);
  return new Response(null, {status: 302, headers: h});
}
const esc = s => String(s).replace(/[&<>"]/g, c => ({"&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;"}[c]));

function loginPage(env, msg = "", next = "/") {
  const g = googleReady(env), p = passwordReady(env);
  const html = `<!DOCTYPE html><html lang="ja"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex,nofollow"><title>ログイン</title>
<style>
body{margin:0;min-height:100vh;display:grid;place-items:center;background:#0c1033;color:#fff;font-family:"Noto Sans JP","Hiragino Sans","Yu Gothic UI",sans-serif}
.box{width:min(380px,90vw);background:#16205a;border-radius:14px;padding:28px 26px;box-shadow:0 10px 40px #0008}
h1{font-size:20px;margin:0 0 4px}p.sub{margin:0 0 22px;color:#b9c0e8;font-size:13px}
a.g,button{display:block;width:100%;box-sizing:border-box;padding:12px;border-radius:8px;border:0;font-size:15px;font-weight:700;cursor:pointer;text-align:center;text-decoration:none}
a.g{background:#fff;color:#222}button{background:#d4e636;color:#111;margin-top:10px}
input{width:100%;box-sizing:border-box;padding:11px;border-radius:8px;border:1px solid #445;background:#0c1033;color:#fff;font-size:15px}
.or{display:flex;align-items:center;gap:10px;color:#8890c0;font-size:12px;margin:18px 0}.or:before,.or:after{content:"";flex:1;height:1px;background:#34407a}
.msg{background:#5a1c2a;color:#ffd6dc;padding:9px 11px;border-radius:8px;font-size:13px;margin-bottom:16px}
</style></head><body><div class="box">
<h1>フライト案内ボード</h1><p class="sub">ログインした人だけが見られます</p>
${msg ? `<div class="msg">${esc(msg)}</div>` : ""}
${g ? `<a class="g" href="/auth/google?next=${encodeURIComponent(next)}">Google でログイン</a>` : ""}
${g && p ? `<div class="or">または</div>` : ""}
${p ? `<form method="post" action="/auth/password"><input type="hidden" name="next" value="${esc(next)}">
<input type="password" name="password" placeholder="合言葉" autocomplete="current-password" required>
<button type="submit">合言葉でログイン</button></form>` : ""}
${!g && !p ? `<div class="msg">ログインの設定がまだです（Cloudflare の環境変数）</div>` : ""}
</div></body></html>`;
  return new Response(html, {status: msg ? 401 : 200, headers: {"Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", "X-Robots-Tag": "noindex"}});
}
const safeNext = n => (typeof n === "string" && n.startsWith("/") && !n.startsWith("//") && !n.startsWith("/auth/")) ? n : "/";

async function auth(ctx) {
  const {request: req, env} = ctx, url = new URL(req.url), path = url.pathname;
  const origin = url.origin, cb = `${origin}/auth/callback`;

  if (path === "/robots.txt") return new Response("User-agent: *\nDisallow: /\n", {headers: {"Content-Type": "text/plain"}});
  if (path === "/login") return loginPage(env, "", safeNext(url.searchParams.get("next")));
  if (path === "/logout") return redirect("/login", [setCookie(COOKIE, "", 0)]);

  if (path === "/auth/password" && req.method === "POST") {
    const form = await req.formData(), next = safeNext(form.get("next"));
    const pw = String(form.get("password") || "");
    if (passwordReady(env) && sameStr(pw, env.LOGIN_PASSWORD)) return redirect(next, [setCookie(COOKIE, await makeSession(env, "password"), DAYS * 86400)]);
    await new Promise(r => setTimeout(r, 1500));   // 総当たりを遅くする
    return loginPage(env, "合言葉が違います", next);
  }

  if (path === "/auth/google") {
    if (!googleReady(env)) return loginPage(env, "Google ログインはまだ設定されていません");
    const nonce = b64u(crypto.getRandomValues(new Uint8Array(18)));
    const next = safeNext(url.searchParams.get("next"));
    const q = new URLSearchParams({client_id: env.GOOGLE_CLIENT_ID, redirect_uri: cb, response_type: "code",
      scope: "openid email", state: nonce, prompt: "select_account"});
    return redirect(`https://accounts.google.com/o/oauth2/v2/auth?${q}`, [setCookie(STATE, `${nonce}~${b64uText(next)}`, 600)]);
  }

  if (path === "/auth/callback") {
    const st = (cookies(req)[STATE] || "").split("~"), clear = setCookie(STATE, "", 0);
    if (!st[0] || st[0] !== url.searchParams.get("state")) return loginPage(env, "ログインをやり直してください（期限切れ）");
    const code = url.searchParams.get("code");
    if (!code) return loginPage(env, "Google ログインがキャンセルされました");
    const tok = await fetch("https://oauth2.googleapis.com/token", {method: "POST",
      headers: {"Content-Type": "application/x-www-form-urlencoded"},
      body: new URLSearchParams({code, client_id: env.GOOGLE_CLIENT_ID, client_secret: env.GOOGLE_CLIENT_SECRET,
        redirect_uri: cb, grant_type: "authorization_code"})}).then(r => r.json()).catch(() => ({}));
    let claims = {};
    try { claims = JSON.parse(unb64uText(tok.id_token.split(".")[1])); } catch (e) {}
    // id_token は Google から直接（TLS で）受け取ったものなので、宛先と発行元とメールだけ確かめる
    const ok = claims.aud === env.GOOGLE_CLIENT_ID && /accounts\.google\.com$/.test(claims.iss || "") &&
      claims.email_verified && allowed(env).includes(String(claims.email).toLowerCase());
    if (!ok) return loginPage(env, claims.email ? `このアカウント（${claims.email}）では見られません` : "Google ログインに失敗しました");
    let next = "/"; try { next = safeNext(unb64uText(st[1] || "")); } catch (e) {}
    return redirect(next, [clear, setCookie(COOKIE, await makeSession(env, claims.email), DAYS * 86400)]);
  }

  const s = await readSession(env, cookies(req)[COOKIE]);
  if (!s) {
    if (path.startsWith("/api/")) return new Response(JSON.stringify({error: "login required"}), {status: 401, headers: {"Content-Type": "application/json"}});
    return redirect(`/login?next=${encodeURIComponent(path + url.search)}`);
  }
  const res = await ctx.next();
  const out = new Response(res.body, res);
  out.headers.set("X-Robots-Tag", "noindex");
  if (path === "/" || path.endsWith(".html")) out.headers.set("Cache-Control", "no-store");
  return out;
}

export const onRequest = [auth];
