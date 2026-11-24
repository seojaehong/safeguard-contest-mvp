"""기인물 3모델(페이블·오푸스·코덱스) 분류 합치기. 다수결 → 일치표 + 이견표."""
import json, sys, collections
sys.stdout.reconfigure(encoding="utf-8")
A = "C:/Users/iceam/dev/ra-samples-public/manual/kosha_kras_261124/agent_terms/"
terms = json.load(open(A + "terms.json", encoding="utf-8"))
mcl = {}
for line in open(A + "kras_agents.tsv", encoding="utf-8").read().splitlines()[1:]:
    cd, l, m, s, d = line.split("\t")
    mcl[cd] = m


def load(path):
    out = {}
    for line in open(path, encoding="utf-8"):
        line = line.strip()
        if line.startswith("{"):
            r = json.loads(line)
            out[r["term"]] = r
    return out


M = {"fable": load(A + "fable.jsonl"), "opus": load(A + "opus.jsonl"), "codex": load(A + "codex/result.md")}
for k, v in M.items():
    miss = [t["term"] for t in terms if t["term"] not in v]
    print(k, len(v), "missing", len(miss), miss[:3])


def key(r):
    if not r:
        return None
    if r.get("cd"):
        return "cd:" + r["cd"]
    if r.get("mclsf"):
        return "m:" + r["mclsf"].strip()
    return "none"


def mid(k):
    if k is None:
        return None
    if k.startswith("cd:"):
        return mcl.get(k[3:], "?").strip()
    if k.startswith("m:"):
        return k[2:]
    return "none"


res, stat, wsum = [], collections.Counter(), collections.Counter()
for t in terms:
    ks = {m: key(M[m].get(t["term"])) for m in M}
    c = collections.Counter(v for v in ks.values() if v)
    top, n = c.most_common(1)[0]
    mids = collections.Counter(mid(v) for v in ks.values() if v)
    mtop, mn = mids.most_common(1)[0]
    if n == 3:
        st = "3일치"
    elif n == 2:
        st = "2일치"
    elif mn >= 2:
        st = "중분류만일치"
    else:
        st = "이견"
    stat[st] += 1
    wsum[st] += t["n"]
    res.append({"term": t["term"], "n": t["n"], "status": st, "pick": top if n >= 2 else None, "mclsf_pick": mtop if mn >= 2 else None, "votes": ks,
                "why": {m: (M[m].get(t["term"]) or {}).get("why") for m in M}, "examples": t["examples"]})
json.dump(res, open(A + "merged.json", "w", encoding="utf-8"), ensure_ascii=False, indent=0)
print(dict(stat), "사례 가중", dict(wsum))
for r in sorted([r for r in res if r["status"] in ("이견", "중분류만일치")], key=lambda r: -r["n"])[:15]:
    print(r["n"], r["term"], r["votes"])
