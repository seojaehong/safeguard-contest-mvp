"""SIF 아카이브 전량 재수집 — 공공데이터포털 OpenAPI 15161362(이용허락범위 제한 없음).
엔드포인트 /B552468/sifArchive/view 는 검색어(disasterOverview)가 필수라, 여러 검색어 결과의 합집합으로 전량을 모은다.
검색어를 더해도 늘지 않으면 끝. 키 값은 출력하지 않는다.
사용: python sif_api_refresh.py <env파일> <OUT폴더>
산출: <OUT>/sif_api_YYMMDD.json (cateSeCd 0=건설업, 1=전업종)"""
import sys, json, os, time, datetime, urllib.request, urllib.parse
sys.stdout.reconfigure(encoding="utf-8")
ENV, OUT = sys.argv[1], sys.argv[2]
env = {}
for l in open(ENV, encoding="utf-8"):
    if "=" in l and not l.lstrip().startswith("#"):
        k, v = l.split("=", 1)
        env[k.strip()] = v.strip().strip("'\"")
KEY = next((env[n] for n in ("DATA_GO_KR_SERVICE_KEY", "KOSHA_SERVICE_KEY", "PUBLIC_DATA_API_KEY") if env.get(n)), None)
if not KEY:
    sys.exit("env 에 data.go.kr 키가 없음")
KEY = urllib.parse.unquote(KEY)
URL = "https://apis.data.go.kr/B552468/sifArchive/view"
WORDS = ["년", "중", "재해자", "사망", "작업", "에서", "하여", "부상", "떨어", "끼", "깔", "맞", "넘어", "부딪", "감전", "화재", "폭발", "질식", "중독", "붕괴",
         "근로자", "OO", "○○", "사업장", "현장", "월", "일", "을", "를", "이", "가", "의", "은", "는", "에", "로", "고", "다", "있", "한"]
FIELDS = ["cateSeNm", "sifLclsfNm", "sifMclsfNm", "sifSclsfNm", "disasterType", "disasterOverview", "orgtNm", "situation", "disasterFactor", "dcrsCntrplnCn"]


def items_of(obj):
    if isinstance(obj, list):
        if obj and isinstance(obj[0], dict) and "disasterOverview" in obj[0]:
            return obj
        for x in obj:
            r = items_of(x)
            if r is not None:
                return r
    elif isinstance(obj, dict):
        if "disasterOverview" in obj:
            return [obj]
        for v in obj.values():
            r = items_of(v)
            if r is not None:
                return r
    return None


def total_of(obj):
    if isinstance(obj, dict):
        for k, v in obj.items():
            if k == "totalCount":
                return int(v)
            t = total_of(v)
            if t is not None:
                return t
    return None


def fetch(cate, word, page, n=1000):
    q = {"serviceKey": KEY, "callApiId": "1170", "cateSeCd": cate, "disasterOverview": word, "pageNo": page, "numOfRows": n, "type": "json"}
    for attempt in range(4):
        try:
            r = urllib.request.urlopen(urllib.request.Request(URL + "?" + urllib.parse.urlencode(q), headers={"User-Agent": "safeclaw-sif"}), timeout=60)
            j = json.loads(r.read().decode("utf-8", "replace"))
            return items_of(j) or [], total_of(j)
        except Exception as e:  # noqa: BLE001
            print("  재시도", cate, word, page, type(e).__name__)
            time.sleep(3 * (attempt + 1))
    raise SystemExit("API 응답 실패: cate=%s word=%s page=%s" % (cate, word, page))


def norm(s):
    return "".join((s or "").split())


got = {}
for cate in ("0", "1"):
    stale = 0
    for w in WORDS:
        before = len(got)
        page, seen = 1, 0
        while True:
            rows, total = fetch(cate, w, page)
            for r in rows:
                rec = {f: r.get(f) for f in FIELDS}
                rec["cateSeCd"] = cate
                got.setdefault((cate,) + tuple(norm(rec[f]) for f in FIELDS), rec)  # 개요가 같고 유발요인·대책이 다른 별개 사례가 있다(건설업 02320·02321)
            seen += len(rows)
            if not rows or total is None or seen >= total:
                break
            page += 1
            time.sleep(0.3)
        added = len(got) - before
        print("cate", cate, "검색어", w, "검색결과", total, "새로", added, "누계", sum(1 for k in got if k[0] == cate))
        stale = stale + 1 if added == 0 else 0
        if stale >= 6:
            break
        time.sleep(0.3)

kst = datetime.datetime.now(datetime.timezone.utc).replace(tzinfo=None) + datetime.timedelta(hours=9)
rows = list(got.values())
path = os.path.join(OUT, "sif_api_%s.json" % kst.strftime("%y%m%d"))
json.dump({"source": URL, "dataset": "https://www.data.go.kr/data/15161362/openapi.do", "license": "이용허락범위 제한 없음",
           "collected_at": kst.isoformat(timespec="seconds") + "+09:00", "rows": rows}, open(path, "w", encoding="utf-8"), ensure_ascii=False)
print("저장", path, "건설업", sum(1 for r in rows if r["cateSeCd"] == "0"), "전업종", sum(1 for r in rows if r["cateSeCd"] == "1"))
