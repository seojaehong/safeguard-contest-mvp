"""화면용 위험요인 라이브러리(021)를 운영에 적재한다.
사용: python library_load.py <library_rows.jsonl> <library_links.jsonl> [--dry]
100행씩, 배치 사이 1.5초. 라이브러리는 upsert, 연결표는 on conflict do nothing.
토큰은 ~/.claude/.env 의 SUPABASE_ACCESS_TOKEN, 출력하지 않는다."""
import sys, json, os, time, urllib.request

sys.stdout.reconfigure(encoding="utf-8")
REF = "mewqgevgdgghhatqtuos"
ROWS, LINKS = sys.argv[1], sys.argv[2]
DRY = "--dry" in sys.argv

LIB_COLS = ["concept_id", "origin", "harm_code", "agent_code", "task_code", "harm_label", "agent_label",
            "task_label", "hazard", "measures", "hazard_group", "severity", "legal_basis", "sources", "status",
            "overlap_verdict", "overlap_max_cont", "overlap_max_lcs", "overlap_meta", "review", "restricted"]
LINK_COLS = ["concept_id", "link_kind", "ref", "ref2", "weight", "meta"]
JSONB = {"legal_basis", "sources", "overlap_meta", "review", "meta"}


def token():
    for line in open(os.path.expanduser("~/.claude/.env"), encoding="utf-8"):
        if line.startswith("SUPABASE_ACCESS_TOKEN="):
            return line.split("=", 1)[1].strip().strip("'\"")
    raise SystemExit("no token")


TOK = token()


def q(sql):
    req = urllib.request.Request(f"https://api.supabase.com/v1/projects/{REF}/database/query",
                                 data=json.dumps({"query": sql}).encode("utf-8"),
                                 headers={"Authorization": "Bearer " + TOK, "Content-Type": "application/json",
                                          "User-Agent": "library-load"})
    for attempt in range(5):
        try:
            return json.loads(urllib.request.urlopen(req, timeout=180).read().decode("utf-8"))
        except (urllib.error.URLError, TimeoutError) as e:
            if attempt == 4:
                raise
            print("retry", attempt + 1, type(e).__name__, flush=True)
            time.sleep(10 * (attempt + 1))


def lit(v, col):
    if v is None:
        return "null"
    if col in JSONB:
        return "'" + json.dumps(v, ensure_ascii=False).replace("'", "''") + "'::jsonb"
    if col == "measures":
        return "array[" + ",".join("'" + str(x).replace("'", "''") + "'" for x in v) + "]::text[]" if v else "'{}'::text[]"
    if isinstance(v, bool):
        return "true" if v else "false"
    if isinstance(v, (int, float)):
        return repr(v)
    return "'" + str(v).replace("'", "''") + "'"


def load(path, table, cols, conflict, start=0):
    rows = [json.loads(l) for l in open(path, encoding="utf-8") if l.strip()]
    done = start
    for i in range(start, len(rows), 100):
        part = rows[i:i + 100]
        values = ",\n".join("(" + ",".join(lit(r.get(c), c) for c in cols) + ")" for r in part)
        sql = f"insert into {table} ({','.join(cols)}) values\n{values}\n{conflict}"
        if DRY:
            done += len(part)
            continue
        q(sql)
        done += len(part)
        print(f"{table} {done}/{len(rows)}", flush=True)
        time.sleep(1.5)
    return len(rows)


LINK_START = int(next((a.split("=")[1] for a in sys.argv if a.startswith("--links-from=")), "0"))
upd = ",".join(f"{c}=excluded.{c}" for c in LIB_COLS if c != "concept_id") + ",updated_at=now()"
n1 = 0 if LINK_START else load(ROWS, "safeclaw_hazard_library", LIB_COLS, f"on conflict (concept_id) do update set {upd}")
n2 = load(LINKS, "safeclaw_hazard_library_links", LINK_COLS, "on conflict (concept_id, link_kind, ref, ref2) do nothing", LINK_START)
print("source rows", n1, n2)
if not DRY:
    print(q("select (select count(*) from safeclaw_hazard_library) lib, (select count(*) from safeclaw_hazard_library_links) links, "
            "(select count(*) from safeclaw_hazard_library where restricted='noncommercial') restricted, "
            "(select count(*) from safeclaw_hazard_library where overlap_verdict='FAIL') fail"))
