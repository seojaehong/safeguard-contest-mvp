"""final_load.json 에 코덱스 수정 반영본(codex_fix_*.json)과 2차 코덱스 판정(codex_r2_p*/result.md)을 입힌다.
규칙: 수정 반영됨(applied) → 고친 칸으로 바꾸고 채택 / 반영 못 함 → 확인대기 유지(이유 verify.codex_fix) /
      2차 코덱스 채택 → 채택, 수정 → 확인대기(지시 저장), 기각 → 제외 목록(codex_rejected.json)으로 빼고 운영에서도 지울 id 로 출력.
사용: python gapfill_apply_fixes.py <폴더>  → final_load.json 갱신, codex_rejected.json"""
import sys, json, os, re, glob, collections
sys.stdout.reconfigure(encoding="utf-8")
D = sys.argv[1]
rows = json.load(open(os.path.join(D, "final_load.json"), encoding="utf-8"))
fixes = {}
for p in sorted(glob.glob(os.path.join(D, "codex_fix_*.json"))):
    for f in json.load(open(p, encoding="utf-8")):
        fixes[f["id"]] = f
r2 = {}
for p in sorted(glob.glob(os.path.join(D, "codex_r2_p*", "result.md"))):
    t = open(p, encoding="utf-8").read()
    m = re.search(r"\[\s*\{.*\}\s*\]", t, re.S)
    for v in json.loads(m.group(0)) if m else []:
        r2[v["id"]] = v
DROP = {"P3-G2b-2-17": "코덱스: 비탈면 낙석방지시설 대상으로 옮겨야 하나 건설 분류에 그 작업 단위가 없음 — 낙하물방지망 아래에 둘 수 없어 제외"}
HOLD = {"P3-F-G3-2-08"}  # 코덱스가 승강기 조항이라 지적한 제134조제1항제4호가 남음
LAW ="「산업안전보건기준에 관한 규칙」 고용노동부령 제450호(2025-09-01 공포, 법제처 MST 273603) https://www.law.go.kr/법령/산업안전보건기준에관한규칙"


def norm_src(s):
    s = str(s)
    if "산업안전보건기준에 관한 규칙" in s and ("273603" in s or "제450호" in s) and not re.search(r"제\d+조", s):
        return LAW
    return s


out, rej, c = [], [], collections.Counter()
for r in rows:
    if r["id"] in DROP:
        rej.append({"id": r["id"], "hazard": r.get("hazard"), "reason": DROP[r["id"]]})
        c["수정 불가→제외"] += 1
        continue
    v = r2.get(r["id"])  # 판정 먼저, 수정 반영이 뒤에 와서 채택으로 올린다
    if v:
        r["verify"]["codex"] = {k: v.get(k) for k in ("verdict", "reason", "fix")}
        if v.get("verdict") == "기각":
            rej.append({"id": r["id"], "hazard": r.get("hazard"), "reason": v.get("reason")})
            c["2차 기각→제외"] += 1
            continue
        r["status"] = "채택" if v.get("verdict") == "채택" else "확인대기"
        c["2차 " + v.get("verdict", "?") + "→" + r["status"]] += 1
    f = fixes.get(r["id"])
    if f:
        r["verify"]["codex_fix"] = {"applied": f.get("applied"), "why": f.get("why")}
        if f.get("applied"):
            for k, val in (f.get("changed") or {}).items():
                if k != "id":
                    r[k] = val
            r["status"] = "채택"
            c["수정 반영→채택"] += 1
        else:
            r["status"] = "확인대기"
            c["수정 미반영→확인대기"] += 1
    if r["status"] == "채택" and (r["id"] in HOLD or "확인 못 함" in str(r.get("note") or "")):
        r["status"] = "확인대기"
        c["확인 못 함 남음→확인대기"] += 1
    src = []
    for s in (norm_src(x) for x in r.get("sources") or []):
        if s not in src:
            src.append(s)
    r["sources"] = src
    out.append(r)
json.dump(out, open(os.path.join(D, "final_load.json"), "w", encoding="utf-8"), ensure_ascii=False, indent=1)
json.dump(rej, open(os.path.join(D, "codex_rejected.json"), "w", encoding="utf-8"), ensure_ascii=False, indent=1)
print("적재용", len(out), dict(c), "| 상태", dict(collections.Counter(x["status"] for x in out)))
print("운영에서 지울 id", len(rej))
