"""병합본(final.json)에 코덱스 판정을 붙여 적재용 파일을 만든다.
규칙: 코덱스 채택 → 채택 / 코덱스 수정 → 확인대기(수정 지시를 verify.codex 에 남김, 반영 전) /
      코덱스 기각 → 제외 / 코덱스 판정 없음 → 확인대기.
사용: python gapfill_codex_status.py <phase2_construction 폴더>  → final_load.json"""
import sys, json, os, re, glob, collections
sys.stdout.reconfigure(encoding="utf-8")
D = sys.argv[1]
cx = {}
for p in sorted(glob.glob(os.path.join(D, "codex_p[0-9]", "result.md"))):
    t = open(p, encoding="utf-8").read()
    m = re.search(r"\[\s*\{.*\}\s*\]", t, re.S)
    for v in json.loads(m.group(0)) if m else []:
        cx[v["id"]] = v
out, c = [], collections.Counter()
for r in json.load(open(os.path.join(D, "final.json"), encoding="utf-8")):
    v = cx.get(r["id"])
    r.setdefault("verify", {})["codex"] = v and {k: v.get(k) for k in ("verdict", "reason", "fix")}
    if v and v.get("verdict") == "기각":
        c["코덱스 기각 제외"] += 1
        continue
    if not v or v.get("verdict") != "채택":
        r["status"] = "확인대기"
    c[(v or {}).get("verdict", "코덱스 없음") + "→" + r["status"]] += 1
    out.append(r)
json.dump(out, open(os.path.join(D, "final_load.json"), "w", encoding="utf-8"), ensure_ascii=False, indent=1)
print("적재용", len(out), dict(c))
