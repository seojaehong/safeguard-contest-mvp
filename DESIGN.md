# SafeClaw DESIGN.md

2027-01-02 개편. 색·로고·그림은 브랜드 가이드(2027-01-01, 재홍님 1차 확정)를 따른다.
토큰은 `app/globals.css` 맨 위 `:root`에 한 번만 정한다. 화면 파일에 색 값을 직접 적지 않는다.

## 1. 무엇을 위한 화면인가

- 사용자: 사업장 대표·관리감독자·안전관리자·작업자. 현장은 휴대폰, 사무실은 PC로 본다.
- 소개 화면(`/`, `/about`, `/factory`)은 오렌지 면과 현장 사진, 너비를 꽉 채운 로고로 말한다.
- 작업 화면은 흰 바탕에 조용하게 둔다. 오렌지는 맨 위 로고에만 있고, 지금 누를 단추 하나가 가장 진하다.

## 2. 색

| 토큰 | 이름 | HEX | 쓰는 곳 |
|---|---|---|---|
| `--orange` | 팬톤 1505 C | `#ff6900` | 로고, 소개 화면의 큰 면. 단추·상태에 쓰지 않는다 |
| `--sign-blue` | 팬톤 7706 C 짙은 물빛 | `#006a8e` | 단추·링크·선택·키보드 초점 |
| `--water` | 팬톤 304 C 옅은 물빛 | `#9adbe8` | 넓은 안내 면. 글자는 `--ink` |
| `--sign-blue-soft` | 옅은 물빛을 더 묽게 | `#e4f4f8` | 선택된 칸, 표 머리 |
| `--ink` · `--ink-2` · `--ink-3` | 먹빛 | `#0b2a36` · `#3f5862` · `#526b76` | 본문 · 보조 · 흐린 보조 |
| `--paper` | 흰색 | `#ffffff` | 모든 바탕 |
| `--desk` · `--desk-2` | 물빛이 도는 흰색 | `#f1f8fa` · `#e1eff3` | 흰 바탕 위 구분 면 · 눌림 |
| `--rule` · `--rule-soft` | 선 | `#afc3cb` · `#cfdfe4` | 입력 테두리 · 구획선 |
| `--sign-red` · `--sign-yellow` · `--sign-green` | 상태색 | `#be1e2d` · `#f2cf1d` · `#0b7a4b` | 꼭 고칠 것·오류 · 확인할 것 · 완료 |

규칙
- 오렌지 위 단추는 흰 바탕에 먹빛 글자, 그 밖의 주 단추는 짙은 물빛에 흰 글자다.
- 빨강·노랑·초록은 상태와 위험성 크기를 알릴 때만 쓴다. 노랑은 바탕·테두리로만 쓰고 글자는 먹빛이다.
- 런칭 틀(`LaunchShell`)은 빨강·초록만 더 밝은 값으로 바꿔 쓴다.
- 미색·베이지 바탕, 형광색, 큰 검정 상자는 쓰지 않는다.
- 로고는 `public/brand/Wordmark.svg`(오렌지)와 `safeclaw-white.svg`(오렌지·사진 위) 둘뿐이다. 심벌은 없다. 자르거나 기울이지 않는다.
- 소개 화면에서 사진·내용은 로고의 e가 끝나는 선(47.2094%)에서 시작한다.
- 그림은 검은 테두리 없는 평면이고, 오렌지는 안전모와 안전장치에만 칠한다. 사고·재해 화면에는 슬로건을 쓰지 않는다.

옛 이름(`--sc-*`, `--accent`, `--os-*`, `--workspace-*`, `--share-*`)은 위 토큰을 가리키는 별칭으로 남겼다.
야간 테마는 예전 문서 화면에만 남아 있다(`--night-sign-*`).

## 3. 글꼴

- **프리텐다드** 한 벌(가변 45~920). 2026-12-30 재홍님 결정으로 IBM Plex Sans KR에서 바꿨다 — 700 이상이 600으로 그려지고, 글꼴이 오기 전 숫자와 한글이 다른 글꼴로 섞여 보였다.
  `app/pretendard.css`가 `app/fonts/pretendard/`의 조각을 화면에 나온 글자만큼만 불러온다. `--font-product`·`--font-base`·`--font-hud`가 모두 이 글꼴이다.
- 글꼴이 오기 전에는 `Pretendard Fallback`(윈도우 맑은 고딕, 폭 86%)이나 애플 SD 산돌고딕으로 한글과 숫자를 함께 그린다. 가짜 굵기 금지(`font-synthesis: none`)는 그대로다.
- 글자 크기는 13·14·15·16·18·20·24px 와 제목 28~40px 단계만 쓴다. 소수점 크기와 650 같은 중간 굵기는 쓰지 않는다. 읽고 판단하는 글은 14px 아래로 내리지 않는다.
- 출력 서식 미리보기는 `--font-document`(맑은 고딕 계열)를 그대로 쓴다 — 인쇄물과 같은 모양이어야 하기 때문이다.
- 외국어 안내는 `--font-multilingual`(Noto Sans 태국·크메르·미얀마·데바나가리 CDN).
- 숫자 칸(가능성·중대성·일시·인원)과 모든 `table`은 `font-variant-numeric: tabular-nums`.
- 하지 않는 것: 대문자 눈썹 라벨(`text-transform: uppercase` 제거), 고정폭 라벨(Geist Mono 제거), 제목 한 단어만 색칠·형광펜.

## 4. 형태

- 모서리 0~2px. `--radius-*`·`--r-*` 전부 2px, 원(아바타·점·스피너)만 `--radius-circle: 50%`.
- 그림자 없음. 층은 테두리와 바탕색(`--paper` 대 `--desk`)으로만 나눈다.
- 허용되는 `box-shadow`는 두 가지뿐: 선택 상태 왼쪽 4px 띠(`inset 4px 0 0 …`)와 입력칸 초점 고리(`0 0 0 2px var(--sign-blue)`).
  목록은 `scripts/frontend_consistency_audit.mjs`의 `allowEffect`에 있다.
- 키보드 초점: 전역 `:focus-visible { outline: 2px solid var(--sign-blue); outline-offset: 2px }`.
- 터치 대상 44px 이상(`--control-height`). 장갑 낀 손을 기준으로 한다.

## 5. 대비

`tests/design-token-contrast.test.ts`가 `:root` 값을 읽어 아래 쌍이 4.5:1 이상인지 잰다(측정값, WCAG 2.x).

| 글자 / 바탕 | 대비 |
|---|---|
| `--ink` / `--paper` · `--desk` | 15.01 · 13.98 |
| `--ink-2` / `--paper` · `--desk` | 7.54 · 7.02 |
| `--ink-3` / `--desk` | 5.25 |
| `--ink` / `--orange` · `--water` | 5.20 · 9.77 |
| `--on-sign` / `--sign-blue` | 6.08 |
| `--sign-blue` / `--desk` | 5.66 |

흰 글자와 오렌지의 대비는 2.89라 큰 제목과 로고에만 쓴다.
`--sign-yellow` 글자는 흰 바탕에서 1.53이라 금지한다. 시험이 `color: var(--sign-yellow)`를 찾으면 실패한다.

## 6. 화면 구조

- 데스크톱: 문서 목록 │ 편집 │ 서식 미리보기(A4 비율). 휴대폰: 문서 선택 → 편집/미리보기 탭.
- 문서 상태는 목록 왼쪽 4px 색 띠: 빨강 = 필수 누락, 노랑 = 보완 필요, 초록 = 서명·확인 끝.
- 서식은 진짜 서식처럼: 바깥 2px `--ink` 테두리, 안쪽 1px `--rule` 칸선, 머리 칸 `--desk` 바탕, 오른쪽 위 결재란.
  굵은 칸선은 서식 미리보기에만 쓰고 편집 영역은 여백으로 나눈다.
- 공개 화면(홈·근거·이력)은 토큰만 따르고 레이아웃은 그대로 둔다.

## 7. 움직임·문구

- 자동 움직임 없음. 열기·접기·저장 확인처럼 사용자가 한 행동에만 짧게. `prefers-reduced-motion` 존중.
- 상태 문구는 운영 언어(`연결됨`, `일부 근거 보류`, `연결 점검 필요`). `demo`·`mock`·`fallback`·과장 표현 금지.
- 제품 화면에 이모지 금지. 작업자에게 보내는 전파 메시지만 고정 안전 그림문자(`⚠️` `✋` `🦺` `💧`) 허용.

## 8. 단계

1. 토큰층(이 문서·`:root`·글꼴·모서리·그림자) — 2026-10-25 완료.
2. 서식 미리보기 컴포넌트: 문서별 서식 정의 한 곳에서 미리보기·인쇄 HTML을 같이 만든다.
3. 휴대폰 편집/미리보기 탭, 행 카드 접기.

## 9. 검사

- `npm run audit:frontend-consistency` — 글자 역할·그림자·`!important` 정적 검사.
- `npx vitest run tests/design-token-contrast.test.ts tests/font-family-token-contract.test.ts tests/frontend-design-contract.test.ts`.
- 화면 캡처: `/`, `/workspace`, `/tools/leave`, `/evidence-file`, `/documents`를 1440·390에서 본다.
