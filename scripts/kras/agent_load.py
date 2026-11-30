"""017 적재: sif_agent_terms 678행 + sif_kras_map 의 기인물 칸 갱신(우리 표만). kras_load.py 의 run/health 규칙을 그대로 쓴다.
사용: python agent_load.py <local|prod>"""
import sys, json, os, time
sys.stdout.reconfigure(encoding="utf-8")
TARGET = sys.argv[1]
B = "C:/Users/iceam/dev/ra-samples-public/manual/kosha_kras_261124/"
A = B + "agent_terms/"
sys.argv = [sys.argv[0], TARGET, B + "classification", "x"]
src = open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "kras_load.py"), encoding="utf-8").read()
exec(src.split("ind = L(\"industry.json\")")[0])  # run·healthy·lit·load 정의만 가져온다

mcl = {}
for line in open(A + "kras_agents.tsv", encoding="utf-8").read().splitlines()[1:]:
    cd, l, m, s, d = line.split("\t")
    mcl[cd] = m.strip()
merged = json.load(open(A + "merged.json", encoding="utf-8"))
adj = {}
for line in open(A + "adjudicated.jsonl", encoding="utf-8"):
    if line.strip().startswith("{"):
        r = json.loads(line)
        adj[r["term"]] = r

rows = []
for r in merged:
    if r["term"] in adj:
        a = adj[r["term"]]
        cd, mc, lv, dec = a.get("cd"), a.get("mclsf"), a["level"], "판정"
    else:
        p = r["pick"]
        dec = r["status"]
        if p == "none":
            cd, mc, lv = None, None, "없음"
        elif p.startswith("cd:"):
            cd, mc, lv = p[3:], mcl[p[3:]], "세분류"
        else:
            cd, mc, lv = None, p[2:], "중분류"
    if cd and mcl.get(cd) != (mc or "").strip():
        mc = mcl[cd]
    rows.append({"term": r["term"], "agent_cd": cd, "mclsf_nm": mc, "level": lv, "decision": dec, "sif_cases": r["n"],
                 "votes": json.dumps(r["votes"], ensure_ascii=False), "snapshot_id": SNAP})
assert len(rows) == 678, len(rows)
if TARGET == "prod" and not healthy():
    raise SystemExit("시작 전 unhealthy")
load("sif_agent_terms", ["term", "agent_cd", "mclsf_nm", "level", "decision", "sif_cases", "votes", "snapshot_id"], rows,
     conflict="(term) do update set agent_cd=excluded.agent_cd, mclsf_nm=excluded.mclsf_nm, level=excluded.level, decision=excluded.decision, sif_cases=excluded.sif_cases, votes=excluded.votes, decided_at=now()")

by_term = {r["term"]: r for r in rows}
sif = json.load(open(B + "classification/_sif_items.json", encoding="utf-8"))
upd = []
for s in sif:
    t = (s["r"] or {}).get("기인물")
    if t is None or t not in by_term:
        continue
    upd.append((s["id"], t, by_term[t]["agent_cd"], by_term[t]["mclsf_nm"]))
for i in range(0, len(upd), 100):
    vals = ",".join(f"({lit(a)},{lit(b)},{lit(c)},{lit(d)})" for a, b, c, d in upd[i:i + 100])
    run(f"""update sif_kras_map m set agent_term=v.t, agent_cd=v.cd, agent_mclsf_nm=v.mc,
  methods = case when 'agent_vote' = any(m.methods) then m.methods else array_append(array_remove(m.methods, 'agent_name'), 'agent_vote') end
from (values {vals}) as v(id, t, cd, mc) where m.sif_item_id = v.id;""")
    if TARGET == "prod":
        time.sleep(1.5)
        if (i // 100) % 10 == 9 and not healthy():
            raise SystemExit("unhealthy — 갱신 중단")
print("sif_kras_map 갱신", len(upd))
