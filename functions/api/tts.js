// 搭乗案内の放送の声（Microsoft Azure の音声合成）。ログインした本人だけが使う（_middleware.js で守られている）
//   GET /api/tts?lang=ja|en|zh|ko&text=...  → MP3
// Cloudflare の環境変数: AZURE_SPEECH_KEY（秘密）、AZURE_SPEECH_REGION（例 japaneast）
// 任意: TTS_VOICE_JA / TTS_VOICE_EN で声を変えられる
// 同じ文は 30 日間 Cloudflare のキャッシュから返す（無料枠の文字数を節約）
const VOICE = {ja: "ja-JP-NanamiNeural", en: "en-US-JennyNeural", zh: "zh-CN-XiaoxiaoNeural", ko: "ko-KR-SunHiNeural"};
const XML_LANG = {ja: "ja-JP", en: "en-US", zh: "zh-CN", ko: "ko-KR"};
const RATE = {ja: "-6%", en: "-8%", zh: "-6%", ko: "-6%"};   // 空港の放送のように少しゆっくり

const esc = s => s.replace(/[<>&'"]/g, c => ({"<": "&lt;", ">": "&gt;", "&": "&amp;", "'": "&apos;", '"': "&quot;"}[c]));

export async function onRequestGet(ctx) {
  const {env, request} = ctx, url = new URL(request.url);
  const lang = VOICE[url.searchParams.get("lang")] ? url.searchParams.get("lang") : "ja";
  const text = (url.searchParams.get("text") || "").slice(0, 400).trim();
  if (!text) return new Response("text がありません", {status: 400});
  if (!env.AZURE_SPEECH_KEY || !env.AZURE_SPEECH_REGION) return new Response("音声合成の鍵が未設定です", {status: 503});

  const voice = ({ja: env.TTS_VOICE_JA, en: env.TTS_VOICE_EN}[lang]) || VOICE[lang];
  const cache = caches.default, key = new Request(`https://cache.local/tts/${voice}/${encodeURIComponent(text)}`);
  const hit = await cache.match(key);
  if (hit) return hit;

  const ssml = `<speak version="1.0" xmlns="http://www.w3.org/2001/10/synthesis" xml:lang="${XML_LANG[lang]}">` +
    `<voice name="${esc(voice)}"><prosody rate="${RATE[lang]}">${esc(text)}</prosody></voice></speak>`;
  const res = await fetch(`https://${env.AZURE_SPEECH_REGION}.tts.speech.microsoft.com/cognitiveservices/v1`, {
    method: "POST",
    headers: {"Ocp-Apim-Subscription-Key": env.AZURE_SPEECH_KEY, "Content-Type": "application/ssml+xml",
      "X-Microsoft-OutputFormat": "audio-24khz-96kbitrate-mono-mp3", "User-Agent": "haneda-board"},
    body: ssml,
  });
  if (!res.ok) return new Response(`音声合成に失敗（HTTP ${res.status}）`, {status: 502});
  const out = new Response(await res.arrayBuffer(), {headers: {"Content-Type": "audio/mpeg", "Cache-Control": "private, max-age=2592000"}});
  ctx.waitUntil(cache.put(key, new Response(out.clone().body, {headers: {"Content-Type": "audio/mpeg", "Cache-Control": "max-age=2592000"}})));
  return out;
}
