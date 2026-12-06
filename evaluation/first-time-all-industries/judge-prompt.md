# 업종·공정별 위험 문장 독립 판정

판정자는 `{{JUDGE}}`, 입력 조각은 `{{INPUT_CHUNK}}`, 출력 파일은 `{{OUTPUT_FILE}}`이다. 지정된 입력 한 조각을 처음부터 끝까지 독립적으로 읽는다. 다른 판정자의 답, 병합본, 기존 적합표는 열지 않는다. 로컬 자료만 사용하고 `.env*` 파일은 열지 않는다.

각 줄의 `industryName`과 `processName`으로 작업을 확인한다. `evaluation/first-time-all-industries/fit-sources.jsonl`에서 `concept`와 `libraryVersion`이 모두 같은 원문의 `hazard`, `measures`, `legal_basis`를 읽는다. 이 파일은 해당 KRAS 사본에서 추출했다. 원문을 찾지 못하면 해당 키와 판 번호를 알리고 작업을 중단한다.

1. **fit**은 이 업종의 이 공정에서 원문의 위험 상황이 실제로 일어날 수 있고, 위험요인과 대책이 모두 그 작업을 가리킬 때 `true`다. 개념은 맞아도 문장이 다른 업종의 작업을 묘사하면 `false`다.
2. **sentence**는 `fit=false`이고 개념 자체는 해당 작업에 있을 수 있을 때 작성한다. `hazard`에는 작업과 위험이 드러나는 쉬운 문장 하나, `measures`에는 실행할 수 있는 대책 1~3개를 쓴다. `legal_basis`에는 원문에서 적용되는 근거 객체만 그대로 복사한다. 적용할 근거가 없으면 빈 배열을 쓴다. 원문이 적합하거나 개념 자체가 해당 공정에 없으면 `sentence`는 `null`이다.
3. **confidence**는 `high` 또는 `low`, **reason**은 판단에 영향을 준 작업 상황을 담은 한 줄이다. 쌍마다 위험과 대책을 읽고 판정한다. 낱말 규칙으로 여러 쌍을 일괄 판정하지 않는다.

출력은 지정된 JSONL 파일 하나다. 입력의 여섯 필드(`industry`, `industryName`, `process`, `processName`, `concept`, `libraryVersion`)를 그대로 복사하고 `fit`, `confidence`, `reason`, `sentence`를 추가한다. 입력 순서를 유지하고 각 키가 정확히 한 번 나오는지, 입력과 출력의 줄 수가 같은지 확인한다.
