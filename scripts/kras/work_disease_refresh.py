"""업무상 질병사례 게시판 전량 수집 — 공공데이터포털 OpenAPI 15163160(이용허락범위 제한 없음).
엔드포인트 /B552468/workDisease/getworkDisease, callApiId=1180. 키 값은 출력하지 않는다.
사용: python work_disease_refresh.py <env파일> <OUT폴더>
산출: <OUT>/work_disease_YYMMDD.json"""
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
URL = "https://apis.data.go.kr/B552468/workDisease/getworkDisease"
FIELDS = ["boardno", "business", "keyword", "wrtDt", "contents", "atcflcnt"]


def items_of(obj):
    if isinstance(obj, dict):
        if "boardno" in obj:
            return [obj]
        for k, v in obj.items():
            if k == "item":
                return v if isinstance(v, list) else [v]
            r = items_of(v)
            if r is not None:
                return r
    if isinstance(obj, list):
        for x in obj:
            r = items_of(x)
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


def fetch(page, n=100):
    q = {"serviceKey": KEY, "callApiId": "1180", "pageNo": page, "numOfRows": n, "type": "json"}
    for attempt in range(4):
        try:
            r = urllib.request.urlopen(urllib.request.Request(URL + "?" + urllib.parse.urlencode(q), headers={"User-Agent": "safeclaw-disease"}), timeout=60)
            raw = r.read().decode("utf-8", "replace")
            try:
                j = json.loads(raw)
            except ValueError:
                raise SystemExit("JSON 아님: " + raw[:200])
            return items_of(j) or [], total_of(j)
        except SystemExit:
            raise
        except urllib.error.HTTPError as e:
            body = e.read().decode("utf-8", "replace")[:200]
            if e.code in (401, 403):  # 활용신청 안 된 키 — 재시도해도 같다
                raise SystemExit("HTTP %d — 이 API 활용신청이 안 된 키일 수 있음: %s" % (e.code, body))
            print("  재시도", page, "HTTP", e.code, body[:80])
            time.sleep(3 * (attempt + 1))
        except Exception as e:  # noqa: BLE001
            print("  재시도", page, type(e).__name__)
            time.sleep(3 * (attempt + 1))
    raise SystemExit("API 응답 실패: page=%s" % page)


got, page, total = {}, 1, None
while True:
    rows, t = fetch(page)
    total = t if t is not None else total
    for r in rows:
        rec = {f: r.get(f) for f in FIELDS}
        got.setdefault(str(rec["boardno"]) + "|" + str(rec["business"]), rec)
    print("page", page, "받음", len(rows), "누계", len(got), "총", total)
    if not rows or (total is not None and len(got) >= total) or page > 500:
        break
    page += 1
    time.sleep(0.3)

kst = datetime.datetime.now(datetime.timezone.utc).replace(tzinfo=None) + datetime.timedelta(hours=9)
path = os.path.join(OUT, "work_disease_%s.json" % kst.strftime("%y%m%d"))
json.dump({"source": URL, "dataset": "https://www.data.go.kr/data/15163160/openapi.do", "license": "이용허락범위 제한 없음",
           "collected_at": kst.isoformat(timespec="seconds") + "+09:00", "total": total, "rows": list(got.values())},
          open(path, "w", encoding="utf-8"), ensure_ascii=False)
print("저장", path, len(got), "/", total)
