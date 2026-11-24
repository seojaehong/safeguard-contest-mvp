"""data.go.kr 파일 데이터셋 판 감시 — 운영 DB 에 파일로 적재한 데이터셋이 새 판으로 바뀌었는지만 본다.
판 = 데이터셋 페이지에 적힌 파일 이름 「기관_데이터명_YYYYMMDD」(가장 많이 나온 것). 페이지 dateModified 는 참고로만 남긴다.
기준(LOADED) = 운영 safety_reference_sources 에 들어간 판(261124 조회). 상태파일에는 직전 회차에 본 판을 둔다.
재적재는 하지 않는다(파서가 데이터셋마다 달라 사람이 한다).
사용: python file_dataset_watch.py <상태파일.json>
출력 끝줄: 「파일데이터셋 새 판 N: …」 또는 「파일데이터셋 변동 없음」"""
import sys, json, os, re, time, collections, urllib.request, urllib.error
sys.stdout.reconfigure(encoding="utf-8")
STATE = sys.argv[1]
LOADED = {  # 데이터셋 id: 운영에 적재된 판
    "15090644": "국토안전관리원_위험요소프로파일_20260814",
    "15108262": "국토안전관리원_건설안전사고사례_20250630",
    "15170612": "한국산업안전보건공단_내부 위험성평가 정보_20251231",
    "15156225": "한국가스공사_KOGAS 위험성평가 표준모델_20240909",
    "15087276": "한국동서발전(주)_화학물질 위험성평가 리스트_20220801",
    "15138142": "한국승강기안전공단_위험예지훈련 목록_20240925",
    "15087828": None,  # 건설업 공종별 세부공정(운영 construction-process 626) — 적재 판 미기록, 첫 회차 값을 기준으로 둔다
    "15087796": None,  # 업종별 기계설비(운영 machinery 730) — 같음
    "15140383": None,  # SIF 파일판 — 갱신은 API 로 받으므로 참고만
}
state = json.load(open(STATE, encoding="utf-8")) if os.path.exists(STATE) else {}
out, newer, gone, failed = {}, [], [], []
for did, loaded in LOADED.items():
    url = "https://www.data.go.kr/data/%s/fileData.do" % did
    try:
        html = urllib.request.urlopen(urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0"}), timeout=60).read().decode("utf-8", "replace")
    except urllib.error.HTTPError as e:
        if e.code == 404:
            gone.append("%s(%s)" % (did, loaded or "?"))
        else:
            failed.append("%s(HTTP %d)" % (did, e.code))
        out[did] = state.get(did)
        continue
    except Exception as e:  # noqa: BLE001
        failed.append("%s(%s)" % (did, type(e).__name__))
        out[did] = state.get(did)
        continue
    names = collections.Counter(re.findall(r"[^\s\"'<>/]{2,80}_20\d{6}", html))
    cur = names.most_common(1)[0][0] if names else None
    mod = (re.search(r'"dateModified"\s*:\s*"([^"]+)"', html) or [None, None])[1]
    base = loaded or (state.get(did) or {}).get("version") or cur
    out[did] = {"version": cur, "page_modified": mod, "loaded": loaded or base}
    print(did, "| 적재", loaded or "(첫 회차 기준)", "| 현재", cur, "| 페이지수정", mod)
    d = lambda s: (re.search(r"_(20\d{6})$", s or "") or [None, None])[1]  # 판 = 끝의 기준일. 이름은 공백에서 잘릴 수 있다
    if d(cur) and d(base) and d(cur) != d(base):
        newer.append("%s %s→%s" % (did, base, d(cur)))
    time.sleep(0.5)
json.dump(out, open(STATE, "w", encoding="utf-8"), ensure_ascii=False, indent=1)
if failed:
    print("확인 실패:", ", ".join(failed))
msg = []
if newer:
    msg.append("새 판 %d: %s" % (len(newer), "; ".join(newer)))
if gone:
    msg.append("페이지 없음(404) %d: %s" % (len(gone), ", ".join(gone)))
print("파일데이터셋 " + (" / ".join(msg) if msg else "변동 없음"))
