// PR C 비평 1차(아스트라·네온) 반례 — Claude 작성(QA), 261211. 구현이 고치면 안 되는 보호 경로.
import { describe, expect, it } from "vitest";
// itemLabel 반례(C3)는 2바퀴 연속 새 회귀로 이 PR 에서 뗐다(261211) — 다음 판 행별 문구 설계 때 다시 쓴다.
import { displayProcessName } from "@/lib/risk-v0/first-time/process-names";
import names from "@/lib/risk-v0/first-time/process-names.json";

describe("C5 공정명 — 변환표와 원문 유지", () => {
  it("등록된 이름은 정본의 표시 이름으로 바꾼다", () => {
    expect(displayProcessName("연료가스이송/취급")).toBe("연료가스 이송과 취급");
  });

  it("변환표에 없는 이름은 그대로", () => {
    const name = "  우리 작업반의 임시 공정/취급  ";
    expect(Object.hasOwn(names, name.trim())).toBe(false);
    expect(displayProcessName(name)).toBe(name);
  });
});
