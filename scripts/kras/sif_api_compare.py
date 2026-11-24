"""운영 SIF(파일 출처, _sif_items.json) ↔ API 수집본(sif_api_YYMMDD.json) 대조.
짝짓기 키 = 공백 제거한 재해개요. 짝이 맞으면 나머지 칸(재해종류·기인물·재해유발요인·고위험작업·감소대책)이 같은지 본다.
사용: python sif_api_compare.py <_sif_items.json> <sif_api.json> <out_match.json>"""
import sys, json, collections
sys.stdout.reconfigure(encoding="utf-8")
F, A, OUTP = sys.argv[1:4]


def n(s):
    return "".join(str(s or "").split()).replace("○", "O")


file_rows = [x for x in json.load(open(F, encoding="utf-8")) if x.get("r")]
api_rows = json.load(open(A, encoding="utf-8"))["rows"]
by_ov = collections.defaultdict(list)
for i, r in enumerate(api_rows):
    by_ov[n(r["disasterOverview"])].append(i)

pairs = {"file↔api": {"재해종류": "disasterType", "기인물": "orgtNm", "재해유발요인": "disasterFactor",
                      "위험성 감소대책(예시)": "dcrsCntrplnCn", "고위험작업·상황": "situation"}}
match, miss, used, diff = [], [], set(), collections.Counter()
for x in file_rows:
    r = x["r"]
    cands = [i for i in by_ov.get(n(r.get("재해개요")), []) if i not in used]
    if not cands:
        miss.append(x["id"])
        continue
    i = cands[0]
    used.add(i)
    d = [fk for fk, ak in pairs["file↔api"].items() if n(r.get(fk)) != n(api_rows[i].get(ak)) and api_rows[i].get(ak) not in (None, "None")]
    for fk in d:
        diff[fk] += 1
    match.append({"sif_item_id": x["id"], "api_idx": i, "diff": d})
extra = [i for i in range(len(api_rows)) if i not in used]
print("파일", len(file_rows), "API", len(api_rows), "| 짝", len(match), "| 파일에만", len(miss), "| API에만", len(extra))
print("짝 중 칸 차이:", dict(diff), "| 전 칸 같음", sum(1 for m in match if not m["diff"]))
print("API 에 situation 값 있는 행", sum(1 for r in api_rows if r.get("situation") not in (None, "None", "")))
for i in extra[:5]:
    print("  API에만:", api_rows[i]["cateSeNm"], api_rows[i]["disasterOverview"][:70])
for sid in miss[:5]:
    print("  파일에만:", sid, next(x for x in file_rows if x["id"] == sid)["r"].get("재해개요", "")[:70])
json.dump({"match": match, "file_only": miss, "api_only": extra}, open(OUTP, "w", encoding="utf-8"), ensure_ascii=False)
