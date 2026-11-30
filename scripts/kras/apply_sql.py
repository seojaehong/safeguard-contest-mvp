"""SQL 파일 하나를 local(docker kras-local-db) 또는 prod(Management API)에 그대로 보낸다. kras_load.py 의 run 을 쓴다.
사용: python apply_sql.py <local|prod> <file.sql>"""
import sys, os
sys.stdout.reconfigure(encoding="utf-8")
TARGET, F = sys.argv[1], sys.argv[2]
sys.argv = [sys.argv[0], TARGET, ".", "x"]
src = open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "kras_load.py"), encoding="utf-8").read()
exec(src.split("ind = L(\"industry.json\")")[0])
if TARGET == "prod" and not healthy():
    raise SystemExit("unhealthy")
print(run(open(F, encoding="utf-8").read()))
