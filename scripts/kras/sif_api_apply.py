"""SIF API 신규 사례 → 앱이 읽는 safety_reference_items(sif-case) 반영. 사람이 주간 알림을 보고 돌리는 단계.
대상 = sif_api_records 중 sif_item_id 가 비어 있는 것(우리 항목에 아직 없는 API 사례).
기본은 미리보기만. --apply 를 줘야 넣는다. 사라진 사례(last_seen 이 최신 회차가 아닌 것)는 목록만 보이고 지우지 않는다.
행 모양은 기존 파일판 SIF 행(sif-아카이브-*)과 같게 — category·title·body·payload.record 의 칸 이름을 맞춘다.
사용: python sif_api_apply.py <local|prod> [--apply]
운영 규칙(261101): 배치 100행 · 1.5초 · 직렬 · 1,000행마다 health."""
import sys, json, os
sys.stdout.reconfigure(encoding="utf-8")
TARGET = sys.argv[1]
APPLY = "--apply" in sys.argv
sys.argv = [sys.argv[0], TARGET, ".", "x"]
src = open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "kras_load.py"), encoding="utf-8").read()
exec(src.split("ind = L(\"industry.json\")")[0])

SOURCE_ID = "kosha-sif-archive-20260401"  # 같은 SIF 출처 행(018 에서 API 출처·라이선스를 metadata 에 함께 적었다)
DATASET = "https://www.data.go.kr/data/15161362/openapi.do"
LICENSE = "이용허락범위 제한 없음"


def q(sql):
    """select 결과를 dict 목록으로. 로컬 psql 은 json_agg 한 줄로 받는다."""
    if TARGET == "local":
        out = run("select coalesce(json_agg(t), '[]'::json) from (" + sql.strip().rstrip(";") + ") t;").strip()
        return json.loads(out or "[]")
    return run(sql)


latest = q("select id from sif_api_snapshots order by collected_at desc limit 1;")
if not latest:
    raise SystemExit("회차 없음")
snap = latest[0]["id"]
new = q(f"select * from sif_api_records where sif_item_id is null and last_seen = {lit(snap)} order by cate_se_cd, rec_key;")
gone = q(f"select rec_key, sif_item_id, cate_se_nm, left(disaster_overview, 60) ov, last_seen from sif_api_records where last_seen <> {lit(snap)};")
print("최신 회차", snap, "| 우리 항목에 없는 신규", len(new), "| 이번 회차에 안 보인 사례", len(gone))
for g in gone[:20]:
    print("  사라짐:", g["sif_item_id"], g["cate_se_nm"], g["ov"], "(마지막", g["last_seen"], ")")

items = []
for r in new:
    cat = "아카이브(건설업)" if r["cate_se_cd"] == "0" else "아카이브(전업종)"
    rec = {"고위험작업·상황": r["sif_lclsf_nm"] if r["cate_se_cd"] == "0" else (r["situation"] or r["sif_lclsf_nm"]),
           "column_4": r["sif_mclsf_nm"], "column_5": r["sif_sclsf_nm"], "기인물": r["orgt_nm"], "재해개요": r["disaster_overview"],
           "재해종류": r["disaster_type"], "재해유발요인": r["disaster_factor"], "위험성 감소대책(예시)": r["dcrs_cntrpln_cn"]}
    body = "\n".join("%s: %s" % (k, v) for k, v in rec.items() if v)
    items.append({
        "id": "sif-api-%s-%s" % ("건설업" if r["cate_se_cd"] == "0" else "전업종", r["rec_key"][:12]),
        "source_id": SOURCE_ID, "item_type": "sif-case", "category": cat,
        "title": " / ".join(x for x in (r["sif_lclsf_nm"], r["sif_mclsf_nm"]) if x) or (r["disaster_overview"] or "")[:40],
        "summary": body.replace("\n", " ")[:300], "body": body,
        "keywords": [x for x in (cat, r["disaster_type"]) if x], "risk_tags": [x for x in (r["disaster_type"],) if x],
        "payload": json.dumps({"sheet": cat, "record": rec, "api_rec_key": r["rec_key"], "api_snapshot": snap}, ensure_ascii=False),
        "license": LICENSE, "source_url": DATASET, "review_status": "published", "rec_key": r["rec_key"],
    })
for it in items[:10]:
    print("  신규:", it["id"], it["category"], it["title"], "|", it["summary"][:80])
if not APPLY:
    print("미리보기만 했다. 넣으려면 --apply")
    sys.exit(0)
if not items:
    print("넣을 것 없음")
    sys.exit(0)
if TARGET == "prod" and not healthy():
    raise SystemExit("시작 전 unhealthy")
cols = ["id", "source_id", "item_type", "category", "title", "summary", "body", "keywords", "risk_tags", "payload", "license", "source_url", "review_status"]
for i in range(0, len(items), 100):
    chunk = items[i:i + 100]
    vals = ",\n".join("(" + ",".join(lit(it[c]) + ("::jsonb" if c == "payload" else "") for c in cols) + ")" for it in chunk)
    run(f"insert into safety_reference_items ({','.join(cols)}) values\n{vals}\non conflict (id) do nothing;")
    keys = ",".join("(%s,%s)" % (lit(it["rec_key"]), lit(it["id"])) for it in chunk)
    run(f"update sif_api_records r set sif_item_id = v.id from (values {keys}) as v(k, id) where r.rec_key = v.k and r.sif_item_id is null;")
    if TARGET == "prod":
        time.sleep(1.5)
        if (i // 100) % 10 == 9 and not healthy():
            raise SystemExit("unhealthy — 중단")
print("넣음", len(items), "— KRAS 매핑(sif_kras_map)은 sif_match.py 로 따로 붙인다")
