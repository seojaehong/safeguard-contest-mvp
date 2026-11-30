"""건설·빈 공정 공백 채우기 결과 병합 — 조각별 candidates + 법령검증(verify_legal) + 현장검증(verify_field) → 최종 행.
규칙: 어느 한쪽이라도 reject → 제외(이유 기록). fix 는 고친 칸을 반영 — 법령·출처·위험분류 칸은 법령검증 쪽, 그 밖 칸은 현장검증 쪽이 이긴다.
     검증 판정이 없는 행(검증자가 빠뜨림)은 확인대기. 출처가 비면 확인대기. 그 밖은 채택.
사용: python gapfill_merge.py <phase2_construction 폴더>
산출: <폴더>/final.json(채택·확인대기), rejected.json, MERGE.md(조각별 수)"""
import sys, json, os, glob, collections
sys.stdout.reconfigure(encoding="utf-8")
D = sys.argv[1]
LEGAL_COLS = {"legal_basis", "sources", "risk_class"}


def load(p):
    try:
        v = json.load(open(p, encoding="utf-8"))
    except (OSError, ValueError):
        return []
    return v if isinstance(v, list) else v.get("rows") or v.get("verdicts") or []


final, rejected, stat = [], [], collections.OrderedDict()
for cf in sorted(glob.glob(os.path.join(D, "*.candidates.json"))):
    key = os.path.basename(cf).split(".candidates")[0]
    cands = load(cf)
    lv = {v.get("id"): v for v in load(os.path.join(D, key + ".verify_legal.json"))}
    fv = {v.get("id"): v for v in load(os.path.join(D, key + ".verify_field.json"))}
    s = collections.Counter()
    for r in cands:
        l, f = lv.get(r["id"]), fv.get(r["id"])
        vs = [x for x in (l, f) if x]
        if any(x.get("verdict") == "reject" for x in vs):
            rejected.append({"id": r["id"], "chunk": key, "hazard": r.get("hazard"),
                             "legal": l and {"verdict": l.get("verdict"), "reason": l.get("reason")},
                             "field": f and {"verdict": f.get("verdict"), "reason": f.get("reason")}})
            s["reject"] += 1
            continue
        out = dict(r)
        for src, prefer_legal in ((f, False), (l, True)):  # 현장 먼저, 법령이 뒤에 덮어 법령 칸을 이긴다
            for k, v in ((src or {}).get("fixed") or {}).items():
                if k == "id":
                    continue
                if prefer_legal or k not in LEGAL_COLS:
                    out[k] = v
        out["gap_key"] = r.get("gap_key") or (r.get("target") or {}).get("kind")
        out["verify"] = {"legal": l and {"verdict": l.get("verdict"), "reason": l.get("reason")},
                         "field": f and {"verdict": f.get("verdict"), "reason": f.get("reason")}}
        if len(vs) < 2 or not out.get("sources"):
            out["status"] = "확인대기"
        else:
            out["status"] = "채택"
        s[out["status"]] += 1
        final.append(out)
    stat[key] = dict(s, 후보=len(cands), 법령판정=len(lv), 현장판정=len(fv))
json.dump(final, open(os.path.join(D, "final.json"), "w", encoding="utf-8"), ensure_ascii=False, indent=1)
json.dump(rejected, open(os.path.join(D, "rejected.json"), "w", encoding="utf-8"), ensure_ascii=False, indent=1)
with open(os.path.join(D, "MERGE.md"), "w", encoding="utf-8") as fp:
    fp.write("# 병합 결과\n\n| 조각 | 후보 | 법령판정 | 현장판정 | 채택 | 확인대기 | 기각 |\n|---|---|---|---|---|---|---|\n")
    for k, v in stat.items():
        fp.write("| %s | %d | %d | %d | %d | %d | %d |\n" % (k, v["후보"], v["법령판정"], v["현장판정"], v.get("채택", 0), v.get("확인대기", 0), v.get("reject", 0)))
tot = collections.Counter(x["status"] for x in final)
print("최종", len(final), dict(tot), "| 기각", len(rejected))
for k, v in stat.items():
    print(" ", k, v)
