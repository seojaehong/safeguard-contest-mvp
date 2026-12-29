import { expect, it } from "vitest";

import { FACTORY_CHECK_AREAS } from "@/lib/factory-check/content";
import { parseState, summarize, type FactoryCheckState } from "@/lib/factory-check/result";

it("해당 없는 문항은 전체 수와 괜찮은 수에서 모두 뺀다", () => {
  const state: FactoryCheckState = { areas: ["crane"], answers: { C1: "yes", C2: "yes", C3: "yes", C4: "yes", C5: "skip" } };
  expect(summarize(state)).toMatchObject({ total: 4, answered: 4, yes: 4, skipped: 1, unanswered: [], complete: true });
  expect(summarize({ areas: ["crane"], answers: { C5: "skip" } })).toMatchObject({ total: 4, answered: 0, complete: false });
});

it("해당 없음은 건너뛸 수 있는 문항에서만 되살린다", () => {
  const items = FACTORY_CHECK_AREAS.flatMap((area) => area.items);
  const raw = JSON.stringify({ areas: ["crane"], answers: Object.fromEntries(items.map((item) => [item.id, "skip"])) });
  expect(Object.keys(parseState(raw).answers)).toEqual(items.filter((item) => item.skip).map((item) => item.id));
});

it("마지막으로 답한 날을 되살리고 날짜가 아닌 값은 버린다", () => {
  const read = (answeredOn: unknown) => parseState(JSON.stringify({ areas: ["crane"], answers: {}, answeredOn })).answeredOn;
  expect(read("2027-01-04")).toBe("2027-01-04");
  for (const broken of ["오늘", 20270104, null, "2027-1-4"]) expect(read(broken)).toBeUndefined();
});
