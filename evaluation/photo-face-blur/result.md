# SafeClaw 현장 사진 얼굴 흐림 검증

## PR #232 검수 반영 · 2026-12-19

`feat/photo-face-blur`의 `efda7d68` 기준 미커밋 변경이다. 검수 원문 `D:/Users/iceam/dev/_reviews/261219_pr231_232/astra/result.md`의 PR 1 절을 대조했다. 아래 시험은 각각 해당 수정 전에 실패를 확인했다.

| 지적 | 반영 위치와 동작 | 회귀 시험 |
|---|---|---|
| P1 얼굴 검출 누락 | `lib/photo-face-detector.ts:43–63`에서 내장 검출이 빈 배열이면 MediaPipe로 다시 검사한다. 두 결과가 모두 비면 확인 없이 JPEG 사본을 준비한다. `lib/photo-client-resize.ts:11,32–42,67–69`의 공통 안내에 누락 가능성과 사람·이름표 촬영 주의를 명시했다. | `tests/photo-client-resize.test.ts:47` — `rechecks a native miss and skips consent only after successful detection`. `tests/risk-photo-proposal.test.ts:291` — `detects a public-domain synthetic face using only local MediaPipe assets` |
| P2 무응답 | `lib/photo-face-detector.ts:4–40,47–70`, `lib/photo-face-worker.ts:6–30`. 초기화는 15초, 한 장의 내장 검출과 MediaPipe 검출 합계는 8초로 제한한다. 동기식 모델은 워커에서 실행한다. 워커 오류나 시간 초과 시 종료하고 캐시를 비운다. 검출 시간 초과는 사진 묶음의 전송 확인으로 이어진다. | `tests/photo-client-resize.test.ts:57` — `asks on stalled %s and retries cleanly` (native, initialization, inference). `tests/risk-photo-proposal.test.ts:262` — `requires fresh consent on detection failure and never falls back to the PNG` |
| P2 기존 결과·선택 유실 | `components/SafeGuardCommandCenter.tsx:961–963,1041–1043,1226–1250`. 사진 준비와 분석의 취소 처리를 분리했다. 새 사진 준비가 끝나야 재분석을 시작하고 그때 기존 선택을 초기화한다. 취소·디코딩 실패 시 요약, 첨부, 추가·무시 상태를 유지한다. | `tests/risk-photo-proposal.test.ts:170` — `preserves analysis and both decisions on %s` (cancel, decode) |
| P2 변환 파일명 충돌 | `lib/photo-client-resize.ts:51–65`, `components/SafeGuardCommandCenter.tsx:1231`. 기존 첨부와 이번 선택의 JPEG 이름을 대소문자와 공백을 정리해 비교한다. 중복이면 확장자 앞에 번호를 붙인다. `lib/operation-improvements.ts:799–805`의 실제 후보 키 함수로 동일 문구 후보를 비교했다. | `tests/photo-client-resize.test.ts:76` — `keeps equal hazard text independently selectable across JPEG name collisions` |
| P2 모바일 실패 안내 | `components/SafeGuardCommandCenter.tsx:1232–1244,1999–2004`. 사진을 읽거나 JPEG로 변환하지 못하면 첨부 버튼 위에 `role="alert"`로 알린다. 390×844 화면 안에 안내 전체가 들어오는지 확인한다. | `tests/risk-photo-proposal.test.ts:191` — `shows a visible preparation alert at 390px without an upload` |
| P3 동영상 미적용 오표시 | `lib/video-hazard-browser.ts:165–182`. 실제 모자이크 수를 사용한다. 검출 상자가 있는데 하나라도 적용되지 않으면 `unavailable`로 두어 업로드 전에 확인한다. | `tests/video-hazard-frames.test.ts:23` — `does not claim a blurred video scene for an off-screen box` |

### 재검증

- Vitest를 12개 파일에서 실행했다. 중복을 제외한 145개 시험에서 각각 통과를 확인했다. 한 번에 전부 통과한 결과는 아니다.
- `review-area.log`에서 사진·동영상·TBM 등 10개 파일 87건과 경로 검사 39건이 통과했다. `review-unit.log`는 그중 8개 파일 82건을 따로 재검사한 로그다.
- `review-proposal.log`에서 문서 생성과 사진 제안 12건이 통과한 후 페이지 이동과 브라우저 종료가 지연됐다. 나머지 4건과 종료 처리는 `review-proposal-tail.log`에서 통과했다. 로컬 웹 페이지용 Vite 번들은 화면별로 분리하고 워커 파일도 같은 출처에서 제공했다.
- `tests/frontend-route-coverage.test.ts:18–22`에서 화면 지문 이력을 포함하는 검사 코드가 Windows 명령줄 길이 제한을 넘었다. Node 표준입력으로 바꾸고 판정식과 시험 제한 시간은 유지했다. `review-route-final.log`에서 지문·인벤토리·보고서 대조, `review-route-tail.log`에서 HTTP 상태와 최종 URL 검사를 통과했다. `review-route-retry.log`의 경계 오류 검사와 `review-lag.log`의 지문 이력 검사도 각각 통과했다. 해당 로그와 `review-audit.log`는 모두 이 보고서와 같은 폴더에 있다.
- `node node_modules/typescript/bin/tsc --noEmit -p .` 종료 코드 0. `evaluation/photo-face-blur/review-tsc.log`에 기록했다.
- 프런트엔드 정적 감사에서 위반과 경로 누락이 각각 0건이다. `evaluation/frontend-audit-runner-port-v2-2026-07-11/static-audit.json:5`과 같은 폴더의 `browser-evidence-lag.json:591–594`에 지문 `c75aef762a63164822e93c8d1de86f56e2036fb602285472acf2c9755032767c`를 반영했다. 전체 브라우저 매트릭스는 재생성하지 않았다.
- Chromium의 로컬 시험 페이지에서 내장 검출을 빈 배열로 설정하고 실제 MediaPipe 모델로 합성 얼굴을 두 번 검출했다. 분석 API 응답은 시험용이다. 두 검출기 모두 얼굴을 놓칠 수 있고 이름표는 흐리지 않는다.
- 수정 전 실패 로그는 `evaluation/photo-face-blur/`의 `red-native.log`, `red-timeout.log`, `red-keys-video.log`(후보 키), `red-ui-video.log`(취소·디코딩 실패·모바일·동영상)에 있다. 보호 경로 `tests/acceptance/**`는 수정하지 않았다.

---

## 검수 전 최초 구현 기록

아래 위치·번들 크기·측정값은 워커 도입 전 기록이다.

2026-12-19 · 작업 트리 기준 · 비교 기준 HEAD `4e170eaf`

## 전송 경로

| 파일과 줄 | 처리 |
|---|---|
| `lib/photo-face-detector.ts:3–26` | 내장 FaceDetector를 먼저 시도한다. 없거나 실패하면 MediaPipe Tasks Vision 0.10.21을 동적으로 불러온다. 최초 초기화 결과를 재사용한다. |
| `lib/video-face-blur.ts:13–33` | 화면과 겹치지 않는 상자를 확장 전에 제외하고 머리와 목까지 확장한 상자를 경계에 맞춰 자른다. |
| `lib/photo-client-resize.ts:11–48` | 안내문과 사진 처리. 회전을 반영해 긴 변 최대 1,600px로 그린 후 얼굴을 모자이크하고 JPEG로 다시 인코딩한다. 작은 사진도 같은 처리를 거친다. |
| `lib/photo-client-resize.ts:52–61` | 사진을 한 장씩 준비한다. 검출 오류가 하나라도 있으면 해당 선택 묶음의 전송을 확인한다. 취소·선택 변경·디코딩 실패·JPEG 생성 실패 시 사본을 전달하지 않는다. |
| `components/RiskPhotoHazardPanel.tsx:65–93,120–156` | 처음 만들어요와 고치기에서 사본으로 요청하고 미리보기와 묶음의 얼굴 개수를 표시한다. 0곳은 숨긴다. |
| `components/DailyTbmWorkspace.tsx:96–121,187–190` | 오늘 사진 선택, 취소, 미리보기와 분석에 같은 처리 경로를 적용한다. |
| `components/SafeGuardCommandCenter.tsx:1181–1202,1228–1246,2077` | 문서 생성의 현장 사진을 사본으로 첨부하고 재분석 시에도 재사용한다. 화면에 연결되지 않은 개선 전후 사진 첨부 함수에도 같은 처리를 적용했다. |
| `lib/operation-improvements.ts:224–227,602` | 기존 분석 요청은 준비한 JPEG만 photos 항목에 넣는다. |
| `next.config.mjs:58,146` | 기존 CSP가 보고 전용이고 script-src에 unsafe-eval이 있어 설정을 변경하지 않았다. |

검출 실패 후 사용자가 동의한 경우에도 원본 파일을 전송하지 않는다. 얼굴이 없다고 판단한 경우와 같이 캔버스 JPEG만 보낸다. 원본 파일명에서 확장자 앞부분은 유지한다. 얼굴을 놓칠 수 있고 이름표는 흐리지 않는다. 원본은 선택한 브라우저 안에서만 읽는다.

## 용량과 측정 조건

`node evaluation/photo-face-blur/measure.mjs`로 같은 Vite 설정에서 처음 만들어요 시험 페이지의 HEAD와 현재 JS를 비교했다. 운영 Next.js 빌드나 실제 통신량을 측정한 값은 아니다. gzip은 각 파일을 개별 압축한 값이다.

| 항목 | 원본 바이트 | gzip 바이트 |
|---|---:|---:|
| 첫 화면 JS 변경 전 | 1,206,878 | 346,591 |
| 첫 화면 JS 변경 후 | 1,209,673 | 347,541 |
| 첫 화면 증가량 | 2,795 | 950 |
| 지연 로딩 vision_bundle | 135,229 | 39,594 |
| BlazeFace short-range float16 v1 | 229,746 | 199,218 |
| SIMD WASM과 로더 | 9,778,316 | 2,976,236 |
| 비 SIMD WASM과 로더 | 9,652,775 | 2,971,452 |

두 WASM 중 하나만 요청한다. 내장 검출기가 없는 브라우저에서 처음 선택할 때 SIMD 기준 지연 모듈·모델·WASM·로더의 합계는 10,143,291바이트, gzip으로 3,215,048바이트다. 로더와 WASM 4개는 설치 패키지의 원본과 바이트 단위로 대조했다.

## 출처

- [Google MediaPipe Face Detector](https://ai.google.dev/edge/mediapipe/solutions/vision/face_detector/web_js), [BlazeFace 모델 파일](https://storage.googleapis.com/mediapipe-models/face_detector/blaze_face_short_range/float16/1/blaze_face_short_range.tflite), [패키지](https://www.npmjs.com/package/@mediapipe/tasks-vision/v/0.10.21). Apache-2.0 전문과 출처를 `public/mediapipe/LICENSE.txt`, `public/mediapipe/NOTICE.txt`에 동봉했다. 서비스 실행 시 위 출처에 접속하지 않는다.
- [Wikimedia Commons의 This Person Does Not Exist example.jpg](https://commons.wikimedia.org/wiki/File:This_Person_Does_Not_Exist_example.jpg). StyleGAN2 합성 얼굴, Lallint 업로드, 공개 도메인 표기. 1,024×1,024 원본 464,641바이트를 `tests/fixtures/stylegan2-face.jpg`로 보관한다. 원본 SHA-1 `c958568ff4ade1e3144be3cc1d6bcfcba0f73200` 일치.

## 증거

- `tests/photo-client-resize.test.ts:50`에서 여러 얼굴과 경계를 벗어난 상자의 적용 수를 검증한다.
- `tests/risk-photo-proposal.test.ts:114,155,169,198`에서 원본과 요청 본문을 비교하고 썸네일 JPEG 바이트 일치, 실제 모자이크 픽셀, EXIF 제거, 실패 시 취소와 동의, 실제 모델 검출과 재사용을 확인한다. 분석 API 응답은 로컬에서 대체했다.
- `tests/workspace-tbm-browser.test.ts:52,90–97` 및 사진 제안 시험에서 390px 가로 넘침을 검사했다. `tests/risk-ledger-photo-browser.test.ts`는 오프라인 모드에서 실행했다.
- `evaluation/frontend-audit-runner-port-v2-2026-07-11/static-audit.json:5`와 `browser-evidence-lag.json:585` 마지막 항목에 화면 지문을 반영했다. 전체 브라우저 매트릭스는 이전 결과를 유지했다.

## 실행 결과

- Chromium에서 합성 사진 한 장의 파일 선택 change 이벤트부터 분석 fetch 호출 직전까지 Performance API로 측정했다. 최종 순차 실행에서 모델 초기화 포함 **959.4ms**, 재사용 **131.1ms**였다. 앞선 두 실행에서는 각각 845.6ms와 141.3ms, 988.9ms와 140.3ms였다. 각각 한 장씩이며 외부 네트워크와 서버 분석 시간은 포함하지 않는다. 로컬 Playwright가 배포 파일을 제공하며 브라우저 시험에서는 SDK 모듈이 시험 번들 안에 있다.
- `node node_modules/typescript/bin/tsc --noEmit -p .` 종료 코드 0. 설치 중 누락됐던 Next.js 파일은 잠금 파일의 무결성 값과 대조한 15.5.25 패키지에서 복구했다.
- `npm.cmd run -s audit:frontend-consistency` 종료 코드 0, 위반 0건, 누락 0건. 브라우저 보고서 차이 기록은 `evaluation/frontend-audit-runner-port-v2-2026-07-11/browser-evidence-lag.json:585`에 있다.
- 측정과 검사 로그는 이 폴더의 `bundle.log`, `tsc.log`, `audit.log`, `final.log`, `rerun.log`에 있다. 운영 DB·Vercel·실제 AI 요청 없이 로컬에서 검사했고 스테이징과 커밋은 하지 않았다.
- Vitest 12개 파일, 161개 시험 통과. RISK_PHOTO_BROWSER_OFFLINE=1로 실행했다. 묶음 실행에서 161개 항목이 통과했으나 브라우저 종료 단계에서 2개 파일이 시간 초과했다. 해당 두 파일 `tests/first-time-industry-ui.test.ts`, `tests/risk-photo-proposal.test.ts`를 --maxWorkers=1 --hookTimeout=120000으로 순차 재실행해 39건과 종료 처리까지 통과했다. 중복 없이 집계했다. 최초 종료 오류는 `final.stderr.log`에 남겼다.
