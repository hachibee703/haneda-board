// 空港公式サイトのフライト情報を、案内板が読む ODPT 形式に直して返す（ログインした本人だけが使う・私的使用）
//   /api/flights?airport=HND&dir=dep|arr
// 公式サイトへの問い合わせは Cloudflare のキャッシュで 60 秒に 1 回まで。データは保存・再配布しない。
const CACHE_SEC = 60;
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36";

function jstNow() {
  const d = new Date(Date.now() + 9 * 3600e3);
  const p = n => String(n).padStart(2, "0");
  return {ymd: `${d.getUTCFullYear()}${p(d.getUTCMonth() + 1)}${p(d.getUTCDate())}`, hour: d.getUTCHours(),
    iso: `${d.getUTCFullYear()}-${p(d.getUTCMonth() + 1)}-${p(d.getUTCDate())}T${p(d.getUTCHours())}:${p(d.getUTCMinutes())}:${p(d.getUTCSeconds())}+09:00`};
}
function addDays(ymd, n) {
  const d = new Date(Date.UTC(+ymd.slice(0, 4), +ymd.slice(4, 6) - 1, +ymd.slice(6, 8) + n));
  return d.toISOString().slice(0, 10).replace(/-/g, "");
}
// 同じ問い合わせは 60 秒間 Cloudflare のキャッシュから返す（POST は自前のキャッシュキーで）
async function cachedJson(ctx, key, ttl, load) {
  const cache = caches.default, k = new Request(`https://cache.local/${encodeURIComponent(key)}`);
  const hit = await cache.match(k);
  if (hit) return hit.json();
  const val = await load();
  ctx.waitUntil(cache.put(k, new Response(JSON.stringify(val), {headers: {"Cache-Control": `max-age=${ttl}`}})));
  return val;
}

/* ===================== 羽田（tokyo-haneda.com） ===================== */
const HND = "https://tokyo-haneda.com";
const HND_HDR = {"Content-Type": "application/json", "Accept": "application/json", "User-Agent": UA, "Referer": HND + "/flight/dms_search.html"};
const CATEGORY = {departed: "Departed", arrived: "Arrived", canceled: "Cancelled", cancelled: "Cancelled", delayed: "Delayed"};
const TEXT = {"搭乗手続き中": "CheckIn", "手続中": "CheckIn", "手続終了": "CheckInClose", "搭乗手続き終了": "CheckInClose",
  "搭乗中": "NowBoarding", "搭乗終了": "BoardingComplete", "最終案内": "FinalCall", "出発済み": "Departed",
  "到着済み": "Arrived", "到着": "Arrived", "出発": "Departed", "着陸": "Landed", "欠航": "Cancelled", "遅延": "Delayed",
  "時刻変更": "NewTime", "着陸済み": "Landed", "手荷物引渡中": "BaggageAvailable", "航行中": "InAir",
  "出発予定": "EstimatedDeparture", "到着予定": "EstimatedArrival", "天候調査中": "WeatherCheck", "機材繰り": "Adjusting", "時刻未定": "Indefinite"};

async function hndCities(ctx) {
  return cachedJson(ctx, "hnd-cities", 86400, async () => {
    const m = {};
    for (const kind of ["dms", "int"]) {
      const j = await fetch(`${HND}/site_resource/flight/data/${kind}/city_list_search.json`, {headers: HND_HDR}).then(r => r.json());
      for (const lang of Object.values(j)) for (const grp of lang.items || []) for (const c of grp.children || [])
        if (c.text && c.airportCode) m[c.text] = c.airportCode;
    }
    return m;
  });
}
async function hndSearch(ctx, flightType, direction, day) {
  return cachedJson(ctx, `hnd-${flightType}-${direction}-${day}`, CACHE_SEC, async () => {
    const res = await fetch(`${HND}/app/api/v2/flight/search`, {method: "POST", headers: HND_HDR,
      body: JSON.stringify({flightType, arrivalType: direction, searchDt: day, airportCodes: [], airlineCodes: [], flightNumber: "", status: [0]})});
    if (!res.ok) throw new Error(`tokyo-haneda.com HTTP ${res.status}`);
    return (await res.json()).flightlists || [];
  });
}
const hm = v => (typeof v === "string" && v.length === 5 && v[2] === ":") ? v : "";

function hndToOdpt(f, arr, cities, now) {
  const nums = (f.airlines || []).map(a => a.flightNumber).filter(Boolean);
  const st = f.status || {};
  let code = CATEGORY[st.category || ""] || TEXT[(st.text || "").trim()] || "";
  const d = f.date || {}, on = hm(f.on_time), chg = hm(f.change_time);
  const nextDay = (d.change_date || "").replace(/\//g, "") > (d.key || "");
  const S = arr ? "Arrival" : "Departure", s = arr ? "arrival" : "departure";
  const rec = {
    "@type": `odpt:FlightInformation${S}`, "owl:sameAs": `HND-WEB.${S}.${d.key || ""}.${nums[0] || on}`, "dc:date": now.iso,
    "odpt:operator": "odpt.Operator:HND-WEB", "odpt:airline": "odpt.Operator:" + (((f.airlines || [])[0] || {}).airline || ""),
    "odpt:flightNumber": nums,
    [`odpt:${s}AirportTerminal`]: "odpt.AirportTerminal:HND.Terminal" + (((f.terminal || {}).terminal) || "").replace(/^T/, ""),
    [`odpt:scheduled${S}Time`]: on,
  };
  rec[arr ? "odpt:originAirport" : "odpt:destinationAirport"] = "odpt.Airport:" + (cities[f.area_name || ""] || f.area_name || "");
  const via = cities[f.via_area_name || ""];
  if (via) rec["odpt:viaAirport"] = ["odpt.Airport:" + via];
  if (nextDay && !["Departed", "Arrived", "Cancelled"].includes(code)) {
    code = "PostponedTomorrow";
    if (chg) rec[`odpt:estimated${S}Time`] = chg;
  } else if (chg && chg !== on) rec[`odpt:${["Departed", "Arrived"].includes(code) ? "actual" : "estimated"}${S}Time`] = chg;
  else if (["Departed", "Arrived"].includes(code)) rec[`odpt:actual${S}Time`] = on;
  if (code) rec["odpt:flightStatus"] = "odpt.FlightStatus:" + code;
  if (code === "PostponedTomorrow" && chg) {
    rec["odpt:flightInformationText"] = {ja: `翌日 ${chg} に変更`, en: `Rescheduled to ${chg} tomorrow`, ko: `다음날 ${chg}(으)로 변경`, zh: `改为次日 ${chg}`};
  } else {
    const info = [];
    if (st.text && !code) info.push(st.text);
    if (st.reason) info.push(st.reason);
    if (info.length) rec["odpt:flightInformationText"] = {ja: info.join(" ")};
  }
  const gates = (f.options || []).filter(o => ["gate", "gateDep", "exitGate"].includes(o.type)).flatMap(o => (o.items || []).map(i => i.name)).filter(Boolean);
  if (gates.length) rec[`odpt:${s}Gate`] = gates.join(",");
  return rec;
}
async function haneda(ctx, dir) {
  const arr = dir === "arr", now = jstNow(), days = [now.ymd];
  if (now.hour >= 18) days.push(addDays(now.ymd, 1));   // 夕方からは翌日 0〜6 時の便（深夜便）も
  const cities = await hndCities(ctx), out = [];
  const jobs = [];
  for (const ft of [1, 2]) for (const day of days) jobs.push(hndSearch(ctx, ft, arr ? 2 : 1, day).then(list => ({day, list})));
  for (const {day, list} of await Promise.all(jobs))
    for (const f of list) {
      if (day !== now.ymd && (f.on_time || "99") >= "06:00") continue;
      out.push(hndToOdpt(f, arr, cities, now));
    }
  return {source: "tokyo-haneda.com", list: out};
}

/* ===================== 他の空港（lib/airports.js） ===================== */
import {FETCHERS} from "../../lib/airports.js";
const SOURCES = {CTS: "hokkaido-airports.com", FUK: "fukuoka-airport.jp", OKA: "naha-airport.co.jp", NRT: "narita-airport.jp",
  NGO: "centrair.jp", MYJ: "matsuyama-airport.co.jp", KIX: "kansai-airport.or.jp", ITM: "osaka-airport.co.jp"};
function other(ap) {
  return async (ctx, dir) => ({source: SOURCES[ap],
    list: await cachedJson(ctx, `${ap}-${dir}`, CACHE_SEC, () => FETCHERS[ap]((u, i) => fetch(u, i), dir))});
}

/* ===================== 関西・伊丹（ODPT の JAL・ANA のデータから） =====================
   両空港の公式サイトは自動での取得を断っている（HTTP 403）ので問い合わせない。
   ODPT（公共交通オープンデータ）の JAL・ANA の運航情報から、その空港の便だけを取り出す。JAL・ANA グループ以外の便は出ない。 */
const JP = new Set(("HND NRT KIX ITM UKB NGO NKM CTS OKD AKJ MMB KUH OBO HKD WKJ RIS OIR SHB MBE KUH AOJ MSJ HNA AXT ONJ SYO GAJ SDJ FKS " +
  "HAC MYE OIM IBR FSZ MMJ NTQ KMQ TOY KIJ SDS TTJ YGJ IZO OKJ HIJ IWJ UBJ TKS TAK KCZ MYJ KKJ FUK HSG NGS KMJ OIT KMI KOJ TNE KUM " +
  "ASJ KKX TKN OKE RNJ OKA UEO KJP MMY ISG OGN TRA MMD KTD AGJ OKI TSJ IKI FUJ AXJ SHM NKM UBJ").split(" "));
const NAME_TERM = {ITM: op => op === "JAL" ? "1" : "2", KIX: () => "1"};
async function odptAirline(ctx, ap, dir) {
  const key = ctx.env.ODPT_KEY1;
  if (!key) throw new Error("この空港の公式サイトは自動での取得を断っています。Cloudflare に ADB_KEY（AeroDataBox の鍵）を入れると全便を、ODPT_KEY1（ODPT のトークン）を入れると JAL・ANA グループの便を表示できます");
  const arr = dir === "arr", type = arr ? "FlightInformationArrival" : "FlightInformationDeparture";
  const here = `odpt.Airport:${ap}`, mine = arr ? "odpt:arrivalAirport" : "odpt:departureAirport";
  const other = arr ? "odpt:originAirport" : "odpt:destinationAirport", s = arr ? "arrival" : "departure", out = [];
  for (const op of ["JAL", "ANA"]) {
    const list = await cachedJson(ctx, `odpt-${op}-${type}`, CACHE_SEC, async () => {
      const r = await fetch(`https://api.odpt.org/api/v4/odpt:${type}?odpt:operator=odpt.Operator:${op}&acl:consumerKey=${encodeURIComponent(key)}`);
      if (!r.ok) throw new Error(`api.odpt.org HTTP ${r.status}`);
      return r.json();
    });
    for (const rec of list) {
      if (rec[mine] !== here) continue;
      const o = {...rec};
      const far = String(o[other] || "").split(":").pop();
      o["x:intl"] = !!far && !JP.has(far);
      o[`odpt:${s}AirportTerminal`] = `odpt.AirportTerminal:${ap}.Terminal${NAME_TERM[ap](op)}`;
      out.push(o);
    }
  }
  return {source: "ODPT（JAL・ANA の運航情報）", list: out};
}

/* ===================== 関西・伊丹（AeroDataBox で全便） =====================
   Cloudflare に ADB_KEY（RapidAPI の AeroDataBox の鍵）があれば、全航空会社の便をここから取る。
   1回の問い合わせ（2ユニット）で出発・到着の両方、12時間分が来る。
   無料プランは月400ユニット（=200回）なので、月の残り回数と残り時間から「次に問い合わせてよい間隔」を毎回計算し、
   関西・伊丹の両方を1か月見続けても使い切らないようにする（回数は KV の ADB_KV に記録）。
   問い合わせは誰かが画面を見ている間だけ起きる。見ていない時間の分は、あとで間隔が短くなる。 */
const ADB_STATUS = {CheckIn: "CheckIn", Boarding: "NowBoarding", GateClosed: "BoardingComplete", Departed: "Departed",
  Delayed: "Delayed", Arrived: "Arrived", Canceled: "Cancelled", CanceledUncertain: "Cancelled"};
const ITM_NORTH = new Set(["JL", "MZ", "NU", "JH"]);   // 伊丹の北ターミナル（JAL 側）。それ以外は南（ANA 側）
// 取りに行く時間帯（日本時間・分）。伊丹は 21 時〜翌 7 時は発着がない。関西も深夜はわずかで、
// 1回の取得で12時間先まで来るので、深夜1時〜5時半は取りに行かない。止めた時間の分の回数は昼の更新に回す
const ADB_ACTIVE = {ITM: [6 * 60 + 30, 21 * 60 + 30], KIX: [5 * 60 + 30, 25 * 60]};
const dayMin = ms => { const d = new Date(ms + 9 * 3600e3); return d.getUTCHours() * 60 + d.getUTCMinutes(); };
function isActive(ap, ms) { const [a, b] = ADB_ACTIVE[ap], m = dayMin(ms); return (m >= a && m < b) || (b > 1440 && m < b - 1440); }
// from〜to のうち、取りに行く時間帯の長さ（ミリ秒）。1分刻みでは重いので15分刻みで数える
function activeMs(ap, from, to) { let s = 0; for (let x = from; x < to; x += 15 * 60e3) if (isActive(ap, x)) s += Math.min(15 * 60e3, to - x); return s; }
const adbHm = t => { const s = (t && t.local) || ""; return s.length >= 16 ? s.slice(11, 16) : ""; };
const adbDate = t => { const s = (t && t.local) || ""; return s.slice(0, 10); };
// RapidAPI の回数は登録した日（既定 17 日）を境に毎月戻る。今の期間の始まりと終わり（JST）
function adbPeriod(env) {
  const day = Math.min(28, Math.max(1, +env.ADB_RESET_DAY || 17));
  const j = new Date(Date.now() + 9 * 3600e3);
  let y = j.getUTCFullYear(), m = j.getUTCMonth();
  if (j.getUTCDate() < day) m -= 1;
  const start = Date.UTC(y, m, day) - 9 * 3600e3, end = Date.UTC(y, m + 1, day) - 9 * 3600e3;
  return {id: new Date(start + 9 * 3600e3).toISOString().slice(0, 10), start, end};
}
async function adbFetch(env, ap) {
  const p = n => String(n).padStart(2, "0");
  const t = d => `${d.getUTCFullYear()}-${p(d.getUTCMonth() + 1)}-${p(d.getUTCDate())}T${p(d.getUTCHours())}:${p(d.getUTCMinutes())}`;
  const from = new Date(Date.now() + 9 * 3600e3 - 3600e3), to = new Date(from.getTime() + 12 * 3600e3 - 60e3);   // 1時間前〜11時間後（12時間まで）
  const url = `https://aerodatabox.p.rapidapi.com/flights/airports/iata/${ap}/${t(from)}/${t(to)}?withLeg=false&withCancelled=true&withCodeshared=true&withCargo=false&withPrivate=false`;
  const r = await fetch(url, {headers: {"X-RapidAPI-Key": env.ADB_KEY, "X-RapidAPI-Host": "aerodatabox.p.rapidapi.com"}});
  if (r.status === 204) return {departures: [], arrivals: []};
  if (!r.ok) throw new Error(`AeroDataBox HTTP ${r.status}${r.status === 429 ? "（回数の上限）" : r.status === 403 ? "（プランに登録されていない）" : ""}`);
  return r.json();
}
async function adbRaw(ctx, ap) {
  const env = ctx.env, kv = env.ADB_KV;
  if (!kv) return cachedJson(ctx, `adb-${ap}`, Math.max(120, +env.ADB_TTL || 900), () => adbFetch(env, ap));
  const cache = caches.default, ck = new Request(`https://cache.local/adb-data-${ap}`);
  const hit = await cache.match(ck);
  let stored = hit ? await hit.json() : await kv.get(`adb-data-${ap}`, "json");
  const per = adbPeriod(env), budget = +env.ADB_BUDGET || 190;   // 200回のうち10回は予備
  // 回数は、取りに行く時間の長さに合わせて空港ごとに分ける（伊丹は短いので少なめ）
  const len = a => activeMs(a, per.start, per.end), share = len(ap) / Object.keys(ADB_ACTIVE).reduce((s, a) => s + len(a), 0);
  const used = +(await kv.get(`adb-calls-${per.id}`)) || 0, usedAp = +(await kv.get(`adb-calls-${per.id}-${ap}`)) || 0;
  const left = Math.min(budget - used, Math.floor(budget * share) - usedAp), now = Date.now();
  // 残りの回数を、残りの「取りに行く時間」に均等に配る（最短15分）
  const interval = left > 0 ? Math.max(15 * 60e3, activeMs(ap, now, per.end) / left) : Infinity;
  const age = stored ? now - stored.at : Infinity;
  // 次の更新予定（取りに行かない時間帯にかかったら、その終わりまで延ばす）
  let next = stored ? stored.at + interval : now; while (next < per.end && !isActive(ap, next)) next += 15 * 60e3;
  if (stored && (age < interval || left <= 0 || !isActive(ap, now))) return {...stored.raw, _at: stored.at, _next: left > 0 ? next : Infinity, _left: left};
  if (left <= 0) throw new Error("今月の AeroDataBox の回数を使い切りました（" + per.id + " から1か月）");
  const raw = await adbFetch(env, ap);
  await kv.put(`adb-calls-${per.id}`, String(used + 1), {expirationTtl: 40 * 86400});
  await kv.put(`adb-calls-${per.id}-${ap}`, String(usedAp + 1), {expirationTtl: 40 * 86400});
  stored = {at: now, raw};
  await kv.put(`adb-data-${ap}`, JSON.stringify(stored));
  ctx.waitUntil(cache.put(ck, new Response(JSON.stringify(stored), {headers: {"Cache-Control": `max-age=${Math.round(Math.min(interval, 6 * 3600e3) / 1000)}`}})));
  let nx = now + interval; while (nx < per.end && !isActive(ap, nx)) nx += 15 * 60e3;
  return {...raw, _at: now, _next: nx, _left: left - 1};
}
async function aerodatabox(ctx, ap, dir) {
  const arr = dir === "arr";
  // 画面は出発と到着を同時に読みに来るので、到着は少し待ってから出発側が入れたデータを使う（回数を2倍にしない）
  if (arr) await new Promise(r => setTimeout(r, 2500));
  const raw = await adbRaw(ctx, ap), now = jstNow();
  // 取ってから 30 分以上たったデータは、備考（搭乗中・遅延・変更時刻など、すぐ変わるもの）を出さない（本人の希望 12/17）。
  // 欠航・出発済み・到着済み・目的地変更は、あとで取り消されることがほぼ無いので古くても出す
  const stale = !raw._at || Date.now() - raw._at > 30 * 60e3;
  const S = arr ? "Arrival" : "Departure", s = arr ? "arrival" : "departure";
  // 共同運航便の行には空港コードがなく名前だけのことがあるので、名前→コードの表を作る
  const nameMap = {};
  for (const f of [...(raw.departures || []), ...(raw.arrivals || [])]) {
    const a = (f.movement || {}).airport || {};
    if (a.name && (a.iata || a.icao)) nameMap[a.name] = a.iata || a.icao;
  }
  const farOf = m => { const a = m.airport || {}; return a.iata || a.icao || nameMap[a.name] || ""; };
  const groups = new Map();
  for (const f of (arr ? raw.arrivals : raw.departures) || []) {
    const m = f.movement || {}, far = farOf(m);
    const sched = adbHm(m.scheduledTime);
    if (!sched) continue;
    const key = `${adbDate(m.scheduledTime)} ${sched} ${far || "?" + ((m.airport || {}).name || "")}`;
    const g = groups.get(key) || {op: null, shares: [], first: f};
    if (f.codeshareStatus === "IsCodeshared") g.shares.push(f); else if (!g.op) g.op = f; else g.shares.push(f);
    groups.set(key, g);
  }
  // 運航便が見つからない共同運航便は、同じ時刻・同じ搭乗口の便にまとめる
  for (const [key, g] of groups) {
    if (g.op) continue;
    const m = g.first.movement || {}, gate = m.gate, t0 = `${adbDate(m.scheduledTime)} ${adbHm(m.scheduledTime)} `;
    const host = [...groups.entries()].find(([k, h]) => k !== key && h.op && k.startsWith(t0) && gate && (h.op.movement || {}).gate === gate);
    if (host) { host[1].shares.push(...g.shares); groups.delete(key); }
  }
  const out = [];
  for (const g of groups.values()) {
    const f = g.op || g.first, m = f.movement || {}, far = farOf(m) || (((m.airport || {}).name) ? "N-" + m.airport.name.replace(/[^A-Za-z]/g, "") : "");
    const nums = [f, ...g.shares.filter(x => x !== f)].map(x => String(x.number || "").replace(/\s+/g, "")).filter(Boolean);
    const al = (f.airline || {}).iata || nums[0].slice(0, 2);
    let code = ADB_STATUS[f.status] || "";
    if (f.status === "EnRoute" && !arr) code = "Departed";
    if (stale && !["Cancelled", "Departed", "Arrived"].includes(code)) code = "";
    const sched = adbHm(m.scheduledTime), rev = adbHm(m.revisedTime) || adbHm(m.predictedTime), rwy = adbHm(m.runwayTime);
    const term = ap === "ITM" ? (ITM_NORTH.has(al) ? "1" : "2") : (String(m.terminal || "1").replace(/\D/g, "") || "1");
    const rec = {
      "@type": `odpt:FlightInformation${S}`, "owl:sameAs": `ADB.${ap}.${S}.${adbDate(m.scheduledTime)}.${nums[0]}`, "dc:date": now.iso,
      "odpt:operator": "odpt.Operator:ADB", "odpt:airline": "odpt.Operator:" + al, "odpt:flightNumber": nums,
      [`odpt:${s}AirportTerminal`]: `odpt.AirportTerminal:${ap}.Terminal${term}`,
      [`odpt:scheduled${S}Time`]: sched,
      [arr ? "odpt:originAirport" : "odpt:destinationAirport"]: "odpt.Airport:" + far,
      "x:intl": !!far && !far.startsWith("N-") && !JP.has(far),
    };
    const name = (m.airport || {}).name;
    if (name) rec["x:placeName"] = {en: name};
    const done = ["Departed", "Arrived"].includes(code);
    if (done && (rwy || rev)) rec[`odpt:actual${S}Time`] = rev || rwy;
    else if (rev && rev !== sched && !stale) { rec[`odpt:estimated${S}Time`] = rev; if (!code) code = "NewTime"; }
    if (f.status === "Diverted") rec["odpt:flightInformationText"] = {ja: "目的地変更", en: "Diverted"};
    if (code) rec["odpt:flightStatus"] = "odpt.FlightStatus:" + code;
    if (m.gate) rec[`odpt:${s}Gate`] = String(m.gate);
    out.push(rec);
  }
  const jt = ms => { const d = new Date(ms + 9 * 3600e3); return `${d.getUTCMonth() + 1}/${d.getUTCDate()} ${String(d.getUTCHours()).padStart(2, "0")}:${String(d.getUTCMinutes()).padStart(2, "0")}`; };
  const src = raw._at ? `AeroDataBox（全便・${jt(raw._at)} 時点・次の更新 ${raw._next < 9e15 ? jt(raw._next) + " ごろ" : "なし"}・今月の残り ${raw._left} 回${stale ? "・古いので備考と変更時刻は出していません" : ""}）` : "AeroDataBox（全便）";
  return {source: src, list: out};
}
// ADB_KEY があれば全便、なければ ODPT の JAL・ANA 便。AeroDataBox が失敗したら（回数切れなど）ODPT に戻す
// 両方あれば、全便は AeroDataBox（数時間おき）で出し、JAL・ANA グループの便だけ ODPT（1分ごと）の状態・時刻・搭乗口で上書きする
const kansai = ap => async (ctx, dir) => {
  if (!ctx.env.ADB_KEY) return odptAirline(ctx, ap, dir);
  let r;
  try { r = await aerodatabox(ctx, ap, dir); }
  catch (e) {
    if (!ctx.env.ODPT_KEY1) throw e;
    const o = await odptAirline(ctx, ap, dir);
    return {...o, source: o.source + "（AeroDataBox 失敗: " + String(e.message || e) + "）"};
  }
  if (!ctx.env.ODPT_KEY1) return r;
  try { return odptOverlay(r, await odptAirline(ctx, ap, dir), dir); }
  catch (e) { return {...r, source: r.source + "（ODPT 失敗: " + String(e.message || e) + "）"}; }
};
function odptOverlay(r, o, dir) {
  const S = dir === "arr" ? "Arrival" : "Departure", s = dir === "arr" ? "arrival" : "departure";
  const nums = x => (Array.isArray(x["odpt:flightNumber"]) ? x["odpt:flightNumber"] : [x["odpt:flightNumber"]]).filter(Boolean).map(n => String(n).replace(/\s+/g, ""));
  const live = new Map();
  for (const x of o.list) for (const n of nums(x)) live.set(n + "@" + x[`odpt:scheduled${S}Time`], x);
  let hit = 0;
  for (const rec of r.list) {
    const x = nums(rec).map(n => live.get(n + "@" + rec[`odpt:scheduled${S}Time`])).find(Boolean);
    if (!x) continue;
    hit++;
    for (const k of ["odpt:flightStatus", `odpt:estimated${S}Time`, `odpt:actual${S}Time`]) { if (x[k]) rec[k] = x[k]; else delete rec[k]; }
    if (x[`odpt:${s}Gate`]) rec[`odpt:${s}Gate`] = x[`odpt:${s}Gate`];
    if (x["odpt:flightInformationText"]) rec["odpt:flightInformationText"] = x["odpt:flightInformationText"];
  }
  return {...r, source: r.source.replace(/）$/, "") + `・JAL・ANA の ${hit} 便は ODPT の最新の備考）`};
}
/* ===================== 入口 ===================== */
const AIRPORTS = {HND: haneda};
for (const ap of Object.keys(SOURCES)) AIRPORTS[ap] = other(ap);
AIRPORTS.KIX = kansai("KIX");
AIRPORTS.ITM = kansai("ITM");

export async function onRequestGet(ctx) {
  const u = new URL(ctx.request.url);
  const ap = (u.searchParams.get("airport") || "HND").toUpperCase(), dir = u.searchParams.get("dir") === "arr" ? "arr" : "dep";
  const fn = AIRPORTS[ap];
  if (!fn) return json({error: `unknown airport ${ap}`}, 404);
  try {
    const r = await fn(ctx, dir);
    return json({airport: ap, fetchedAt: jstNow().iso, ...r}, 200);
  } catch (e) {
    return json({error: String(e && e.message || e)}, 502);
  }
}
const json = (o, s) => new Response(JSON.stringify(o), {status: s, headers: {"Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store"}});
