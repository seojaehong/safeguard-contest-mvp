import { describe, expect, it } from "vitest";
import { buildFirstTimeDraft } from "@/lib/risk-v0/first-time/draft";
import { parseFirstTimeAnswers } from "@/lib/risk-v0/first-time/create";
import { keywordFilter } from "@/lib/risk-v0/first-time/custom-job";

describe("first-time custom job", () => {
  const request = { business: "korean", jobs: ["washing"], presence: {} };

  it("keeps a field-check row after the selected work even without a keyword match", () => {
    const answers = parseFirstTimeAnswers({ ...request, customJob: "  후드 청소  " });
    const draft = buildFirstTimeDraft(answers, new Map());
    expect(draft.jobs).toEqual(["washing", "custom"]);
    expect(draft.rows.at(-1)).toMatchObject({
      fields: { process: "후드 청소" }, needsCheck: true, placeholder: true,
      origin: { jobId: "custom", answered: false, libraryVersion: null },
    });
  });

  it("counts Unicode characters and rejects overlong or multiline job names", () => {
    const parse = (customJob: unknown) => parseFirstTimeAnswers({ ...request, customJob });
    expect(parse("가".repeat(30)).customJob).toBe("가".repeat(30));
    for (const invalid of ["가".repeat(31), "청소\n배달", {}, 7]) expect(() => parse(invalid)).toThrow();
  });

  it("builds the same keyword search without accepting filter syntax from the input", () => {
    expect(keywordFilter("세척(%),후드 / 세척")).toBe("hazard.ilike.*세척*,hazard.ilike.*후드*");
    expect(keywordFilter(" ,_*(%)")).toBe("");
  });
});
