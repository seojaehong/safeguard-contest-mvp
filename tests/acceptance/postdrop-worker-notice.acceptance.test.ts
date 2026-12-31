import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import PrivacyPage from "@/app/privacy/page";

const item = "근로자 참여 기록(이름·작업·제보 내용·조치 및 확인 이력)";
const pending = "[보유기간 확정 필요]";

it.each(["처리방침 화면", "처리방침 원고"])("G2-1 근로자 참여 기록의 범위와 반영 여부별 보유기간을 밝힌다 · %s", source => {
  const text = source === "처리방침 화면"
    ? renderToStaticMarkup(createElement(PrivacyPage)).replaceAll("</tr>", "\n").replace(/<[^>]+>/gu, " ")
    : readFileSync("docs/legal/privacy-draft-2026-12-24.md", "utf8");
  const compact = (value: string) => value.replace(/[\s|*]/gu, "");
  expect.soft(compact(text)).not.toContain(compact(pending));
  const row = text.split("\n").map(compact).find(line => line.includes(compact(item)));
  expect(row, item).toBeDefined();
  expect.soft(row).toContain(compact("평가표에 넣은 제보는 개선대책 수립을 마친 다음 날부터 3년(평가표에 넣은 날부터 3년이 더 늦으면 그날까지)"));
  expect(row).toContain(compact("반영하지 않은 제보는 반영하지 않기로 한 날부터 1년이 지나면 자동 삭제"));
  expect(row).toContain(compact("고객사가 처리하지 않은 제보는 접수한 날부터 3년이 지나면 자동 삭제"));
  expect(row).not.toContain(compact("처리하지 않은 제보는 회원 탈퇴 또는 삭제 요청 때까지"));
  expect(row).toContain(compact("고객사가 발행한 평가표 파일에 실린 이름은 그 파일(작성 자료)과 함께 회원 탈퇴 또는 삭제 요청 때까지"));
});

it("G2-1 모바일 참여 명세에 261222 실명 결정과 관리자 한정 범위를 명시한다", () => {
  const doc = readFileSync("docs/risk-v0/UX설계명세_사용성정확성_261125.md", "utf8");
  const section = doc.split(/^### 5-3\./mu)[1]?.split(/^### /mu)[0] ?? "";
  expect.soft(section).not.toMatch(/이름은 받지 않는다|근로자 실명 칸 없음/u);
  expect(section).toMatch(/261222|2026[.-]12[.-]22/u);
  expect(section).toMatch(/실명|이름/u);
  expect(section).toMatch(/관리자.{0,60}(?:만|한정)/u);
});
