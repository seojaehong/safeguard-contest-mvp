import sys, json, os
sys.argv = [sys.argv[0], sys.argv[1]]
exec(open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "kras_lib.py"), encoding="utf-8").read())
con = json.load(open(os.path.join(OUT, "construction_tree.json"), encoding="utf-8"))
sf = {}
for v in con["jobs"].values():
    for y in v:
        t = y["iaTpbizJobProcsCd"]
        sf[t] = call("CRSBA01013/selectStdFactor", {"iaTpbizJobProcsCd": t})
save("construction_std_factor.json", sf)
print("con std", len(sf), "rows", sum(len(v or []) for v in sf.values()), flush=True)
hr = call("CRSBA01003/selectHighRiskPopList", {"jobCn": "", "dsstrIndctnFctrCn": "", "rsknsDcrsMsrsCn": ""})
print("highrisk empty", None if hr is None else len(hr), flush=True)
save("highrisk.json", hr)
print("calls", calls)
