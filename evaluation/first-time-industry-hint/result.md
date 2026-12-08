# PR #181 사업자번호 조회 업종 추천 수정 결과

브랜치 `fix/first-time-industry-hint`, 수정 기준 `d7989709`. 저장소의 업종 선택지 285개와 합성 공단 응답으로 확인했다.

| 요청 | 바꾼 곳 | 회귀시험과 확인 결과 |
|---|---|---|
| 1. 표준산업분류 10차 | `lib/risk-v0/first-time/industry-search.ts`의 `restaurantId`, `suggestIndustries` | `이름 없이 고용 코드 %s이면 %s이 첫 추천이다`에서 56111~56114 한식, 56121 중식, 56122·56130·56141·56199 그 밖의 음식점을 확인했다. `음료점은 그 밖의 음식점과 음식및숙박업을 함께 제시한다`에서 56221의 두 ID와 순서를 확인했다. `음식점 분기에서는 명시된 한식·중식을 코드보다 먼저 쓴다`에서 이름·코드 충돌을 양방향으로 확인했다. |
| 2. 음식점 분기 | 같은 파일의 `suggestIndustries` | `숙박 고용 코드는 음식점 힌트보다 먼저 판단하고 산재 코드 91002를 보존한다`에서 ‘음식 및 숙박업’에 고용 55101이 있으면 `[91002]`, 고용 코드가 없으면 `[91002, other, korean]`을 확인했다. |
| 3. 서버 음식점 판정 | `lib/risk-v0/first-time/workplace-lookup.ts`의 `restaurantHint`, `lib/risk-v0/ledger-api.ts`의 `POST workplace` | `음식점·음료점 고용 코드를 읽고 음식물류 폐기물은 제외한다`에서 한식 면 요리·커피·폐기물 사례를 확인했다. `tests/risk-v0-first-time-create.test.ts`의 기존 조회 라우터 시험에도 이름 없이 56221만 넘겨 응답의 `restaurant: true`를 확인했다. |
| 4. 산재 코드 정확 일치 | `industry-search.ts`의 `normalizeAccidentCode`, `suggestIndustries` | `산재 코드는 숫자 다섯 자리로 맞추며 건설 공종 C 번호로 확장하지 않는다`에서 역순 선택지와 축약 코드, 00004를 확인했다. `기타 기계 제조는 이름으로 21836, 산재 코드가 있으면 21831 다음에 이름 후보를 둔다`에서 중복 없는 세 후보를 확인했다. |
| 5. 이름과 건설업 | `industry-search.ts`의 `findIndustries`, `suggestIndustries` | `원문 완전일치를 우선하고 이름 보충 후보 중 질문 없는 업종은 뒤에 둔다`, `여덟 선택지까지는 낱말 하나로, 아홉 곳부터는 다른 낱말도 겹쳐야 추천한다`, `음식점·화물 운송 이름에 수식어나 공통 낱말만 같은 업종을 넣지 않는다`, `건설 고용 코드 %s에는 이름으로 건설 공종을 추천하지 않는다`로 확인했다. 건설 41221·42121은 모두 빈 추천이다. |
| 6. 보험 행 병합 | `workplace-lookup.ts`의 `mergeRows` | `같은 사업장의 고용·산재 두 줄에서 고용 이름과 양쪽 코드를 보존한다`에서 산재 21831과 고용 29199를 확인했다. `산재 코드가 충돌하면 어느 줄이 먼저 와도 null이고 고용 이름·코드는 같은 줄에서 온다`에서는 산재 행 순서를 뒤집고 다른 고용 행도 섞어 확인했다. |
| 7. 화면 전달 | `tests/first-time-industry-ui.test.ts`의 합성 `/workplace` 응답 | `조회 응답의 산재 코드가 업종명과 다르면 코드 업종을 첫 번째 버튼으로 표시한다`에서 첫 버튼의 일반산업용기계장치(21831), 둘째 버튼의 기타산업용기계기구(21836)를 브라우저에서 확인했다. 이름만 쓰면 첫 버튼이 달라지고, 기존 구현처럼 코드 일치 한 건만 내면 둘째 버튼 단언이 실패한다. |
| 8. 저장소 규칙 | `AGENTS.md`의 ‘막는 장치’ 표 | 공단 코드 우선·산재 코드 정확 일치·흔한 낱말 단독 근거 금지 규칙 및 추천·서버·화면 시험 경로를 한 행에 기록했다. |

## 같은 입력으로 비교한 추천 순서

| 공단 응답 | d7989709 | 수정 후 |
|---|---|---|
| 그 외 기타 일반목적용 기계 제조업, 산재 21831·고용 29199 | 21831 | 21831, 21836, 21844 |
| 같은 이름, 코드 없음 | 21825, 21826, 21827 | 21836, 21844, 22404 |
| 한식 일반 음식점업, 코드 없음·음식점 힌트 꺼짐 | 91002 | 91002 |
| 일반 화물자동차 운송업, 코드 없음 | 50001 철도, 50002 삭도, 50003 항공 | 빈 추천 |
| 음식 및 숙박업, 산재 91002·고용 55101·음식점 힌트 켜짐 | other, korean, chinese | 91002 |

‘일반’은 실제 선택지 중 세 곳에만 등장한다. 이름이 ‘업’으로 끝나고 그 끝 낱말이 선택지에서 발견되면, 앞쪽 수식어 하나만 겹친 후보는 제외했다. 화물자동차 사례처럼 근거가 남지 않으면 직접 선택 안내로 넘어간다.

## 실행 결과

| 명령 | 결과 | 실행 로그 |
|---|---|---|
| `npm.cmd run -s typecheck` | `tsc --noEmit --incremental false` 종료 0, 오류 0개 | `%TEMP%/safeclaw-181-hint-final-type.log` |
| 아래 지정 Vitest 명령 | 12개 파일, 208개 시험 전부 통과, 101.76초, 종료 0 | `%TEMP%/safeclaw-181-hint-final-green.log` |
| `node node_modules/vitest/vitest.mjs run --maxWorkers=1 tests/frontend-route-coverage.test.ts` | 42개 통과, 36.28초, 종료 0. 현재 정적 지문과 브라우저 증거 조건 충족 | `%TEMP%/safeclaw-181-hint-route.log` |
| 수정 전 구현에서 회귀시험 선별 실행 (`-t`, 아래 명령) | 기존 56112 중식 분류를 포함해 20건 실패 재현. 필터에 든 나머지 3건 통과 | `%TEMP%/safeclaw-181-hint-red.log` |
| `d7989709`와 작업본의 `suggestIndustries`에 동일 선택지·합성 응답 입력 | 위 비교표 5건 확인 | `%TEMP%/safeclaw-181-hint-compare.log` |
| `git diff --check` | 종료 0 |  |

```powershell
node node_modules/vitest/vitest.mjs run --maxWorkers=1 tests/first-time-industry-suggest.test.ts tests/risk-v0-first-time-workplace.test.ts tests/risk-v0-first-time-create.test.ts tests/acceptance tests/first-time-industry-ui.test.ts tests/first-time-guest-ui.test.ts tests/first-time-carryover-workspace.test.ts tests/first-time-industry-search.test.ts
```

수정 전 실패 확인에 사용한 명령

```powershell
node node_modules/vitest/vitest.mjs run --maxWorkers=1 tests/first-time-industry-suggest.test.ts tests/risk-v0-first-time-workplace.test.ts tests/risk-v0-first-time-create.test.ts tests/first-time-industry-ui.test.ts -t '고용 코드|음료점|코드가|산재 코드|산재 두 줄|산재 두|음식점 분기|기타 기계|수식어|여덟 선택지|완전일치'
```
