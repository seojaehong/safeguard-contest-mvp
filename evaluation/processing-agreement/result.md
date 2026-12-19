# 작업자 명부와 공유 링크 동의 절차

2026-12-18 · feat/processing-agreement · 커밋 없이 작업 트리에 유지

## 적용 전 확인

현재 `app/terms/page.tsx:11`과 `app/terms/page.tsx:36`에는 2026년 12월 16일 시행본이 있고 별지와 `id="annex"`가 없다. 실제 동의를 받기 전에 12월 24일 시행본의 별지와 링크 대상을 반영해야 한다. 약관 본문은 수정하지 않았다. 마이그레이션은 파일만 만들었다. 운영 DB와 Vercel은 변경하지 않았다.

## 변경 파일과 시작 줄

| 위치 | 변경 |
|---|---|
| `supabase/migrations/026_processing_agreements.sql:1`, `:11` | 사업장·버전별 한 행으로 제한했다. RLS(행별 접근 제어)는 소유자의 조회와 본인 명의 입력만 허용한다. |
| `lib/supabase-admin.ts:18` | 동의 기록의 조회·입력 타입을 추가했다. |
| `lib/processing-agreement.ts:1` | 현재 버전, 두 가지 서명 자격, 동의가 필요한 409 응답 판별을 공유한다. |
| `lib/processing-agreement-store.ts:8` | 사업장과 현재 버전으로 확인한다. 미동의는 409, 조회 실패는 500으로 쓰기를 막는다. |
| `app/api/processing-agreement/route.ts:24`, `:37` | GET은 명부와 같은 첫 소유 사업장 기준으로 동의 여부만 조회한다. POST는 기존 작업공간을 확인하고 소유자·버전·자격을 검증한다. 중복 동의 시 첫 기록을 유지한다. |
| `app/api/workers/route.ts:78` | 작업자 추가·수정 전 검사한다. |
| `app/api/workpacks/[id]/share-sessions/route.ts:114` | 실제 공유 세션 생성 경로에서 수신자 조회 전에 검사한다. 조회와 중지, 수신자 열람·확인 경로는 유지한다. |
| `components/ProcessingAgreementCard.tsx:24`, `:63`, `:90` | 로그인한 사용자의 동의 상태를 서버에서 확인한다. 서명 자격과 별지 동의를 모두 선택해야 제출할 수 있다. |
| `app/globals.css:7047` | 동의 카드의 글꼴, 간격, 화면 너비와 색상을 지정했다. |
| `components/CurrentWorkpackModules.tsx:1916`, `:2048`, `:2076`, `:2272` | 현재 명부와 전파 화면에서 카드를 표시하고 명부 저장 중 동의가 필요하면 다시 표시한다. |
| `components/FieldOperationsWorkspace.tsx:906`, `:1116`, `:1284`, `:1311` | 작업공간의 공유·명부에서 카드를 사용한다. 저장을 제한해도 이력 다운로드는 가능하다. |
| `lib/workflow-share-client.ts:664`, `components/WorkflowSharePanel.tsx:904`, `:1134`, `:1197` | 동의가 필요한 409만 구분해 카드를 다시 표시한다. 동의 후 자동으로 외부 전송하지 않는다. |
| `tests/workers-route-site-boundary.test.ts:129`, `:153`, `:161`, `:170`, `:184` | 미동의, 동의 후 저장, 비소유자, 자격·버전, 조회 오류와 명부 읽기를 검증한다. |
| `tests/workpack-share-authority-routes.test.ts:892`, `:904`, `:1070` | 동의 없이 공유 이력 조회·취소가 가능하고 새 세션 생성은 막히는지 확인한다. |
| `tests/workflow-share-client.test.ts:142`, `tests/workspace-share-mobile-browser.test.ts:936` | 다른 409와의 구분을 시험하고 기존 모바일 전송 시험에 동의 완료 응답을 추가했다. |
| `evaluation/frontend-audit-runner-port-v2-2026-07-11/static-audit.json:5`, `evaluation/frontend-audit-runner-port-v2-2026-07-11/browser-evidence-lag.json:585` | 정적 감사 결과와 전체 브라우저 보고서가 갱신 전인 사유를 기록했다. |

## 확인 결과

- TypeScript 종료 코드 0. 관련 Vitest 11개 파일 270개 통과. 프런트엔드 정적 감사 위반 0건, 누락 0건.
- Chromium에서 합성 응답으로 375px와 1280px의 동의 카드, 선택 조건, 제출, 재방문, 재표시와 가로 넘침을 확인했다. 전체 Next.js 모바일 시험은 임시 정션을 생성하므로 실행하지 않았다. 실제 DB에서의 RLS 검증과 전체 브라우저 매트릭스 실행은 포함하지 않았다.
- 이 폴더에 `install.log`, `tsc.log`, `vitest.log`, `frontend.log`, `browser.log`, `card-375.png`, `card-1280.png`를 남겼다.

