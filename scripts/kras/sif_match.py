"""우리 SIF(운영 safety_reference_items sif-case) ↔ KRAS 분류 매핑 일치율 측정(읽기 전용, 로컬 계산).
사용: python sif_match.py <classification 폴더> <출력 json>"""
import sys, json, os, re, urllib.request, collections
sys.stdout.reconfigure(encoding="utf-8")
D, OUTF = sys.argv[1], sys.argv[2]
L = lambda n: json.load(open(os.path.join(D, n), encoding="utf-8"))

cache = os.path.join(D, "_sif_items.json")
if not os.path.exists(cache):
    tok = [l.split("=", 1)[1].strip().strip("'\"") for l in open(os.path.expanduser("~/.claude/.env"), encoding="utf-8") if l.startswith("SUPABASE_ACCESS_TOKEN=")][0]
    rows = []
    for off in range(0, 7000, 1000):
        q = f"select id, payload->'record' r from safety_reference_items where item_type='sif-case' order by id limit 1000 offset {off}"
        req = urllib.request.Request("https://api.supabase.com/v1/projects/mewqgevgdgghhatqtuos/database/query",
                                     data=json.dumps({"query": q}).encode(), headers={"Authorization": "Bearer " + tok, "Content-Type": "application/json", "User-Agent": "sbq"})
        rows += json.loads(urllib.request.urlopen(req, timeout=120).read().decode("utf-8"))
    json.dump(rows, open(cache, "w", encoding="utf-8"), ensure_ascii=False)
sif = json.load(open(cache, encoding="utf-8"))

norm = lambda s: re.sub(r"[\s·ㆍ,.\-()（）『』「」]", "", s or "")
strip_no = lambda s: re.sub(r"^\s*[\d.]+\s*", "", s or "")

hr = L("highrisk.json")
hr_by_text = collections.defaultdict(list)
for h in hr:
    hr_by_text[norm(h.get("dsstrCn"))[:80]].append(h)
ind = L("industry.json")
ind_by_s = collections.defaultdict(set)
for r in ind:
    ind_by_s[norm(r["iaTpbizSclsfCdNm"])].add(r["iaTpbizSclsfCd"])
ind_codes = {r["iaTpbizSclsfCd"]: r for r in ind}
con = L("construction_tree.json")
con_type = {norm(r["iaTpbizSclsfCdNm"]): r["iaTpbizSclsfCd"] for r in con["sclsf"]}
con_unit = {}
for sc, lst in con["dtl"].items():
    for x in lst:
        con_unit[(sc, norm(x["iaTpbizSclsfDtlCdNm"]))] = x["iaTpbizSclsfDtlCd"]
con_job = {}
for dc, lst in con["jobs"].items():
    for y in lst:
        con_job[(dc, norm(y["iaTpbizJobProcsCdNm"]))] = y["iaTpbizJobProcsCd"]
orca = L("orca_combo.json")
orca_by = {norm(o["orcaSclsfDtlCdNm"]): o["orcaSclsfDtlCd"] for o in orca}

out, st = [], collections.Counter()
for s in sif:
    r = s["r"] or {}
    is_con = "column_4" in r
    m = {"sif_id": s["id"], "sector": "construction" if is_con else "general", "kras_sif_no": None,
         "industry_sclsf_cd": None, "con_type_cd": None, "con_unit_cd": None, "con_job_cd": None, "orca_cd": None, "methods": []}
    if r.get("고위험작업·상황") == "공종":
        st["header_row"] += 1
        continue
    hits = hr_by_text.get(norm(r.get("재해개요"))[:80], [])
    if len(hits) == 1:
        m["kras_sif_no"] = hits[0]["sifNo"]; m["methods"].append("bridge_text")
        if hits[0].get("iaTpbizSclsfCd") in ind_codes:
            m["industry_sclsf_cd"] = hits[0]["iaTpbizSclsfCd"]; m["methods"].append("industry_via_bridge")
    elif len(hits) > 1:
        st["bridge_ambiguous"] += 1
    if not is_con and not m["industry_sclsf_cd"]:
        cs = ind_by_s.get(norm(r.get("산재업종 (소분류)")), set())
        if len(cs) == 1:
            m["industry_sclsf_cd"] = next(iter(cs)); m["methods"].append("industry_name")
    if is_con:
        tc = con_type.get(norm(strip_no(r.get("고위험작업·상황"))))
        m["con_type_cd"] = tc
        if tc:
            uc = con_unit.get((tc, norm(strip_no(r.get("column_4")))))
            m["con_unit_cd"] = uc
            if uc:
                m["con_job_cd"] = con_job.get((uc, norm(strip_no(r.get("column_5")))))
    oc = orca_by.get(norm(r.get("기인물")))
    m["orca_cd"] = oc
    for k in ("kras_sif_no", "industry_sclsf_cd", "con_type_cd", "con_unit_cd", "con_job_cd", "orca_cd"):
        if m[k]:
            st[f"{m['sector']}:{k}"] += 1
    st[m["sector"]] += 1
    out.append(m)
json.dump(out, open(OUTF, "w", encoding="utf-8"), ensure_ascii=False, indent=0)
print("sif", len(sif), dict(sorted(st.items())))
# 미일치 표본
miss = collections.Counter()
for s in sif:
    r = s["r"] or {}
    if "column_4" in r:
        tc = con_type.get(norm(strip_no(r.get("고위험작업·상황"))))
        if tc and not con_unit.get((tc, norm(strip_no(r.get("column_4"))))):
            miss["unit:" + (r.get("고위험작업·상황") or "") + " / " + (r.get("column_4") or "")] += 1
    else:
        if not ind_by_s.get(norm(r.get("산재업종 (소분류)"))):
            miss["ind:" + (r.get("산재업종 (소분류)") or "")] += 1
for k, n in miss.most_common(15):
    print(" miss", n, k)
