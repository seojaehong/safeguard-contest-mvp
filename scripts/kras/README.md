# KRAS 기준 분류표 (016)

안전보건공단 산업안전포털 KRAS 조회 화면의 분류(업종·공정·표준 유해위험요인·기인물·고위험 사례)를
내부 가공 기준으로 쌓고, 우리 SIF(`safety_reference_items` sif-case)와 잇는다. 공단 문구는 화면에 그대로 내지 않는다.

1. `kras_extract.py <OUT>` → `kras_extract2.py <OUT>` — 로그인된 런처 크롬(CDP 9345)에서 인증 헤더를 빌려 **조회 API 만** 부른다. 0.3초 간격·단일 스레드.
2. `sif_match.py <OUT> <sif_map.json>` — 운영 SIF 를 읽어(읽기 전용) KRAS 코드와 맞춘다. 못 맞춘 칸은 null.
3. `kras_load.py <local|prod> <OUT> <sif_map.json>` — 016 표에 적재. 운영은 배치 100행·1.5초·1,000행마다 health(261101 장애 규칙). 재실행해도 중복 없음.

수집본(json)은 저장소에 넣지 않는다. 261124 수집본 위치 = `dev/ra-samples-public/manual/kosha_kras_261124/classification/`.

4. 기인물 정리(017): `agent_prep.py` → 세 모델 독립 분류(PROMPT 는 수집본 폴더 agent_terms/) → `agent_merge.py` 다수결 → 이견만 판정 모델 → `agent_load.py <local|prod>`.

## SIF 주기 갱신 (261124, 마이그레이션 018)

- 출처: 공공데이터포털 OpenAPI 15161362 `/B552468/sifArchive/view` — 이용허락범위 제한 없음.
  기존 파일판(15140383, 공공누리 3유형) 6,032건과 칸 단위 전부 일치(`sif_api_compare.py`).
- `sif_api_refresh.py <env> <OUT>` 검색어 합집합으로 전량 수집 → `sif_api_YYMMDD.json`
- `sif_api_sync.py <local|prod> <json> [match.json]` 018 표에 회차 기록(신규·유지·사라짐). 기존 표는 안 씀.
- `sif_weekly.py` 위 둘 + 텔레그램 알림. 작업 스케줄러 `SafeClaw\SIF_weekly` 매주 월 07:30.
  신규·사라짐이 나와도 `safety_reference_items` 반영은 사람이 확인한 뒤 따로 한다.
- KRAS(로그인 필요) 고위험사례·표준 위험요인은 자동 갱신 대상이 아니다 — `kras_highrisk_refresh.py` 수동.
- 주간 작업은 SIF 다음에 `file_dataset_watch.py` 로 data.go.kr 파일 데이터셋 9종의 새 판(파일 이름 끝 기준일)을 본다. 상태 = `<OUT>/file_datasets_state.json`. 재적재는 사람이.
- SIF 신규 반영 = `sif_api_apply.py <local|prod>`(미리보기) → `--apply`. 사라진 사례는 목록만, 지우지 않는다.
- 업무상 질병사례 API(15163160, callApiId=1180) 수집기 = `work_disease_refresh.py`. 🔴 현재 키는 활용신청 전(403 SERVICE_KEY_IS_NOT_REGISTERED) — 승인 뒤 주간 작업에 붙인다.
- KRAS(로그인 필요) 수동 갱신 = `KRAS_수동갱신_절차.md`, 지문 = `kras_hr_fingerprint.py`.
