# KRAS 기준 분류표 (016)

안전보건공단 산업안전포털 KRAS 조회 화면의 분류(업종·공정·표준 유해위험요인·기인물·고위험 사례)를
내부 가공 기준으로 쌓고, 우리 SIF(`safety_reference_items` sif-case)와 잇는다. 공단 문구는 화면에 그대로 내지 않는다.

1. `kras_extract.py <OUT>` → `kras_extract2.py <OUT>` — 로그인된 런처 크롬(CDP 9345)에서 인증 헤더를 빌려 **조회 API 만** 부른다. 0.3초 간격·단일 스레드.
2. `sif_match.py <OUT> <sif_map.json>` — 운영 SIF 를 읽어(읽기 전용) KRAS 코드와 맞춘다. 못 맞춘 칸은 null.
3. `kras_load.py <local|prod> <OUT> <sif_map.json>` — 016 표에 적재. 운영은 배치 100행·1.5초·1,000행마다 health(261101 장애 규칙). 재실행해도 중복 없음.

수집본(json)은 저장소에 넣지 않는다. 261124 수집본 위치 = `dev/ra-samples-public/manual/kosha_kras_261124/classification/`.

4. 기인물 정리(017): `agent_prep.py` → 세 모델 독립 분류(PROMPT 는 수집본 폴더 agent_terms/) → `agent_merge.py` 다수결 → 이견만 판정 모델 → `agent_load.py <local|prod>`.
