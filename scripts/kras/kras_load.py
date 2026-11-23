"""KRAS 수집본 + SIF 매핑을 016 표에 적재. 같은 SQL 을 로컬(docker psql) 또는 운영(Management API)으로 보낸다.
사용: python kras_load.py <local|prod> <classification 폴더> <sif_map.json>
운영 규칙(261101 장애 교훈): 배치 100행 · 배치마다 1.5초 · 직렬 · 1,000행마다 health, unhealthy 면 즉시 중단.
모든 INSERT 는 on conflict do nothing — 다시 돌려도 중복이 생기지 않는다."""
import sys, json, os, time, subprocess, urllib.request
sys.stdout.reconfigure(encoding="utf-8")
TARGET, D, MAPF = sys.argv[1], sys.argv[2], sys.argv[3]
REF = "mewqgevgdgghhatqtuos"
SNAP = "kras-portal-261124"
L = lambda n: json.load(open(os.path.join(D, n), encoding="utf-8"))
TOK = None
if TARGET == "prod":
    TOK = [l.split("=", 1)[1].strip().strip("'\"") for l in open(os.path.expanduser("~/.claude/.env"), encoding="utf-8") if l.startswith("SUPABASE_ACCESS_TOKEN=")][0]


def api(path, data=None):
    req = urllib.request.Request("https://api.supabase.com/v1/projects/" + REF + path,
                                 data=None if data is None else json.dumps(data).encode("utf-8"),
                                 headers={"Authorization": "Bearer " + TOK, "Content-Type": "application/json", "User-Agent": "kras-load"})
    return json.loads(urllib.request.urlopen(req, timeout=120).read().decode("utf-8"))


def run(sql):
    if TARGET == "local":
        p = subprocess.run(["docker", "exec", "-i", "kras-local-db", "psql", "-X", "-U", "postgres", "-d", "postgres", "-v", "ON_ERROR_STOP=1", "-q", "-t", "-A"],
                           input=sql.encode("utf-8"), capture_output=True)
        if p.returncode != 0:
            raise SystemExit("SQL 실패: " + p.stderr.decode("utf-8", "replace")[:500])
        return p.stdout.decode("utf-8")
    return api("/database/query", {"query": sql})


def healthy():
    if TARGET != "prod":
        return True
    h = api("/health?services=db,rest")
    return all(x.get("status") == "ACTIVE_HEALTHY" for x in h)


def lit(v):
    if v is None:
        return "null"
    if isinstance(v, (int, float)):
        return str(v)
    if isinstance(v, list):
        return "array[" + ",".join(lit(x) for x in v) + "]::text[]" if v else "'{}'::text[]"
    s = str(v).replace("\x00", "")
    return "'" + s.replace("'", "''") + "'"


done = {"rows": 0}


def load(table, cols, rows, conflict="do nothing"):
    for i in range(0, len(rows), 100):
        chunk = rows[i:i + 100]
        vals = ",\n".join("(" + ",".join(lit(r[c]) for c in cols) + ")" for r in chunk)
        run(f"insert into {table} ({','.join(cols)}) values\n{vals}\non conflict {conflict};")
        before = done["rows"]
        done["rows"] += len(chunk)
        if TARGET == "prod":
            time.sleep(1.5)
            if done["rows"] // 1000 != before // 1000 and not healthy():
                raise SystemExit(f"unhealthy — {table} {i} 에서 중단")
    print(table, len(rows), flush=True)


ind = L("industry.json"); procs = L("industry_procs.json"); con = L("construction_tree.json")
std = L("std_factor.json"); cstd = L("construction_std_factor.json"); orca = L("orca_combo.json"); hr = L("highrisk.json")
smap = json.load(open(MAPF, encoding="utf-8"))
S = {"snapshot_id": SNAP}

if TARGET == "prod" and not healthy():
    raise SystemExit("시작 전 unhealthy")
counts = {"industry": len(ind), "std_factor_rows": sum(len(v or []) for v in std.values()), "highrisk": len(hr), "sif_map": len(smap)}
load("kras_snapshots", ["id", "source", "collected_at", "counts", "note"],
     [{"id": SNAP, "source": "portal.kosha.or.kr KRAS 조회 API", "collected_at": "2026-11-24T08:28:00+09:00",
       "counts": json.dumps(counts, ensure_ascii=False), "note": "내부 가공 기준용. 공단 문구를 화면에 그대로 내지 않는다."}])

load("kras_industries", ["sclsf_cd", "lclsf_nm", "mclsf_nm", "sclsf_nm", "unit_cd", "unit_nm", "std_induty_lclas_nm", "std_induty_mlsfc_nm", "std_induty_nm", "snapshot_id"],
     [dict(S, sclsf_cd=r["iaTpbizSclsfCd"], lclsf_nm=r["tpbizLclsfNm"], mclsf_nm=r["tpbizMclsfNm"], sclsf_nm=r["iaTpbizSclsfCdNm"],
           unit_cd=r.get("iaTpbizSclsfDtlCd"), unit_nm=r.get("iaTpbizSclsfDtlCdNm"), std_induty_lclas_nm=r.get("stdIndutyLclasNm"),
           std_induty_mlsfc_nm=r.get("stdIndutyMlsfcNm"), std_induty_nm=r.get("stdIndutyNm")) for r in ind])
load("kras_construction_types", ["cd", "name", "snapshot_id"], [dict(S, cd=r["iaTpbizSclsfCd"], name=r["iaTpbizSclsfCdNm"]) for r in con["sclsf"]])
load("kras_construction_units", ["cd", "type_cd", "name", "snapshot_id"],
     [dict(S, cd=x["iaTpbizSclsfDtlCd"], type_cd=tc, name=x["iaTpbizSclsfDtlCdNm"]) for tc, lst in con["dtl"].items() for x in lst])
prow = []
for kind, grp in (("sclsf", procs["by_sclsf"]), ("unit", procs["by_dtl"])):
    for pc, lst in grp.items():
        for r in lst:
            prow.append(dict(S, sector="general", parent_kind=kind, parent_cd=pc, proc_cd=r["iaTpbizJobProcsCd"], name=r["rsknsEvlJobProcsNm"], seq=r.get("iaTpbizJobProcsSeq")))
for uc, lst in con["jobs"].items():
    for i, y in enumerate(lst):
        prow.append(dict(S, sector="construction", parent_kind="construction_unit", parent_cd=uc, proc_cd=y["iaTpbizJobProcsCd"], name=y["iaTpbizJobProcsCdNm"], seq=i + 1))
load("kras_processes", ["sector", "parent_kind", "parent_cd", "proc_cd", "name", "seq", "snapshot_id"], prow)
load("kras_agents", ["cd", "name", "lclsf_cd", "lclsf_nm", "mclsf_cd", "mclsf_nm", "sclsf_cd", "sclsf_nm", "snapshot_id"],
     [dict(S, cd=o["orcaSclsfDtlCd"], name=o["orcaSclsfDtlCdNm"], lclsf_cd=o["orcaLclsfCd"], lclsf_nm=o["orcaLclsfNm"], mclsf_cd=o["orcaMclsfCd"],
           mclsf_nm=o["orcaMclsfCdNm"], sclsf_cd=o["orcaSclsfCd"], sclsf_nm=o["orcaSclsfCdNm"]) for o in orca])
laws = {}
frow = []
for t, lst in std.items():
    for r in lst or []:
        key = (r.get("sttSeCd"), r.get("sttLprvsNo"))
        if key[0] and key[1] and key not in laws:
            laws[key] = dict(S, stt_se_cd=key[0], stt_no=key[1], stt_se_nm=r.get("sttSeNm"), title=r.get("sttLprvsTtlNm"), body=r.get("sttLprvsCn"))
        frow.append(dict(S, factor_no=r["stdNxsRiskFctrNo"], proc_cd=t, hazard=r.get("nxsRiskFctrCn") or "", add_action=r.get("addActnCn"),
                         risk_class_cd=r.get("riskDtlClsfCd"), risk_class_nm=r.get("riskDtlClsfNm"), agent_cd=r.get("orcaSclsfDtlCd"),
                         stt_se_cd=key[0] if key[0] and key[1] else None, stt_no=key[1] if key[0] and key[1] else None))
load("kras_laws", ["stt_se_cd", "stt_no", "stt_se_nm", "title", "body", "snapshot_id"], list(laws.values()))
load("kras_std_factors", ["factor_no", "proc_cd", "hazard", "add_action", "risk_class_cd", "risk_class_nm", "agent_cd", "stt_se_cd", "stt_no", "snapshot_id"], frow)
load("kras_construction_factors", ["proc_cd", "ord", "hazard", "action", "snapshot_id"],
     [dict(S, proc_cd=t, ord=i + 1, hazard=r.get("nxsRiskFctrCn") or "", action=r.get("sftyHlthcActnCn")) for t, lst in cstd.items() for i, r in enumerate(lst or [])])
load("kras_highrisk_cases", ["sif_no", "sclsf_cd", "disaster_type_cd", "disaster_ymd", "summary", "agent_nm", "job", "trigger_factor", "measures", "snapshot_id"],
     [dict(S, sif_no=h["sifNo"], sclsf_cd=h.get("iaTpbizSclsfCd"), disaster_type_cd=h.get("sifDsstrTypeCd"), disaster_ymd=h.get("dsstrYmd"), summary=h.get("dsstrCn"),
           agent_nm=h.get("orcaNm"), job=h.get("jobCn"), trigger_factor=h.get("dsstrIndctnFctrCn"), measures=h.get("rsknsDcrsMsrsCn")) for h in hr])
load("sif_kras_map", ["sif_item_id", "sector", "kras_sif_no", "industry_sclsf_cd", "con_type_cd", "con_unit_cd", "con_job_cd", "agent_cd", "methods", "snapshot_id"],
     [dict(S, sif_item_id=m["sif_id"], sector=m["sector"], kras_sif_no=m["kras_sif_no"], industry_sclsf_cd=m["industry_sclsf_cd"], con_type_cd=m["con_type_cd"],
           con_unit_cd=m["con_unit_cd"], con_job_cd=m["con_job_cd"], agent_cd=m["orca_cd"], methods=m["methods"]) for m in smap])
print("총 적재 시도 행", done["rows"])
