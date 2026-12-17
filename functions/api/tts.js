// 搭乗案内の放送の声（Microsoft Azure の音声合成）。ログインした本人だけが使う（_middleware.js で守られている）
//   GET /api/tts?lang=ja|en|zh|ko&text=...[&v=日本語の声の名前]  → MP3
// Cloudflare の環境変数: AZURE_SPEECH_KEY（秘密）、AZURE_SPEECH_REGION（例 japaneast）
// 任意: TTS_VOICE_JA / TTS_VOICE_EN で声を変えられる
// 同じ文は 30 日間 Cloudflare のキャッシュから返す（無料枠の文字数を節約）
const VOICE = {ja: "ja-JP-NanamiNeural", en: "en-US-JennyNeural", zh: "zh-CN-XiaoxiaoNeural", ko: "ko-KR-SunHiNeural"};
const XML_LANG = {ja: "ja-JP", en: "en-US", zh: "zh-CN", ko: "ko-KR"};
const RATE = {ja: "-6%", en: "-8%", zh: "-6%", ko: "-6%"};   // 空港の放送のように少しゆっくり
// 日本語の声の候補（設定で選んで試聴できる）。gap = 読点（、）の間の長さ（ms。0 なら声に任せる）
const JA = {
  cs:     {voice: "ja-JP-NanamiNeural", style: "customerservice", gap: 120, rate: "-4%"},   // 七海・接客の話し方
  nanami: {voice: "ja-JP-NanamiNeural", gap: 0, rate: "-6%"},                               // 七海・ふつう（これまでの声）
  hd:     {voice: "ja-JP-Nanami:DragonHDLatestNeural", gap: 0, rate: "-4%"},                // 七海・高品質版（既定。本人が聞き比べて選んだ 12/17）
  aoi:    {voice: "ja-JP-AoiNeural", gap: 120, rate: "-4%"},
  mayu:   {voice: "ja-JP-MayuNeural", gap: 120, rate: "-4%"},
  shiori: {voice: "ja-JP-ShioriNeural", gap: 120, rate: "-4%"},
};

const esc = s => s.replace(/[<>&'"]/g, c => ({"<": "&lt;", ">": "&gt;", "&": "&amp;", "'": "&apos;", '"': "&quot;"}[c]));

export async function onRequestGet(ctx) {
  const {env, request} = ctx, url = new URL(request.url);
  const lang = VOICE[url.searchParams.get("lang")] ? url.searchParams.get("lang") : "ja";
  const text = (url.searchParams.get("text") || "").slice(0, 400).trim();
  if (!text) return new Response("text がありません", {status: 400});
  if (!env.AZURE_SPEECH_KEY || !env.AZURE_SPEECH_REGION) return new Response("音声合成の鍵が未設定です", {status: 503});

  const {pre, voice} = pickVoice(env, lang, url.searchParams.get("v"));
  const tag = pre ? `${pre.voice}.${pre.style || ""}.${pre.gap}.${pre.rate}` : voice;
  const cache = caches.default, key = new Request(`https://cache.local/tts/${encodeURIComponent(tag)}/${encodeURIComponent(text)}`);
  const hit = await cache.match(key);
  if (hit) return hit;

  const res = await synth(env, lang, pre, voice, text, "audio-24khz-96kbitrate-mono-mp3");
  if (!res.ok) return new Response(`音声合成に失敗（HTTP ${res.status}）`, {status: 502});
  const out = new Response(await res.arrayBuffer(), {headers: {"Content-Type": "audio/mpeg", "Cache-Control": "private, max-age=2592000"}});
  ctx.waitUntil(cache.put(key, new Response(out.clone().body, {headers: {"Content-Type": "audio/mpeg", "Cache-Control": "max-age=2592000"}})));
  return out;
}
// 読み方の確認用（ttscheck.js）にも使う
export function pickVoice(env, lang, v) {
  const pre = lang === "ja" ? (JA[v] || (env.TTS_VOICE_JA ? {voice: env.TTS_VOICE_JA, gap: 0} : JA.hd)) : null;
  return {pre, voice: pre ? pre.voice : (lang === "en" && env.TTS_VOICE_EN) || VOICE[lang]};
}
export async function synth(env, lang, pre, voice, text, format) {
  // 日本語: 読点ごとに長く止まると、ぶつ切りで不自然になるので、短い間に置きかえる
  let body = esc(text);
  if (pre && pre.gap) body = body.replace(/、/g, `<break time="${pre.gap}ms"/>`);
  body = `<prosody rate="${pre ? pre.rate : RATE[lang]}">${body}</prosody>`;
  if (pre && pre.style) body = `<mstts:express-as style="${pre.style}">${body}</mstts:express-as>`;
  const ssml = `<speak version="1.0" xmlns="http://www.w3.org/2001/10/synthesis" xmlns:mstts="https://www.w3.org/2001/mstts" xml:lang="${XML_LANG[lang]}">` +
    `<voice name="${esc(voice)}">${body}</voice></speak>`;
  return fetch(`https://${env.AZURE_SPEECH_REGION}.tts.speech.microsoft.com/cognitiveservices/v1`, {
    method: "POST",
    headers: {"Ocp-Apim-Subscription-Key": env.AZURE_SPEECH_KEY, "Content-Type": "application/ssml+xml",
      "X-Microsoft-OutputFormat": format, "User-Agent": "haneda-board"},
    body: ssml,
  });
}
