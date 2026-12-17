// 読み方の確認: 声にした音を、音声認識で文字に戻して返す（本人だけ。_middleware.js で守られている）
//   GET /api/ttscheck?text=...&v=hd  → {heard: "認識した文"}
// 放送の文が、地名・会社名・数字を正しく読んでいるかを、まとめて機械で確かめるためのもの
import {pickVoice, synth} from "./tts.js";
export async function onRequestGet(ctx) {
  const {env, request} = ctx, url = new URL(request.url);
  const text = (url.searchParams.get("text") || "").slice(0, 400).trim();
  if (!text) return new Response("text がありません", {status: 400});
  if (!env.AZURE_SPEECH_KEY || !env.AZURE_SPEECH_REGION) return new Response("音声合成の鍵が未設定です", {status: 503});
  const {pre, voice} = pickVoice(env, "ja", url.searchParams.get("v"));
  const a = await synth(env, "ja", pre, voice, text, "riff-16khz-16bit-mono-pcm");
  if (!a.ok) return Response.json({error: "tts " + a.status}, {status: 502});
  const s = await fetch(`https://${env.AZURE_SPEECH_REGION}.stt.speech.microsoft.com/speech/recognition/conversation/cognitiveservices/v1?language=ja-JP&format=detailed`, {
    method: "POST",
    headers: {"Ocp-Apim-Subscription-Key": env.AZURE_SPEECH_KEY, "Content-Type": "audio/wav; codecs=audio/pcm; samplerate=16000"},
    body: await a.arrayBuffer(),
  });
  if (!s.ok) return Response.json({error: "stt " + s.status}, {status: 502});
  const j = await s.json();
  const best = (j.NBest || [])[0] || {};
  return Response.json({heard: best.Display || j.DisplayText || "", lexical: best.Lexical || ""}, {headers: {"Cache-Control": "no-store"}});
}