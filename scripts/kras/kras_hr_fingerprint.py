"""highrisk.json 을 브라우저와 같은 방식(키 정렬 JSON, sifNo 정렬)으로 해시 — 앞 6바이트 10진."""
import sys, json, hashlib
sys.stdout.reconfigure(encoding="utf-8")
L = json.load(open(sys.argv[1], encoding="utf-8"))


def canon(o):
    return "{" + ",".join(json.dumps(k, ensure_ascii=False) + ":" + json.dumps(o[k], ensure_ascii=False, separators=(",", ":")) for k in sorted(o)) + "}"


rows = sorted(L, key=lambda r: (str(r.get("sifNo")), canon(r)))
h = lambda s: "-".join("%03d" % b for b in hashlib.sha256(s.encode("utf-8")).digest()[:6])
print("n", len(L), "all H", h("\n".join(canon(r) for r in rows)), "ids H", h("\n".join(sorted(str(r.get("sifNo")) for r in L))))
