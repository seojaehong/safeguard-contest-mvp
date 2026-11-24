"""KRAS 고위험 사례(selectHighRiskPopList) 갱신 수집 — 읽기 전용.
9345 창(블루레일 산업안전포털 로그인)의 인증을 빌린다. 로그인 안 돼 있으면 rc=3 으로 끝낸다(주기 실행에서 알림용).
사용: python kras_highrisk_refresh.py <OUT폴더>
산출: <OUT>/highrisk_YYMMDD.json, 직전 highrisk*.json 과 sif_no 기준 증감을 출력."""
import sys, json, os, glob, datetime
sys.stdout.reconfigure(encoding="utf-8")
OUT = sys.argv[1]
try:
    import kras_lib as k  # kras_lib 가 sys.argv[1] 을 OUT 으로 읽는다
except Exception as e:  # noqa: BLE001 — 창 없음·로그인 헤더 못 잡음
    print("로그인 창(9345) 인증을 못 잡음:", type(e).__name__, str(e)[:120])
    sys.exit(3)

rows = k.call("CRSBA01003/selectHighRiskPopList", {"jobCn": "", "dsstrIndctnFctrCn": "", "rsknsDcrsMsrsCn": ""})
if not rows:
    print("고위험 사례 조회 실패(로그인 만료 또는 응답 없음)")
    sys.exit(3)

kst = datetime.datetime.utcnow() + datetime.timedelta(hours=9)
path = os.path.join(OUT, "highrisk_%s.json" % kst.strftime("%y%m%d"))
prev = sorted(p for p in glob.glob(os.path.join(OUT, "highrisk*.json")) if os.path.abspath(p) != os.path.abspath(path))
json.dump(rows, open(path, "w", encoding="utf-8"), ensure_ascii=False)


def key(r):
    return str(r.get("sifNo") or r.get("sif_no") or json.dumps(r, ensure_ascii=False, sort_keys=True))


print("수집", len(rows), "→", path)
if prev:
    old = json.load(open(prev[-1], encoding="utf-8"))
    a, b = {key(r) for r in old}, {key(r) for r in rows}
    print("직전", os.path.basename(prev[-1]), len(old), "| 신규", len(b - a), "| 사라짐", len(a - b))
