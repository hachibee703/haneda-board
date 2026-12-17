// 各空港の公式サイトのフライト情報を、案内板が読む ODPT 形式（羽田と同じ形）に直す
// サーバー（Cloudflare Pages Functions）からも、手元の確認ページ（ブラウザ）からも使えるように、
// 「取ってくる」部分（fetchers）と「直す」部分（parse*）を分けている。データは保存・再配布しない（私的使用）。

/* ---------------- 共通 ---------------- */
export function jst(offsetDays = 0) {
  const d = new Date(Date.now() + 9 * 3600e3 + offsetDays * 86400e3), p = n => String(n).padStart(2, "0");
  return {ymd: `${d.getUTCFullYear()}${p(d.getUTCMonth() + 1)}${p(d.getUTCDate())}`, iso: d.toISOString().slice(0, 10),
    hour: d.getUTCHours(), stamp: `${d.toISOString().slice(0, 19)}+09:00`};
}
// "7:30" "0730" "07:30" "202612160730" "20261216073000" → {hm:"07:30", ymd:"20261216"|null}
export function tm(v) {
  if (v == null) return null;
  const s = String(v).trim();
  let m;
  if ((m = s.match(/^(\d{8})(\d{2})(\d{2})/))) return {ymd: m[1], hm: `${m[2]}:${m[3]}`};
  if ((m = s.match(/^(\d{4})-(\d{2})-(\d{2})[T ](\d{1,2}):(\d{2})/))) return {ymd: m[1] + m[2] + m[3], hm: `${m[4].padStart(2, "0")}:${m[5]}`};
  if ((m = s.match(/^(\d{1,2}):(\d{2})$/))) return {ymd: null, hm: `${m[1].padStart(2, "0")}:${m[2]}`};
  if ((m = s.match(/^(\d{2})(\d{2})$/))) return {ymd: null, hm: `${m[1]}:${m[2]}`};
  return null;
}
// 3文字の航空会社コード（ICAO）→ 2文字（IATA）。便名の頭やロゴに使う
export const ICAO = {JAL: "JL", ANA: "NH", ADO: "HD", SKY: "BC", APJ: "MM", JJP: "GK", SJO: "IJ", FDA: "JH", NTH: "JL", HAC: "JL",
  SNJ: "6J", SNA: "6J", SFJ: "7G", IBX: "FW", ORC: "OC", AHX: "MZ", AMX: "AM", TOK: "BV", ALK: "UL", LAN: "LA", ROU: "RV", SAS: "SK",
  VOZ: "VA", ELY: "LY", ITY: "AZ", AIC: "AI", OMA: "WY", MGL: "OM", ANZ: "NZ", SWR: "LX", AUA: "OS", IBE: "IB", LOT: "LO", FJI: "FJ",
  CXA: "MF", CHH: "HU", CDG: "SC", CSZ: "ZH", DKH: "HO",CBJ: "JD", GCR: "GS", RBA: "BI", MXD: "OD", AXB: "IX",
  SCO: "TZ", ANG: "PX", ACI: "SB", AVA: "AV", TAM: "JJ", LPE: "LP", CMP: "CM", FDX: "FX", UPS: "5X", JTA: "NU", RAC: "RC", JAC: "JL", JLJ: "JL", AKX: "NH", TZP: "ZG", NCA: "KZ",
  AAR: "OZ", KAL: "KE", JJA: "7C", JNA: "LJ", TWB: "TW", ABL: "BX", ASV: "RS", ESR: "ZE", EOK: "RF", CAL: "CI", EVA: "BR", TTW: "IT",
  CPA: "CX", HKE: "UO", CRK: "HX", CES: "MU", CSN: "CZ", CCA: "CA", CSH: "FM", CQH: "9C", SJX: "JX", SIA: "SQ", TGW: "TR", THA: "TG",
  AIQ: "FD", VJC: "VJ", HVN: "VN", PAL: "PR", CEB: "5J", MAS: "MH", GIA: "GA", UAL: "UA", AAL: "AA", DAL: "DL", HAL: "HA", ASA: "AS",
  QFA: "QF", JST: "JQ", ACA: "AC", DLH: "LH", AFR: "AF", KLM: "KL", BAW: "BA", FIN: "AY", THY: "TK", QTR: "QR", UAE: "EK", ETD: "EY",
  ETH: "ET", AMU: "NX", MDA: "AE", JJB: "J9", APZ: "7C", VJA: "VZ", TVJ: "VZ", AXM: "AK", XAX: "D7", SEJ: "7C", GFA: "GF", SVA: "SV"};
export const iata = c => (c && c.length === 3 && ICAO[c]) || c || "";
export function flightNo(s) {      // "JAL500" "JL 500" "SKY 551" "OZ0132" → "JL500"
  const m = String(s || "").replace(/\s+/g, "").match(/^([A-Z0-9]{2,3}?)(\d{1,4}[A-Z]?)$/i);
  if (!m) return String(s || "").replace(/\s+/g, "");
  const pre = m[1].toUpperCase();
  return iata(pre.length === 3 && /^[A-Z]{3}$/.test(pre) ? pre : pre) + m[2].replace(/^0+(?=\d)/, "");
}
// 備考（日本語）→ 案内板の状態コード
const TEXT = [
  [/欠航/, "Cancelled"], [/出発済|出発しました/, "Departed"], [/手荷物受取済|到着済|到着しました/, "Arrived"], [/着陸/, "Landed"],
  [/最終案内/, "FinalCall"], [/搭乗終了|締切/, "BoardingComplete"], [/搭乗中|ご搭乗/, "NowBoarding"], [/手続終了|手続き終了/, "CheckInClose"],
  [/手続中|手続き中|チェックイン/, "CheckIn"], [/翌日/, "PostponedTomorrow"], [/遅延|遅れ/, "Delayed"], [/時刻変更|変更/, "NewTime"],
  [/天候調査/, "WeatherCheck"], [/引き?返/, "Return"], [/目的地変更|ダイバート/, "DestinationChanged"], [/定刻/, "OnTime"],
  [/手荷物/, "BaggageAvailable"], [/出発予定/, "EstimatedDeparture"], [/到着予定/, "EstimatedArrival"],
];
export function statusOf(ja) {
  const s = String(ja || "").trim();
  if (!s) return "";
  for (const [re, c] of TEXT) if (re.test(s)) return c;
  return "";
}
const DONE = new Set(["Departed", "Arrived", "Cancelled"]);
const clean = s => String(s || "").replace(/[　\s]+/g, "").trim();
// 都市名しか無いデータ（那覇の国内線・松山・関西・伊丹）は、名前から空港コードを引く（天気マークや多言語表示に使う）
const NAME_CODE = {羽田: "HND", 東京: "HND", 成田: "NRT", 伊丹: "ITM", 大阪: "ITM", 関西: "KIX", 神戸: "UKB", 福岡: "FUK", 那覇: "OKA", 沖縄: "OKA",
  鹿児島: "KOJ", 新千歳: "CTS", 札幌: "CTS", 丘珠: "OKD", 中部: "NGO", 名古屋: "NGO", 小牧: "NKM", 松山: "MYJ", 松本: "MMJ", 静岡: "FSZ",
  宮古: "MMY", 下地島: "SHI", 石垣: "ISG", 久米島: "UEO", 与那国: "OGN", 南大東: "MMD", 北大東: "KTD", 多良間: "TRA", 奄美: "ASJ", 与論: "RNJ",
  沖永良部: "OKE", 徳之島: "TKN", 喜界: "KKX", 宮崎: "KMI", 熊本: "KMJ", 長崎: "NGS", 大分: "OIT", 北九州: "KKJ", 小松: "KMQ", 仙台: "SDJ",
  新潟: "KIJ", 広島: "HIJ", 岡山: "OKJ", 高松: "TAK", 高知: "KCZ", 徳島: "TKS", 茨城: "IBR", 花巻: "HNA", 青森: "AOJ", 秋田: "AXT", 山形: "GAJ",
  庄内: "SYO", 函館: "HKD", 旭川: "AKJ", 釧路: "KUH", 帯広: "OBO", 女満別: "MMB", 稚内: "WKJ", 紋別: "MBE", 中標津: "SHB", 富山: "TOY",
  出雲: "IZO", 米子: "YGJ", 鳥取: "TTJ", 山口宇部: "UBJ", 岩国: "IWK", 佐賀: "HSG", 対馬: "TSJ", 福江: "FUJ", 五島福江: "FUJ", 屋久島: "KUM",
  種子島: "TNE", 天草: "AXJ", 但馬: "TJH", 南紀白浜: "SHM", 能登: "NTQ", 福島: "FKS", 三沢: "MSJ", 大館能代: "ONJ", 利尻: "RIS", 奥尻: "OIR",
  台北: "TPE", 桃園: "TPE", 松山台北: "TSA", 台中: "RMQ", 高雄: "KHH", 香港: "HKG", 澳門: "MFM", マカオ: "MFM", 釜山: "PUS", プサン: "PUS",
  仁川: "ICN", 金浦: "GMP", 上海: "PVG", 浦東: "PVG", 北京: "PEK", 大連: "DLC", 天津: "TSN", 青島: "TAO", 杭州: "HGH", 清州: "CJJ", 大邱: "TAE",
  済州: "CJU", マニラ: "MNL", バンコク: "BKK", シンガポール: "SIN", ホノルル: "HNL", グアム: "GUM", ハノイ: "HAN", ホーチミン: "SGN", ダナン: "DAD"};
export function nameToCode(name) {
  const n = clean(name).replace(/[（）]/g, m => (m === "（" ? "(" : ")"));
  if (!n) return null;
  const inner = (n.match(/\(([^)]+)\)/) || [])[1], outer = n.replace(/\(.*$/, "");
  return NAME_CODE[n] || (inner && NAME_CODE[inner]) || NAME_CODE[outer] || null;
}

// 1便ぶんを ODPT 形式にする
//  o = {ap, A(到着?), date:"YYYYMMDD", nums:[...], airline, term:"1"|"2"|..., intl:bool, sched, chg, actual, place, names{ja,en,ko,zh}, ja(備考), info{..}, gate, stamp}
export function rec(o) {
  const S = o.A ? "Arrival" : "Departure", s = o.A ? "arrival" : "departure";
  let code = o.code || statusOf(o.ja);
  const r = {
    "@type": `odpt:FlightInformation${S}`, "owl:sameAs": `${o.ap}-WEB.${S}.${o.date || ""}.${o.nums[0] || o.sched}`, "dc:date": o.stamp,
    "odpt:operator": `odpt.Operator:${o.ap}-WEB`, "odpt:airline": "odpt.Operator:" + (o.airline || ""), "odpt:flightNumber": o.nums,
    [`odpt:${s}AirportTerminal`]: `odpt.AirportTerminal:${o.ap}.Terminal${o.term || "1"}`, [`odpt:scheduled${S}Time`]: o.sched,
    [o.A ? "odpt:originAirport" : "odpt:destinationAirport"]: "odpt.Airport:" + (o.place || nameToCode(o.names && o.names.ja) || clean(o.names && o.names.ja) || ""),
    "x:intl": !!o.intl,
  };
  if (o.names && (o.names.ja || o.names.en)) r["x:placeName"] = {ja: clean(o.names.ja), en: (o.names.en || "").trim(), ko: (o.names.ko || "").trim(), zh: (o.names.zh || "").trim()};
  const chg = o.chg && o.chg !== o.sched ? o.chg : null;
  if (o.nextDay && !DONE.has(code)) { code = "PostponedTomorrow"; if (chg) r[`odpt:estimated${S}Time`] = chg; }
  else if (o.actual) r[`odpt:actual${S}Time`] = o.actual;
  else if (chg) r[`odpt:${DONE.has(code) ? "actual" : "estimated"}${S}Time`] = chg;
  else if (code === "Departed" || code === "Arrived") r[`odpt:actual${S}Time`] = o.sched;
  if (code) r["odpt:flightStatus"] = "odpt.FlightStatus:" + code;
  if (code === "PostponedTomorrow" && chg) r["odpt:flightInformationText"] = {ja: `翌日 ${chg} に変更`, en: `Rescheduled to ${chg} tomorrow`, ko: `다음날 ${chg}(으)로 변경`, zh: `改为次日 ${chg}`};
  else if (o.info) r["odpt:flightInformationText"] = o.info;
  else if (o.ja && !code) r["odpt:flightInformationText"] = {ja: String(o.ja).trim()};
  if (o.gate) r[`odpt:${s}Gate`] = String(o.gate).trim();
  return r;
}
// 今日の便と、夕方以降は翌日 0〜6 時の便（深夜便）だけを残す
export function keepDay(ymd, hm, now = jst(), tmr = jst(1)) {
  if (!ymd || ymd === now.ymd) return true;
  return ymd === tmr.ymd && now.hour >= 18 && hm < "06:00";
}

/* ---------------- 新千歳（hokkaido-airports.com） ---------------- */
export function parseCTS(dom, intl, dir, now = jst()) {
  const A = dir === "arr", out = [];
  for (const [j, isIntl] of [[dom, false], [intl, true]]) for (const f of (j && j.items) || []) {
    if ((f.DA === "A") !== A) continue;
    const al = (f.Airline || []).slice().sort((a, b) => (a.SharingfltDiv || 0) - (b.SharingfltDiv || 0));
    const op = al[0] || {}, st = tm(f.ST), et = tm(f.ET_AT);
    const done = /済/.test(op.Remark || "");
    out.push(rec({ap: "CTS", A, date: (f.SYMD || "").replace(/-/g, ""), nums: al.map(a => flightNo(a.Flight)),
      airline: iata(op.Airline_3Cd || op.AirlineCd), term: isIntl ? "2" : "1", intl: isIntl,
      sched: st && st.hm, chg: et && et.hm, actual: done && et ? et.hm : null, place: op.AreaCode, names: {ja: op.AreaName},
      ja: op.Remark, gate: f.GateNo, stamp: now.stamp,
      nextDay: (f.EYMD_AYMD || "") > (f.SYMD || "")}));
  }
  return out;
}

/* ---------------- 福岡（fukuoka-airport.jp） ---------------- */
export function parseFUK(j, dir, now = jst()) {
  const A = dir === "arr", out = [], tmr = jst(1);
  for (const f of Object.values(j || {})) {
    if (!f || (f.deparv_div === "A") !== A) continue;
    const ymd = (f.flt_ymd || "").replace(/-/g, ""), st = tm(f.appointed_time);
    if (!st || !keepDay(ymd, st.hm, now, tmr)) continue;
    const est = tm(f.estimated_ymdhm), act = tm(f.true_ymdhm), intl = f.intdom_div === "I";
    const nums = [`${f.airline_2cd || iata(f.airline_cd)}${+f.flt_num_no || f.flt_num_no}${f.flt_sfx || ""}`]
      .concat((f.share_airlines || []).map(s => `${s.airline_2cd || iata(s.airline_cd)}${+s.flt_num_no || s.flt_num_no}${s.flt_sfx || ""}`));
    const code = f.flt_sts === "32" ? "Cancelled" : statusOf(f.remarks);
    out.push(rec({ap: "FUK", A, date: ymd, nums, airline: f.airline_2cd || iata(f.airline_cd), term: intl ? "2" : "1", intl,
      sched: st.hm, chg: (act || est || {}).hm, actual: act && DONE.has(code) ? act.hm : null, code,
      place: f.tofrom_cd, names: {ja: f.tofrom_name, en: f.tofrom_name2, zh: f.tofrom_name3},
      ja: f.remarks, info: f.remarks && !code ? {ja: f.remarks, en: f.remarks2, zh: f.remarks3} : null,
      gate: f.spot_num && !A ? f.spot_num : "", stamp: now.stamp,
      nextDay: ((act || est || {}).ymd || ymd) > ymd}));
  }
  return out;
}

/* ---------------- 那覇（naha-airport.co.jp） ---------------- */
// 国内線: 1行 = [航空会社, 便番号, 都市(日), 都市(英), 定刻, 変更, 実績, 備考(日), 備考(英), ゲート, D/A, M/S, 相手数, 相手1社, 相手1便, ...]
export function parseOKA(nat, intl, dir, now = jst()) {
  const A = dir === "arr", out = [], tmr = jst(1);
  for (const row of (nat && nat.data) || []) {
    if (!Array.isArray(row) || (row[10] === "A") !== A || row[11] === "S") continue;   // S = 共同運航の販売便名だけの行（M の行に含まれる）
    row[0] = String(row[0] || "").replace(/^﻿/, "");
    const st = tm(row[4]); if (!st || !keepDay(st.ymd, st.hm, now, tmr)) continue;
    const chg = tm(row[5]), act = tm(row[6]);
    const nums = [flightNo(row[0] + row[1])];
    for (let i = 13; i + 1 < row.length; i += 2) if (row[i] && row[i + 1]) nums.push(flightNo(row[i] + row[i + 1]));
    out.push(rec({ap: "OKA", A, date: st.ymd, nums, airline: iata(row[0]), term: "1", intl: false,
      sched: st.hm, chg: (act || chg || {}).hm, actual: act ? act.hm : null,
      names: {ja: row[2], en: row[3]}, ja: row[7], info: row[7] && !statusOf(row[7]) ? {ja: row[7], en: row[8]} : null,
      gate: row[9], stamp: now.stamp, nextDay: ((act || chg || {}).ymd || st.ymd) > st.ymd}));
  }
  const item = (list, id) => (list || []).find(x => x.id === id) || {};
  const val = (list, id) => item(list, id).value || "";
  const lang = (list, id) => { const L = item(list, id).Language || []; const g = c => (L.find(x => x.code === c) || {}).value || ""; return {ja: g("JA"), en: g("EN"), zh: g("ZH"), ko: g("KO")}; };
  for (const f of (((intl && intl.data && intl.data.FlightList) || [])[0] || {}).Flight || []) {
    const it = f.Item || [];
    if ((val(it, "DA") === "A") !== A) continue;
    const ymd = val(it, "SYMD"), st = tm(val(it, "ST"));
    if (!st || !keepDay(ymd, st.hm, now, tmr)) continue;
    const m = item(it, "Master").Item || [], slaves = it.filter(x => x.id === "Slave").map(x => x.Item || []);
    const et = tm(val(it, "ET/AT")), done = !!val(it, "AT");
    const rm = lang(m, "Remark");
    out.push(rec({ap: "OKA", A, date: ymd, nums: [val(m, "DisplayFlight") || val(m, "Flight")].concat(slaves.map(s => val(s, "DisplayFlight") || val(s, "Flight"))).map(flightNo),
      airline: val(m, "AirlineCd"), term: "2", intl: true, sched: st.hm, chg: et && et.hm, actual: done && et ? et.hm : null,
      place: val(m, "AreaCode"), names: lang(m, "AreaName"), ja: rm.ja, info: rm.ja && !statusOf(rm.ja) ? rm : null,
      gate: A ? "" : val(it, "GateNo"), stamp: now.stamp, nextDay: (val(it, "EYMD/AYMD") || ymd) > ymd}));
  }
  return out;
}

/* ---------------- 成田（narita-airport.jp） ---------------- */
// /api/bff/searchFlight の flights.data を国内線・国際線ぶん集めたもの
export function parseNRT(items, dir, now = jst()) {
  const A = dir === "arr", out = [];
  for (const f of items || []) {
    const st = tm(f.scheduledTime), chg = tm(f.changeScheduledTime);
    const t = String(f.terminalKey || f.displayTerminal || "");
    const term = /3/.test(t) ? "3" : /2/.test(t) ? "2" : "1";
    const lab = (f.status && f.status.status) || "";
    const o = (f.airport && (f.airport.original || f.airport)) || {};
    const gate = (f.gate || []).map(g => g.changeGateNo || g.gateNo).filter(Boolean).join(",");
    out.push(rec({ap: "NRT", A, date: String(f.date || "").replace(/-/g, ""),
      nums: [f.displayFlightCode || f.flightCode].concat((f.codeShare || []).map(c => c.codeShareNo)).filter(Boolean).map(flightNo),
      airline: (f.airline && (f.airline["2LetterCode"] || iata(f.airline["3LetterCode"]))) || "", term,
      intl: f.domInter === "I", sched: st && st.hm, chg: chg && chg.hm, place: o["3LetterCode"], names: {ja: o.name},
      ja: lab === "共同運航便" ? "" : lab, gate, stamp: now.stamp,
      wing: /南|South/i.test(String(f.displayTerminal)) ? "S" : /北|North/i.test(String(f.displayTerminal)) ? "N" : ""}));
    if (out[out.length - 1] && /南|South/i.test(String(f.displayTerminal))) out[out.length - 1]["x:wing"] = "S";
    else if (out[out.length - 1] && /北|North/i.test(String(f.displayTerminal))) out[out.length - 1]["x:wing"] = "N";
  }
  return out;
}

/* ---------------- 中部（centrair.jp） ---------------- */
export function parseNGO(j, dir, now = jst()) {
  const A = dir === "arr", out = [], tmr = jst(1);
  for (const day of (j && j.dateList) || []) for (const f of day.list || []) {
    if ((f.extArrId === "A") !== A) continue;
    const ymd = String(day.date || ""), st = tm(f.time);
    if (!st || !keepDay(ymd, st.hm, now, tmr)) continue;
    const act = tm(f.extActTime), intl = f.extDmsId === "I";
    const info = (f.status && (f.status.infoInfo || f.status.timeInfo)) || f.infoTypeInfo || "";
    const done = /済/.test(f.infoTypeInfo || "");
    out.push(rec({ap: "NGO", A, date: ymd,
      nums: [flightNo(f.designatorNo || `${f.designator}${f.flightNo || ""}`)].concat((f.legInden || []).map(l => flightNo(l.cdDsNo))),
      airline: iata(f.designator), term: f.terminal === "2" || /T2/.test(f.terminal || "") ? "2" : "1", intl,
      sched: st.hm, chg: act && act.hm, actual: done && act ? act.hm : null,
      place: A ? f.origin : f.final, names: {ja: A ? f.originNm : f.finalNm},
      ja: info, gate: f.extGateNo, stamp: now.stamp}));
  }
  return out;
}

/* ---------------- 松山（matsuyama-airport.co.jp、HTML の表） ---------------- */
const strip = s => String(s || "").replace(/<br\s*\/?>/gi, " ").replace(/<[^>]+>/g, "").replace(/&amp;/g, "&").replace(/&nbsp;/g, " ").replace(/\s+/g, " ").trim();
export function parseMYJ(html, dir, now = jst()) {
  const A = dir === "arr", out = [];
  const tbl = (String(html).match(new RegExp(`<table class="${A ? "arrival" : "departure"}"[\\s\\S]*?</table>`)) || [""])[0];
  for (const tr of tbl.match(/<tr[^>]*>[\s\S]*?<\/tr>/g) || []) {
    const td = tr.match(/<td[^>]*>[\s\S]*?<\/td>/g); if (!td || td.length < 5) continue;
    const timeCell = td[0].replace(/<span>[^<]*<\/span>/, "");
    const old = (timeCell.match(/<s>([^<]+)<\/s>/) || [])[1], cur = strip(timeCell.replace(/<s>[^<]*<\/s>/, ""));
    const st = tm(old || cur), chg = old ? tm(cur) : null;
    if (!st) continue;
    const place = strip(td[1].replace(/<span>[^<]*<\/span>/, ""));
    const logos = [...td[2].matchAll(/logo\/([A-Z0-9]+)\.png/gi)].map(m => m[1].toUpperCase());
    const nos = strip(td[3].replace(/<span>[^<]*<\/span>/, "")).split("/").map(s => s.trim()).filter(Boolean);
    const line = td[4];
    const rmk = strip((line.split(/<span>備考<\/span>/)[1] || ""));
    const link = (tr.match(/(?:toAirportCode|fromAirportCode)=([A-Z]{3})[^"]*?(?:toAirportCode|fromAirportCode)=([A-Z]{3})/) || []);
    const code = A ? (tr.match(/fromAirportCode=([A-Z]{3})/) || [])[1] : (tr.match(/toAirportCode=([A-Z]{3})/) || [])[1];
    const intl = /ソウル|釜山|台北|上海|仁川|金浦|桃園/.test(place);
    out.push(rec({ap: "MYJ", A, date: now.ymd, nums: nos.map((n, i) => `${iata(logos[i] || logos[0] || "")}${n}`), airline: iata(logos[0] || ""),
      term: intl ? "2" : "1", intl, sched: st.hm, chg: chg && chg.hm, place: code && code !== "MYJ" ? code : null, names: {ja: place},
      ja: rmk === "定刻" ? "" : rmk, stamp: now.stamp}));
    void link;
  }
  return out;
}

/* ---------------- 関西・伊丹（Drupal、HTML のカード） ---------------- */
// 関西: kansai-airport.or.jp  伊丹: osaka-airport.co.jp（同じ作り）
export function parseKansaiCards(html, ap, dir, isIntl, now = jst()) {
  const A = dir === "arr", out = [];
  const cards = String(html).split(/<div[^>]+class="[^"]*\bflight-card\b(?![-\w])/).slice(1);
  for (const c of cards) {
    const pick = re => strip((c.match(re) || [])[1]);
    const no = pick(/flight-card-port-code[^>]*>[\s\S]*?<strong[^>]*>([\s\S]*?)<\/strong>/);
    if (!no) continue;
    const shares = [...c.matchAll(/flight-card-share[^>]*>([\s\S]*?)<\/span>/g)].map(m => strip(m[1])).filter(s => /^[A-Z0-9]{2}\s*\d/.test(s));
    const st = tm(pick(/flight-card-delay-time[^>]*>([\s\S]*?)<\//) || pick(/data-flight-departure="([^"]+)"/));
    const cur = tm(pick(/flight-card-current-time[^>]*>([\s\S]*?)<\//));
    const termTxt = pick(/flight-card-terminal-item[^>]*>([\s\S]*?)<\/(?:div|li|span)>/);
    const badge = pick(/class="badge[^"]*"[^>]*>([\s\S]*?)<\//);
    const gate = pick(/ゲート[^<]*<\/[^>]+>\s*<[^>]+>([^<]+)</) || "";
    const term = ap === "ITM" ? (/南/.test(c) ? "2" : "1") : /T2|第2/.test(termTxt) ? "2" : "1";
    if (!st) continue;
    out.push(rec({ap, A, date: now.ymd, nums: [no, ...shares].map(flightNo), airline: flightNo(no).slice(0, 2), term, intl: isIntl,
      sched: st.hm, chg: cur && cur.hm, names: {ja: pick(/flight-card-port-name[^>]*>([\s\S]*?)<\//)}, ja: badge, gate, stamp: now.stamp}));
  }
  return out;
}

/* ---------------- 取ってくる（サーバー側） ---------------- */
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36";
const H = (extra = {}) => ({"User-Agent": UA, "Accept-Language": "ja,en;q=0.8", ...extra});
async function getJ(fetchFn, url, init = {}) {
  const r = await fetchFn(url, {...init, headers: H({"Accept": "application/json", ...(init.headers || {})})});
  if (!r.ok) throw new Error(`${new URL(url).hostname} HTTP ${r.status}`);
  return r.json();
}
async function getT(fetchFn, url) {
  const r = await fetchFn(url, {headers: H({"Accept": "text/html"})});
  if (!r.ok) throw new Error(`${new URL(url).hostname} HTTP ${r.status}`);
  return r.text();
}
export const FETCHERS = {
  async CTS(f, dir) {
    const b = "https://www.hokkaido-airports.com/api/v1/new-chitose/static/fis/";
    const [d, i] = await Promise.all([getJ(f, b + "domestic/today.json"), getJ(f, b + "international/today.json").catch(() => null)]);
    return parseCTS(d, i, dir);
  },
  async FUK(f, dir) { return parseFUK(await getJ(f, "https://www.fukuoka-airport.jp/api/flight_schedule/flight_schedule.json"), dir); },
  async OKA(f, dir) {
    const b = "https://www.naha-airport.co.jp/", t = Date.now();
    const [n, i] = await Promise.all([getJ(f, `${b}fis/fis_national.json?${t}`), getJ(f, `${b}fis/fis_internal.json?${t}`).catch(() => null)]);
    return parseOKA(n, i, dir);
  },
  async NRT(f, dir) {
    const now = jst(), days = [now.iso].concat(now.hour >= 18 ? [jst(1).iso] : []), items = [];
    for (const di of ["I", "D"]) for (const day of days) {
      for (let page = 0; page < 8; page++) {
        const u = `https://www.narita-airport.jp/api/bff/searchFlight/?locale=ja&domInter=${di}&flightDepArr=${dir === "arr" ? "A" : "D"}&date=${day}&time=00:00&page=${page}&size=100`;
        const j = await getJ(f, u);
        const list = ((j.flights || {}).data) || [];
        for (const x of list) if (day === now.iso || (x.scheduledTime || "99") < "06:00") items.push(x);
        if (!(j.flights || {}).hasNextPage) break;
      }
    }
    return parseNRT(items, dir);
  },
  async NGO(f, dir) { return parseNGO(await getJ(f, `https://www.centrair.jp/sys-assets/flight/search/flight_list_ja.json?_=${Date.now()}`), dir); },
  async MYJ(f, dir) { return parseMYJ(await getT(f, "https://www.matsuyama-airport.co.jp/flight/timetable.html"), dir); },
  async KIX(f, dir) {
    const q = t => `https://www.kansai-airport.or.jp/flight/search?direction=${dir === "arr" ? "ARR" : "DEP"}&date=today&duration=all&target=all&flight_type=${t}&keyword=`;
    const [i, d] = await Promise.all([getT(f, q("INT")), getT(f, q("DOM"))]);
    return parseKansaiCards(i, "KIX", dir, true).concat(parseKansaiCards(d, "KIX", dir, false));
  },
  async ITM(f, dir) {
    const u = `https://www.osaka-airport.co.jp/flight/search?direction=${dir === "arr" ? "ARR" : "DEP"}&date=today&duration=all&target=all&keyword=`;
    return parseKansaiCards(await getT(f, u), "ITM", dir, false);
  },
};
