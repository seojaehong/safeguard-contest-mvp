"""SIF API 수집본(sif_api_YYMMDD.json) → 018 표(sif_api_snapshots·sif_api_records) 동기화. 기존 표는 건드리지 않는다.
- 레코드 키 = 전 칸 정규화 md5. 처음 보는 키만 넣고, 이미 있는 키는 last_seen 만 이번 회차로 올린다.
- 이번 회차에 안 보인 키 = 사라짐(지우지 않고 last_seen 으로 남긴다).
- match.json(sif_api_compare.py 산출)을 주면 우리 safety_reference_items.id 짝을 함께 적는다(첫 적재용).
사용: python sif_api_sync.py <local|prod> <sif_api.json> [match.json]
운영 규칙(261101): 배치 100행 · 1.5초 · 직렬 · 1,000행마다 health."""
import sys, json, os, hashlib
sys.stdout.reconfigure(encoding="utf-8")
TARGET, AJ = sys.argv[1], sys.argv[2]
MJ = sys.argv[3] if len(sys.argv) > 3 else None
sys.argv = [sys.argv[0], TARGET, os.path.dirname(os.path.abspath(AJ)), "x"]
src = open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "kras_load.py"), encoding="utf-8").read()
exec(src.split("ind = L(\"industry.json\")")[0])  # api·run·healthy·lit·load 만 가져온다

FIELDS = ["cateSeNm", "sifLclsfNm", "sifMclsfNm", "sifSclsfNm", "disasterType", "disasterOverview", "orgtNm", "situation", "disasterFactor", "dcrsCntrplnCn"]
COLS = {"cateSeNm": "cate_se_nm", "sifLclsfNm": "sif_lclsf_nm", "sifMclsfNm": "sif_mclsf_nm", "sifSclsfNm": "sif_sclsf_nm", "disasterType": "disaster_type",
        "disasterOverview": "disaster_overview", "orgtNm": "orgt_nm", "situation": "situation", "disasterFactor": "disaster_factor", "dcrsCntrplnCn": "dcrs_cntrpln_cn"}


def clean(v):
    return None if v in (None, "None", "") else v


def key(r):
    s = "\x1f".join([r["cateSeCd"]] + ["".join(str(clean(r.get(f)) or "").split()) for f in FIELDS])
    return hashlib.md5(s.encode("utf-8")).hexdigest()


def rows_of(res):
    if isinstance(res, list):
        return res
    return [{"v": l} for l in res.splitlines() if l.strip()]


doc = json.load(open(AJ, encoding="utf-8"))
api_rows = doc["rows"]
SNAPID = "sif-api-" + os.path.basename(AJ).split("_")[-1].split(".")[0]
pair = {}
if MJ:
    for m in json.load(open(MJ, encoding="utf-8"))["match"]:
        pair[m["api_idx"]] = m["sif_item_id"]

if TARGET == "prod" and not healthy():
    raise SystemExit("시작 전 unhealthy")
run(f"""insert into sif_api_snapshots (id, source_url, dataset_url, license, collected_at) values
({lit(SNAPID)}, {lit(doc['source'])}, {lit(doc['dataset'])}, {lit(doc['license'])}, {lit(doc['collected_at'])}) on conflict (id) do nothing;""")
res = run("select rec_key from sif_api_records;")
have = {(r.get("rec_key") or r.get("v")) for r in rows_of(res)}

new, seen = [], []
for i, r in enumerate(api_rows):
    k = key(r)
    if k in have:
        seen.append(k)
        continue
    rec = {"rec_key": k, "cate_se_cd": r["cateSeCd"], "sif_item_id": pair.get(i), "first_seen": SNAPID, "last_seen": SNAPID}
    for f, c in COLS.items():
        rec[c] = clean(r.get(f))
    new.append(rec)
    have.add(k)
cols = ["rec_key", "cate_se_cd"] + list(COLS.values()) + ["sif_item_id", "first_seen", "last_seen"]
if new:
    load("sif_api_records", cols, new)
for i in range(0, len(seen), 100):
    run(f"update sif_api_records set last_seen={lit(SNAPID)} where rec_key in ({','.join(lit(k) for k in seen[i:i + 100])});")
    if TARGET == "prod":
        time.sleep(1.5)
        if (i // 100) % 10 == 9 and not healthy():
            raise SystemExit("unhealthy — last_seen 갱신 중단")
gone = rows_of(run(f"select count(*) as n from sif_api_records where last_seen <> {lit(SNAPID)};"))
gone_n = int(gone[0].get("n", gone[0].get("v", 0)))
unpaired = rows_of(run("select count(*) as n from sif_api_records where sif_item_id is null;"))
unpaired_n = int(unpaired[0].get("n", unpaired[0].get("v", 0)))
counts = {"건설업": sum(1 for r in api_rows if r["cateSeCd"] == "0"), "전업종": sum(1 for r in api_rows if r["cateSeCd"] == "1"),
          "신규": len(new), "유지": len(seen), "사라짐": gone_n, "우리항목_미연결": unpaired_n}
run(f"update sif_api_snapshots set counts={lit(json.dumps(counts, ensure_ascii=False))}::jsonb where id={lit(SNAPID)};")
print("회차", SNAPID, counts)
