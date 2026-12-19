# SafeClaw 현장 사진 얼굴 흐림 검증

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
