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
        b = p.chromium.connect_over_cdp("http://127.0.0.1:9345")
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


# 1) 일반 업종: 업종 → 단위작업(P) → 공정(T) → 표준 유해위험요인
ind = call("CRSBA01002/selectIndustryPopList", {"searchNm": ""}) or []
save("industry.json", ind)
sclsf = sorted({r["iaTpbizSclsfCd"] for r in ind})
if SAMPLE:
    sclsf = [c for c in sclsf if c.startswith("2")][:3]
procs = {"by_sclsf": {}, "by_dtl": {}}
for c in sclsf:
    procs["by_sclsf"][c] = call("CRSBA01002/selectPostIaTpbiz", {"iaTpbizSclsfCd": c}) or []
dtls = sorted({r["iaTpbizSclsfDtlCd"] for r in ind if r["iaTpbizSclsfCd"] in sclsf and r.get("iaTpbizSclsfDtlCd")})
for d in dtls:
    procs["by_dtl"][d] = call("CRSBA01002/selectPostIaTpbiz", {"iaTpbizSclsfDtlCd": d}) or []
save("industry_procs.json", procs)
jobs = set()
for grp in procs.values():
    for v in grp.values():
        for r in v:
            if r.get("iaTpbizJobProcsCd"):
                jobs.add(r["iaTpbizJobProcsCd"])
print("industry", len(ind), "sclsf", len(sclsf), "jobs", len(jobs), flush=True)

# 2) 건설: 공종 → 단위작업 → 세부작업
con = {"sclsf": call("CRSBA01013/selectSclsf", {}) or [], "dtl": {}, "jobs": {}}
for r in con["sclsf"][: (2 if SAMPLE else None)]:
    d = call("CRSBA01013/selectSclsfDtl", {"iaTpbizSclsfCd": r["iaTpbizSclsfCd"]}) or []
    con["dtl"][r["iaTpbizSclsfCd"]] = d
    for x in d[: (2 if SAMPLE else None)]:
        jp = call("CRSBA01013/selectJobProcs", {"iaTpbizSclsfDtlCd": x["iaTpbizSclsfDtlCd"]}) or []
        con["jobs"][x["iaTpbizSclsfDtlCd"]] = jp
        for y in jp:
            jobs.add(y["iaTpbizJobProcsCd"])
save("construction_tree.json", con)
print("construction sclsf", len(con["sclsf"]), "jobs total", len(jobs), flush=True)

# 3) 공정(T)별 표준 유해위험요인(법령 근거 포함)
std = {}
for i, t in enumerate(sorted(jobs)):
    std[t] = call("CRSBA01003/selectStandardPopList", {"iaTpbizJobProcsCd": t})
    if i % 200 == 0:
        print("std", i, len(jobs), flush=True)
        save("std_factor.json", std)
save("std_factor.json", std)

# 4) 기인물 분류
save("orca_combo.json", call("CRSBA01003/selectComboList", {"searchNm": ""}))
print("done calls", calls["n"], "fail", calls["fail"], "std rows", sum(len(v or []) for v in std.values()))
