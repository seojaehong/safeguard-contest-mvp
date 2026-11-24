# KRAS 수동 갱신 절차 (261124 실측)

KRAS(산업안전포털 위험성평가) 조회 API는 공개 오픈 API가 아니라 화면용 내부 API라 **로그인 세션**이 있어야 한다.
그래서 주간 자동 갱신(`sif_weekly.py`)에 넣지 않고, 분기 1회쯤 사람이 로그인한 뒤 수동으로 확인한다.
조회(select*)만 부른다. 저장·등록 호출 금지.

## 대상

| 자료 | API(`/api/portal24/bizC/` 뒤) | 261124 기준 |
|---|---|---|
| 고위험사례 | `CRSBA01003/selectHighRiskPopList` body `{"jobCn":"","dsstrIndctnFctrCn":"","rsknsDcrsMsrsCn":""}` | 5,963건, 최근 재해일 2024-01-03 |
| 표준 유해위험요인 | `CRSBA01013/selectSclsf` → `selectSclsfDtl` → `selectJobProcs` → `selectStdFactor` | 20,116 |
| 업종·공정·기인물 | `CRSBA01002/selectIndustryPopList`, `CRSBA01003/selectComboList` | 767·3,193·202 |

고위험사례는 SIF와 사실상 같은 자료다(사례번호 체계 같음, 건수 근사). SIF는 data.go.kr API로 주간 갱신되므로 KRAS 고위험사례는 「KRAS 코드가 붙은 판」 확인용이다.

## 순서 (Claude in Chrome 탭)

1. Claude가 탭을 열고 `https://portal.kosha.or.kr/` → 로그인 → 사업자 → 「안전보건공단 로그인」 공동인증서까지 띄운다.
2. **사람이** 사업자등록번호·인증서·암호를 넣고 확인, 로그인 뒤 선택 창까지 마친다. (Claude는 인증서 암호를 입력하지 않는다)
3. Claude가 같은 탭에서 KRAS 화면 링크를 눌러 화면이 스스로 API를 부르게 하고, 그 요청의 헤더(`Accept`·`Content-Type`·`Authorization`·`chnlId`)를 **페이지 안 변수에만** 잡는다. 값은 출력하지 않는다.
   - 헤더 없이 `fetch` 하면 401, `Authorization`만 붙이면 `result: fail` — `chnlId`까지 같이 보내야 한다.
4. 잡은 헤더로 동기 XHR 조회 → 페이지 안에서 건수·최근 재해일·지문(키 정렬 JSON, 사례번호 정렬 SHA-256 앞 6바이트)을 계산한다.
5. 로컬 직전 판에 같은 지문을 `hr_hash` 방식으로 계산해 비교한다(`python kras_hr_fingerprint.py <highrisk.json>`).
   - 같으면 끝. 다르면 탭에서 JSON 을 내려받아(사용자 확인) `classification/highrisk_YYMMDD.json`으로 두고 사례번호 기준 증감을 본 뒤 `kras_load.py` 의 고위험 부분만 재적재한다.
6. 탭을 닫는다.

## 로컬 지문 계산

브라우저와 같은 규칙: 각 레코드를 키 정렬 JSON(`json.dumps(..., ensure_ascii=False)`, 값은 `separators=(",",":")`)으로 만들고 `sifNo` → 레코드 순으로 정렬해 줄바꿈으로 잇고 SHA-256. 사례번호 목록 지문도 따로 낸다.

## 런처 창(9345) 방식이 안 되는 이유(261124)

- 런처 자동 로그인: KSign 확인 버튼 선택자는 `#kc_dialog_default` 로 고쳤으나(미커밋) 로그인 뒤 **선택 창** 단계가 없어 끝까지 못 간다.
- 사람이 로그인한 뒤에도 Playwright `connect_over_cdp` 가 웹소켓 연결에서 멈췄다(원인 미확인). → `kras_highrisk_refresh.py` 는 런처 창이 정상일 때만 쓴다.
