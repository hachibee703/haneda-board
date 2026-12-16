// ODPT の中継。トークンはサーバー側（環境変数 ODPT_KEY1 / ODPT_KEY2）にだけ置き、端末には渡さない
// 例: /api/odpt/key1/odpt:FlightInformationDeparture?odpt:operator=odpt.Operator:JAL
const HOSTS = {key1: ["https://api.odpt.org/api/v4/", "ODPT_KEY1"], key2: ["https://api-challenge.odpt.org/api/v4/", "ODPT_KEY2"]};
const TYPES = new Set(["odpt:FlightInformationArrival", "odpt:FlightInformationDeparture", "odpt:FlightSchedule"]);

export async function onRequestGet({request, env, params}) {
  const [which, type] = params.path || [];
  const h = HOSTS[which];
  if (!h || !TYPES.has(type)) return json({error: "bad request"}, 400);
  const keyValue = env[h[1]];
  if (!keyValue) return json({error: "token not set"}, 404);
  const ops = new URL(request.url).searchParams.get("odpt:operator") || "";
  if (!/^[A-Za-z0-9.:,\-]+$/.test(ops)) return json({error: "bad operator"}, 400);
  const url = `${h[0]}${type}?odpt:operator=${ops}&acl:consumerKey=${encodeURIComponent(keyValue)}`;
  const res = await fetch(url, {cf: {cacheTtl: type === "odpt:FlightSchedule" ? 3600 : 30, cacheEverything: true}});
  return new Response(res.body, {status: res.status, headers: {"Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store"}});
}
const json = (o, s) => new Response(JSON.stringify(o), {status: s, headers: {"Content-Type": "application/json"}});
