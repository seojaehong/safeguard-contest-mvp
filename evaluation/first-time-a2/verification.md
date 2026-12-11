# 처음 만들어요 A2 검증 기록

기준 커밋은 `f63e3c84`다. 행별 답의 값과 출처는 화면과 비회원 이어 쓰기에 저장한다. 회원과 비회원의 생성 요청은 `toSubmittedPresence`를 함께 사용한다.

## 게이트 결과

| 직접 실행한 검사 | 결과 |
| --- | --- |
| TypeScript 전체 프로젝트 | 종료 코드 0 |
| A2 Chromium 수락 시험 | 20개 통과 |
| `affected_tests.mjs f63e3c84` 선정 37개 파일 | 321개 통과, 9개 실패, 19개 건너뜀. 별도로 9개 파일에서 브라우저 시험 종료 후 임시 폴더 정리 오류가 발생했다. |
| `tests/acceptance`와 `tests/first-time*` 전체 28개 파일 | 441개 통과, 4개 실패, 1개 건너뜀 |
| 행 모델·회원 생성·표준 엑셀 경계 3개 파일 | 32개 통과 |

위 검사는 대상이 겹친다. 실행 요약과 실패 시험 이름은 [gates.log](gates.log)에 있다. 정적 화면 감사의 위반은 0건이다. A2 화면은 Chromium 수락 시험으로 확인했으며, 전체 화면 브라우저 감사의 지연 기록을 갱신했다.

선정 시험의 실패 9건 중 4건은 아래 v1 단언이다. 나머지는 Windows 격리 시험의 임시 폴더 정리 3건, 지식 화면의 안전 참고자료 통계 조회 1건, 문서 편집기에서 「현장·작업」 문구를 찾는 검사 1건이다. 지식 화면 오류는 기준 커밋에서도 재현됐다. 문서 편집기 단언은 기준본과 변경본 각각 단독 재실행에서 통과했고, 두 실행 모두 임시 폴더 정리에서 `EPERM`이 발생했다.

## 조각별 파일

| 조각 | 변경 파일 |
| --- | --- |
| 행 모델, 편집, 확정, 현장 확인 | `lib/risk-v0/first-time/row-answers.ts`, `tests/first-time-row-answers.test.ts` |
| v2 저장, v1 읽기, 이전 표시 보호 | `lib/risk-v0/first-time/carry.ts`, `tests/first-time-carryover-workspace.test.ts` |
| 질문과 제안본 연결 | `components/RiskFirstTimeFlow.tsx`, `components/RiskFirstTimeProposal.tsx`, `lib/risk-v0/first-time/proposal.ts`, `tests/first-time-industry-ui.test.ts` |
| 출력 경계 | `tests/risk-v0-first-time-create.test.ts` |
| 화면 변경에 따른 감사 기록 | `evaluation/frontend-audit-runner-port-v2-2026-07-11/static-audit.json`, 같은 폴더의 `browser-evidence-lag.json` |

## 바꾼 기존 시험

| 파일 | 시험 이름 | 이유 |
| --- | --- | --- |
| `tests/first-time-carryover-workspace.test.ts` | 비회원이 직접 고른 위험과 표시를 저장한 뒤 로그인 문서로 이동한다 | 로그인 직전 v2 패킷의 네 행에 기록된 값·출처와 선택한 유사 위험을 확인한다. |
| `tests/first-time-industry-ui.test.ts` | 묶음을 다시 열어 있거나 없는 위험만 확인하고 나머지는 현장 확인으로 남긴다 | 첫 진입의 기본 체크를 확인하고 일부를 직접 해제한다. 재열기에서 반대 값을 보존하는지, 최종 요청이 같은지 확인한다. |
| 같은 파일 | 묶음에서 아무것도 체크하지 않고 넘기면 현장 확인 안내를 띄우고, 다른 질문 열기·이전에서 지운다 | 기본 체크를 직접 모두 해제해 현장 확인 안내가 뜨는 조건을 만든다. |
| 같은 파일 | 여러 일의 같은 위험은 한 번 묻고 이전 회차가 있으면 평가 종류를 보존한다 | 건너뛰기 버튼의 새 이름을 사용한다. |
| 같은 파일 | 제안본의 두 답만 보존해 나머지 질문을 보류하고 만든다 (guest=%s) | 회원·비회원 두 경우에 새 건너뛰기 버튼을 사용한다. |
| 같은 파일 | %ipx 조회·검색·다 해요·직접 입력·생성·고치기 | 390px·1366px에서 새 건너뛰기 버튼을 사용한다. |

## 시험 의문

SPEC 합격 기준 8은 새 저장 형식을 v2로 정한다. 아래 보호 시험 4건은 새로 저장한 패킷을 v1과 비교한다.

- `tests/acceptance/first-time-carry.acceptance.test.ts:86`과 `:99`에서 저장 패킷 전체를 v1과 대조한다. 해당 시험은 「공개 키와 유효기간을 사용하고 답과 저장 시각을 한 키에 기록한다」와 「직접 적은 일이 서른 자를 넘으면 앞 서른 자만 저장한다」다.
- `tests/acceptance/first-time-guest-carryover.acceptance.test.ts:278`에서 `saved.v`에 1을 요구한다. 「비회원 초안에서 이어서 저장하면 현재 답을 탭에 남기고 로그인 문서만 요청한다」와 「비회원이 일을 빼고 제안본을 다시 받으면 사라진 행의 표시를 저장하지 않는다」가 이 단언을 공유한다.

## 출력 경계

합성 위험 4개에 있음·없음·현장 확인·미응답을 하나씩 배정했다. 비회원 초안과 회원 원장에서 같은 순서로 3행이 남았다. 표준 엑셀 작업자에게 전달한 내용에서 그 3행의 대책과 제외한 위험의 부재를 확인했다. 시험은 메모리 원장과 모의 오피스 작업자를 사용했다.
