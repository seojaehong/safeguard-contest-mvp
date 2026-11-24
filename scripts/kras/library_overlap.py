"""위험요인 라이브러리 겹침 검사기 — 후보 문장이 KRAS 원문 문장을 베꼈는지 본다.

원칙: 화면 문장은 개념(재해유형·기인물·작업) + 공개 법령에서 새로 쓴다. 이 도구는 그 결과가
KRAS 표준요인·건설요인 원문과 표현 수준에서 겹치지 않는지를 문장 단위로 판정한다.

지표(공백·문장부호·번호를 지운 정규화 문자열 기준)
  cont      = 후보의 글자 3-gram 중 「가장 비슷한 KRAS 문장 하나」에 들어 있는 비율(후보 분모, 판정 기준)
  cont_kras = 같은 공유 3-gram 이 그 KRAS 문장에서 차지하는 비율(KRAS 분모, 참고·주의)
  lcs       = KRAS 문장 어느 하나와 공유하는 가장 긴 연속 문자열 길이
판정
  PASS     : cont < --cont 이고 lcs < --lcs
  STATUTE  : 기준을 넘었지만 겹친 부분이 공개 법령 본문(kras_laws)에도 있다 — 법령 공유 표현, 실패로 세지 않음
  FAIL     : 그 밖
  허용 목록(--allow, 한 줄 한 구)의 관용구는 후보에서 가린 뒤 잰다(가린 자리를 가로지르는 n-gram 은 세지 않는다).
  가린 뒤 --min-len(기본 12)글자 미만인 짧은 구는 포함률을 판정에 쓰지 않는다(「작업 순환」 같은 관용구). lcs 는 그대로 본다.
  STATUTE 판정: 겹친 구간의 6-gram 80% 이상이 법령 본문에도 있으면 법령 공유 표현으로 본다.
자기시험(--selftest): KRAS 원문 200개(15자 이상)·가벼운 바꿔쓰기 200개가 하나도 PASS 하지 않고
  우리 문장 5개가 모두 PASS 해야 OK(허용구를 가려 짧아진 원문은 PASS_ALLOW_MASKED 로 따로 센다).
  한계: 어순을 바꾸고 낱말을 갈아 끼운 깊은 바꿔쓰기는 이 지표로 다 잡히지 않는다 — 클린룸 작성 절차가 1차 방어다.

입력 후보: JSON 배열 [{"id":..,"hazard":"..","measures":[".."]}, ...] 또는 같은 꼴의 JSONL.
사용:
  python library_overlap.py --std std_factors.json --con construction_factors.json --laws laws.json \
      --cand cand.json --out report.json [--allow allow.txt] [--cont 0.5] [--lcs 12]
  python library_overlap.py --std ... --con ... --laws ... --selftest
KRAS 원문은 입력 파일에서만 읽고 이 파일에는 싣지 않는다. 보고서에는 겹친 KRAS 문장 대신 그 내부 키만 적는다.
"""
import argparse, json, re, sys, collections, random

sys.stdout.reconfigure(encoding="utf-8")
NORM_DROP = re.compile(r"[^0-9A-Za-z가-힣]")
NUMBERING = re.compile(r"^\s*(\d+|[①-⑳]|[가-하])\s*[.)]\s*")
MASK = "\x00"
MIN_LEN = 12  # --min-len 으로 바꾼다. 이보다 짧은 구는 포함률 판정 제외


def norm(s):
    s = NUMBERING.sub("", s or "")
    return NORM_DROP.sub("", s)


def grams(s, n):
    return {s[i:i + n] for i in range(len(s) - n + 1) if MASK not in s[i:i + n]}


def split_action(s):
    out = []
    for line in re.split(r"[\r\n]+", s or ""):
        line = line.strip()
        if line:
            out.append(line)
    return out


def load_json(p):
    with open(p, encoding="utf-8") as f:
        txt = f.read()
    txt = txt.strip()
    if txt.startswith("["):
        return json.loads(txt)
    return [json.loads(l) for l in txt.splitlines() if l.strip()]


class Index:
    def __init__(self, std, con, laws, min_len=6):
        units = {}  # norm text -> key
        for r in std:
            for kind, txt in [("std_hazard", r.get("hazard"))] + [("std_action", a) for a in split_action(r.get("add_action"))]:
                t = norm(txt)
                if len(t) >= min_len and t not in units:
                    units[t] = "%s:%s" % (kind, r.get("factor_no"))
        for r in con:
            for kind, txt in [("con_hazard", r.get("hazard"))] + [("con_action", a) for a in split_action(r.get("action"))]:
                t = norm(txt)
                if len(t) >= min_len and t not in units:
                    units[t] = "%s:%s/%s" % (kind, r.get("proc_cd"), r.get("ord"))
        self.texts = list(units)
        self.keys = [units[t] for t in self.texts]
        self.g3 = [grams(t, 3) for t in self.texts]
        self.inv = collections.defaultdict(list)
        for i, gs in enumerate(self.g3):
            for g in gs:
                self.inv[g].append(i)
        self.law_text = MASK.join(norm((l.get("title") or "") + (l.get("body") or "")) for l in laws)
        self.law6 = grams(self.law_text, 6)

    def best_units(self, cg, top=25):
        cnt = collections.Counter()
        for g in cg:
            for i in self.inv.get(g, ()):
                cnt[i] += 1
        return [i for i, _ in cnt.most_common(top)]

    @staticmethod
    def lcs_pair(a, b):
        """a 와 b 의 최장 공통 부분문자열(MASK 를 가로지르지 않음). 길이·문자열."""
        best, best_s = 0, ""
        prev = [0] * (len(b) + 1)
        for i in range(1, len(a) + 1):
            cur = [0] * (len(b) + 1)
            ai = a[i - 1]
            if ai != MASK:
                for j in range(1, len(b) + 1):
                    if ai == b[j - 1]:
                        v = prev[j - 1] + 1
                        cur[j] = v
                        if v > best:
                            best, best_s = v, a[i - v:i]
            prev = cur
        return best, best_s

    def statute_shared(self, seg):
        g = grams(seg, 6)
        if not g:
            return seg in self.law_text
        return sum(1 for x in g if x in self.law6) / len(g) >= 0.8


def mask_allow(t, allow):
    for a in allow:
        if a:
            t = t.replace(a, MASK)
    return t


def check_sentence(ix, sent, allow, th_cont, th_lcs):
    raw = norm(sent)
    t = mask_allow(raw, allow)
    cg = grams(t, 3)
    res = {"len": len(raw), "cont": 0.0, "cont_kras": 0.0, "lcs": 0, "match": None, "verdict": "PASS"}
    if not cg:
        return res
    best_i, best_c, best_ck, best_shared = None, 0.0, 0.0, set()
    lcs, lcs_s, lcs_i = 0, "", None
    for i in ix.best_units(cg):
        sh = cg & ix.g3[i]
        c = len(sh) / len(cg)
        ck = len(sh) / len(ix.g3[i]) if len(ix.texts[i]) >= 15 else 0.0
        if c > best_c:
            best_i, best_c, best_ck, best_shared = i, c, ck, sh
        L, s = ix.lcs_pair(t, ix.texts[i])
        if L > lcs:
            lcs, lcs_s, lcs_i = L, s, i
    res.update(cont=round(best_c, 3), cont_kras=round(best_ck, 3), lcs=lcs)
    # 짧은 구(가린 뒤 MIN_LEN 글자 미만)는 「안전모 착용」류 관용 표현이라 포함률을 판정에 쓰지 않는다.
    eff_len = len(t.replace(MASK, ""))
    if eff_len < MIN_LEN:
        res["short"] = True
    over_c = best_c >= th_cont and eff_len >= MIN_LEN
    over_l = lcs >= th_lcs
    if not (over_c or over_l):
        return res
    res["match"] = ix.keys[best_i if over_c else lcs_i]
    statute = True
    if over_l and not ix.statute_shared(lcs_s):
        statute = False
    if over_c and statute:
        # 공유 3-gram 을 이어 붙인 구간이 법령에 있는지 본다(후보 안에서 공유 gram 이 덮는 글자).
        cover = [False] * len(t)
        for k in range(len(t) - 2):
            if t[k:k + 3] in best_shared:
                cover[k] = cover[k + 1] = cover[k + 2] = True
        segs, cur = [], ""
        for ch, cv in zip(t, cover):
            if cv:
                cur += ch
            elif cur:
                segs.append(cur); cur = ""
        if cur:
            segs.append(cur)
        segs = [s for s in segs if len(s) >= 6]
        tot = sum(len(s) for s in segs)
        law_len = sum(len(s) for s in segs if ix.statute_shared(s))
        statute = tot > 0 and law_len / tot >= 0.8
    res["verdict"] = "STATUTE" if statute else "FAIL"
    if over_c and not over_l:
        res["reason"] = "cont"
    elif over_l and not over_c:
        res["reason"] = "lcs"
    else:
        res["reason"] = "cont+lcs"
    return res


def check_rows(ix, rows, allow, th_cont, th_lcs):
    out = []
    for r in rows:
        sents = [("hazard", r.get("hazard") or "")] + [("measure%d" % k, m) for k, m in enumerate(r.get("measures") or [])]
        per = []
        for name, s in sents:
            c = check_sentence(ix, s, allow, th_cont, th_lcs)
            c["field"] = name
            per.append(c)
        verdicts = {p["verdict"] for p in per}
        v = "FAIL" if "FAIL" in verdicts else "STATUTE" if "STATUTE" in verdicts else "PASS"
        out.append({"id": r.get("id"), "verdict": v,
                    "max_cont": max(p["cont"] for p in per), "max_lcs": max(p["lcs"] for p in per),
                    "sentences": per})
    return out


def summarize(rep):
    c = collections.Counter(r["verdict"] for r in rep)
    n = len(rep) or 1
    return {"rows": len(rep), "PASS": c["PASS"], "STATUTE": c["STATUTE"], "FAIL": c["FAIL"],
            "fail_rate": round(c["FAIL"] / n, 4)}


# 자기시험용 — 우리가 개념에서 새로 쓴 문장(KRAS 원문 아님). 통과해야 한다.
OWN_LINES = [
    "회전하는 축 가까이에서 이물을 손으로 걷어내다 장갑 끝이 감겨 손이 빨려 들어감",
    "정비를 시작하기 전에 동력원을 끊고 잠금장치와 표지를 걸어 다른 사람이 다시 켜지 못하게 함",
    "짐을 실은 포크를 높이 든 채 방향을 틀다 차체가 옆으로 기울어 운전자가 깔림",
    "보행자가 다니는 길과 지게차가 다니는 길을 바닥 색으로 나누고 교차 지점에 일단정지 표시를 둠",
    "젖은 손으로 이동형 전동공구 플러그를 꽂다가 손에 전류가 흐름",
]


def perturb(s):
    """가벼운 바꿔쓰기(어미·조사 몇 개만 교체) — 이것은 실패해야 한다."""
    reps = [("위험", "우려"), ("인한", "따른"), ("의한", "따른"), ("작업중", "작업 도중"), ("미설치", "설치 안 함"),
            ("으로", "로써"), ("발생", "생김")]
    for a, b in reps:
        if a in s:
            s = s.replace(a, b, 1)
            break
    return s


def selftest(ix, std, con, allow, th_cont, th_lcs, n=200):
    random.seed(11)
    pool = []
    for r in std:
        pool.append(r.get("hazard") or "")
        pool += split_action(r.get("add_action"))
    for r in con:
        pool.append(r.get("hazard") or "")
    pool = sorted(p for p in set(pool) if len(norm(p)) >= 15)  # 정렬해야 표본이 실행마다 같다
    sample = random.sample(pool, min(n, len(pool)))

    def tag(r):
        # 허용 목록을 가린 뒤 최소 길이 미만이 되어 통과한 것은 「허용구 통과」로 따로 센다(설계상 허용).
        return "PASS_ALLOW_MASKED" if r["verdict"] == "PASS" and r.get("short") else r["verdict"]

    orig = collections.Counter(tag(check_sentence(ix, s, allow, th_cont, th_lcs)) for s in sample)
    pert = collections.Counter(tag(check_sentence(ix, perturb(s), allow, th_cont, th_lcs)) for s in sample)
    own = [check_sentence(ix, s, allow, th_cont, th_lcs) for s in OWN_LINES]
    ok = orig["PASS"] == 0 and pert["PASS"] == 0 and all(o["verdict"] == "PASS" for o in own)
    print(json.dumps({"kras_original(n=%d, len>=15)" % len(sample): dict(orig),
                      "kras_light_reword": dict(pert),
                      "own_lines": [(o["verdict"], o["cont"], o["lcs"]) for o in own],
                      "selftest": "OK" if ok else "CHECK"}, ensure_ascii=False, indent=1))
    return ok


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--std", required=True)
    ap.add_argument("--con", required=True)
    ap.add_argument("--laws", required=True)
    ap.add_argument("--cand")
    ap.add_argument("--out")
    ap.add_argument("--allow")
    ap.add_argument("--cont", type=float, default=0.5)
    ap.add_argument("--lcs", type=int, default=12)
    ap.add_argument("--min-len", type=int, default=12)
    ap.add_argument("--selftest", action="store_true")
    a = ap.parse_args()
    global MIN_LEN
    MIN_LEN = a.min_len
    std, con, laws = load_json(a.std), load_json(a.con), load_json(a.laws)
    allow = []
    if a.allow:
        with open(a.allow, encoding="utf-8") as f:
            allow = sorted({norm(l) for l in f if l.strip() and not l.startswith("#")}, key=len, reverse=True)
    ix = Index(std, con, laws)
    print("kras units", len(ix.texts), "allow", len(allow))
    if a.selftest:
        sys.exit(0 if selftest(ix, std, con, allow, a.cont, a.lcs) else 1)
    rows = load_json(a.cand)
    rep = check_rows(ix, rows, allow, a.cont, a.lcs)
    summ = summarize(rep)
    summ.update(thresholds={"cont": a.cont, "lcs": a.lcs, "min_len": a.min_len})
    print(json.dumps(summ, ensure_ascii=False))
    if a.out:
        with open(a.out, "w", encoding="utf-8") as f:
            json.dump({"summary": summ, "rows": rep}, f, ensure_ascii=False, indent=1)


if __name__ == "__main__":
    main()
