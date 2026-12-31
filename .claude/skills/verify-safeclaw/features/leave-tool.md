# 연차 도구(일의 무늬로 옮김)

연차 도구는 2026-12-31 에 일의 무늬로 옮겼다. `/tools/leave`·`/tools/leave/settlement`·`/tools/leave/advanced` 를 열면 `yellowenvelope.kr` 의 같은 화면으로 넘어간다. 직원 명부는 브라우저 저장소에만 있어 따라가지 않으므로, 명부가 남아 있으면 넘기지 않고 엑셀로 받아 가게 한다.

## Sub-features

- `leave-roster` 명부가 있으면 사업장마다 「○○ N명 엑셀로 받기」와 「일의 무늬로 가기」가 보이고, 기존 도구도 그대로 쓸 수 있다.
- `leave-redirect` 명부가 없으면 일의 무늬의 같은 화면으로 넘어간다.

## Driving it with verify.mts

- 합성 사업장·명부를 `localStorage` 에 넣고 `/tools/leave/settlement` 를 연다. 엑셀을 받고 링크 주소를 본다. 스크린샷 `leave-roster`.
- 저장소를 비우고 `/tools/leave` 를 열어 `https://yellowenvelope.kr/tools/leave` 로 가는지 본다(바깥 사이트에 실제로 접속한다).
- 명령: `… drive --feature leave-tool [--base URL]`.

## Gotchas

- 이동은 브라우저에서 한다(서버는 명부가 있는지 모른다). `curl` 로는 200 이 보이는 것이 정상이다.
