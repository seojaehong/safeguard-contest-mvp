"""SIF 주간 갱신 — 작업 스케줄러가 python.exe 로 직접 부른다(Git Bash 경유 안 함).
1) sif_api_refresh.py 로 data.go.kr API 전량 수집 → 2) sif_api_sync.py prod 로 018 표에 회차 기록(새 표만 씀)
3) 결과를 텔레그램(zeusctl)으로 알린다. 신규·사라짐이 있으면 「우리 항목 반영 검토 필요」로 알린다.
   safety_reference_items(앱이 읽는 기존 표) 반영은 자동으로 하지 않는다 — 사람이 확인 후 별도 실행.
사용: python sif_weekly.py   (환경: SIF_ENV=키 env 파일, 기본 safeguard-contest-mvp/.env.local)"""
import sys, os, subprocess, datetime, glob
sys.stdout.reconfigure(encoding="utf-8")
HERE = os.path.dirname(os.path.abspath(__file__))
PY = sys.executable
ENV = os.environ.get("SIF_ENV", "C:/Users/iceam/dev/safeguard-contest-mvp/.env.local")
OUT = os.environ.get("SIF_OUT", "C:/Users/iceam/dev/ra-samples-public/manual/sif_api")
ZEUS = "C:/Users/iceam/.config/zeus/zeusctl.py"
os.makedirs(OUT, exist_ok=True)
kst = datetime.datetime.now(datetime.timezone.utc) + datetime.timedelta(hours=9)
LOG = os.path.join(OUT, "weekly_%s.log" % kst.strftime("%y%m%d"))


def sh(args):
    p = subprocess.run([PY] + args, capture_output=True, text=True, encoding="utf-8", errors="replace", env=dict(os.environ, PYTHONIOENCODING="utf-8"))
    with open(LOG, "a", encoding="utf-8") as f:
        f.write("$ " + " ".join(os.path.basename(a) for a in args) + "\n" + p.stdout + p.stderr + "\nrc=%d\n" % p.returncode)
    return p.returncode, p.stdout


def notify(msg):
    subprocess.run([PY, ZEUS, "send", msg], capture_output=True)


rc, out = sh([os.path.join(HERE, "sif_api_refresh.py"), ENV, OUT])
if rc != 0:
    notify("[SafeClaw SIF 주간갱신] 수집 실패 rc=%d — 로그 %s" % (rc, LOG))
    sys.exit(rc)
latest = sorted(glob.glob(os.path.join(OUT, "sif_api_*.json")))[-1]
rc, out = sh([os.path.join(HERE, "sif_api_sync.py"), "prod", latest])
line = next((l for l in out.splitlines() if l.startswith("회차")), out.strip()[-200:])
if rc != 0:
    notify("[SafeClaw SIF 주간갱신] 운영 적재 실패 rc=%d — 로그 %s" % (rc, LOG))
    sys.exit(rc)
changed = ("'신규': 0," not in line) or ("'사라짐': 0," not in line)
# data.go.kr 파일 데이터셋 새 판 감시(재적재는 사람이)
frc, fout = sh([os.path.join(HERE, "file_dataset_watch.py"), os.path.join(OUT, "file_datasets_state.json")])
fline = (fout.strip().splitlines() or ["파일데이터셋 확인 실패 rc=%d" % frc])[-1]
fail = next((l for l in fout.splitlines() if l.startswith("확인 실패")), "")
notify("[SafeClaw 주간갱신] SIF %s%s\n%s%s" % (line, " — 변동 있음: python sif_api_apply.py prod 로 미리보기 후 --apply" if changed else " — 변동 없음",
                                              fline, ("\n" + fail) if fail else ""))
