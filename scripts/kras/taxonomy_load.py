"""2단계 가공 분류표 → 019 safeclaw_hazard_taxonomy 적재. 채택 행만 넣는다(기각은 산출 폴더에만).
입력 = 행 배열 JSON. 행 칸: id, sector, kras_sclsf_cd, proc, task, hazard, risk_class, measures, legal_basis, sources, verify,
      (서비스업) adopted, ext_source_verified / (건설) status, gap_key, target, sif_refs, note.
status 판정: 행에 status 가 있으면 그대로, 없으면 adopted 거짓 → 제외, ext_source_verified 거짓 → 확인대기, 그 밖 → 채택.
사용: python taxonomy_load.py <local|prod> <batch> <rows.json>
운영 규칙(261101): 배치 100행 · 1.5초 · 직렬 · 1,000행마다 health. on conflict 는 갱신(같은 id 재적재 = 최신 판으로)."""
import sys, json, os
sys.stdout.reconfigure(encoding="utf-8")
TARGET, BATCH, F = sys.argv[1], sys.argv[2], sys.argv[3]
sys.argv = [sys.argv[0], TARGET, ".", "x"]
src = open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "kras_load.py"), encoding="utf-8").read()
exec(src.split("ind = L(\"industry.json\")")[0])


def none_if(v):
    return None if v in (None, "None", "") else v


rows, skipped = [], 0
for r in json.load(open(F, encoding="utf-8")):
    st = r.get("status")
    if st not in ("채택", "확인대기"):
        if st is not None or r.get("adopted") is False:
            skipped += 1
            continue
        st = "확인대기" if r.get("ext_source_verified") is False else "채택"
    tgt = r.get("target") or {}
    rows.append({
        "id": r["id"], "batch": BATCH, "gap_key": r.get("gap_key") or tgt.get("kind") or ("서비스 공백" if BATCH == "phase2_service" else None),
        "target": json.dumps(tgt, ensure_ascii=False), "sector": r.get("sector"), "kras_sclsf_cd": none_if(r.get("kras_sclsf_cd")),
        "kras_proc_cd": tgt.get("proc_cd"), "proc": r.get("proc"), "task": r.get("task"), "hazard": r["hazard"], "risk_class": r.get("risk_class"),
        "measures": [str(x) for x in r.get("measures") or []], "legal_basis": [str(x) for x in r.get("legal_basis") or []],
        "sources": [str(x) for x in r.get("sources") or []], "sif_refs": [str(x) for x in r.get("sif_refs") or []],
        "verify": json.dumps(r.get("verify") or {}, ensure_ascii=False), "status": st,
        "note": "; ".join(x for x in [r.get("note"), ("KRAS 매핑: " + ", ".join(map(str, r["kras_map"]))) if r.get("kras_map") else None] if x) or None,
    })
print("적재 대상", len(rows), "| 제외(기각)", skipped, "| 확인대기", sum(1 for x in rows if x["status"] == "확인대기"))
if TARGET == "prod" and not healthy():
    raise SystemExit("시작 전 unhealthy")
cols = ["id", "batch", "gap_key", "target", "sector", "kras_sclsf_cd", "kras_proc_cd", "proc", "task", "hazard", "risk_class",
        "measures", "legal_basis", "sources", "sif_refs", "verify", "status", "note"]
upd = ", ".join("%s=excluded.%s" % (c, c) for c in cols if c != "id")
for i in range(0, len(rows), 100):
    chunk = rows[i:i + 100]
    vals = ",\n".join("(" + ",".join(lit(x[c]) + ("::jsonb" if c in ("target", "verify") else "") for c in cols) + ")" for x in chunk)
    run(f"insert into safeclaw_hazard_taxonomy ({','.join(cols)}) values\n{vals}\non conflict (id) do update set {upd};")
    if TARGET == "prod":
        time.sleep(1.5)
        if (i // 100) % 10 == 9 and not healthy():
            raise SystemExit("unhealthy — 중단")
print("적재", BATCH, len(rows))
