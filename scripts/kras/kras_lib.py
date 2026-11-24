"""KRAS 공개 분류표(업종·공정·작업·표준 유해위험요인·기인물) 읽기 전용 수집.
- 9345 창(블루레일 로그인)의 인증 헤더를 빌려 조회(select*) API 만 부른다. 저장·등록 호출 없음.
- 요청 간 0.3초 쉼, 단일 스레드. 결과는 로컬 OUT 폴더 json 에만 저장.
사용: python kras_extract.py <OUT> [sample]
"""
import sys, json, os, time
sys.stdout.reconfigure(encoding="utf-8")
import requests
from playwright.sync_api import sync_playwright

OUT = sys.argv[1]
SAMPLE = len(sys.argv) > 2 and sys.argv[2] == "sample"
os.makedirs(OUT, exist_ok=True)
BASE = "https://portal.kosha.or.kr"


def auth():
    cap = {}
    with sync_playwright() as p:
        ws = requests.get("http://127.0.0.1:9345/json/version", timeout=10).json()["webSocketDebuggerUrl"]
        b = p.chromium.connect_over_cdp(ws, timeout=60000)  # http 주소로 붙으면 「websocket url 받기」에서 멈추는 일이 있었다(261124)
        ctx = b.contexts[0]
        for _ in range(3):
            pg = ctx.new_page()
            pg.on("request", lambda r: cap.setdefault("hdr", r.all_headers()) if "/api/portal24/bizC/" in r.url else None)
            pg.goto(BASE + "/kras/implement/see", wait_until="networkidle", timeout=45000)
            pg.close()
            if "hdr" in cap:
                break
        cookies = ctx.cookies(BASE)
    s = requests.Session()
    for c in cookies:
        s.cookies.set(c["name"], c["value"], domain=c["domain"], path=c["path"])
    h = {k: v for k, v in cap["hdr"].items() if not k.startswith(":") and k.lower() not in ("cookie", "content-length", "accept-encoding", "host")}
    return s, h


S, H = auth()
calls = {"n": 0, "fail": 0}


def call(path, body):
    global S, H
    for attempt in range(3):
        time.sleep(0.3)
        calls["n"] += 1
        try:
            r = S.post(BASE + "/api/portal24/bizC/" + path, json=body, headers=H, timeout=30)
            if r.status_code == 401:
                S, H = auth()
                continue
            j = r.json()
            if j.get("result") == "success":
                pl = j.get("payload")
                return pl.get("dataList", pl) if isinstance(pl, dict) else pl
        except Exception:
            pass
        time.sleep(2)
    calls["fail"] += 1
    return None


def save(name, obj):
    with open(os.path.join(OUT, name), "w", encoding="utf-8") as f:
        json.dump(obj, f, ensure_ascii=False, indent=0)


