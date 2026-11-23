import { describe, expect, it } from "vitest";
import { SCALE_IDS, getScale, gradeOf } from "@/lib/risk-v0/scale-registry";

describe("risk-v0 척도 등록부", () => {
  it("사양 §1 의 6개 scaleId 를 등록한다", () => {
    expect([...SCALE_IDS].sort()).toEqual(
      ["checklist_v1", "direct_v1", "kosha_3x3_v1", "kras_5x4", "safeclaw_5x5", "three_level_v1", "chem_4x4"].sort()
    );
    for (const id of SCALE_IDS) expect(getScale(id)?.id).toBe(id);
    expect(getScale("unknown_scale")).toBeUndefined();
  });

  it("kosha_3x3_v1 은 곱으로 높음·보통·낮음을 낸다", () => {
    expect(gradeOf("kosha_3x3_v1", { likelihood: 3, severity: 3 }).grade).toBe("높음");
    expect(gradeOf("kosha_3x3_v1", { likelihood: 2, severity: 3 }).grade).toBe("높음");
    expect(gradeOf("kosha_3x3_v1", { likelihood: 2, severity: 2 }).grade).toBe("보통");
    expect(gradeOf("kosha_3x3_v1", { likelihood: 1, severity: 3 }).grade).toBe("보통");
    expect(gradeOf("kosha_3x3_v1", { likelihood: 1, severity: 2 }).grade).toBe("낮음");
  });

  it("kosha_3x3_v1 범위 밖 값은 grade null + reason", () => {
    for (const raw of [{ likelihood: 0, severity: 2 }, { likelihood: 4, severity: 1 }, { likelihood: 2, severity: 4 }]) {
      const result = gradeOf("kosha_3x3_v1", raw);
      expect(result.grade).toBeNull();
      expect(result.reason).toBeTruthy();
    }
  });

  it("kras_5x4 는 needsVerification 이고 어떤 입력에도 등급을 만들지 않는다", () => {
    expect(getScale("kras_5x4")?.needsVerification).toBe(true);
    for (const raw of [{ likelihood: 5, severity: 4 }, { likelihood: 1, severity: 1 }, { level: "상" }, {}]) {
      const result = gradeOf("kras_5x4", raw);
      expect(result.grade).toBeNull();
      expect(result.reason).toBeTruthy();
    }
  });

  it("safeclaw_5x5 는 기존 riskLevelFromScores 규칙을 따른다", () => {
    expect(gradeOf("safeclaw_5x5", { likelihood: 5, severity: 2 }).grade).toBe("상");
    expect(gradeOf("safeclaw_5x5", { likelihood: 3, severity: 3 }).grade).toBe("중");
    expect(gradeOf("safeclaw_5x5", { likelihood: 2, severity: 2 }).grade).toBe("하");
    expect(gradeOf("safeclaw_5x5", { likelihood: 6, severity: 1 }).grade).toBeNull();
  });

  it("three_level_v1 은 원값이 등급, checklist·direct 는 등급 없음", () => {
    expect(gradeOf("three_level_v1", { level: "상" }).grade).toBe("상");
    expect(gradeOf("three_level_v1", { level: "특상" }).grade).toBeNull();
    expect(gradeOf("checklist_v1", { result: "보완" }).grade).toBeNull();
    expect(gradeOf("direct_v1", {}).grade).toBeNull();
    expect(gradeOf("nope", {}).grade).toBeNull();
  });

  it("문자열 원값은 바꾸지 않고, 동결된 입력에도 예외가 없다", () => {
    const raw = Object.freeze({ likelihood: "높음 (6)", severity: "A", level: "상" });
    const before = JSON.stringify(raw);
    for (const id of [...SCALE_IDS, "nope"]) {
      expect(() => gradeOf(id, raw)).not.toThrow();
    }
    expect(gradeOf("kosha_3x3_v1", raw).grade).toBeNull();
    expect(gradeOf("safeclaw_5x5", raw).grade).toBeNull();
    expect(JSON.stringify(raw)).toBe(before);
  });

  it("gradeOf 는 acceptable 을 만들지 않는다", () => {
    for (const id of SCALE_IDS) {
      const result = gradeOf(id, { likelihood: 3, severity: 3, level: "상" });
      expect(Object.keys(result)).not.toContain("acceptable");
    }
  });
});
