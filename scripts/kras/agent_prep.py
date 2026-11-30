import json, collections, sys, os
sys.stdout.reconfigure(encoding="utf-8")
B = "C:/Users/iceam/dev/ra-samples-public/manual/kosha_kras_261124/"
D = B + "classification/"
O = B + "agent_terms/"
os.makedirs(O, exist_ok=True)
s = json.load(open(D + "_sif_items.json", encoding="utf-8"))
ex = collections.defaultdict(list)
c = collections.Counter()
for x in s:
    r = x["r"] or {}
    t = r.get("기인물")
    if t is None:
        continue
    c[t] += 1
    if len(ex[t]) < 2:
        ex[t].append((r.get("고위험작업·상황") or "") + " / " + (r.get("재해개요") or "")[:90])
terms = [{"term": t, "n": n, "examples": ex[t]} for t, n in c.most_common()]
json.dump(terms, open(O + "terms.json", "w", encoding="utf-8"), ensure_ascii=False, indent=0)
o = json.load(open(D + "orca_combo.json", encoding="utf-8"))
with open(O + "kras_agents.tsv", "w", encoding="utf-8") as f:
    f.write("cd\t대분류\t중분류\t소분류\t세분류\n")
    for x in o:
        f.write("\t".join([x["orcaSclsfDtlCd"], x["orcaLclsfNm"], x["orcaMclsfCdNm"], x["orcaSclsfCdNm"], x["orcaSclsfDtlCdNm"]]) + "\n")
print(len(terms), len(o))
