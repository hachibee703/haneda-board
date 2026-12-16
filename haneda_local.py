"""羽田空港 フライト案内ボード用・このPC専用の中継プログラム

羽田空港旅客ターミナル公式サイト（tokyo-haneda.com）のフライト検索と同じデータを取り、
このPCの案内板（ブラウザ）にだけ渡します。私的使用のためのもので、外部には公開しません。

  起動:  python haneda_local.py        （止めるときは Ctrl+C）
  確認:  http://127.0.0.1:8765/health

・受け付けるのはこのPC（127.0.0.1）からの接続だけです。
・公式サイトへの問い合わせは 1 種類につき 60 秒に 1 回まで（キャッシュ）。
・データの著作権は日本空港ビルデング株式会社・東京国際空港ターミナル株式会社にあります。
  取得したデータを保存・再配布しないでください。
"""
import json
import threading
import time
import urllib.request
from datetime import datetime, timedelta, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlparse

HOST, PORT = "127.0.0.1", 8765
ALLOWED_ORIGINS = {"https://hachibee703.github.io", "http://127.0.0.1:8000", "http://localhost:8000"}
BASE = "https://tokyo-haneda.com"
SEARCH = BASE + "/app/api/v2/flight/search"
CACHE_SEC = 60
JST = timezone(timedelta(hours=9))
UA = {"Content-Type": "application/json", "Accept": "application/json",
      "User-Agent": "Mozilla/5.0 (personal flight board; local use)",
      "Referer": BASE + "/flight/dms_search.html"}

_cache, _lock = {}, threading.Lock()


def _http(url, body=None):
    data = json.dumps(body).encode() if body is not None else None
    req = urllib.request.Request(url, data=data, method="POST" if data else "GET", headers=UA)
    with urllib.request.urlopen(req, timeout=15) as r:
        return json.load(r)


def cached(key, ttl, fn):
    with _lock:
        hit = _cache.get(key)
        if hit and time.time() - hit[0] < ttl:
            return hit[1]
    val = fn()
    with _lock:
        _cache[key] = (time.time(), val)
    return val


def city_codes():
    """公式サイトの都市一覧から「表示名 → 空港コード」を作る（1日1回）"""
    def load():
        m = {}
        for kind in ("dms", "int"):
            j = _http(f"{BASE}/site_resource/flight/data/{kind}/city_list_search.json")
            for lang in j.values():
                for grp in lang.get("items", []):
                    for c in grp.get("children", []):
                        if c.get("text") and c.get("airportCode"):
                            m[c["text"]] = c["airportCode"]
        return m
    return cached("cities", 86400, load)


def search(flight_type, direction, day):
    body = {"flightType": flight_type, "arrivalType": direction, "searchDt": day,
            "airportCodes": [], "airlineCodes": [], "flightNumber": "", "status": [0]}
    return cached(("s", flight_type, direction, day), CACHE_SEC,
                  lambda: _http(SEARCH, body).get("flightlists") or [])


CATEGORY = {"departed": "Departed", "arrived": "Arrived", "canceled": "Cancelled", "cancelled": "Cancelled",
            "delayed": "Delayed"}
TEXT = {"搭乗手続き中": "CheckIn", "手続中": "CheckIn", "手続終了": "CheckInClose", "搭乗手続き終了": "CheckInClose",
        "搭乗中": "NowBoarding", "搭乗終了": "BoardingComplete", "最終案内": "FinalCall", "出発済み": "Departed",
        "到着済み": "Arrived", "到着": "Arrived", "出発": "Departed", "着陸": "Landed", "欠航": "Cancelled", "遅延": "Delayed", "時刻変更": "NewTime", "着陸済み": "Landed",
        "手荷物引渡中": "BaggageAvailable", "航行中": "InAir", "出発予定": "EstimatedDeparture",
        "到着予定": "EstimatedArrival", "天候調査中": "WeatherCheck", "機材繰り": "Adjusting", "時刻未定": "Indefinite"}


def to_odpt(f, arr, cities, today):
    """公式サイトの1便を、案内板が読む ODPT 形式に直す"""
    nums = [a["flightNumber"] for a in f.get("airlines", []) if a.get("flightNumber")]
    st = f.get("status") or {}
    code = CATEGORY.get(st.get("category") or "") or TEXT.get((st.get("text") or "").strip(), "")
    d = f.get("date") or {}
    hm = lambda v: v if isinstance(v, str) and len(v) == 5 and v[2] == ":" else ""   # "-" などは時刻なし
    on, chg = hm(f.get("on_time")), hm(f.get("change_time"))
    next_day = (d.get("change_date") or "").replace("/", "") > (d.get("key") or "")
    S = "Arrival" if arr else "Departure"
    rec = {
        "@type": f"odpt:FlightInformation{S}",
        "owl:sameAs": f"HND-WEB.{S}.{d.get('key', '')}.{nums[0] if nums else on}",
        "dc:date": datetime.now(JST).isoformat(timespec="seconds"),
        "odpt:operator": "odpt.Operator:HND-WEB",
        "odpt:airline": "odpt.Operator:" + ((f.get("airlines") or [{}])[0].get("airline") or ""),
        "odpt:flightNumber": nums,
        f"odpt:{'arrival' if arr else 'departure'}AirportTerminal":
            "odpt.AirportTerminal:HND.Terminal" + (f.get("terminal", {}).get("terminal", "") or "").lstrip("T"),
        f"odpt:scheduled{S}Time": on,
    }
    place = cities.get(f.get("area_name") or "")
    rec["odpt:originAirport" if arr else "odpt:destinationAirport"] = "odpt.Airport:" + (place or f.get("area_name") or "")
    via = cities.get(f.get("via_area_name") or "")
    if via:
        rec["odpt:viaAirport"] = ["odpt.Airport:" + via]
    if next_day and code not in ("Departed", "Arrived", "Cancelled"):
        code = "PostponedTomorrow"            # 翌日に変更。変更後の時刻も「変更」欄に出す（案内板側で翌日として扱う）
        if chg:
            rec[f"odpt:estimated{S}Time"] = chg
    elif chg and chg != on:
        key = "actual" if code in ("Departed", "Arrived") else "estimated"
        rec[f"odpt:{key}{S}Time"] = chg
    elif code in ("Departed", "Arrived"):
        rec[f"odpt:actual{S}Time"] = on
    if code:
        rec["odpt:flightStatus"] = "odpt.FlightStatus:" + code
    info = []
    if st.get("text") and not code:
        info.append(st["text"])
    if st.get("reason"):
        info.append(st["reason"])
    if code == "PostponedTomorrow" and chg:   # 例: 23:30 発が翌日 07:00 発に変更
        rec["odpt:flightInformationText"] = {"ja": f"翌日 {chg} に変更", "en": f"Rescheduled to {chg} tomorrow",
                                             "ko": f"다음날 {chg}(으)로 변경", "zh": f"改为次日 {chg}"}
        return _gates(rec, f, arr)
    if info:
        rec["odpt:flightInformationText"] = {"ja": " ".join(info)}
    return _gates(rec, f, arr)


def _gates(rec, f, arr):
    gates = [i.get("name") for o in f.get("options", []) if o.get("type") in ("gate", "gateDep", "exitGate")
             for i in o.get("items", []) if i.get("name")]
    if gates:
        rec[f"odpt:{'arrival' if arr else 'departure'}Gate"] = ",".join(gates)
    return rec


def flights(direction):
    arr = direction == "arr"
    now = datetime.now(JST)
    today = now.strftime("%Y%m%d")
    days = [today]
    if now.hour >= 18:                       # 夕方からは翌日 0〜6 時の便（深夜便）も
        days.append((now + timedelta(days=1)).strftime("%Y%m%d"))
    cities = city_codes()
    out = []
    for ft in (1, 2):                       # 1=国内線 2=国際線
        for day in days:
            for f in search(ft, 2 if arr else 1, day):
                if day != today and (f.get("on_time") or "99") >= "06:00":
                    continue
                out.append(to_odpt(f, arr, cities, today))
    return out


class Handler(BaseHTTPRequestHandler):
    def _cors(self):
        origin = self.headers.get("Origin")
        if origin in ALLOWED_ORIGINS:
            self.send_header("Access-Control-Allow-Origin", origin)
            self.send_header("Vary", "Origin")
            self.send_header("Access-Control-Allow-Private-Network", "true")

    def _json(self, code, obj):
        body = json.dumps(obj, ensure_ascii=False).encode()
        self.send_response(code)
        self._cors()
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_OPTIONS(self):
        self.send_response(204)
        self._cors()
        self.send_header("Access-Control-Allow-Methods", "GET")
        self.send_header("Access-Control-Allow-Headers", "*")
        self.end_headers()

    def do_GET(self):
        u = urlparse(self.path)
        if u.path == "/health":
            return self._json(200, {"ok": True, "source": "tokyo-haneda.com"})
        if u.path == "/flights":
            d = (parse_qs(u.query).get("dir") or ["dep"])[0]
            try:
                return self._json(200, {"fetchedAt": datetime.now(JST).isoformat(timespec="seconds"),
                                        "list": flights("arr" if d == "arr" else "dep")})
            except Exception as e:                      # 公式サイト側の失敗は案内板に伝えて、ODPT に切り替えさせる
                return self._json(502, {"error": f"{type(e).__name__}: {e}"})
        self._json(404, {"error": "not found"})

    def log_message(self, fmt, *args):
        print(datetime.now(JST).strftime("%H:%M:%S"), self.address_string(), fmt % args)


if __name__ == "__main__":
    print(f"羽田の中継プログラムを起動しました: http://{HOST}:{PORT}/health （止めるときは Ctrl+C）")
    ThreadingHTTPServer((HOST, PORT), Handler).serve_forever()
