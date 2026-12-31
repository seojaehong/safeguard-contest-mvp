import { expect, it } from "vitest";
import { firstTimeDraft, firstTimePreview } from "@/lib/risk-v0/first-time/assessment";
import { browserTests, button, fixture, title, words, type Preview } from "./helpers/delta11";
import { chooseCarrySite, seedCarry } from "./helpers/delta15-carry";

const browser = browserTests();
const selections = [
  { label: "세탁소 출고", business: "90504", typeId: "wash", jobs: ["T05454"] },
  { label: "금속 용해공장 응고", business: "21816", typeId: "melt", jobs: ["T06591", "T06597"] },
  { label: "의류 검품·포장 성능 검사", business: "20204", typeId: "pack", jobs: ["T04991", "T07176", "T07188", "T07200"] },
];
/** delta_21 87·88항: 비어 있던 일도 채워지거나 감춰진다. 빈 선택인지는 실제로 만들 줄로 정한다. */
const drafted = async (selection: Omit<(typeof selections)[number], "label">) => {
  const { status, body } = await fixture().guest("draft", { answers: { ...selection, presence: {} } });
  expect(status).toBe(200);
  return body.rows as Pick<Preview, "job" | "hazard">[];
};

it("§6 확인하는 선택 가운데 적어도 하나는 만들 줄이 있다", async () => {
  expect((await Promise.all(selections.map(({ label: _label, ...selection }) => drafted(selection)))).some(rows => rows.length)).toBe(true);
});

// 5d44fc205: previews can omit fieldJobs, so selected codes without rows appear as phantom field checks.
it.each(selections)("§6 $label만 고르면 미리보기의 현장 확인이 실제 생성될 줄과 일치한다", async ({ label: _label, ...selection }) => {
  const f = fixture();
  const answers = { ...selection, presence: {} };
  const guest = await f.guest("preview", { answers });
  const member = await f.write("first-time-preview", { answers });
  const rows = await drafted(selection);
  if (rows.length) {
    expect(new Set(rows.map(row => row.job)).size).toBe(1);
    expect(rows.map(row => row.hazard)).not.toContain("이 일에서 다칠 수 있는 상황을 적어 주세요");
  }
  for (const preview of [guest, member]) {
    expect.soft(preview).toMatchObject({ status: 200, body: { fieldJobs: 0 } });
    expect.soft((preview.body.rows as Preview[]).map(({ job, hazard }) => ({ job, hazard })))
      .toEqual(rows.map(({ job, hazard }) => ({ job, hazard })));
  }
});

// 5d44fc205: omitted fieldJobs can enable creation for nonexistent rows or after excluding the visible ones.
it.each(selections)("§6 $label에서 만들 줄이 0개인 이어쓰기는 평가표를 만들 수 없다", async ({ label: _label, ...selection }) => {
  const [row] = await drafted(selection);
  const f = await browser();
  await seedCarry(f.p, selection);
  await chooseCarrySite(f.p, f.scope.siteId);
  await expect.poll(() => f.calls("first-time-preview").at(-1)?.reply.fieldJobs).toBe(0);
  const create = button(f.p, /^(?:평가표 만들기|다시 저장)$/u);
  const choose = title(f.p, "어떤 일을 하나요?");
  if (!row) {
    await choose.waitFor();
  } else {
    await create.waitFor();
    expect(await create.isEnabled()).toBe(true);
    const group = button(f.p, new RegExp("^" + row.job + " · 위험", "u"));
    if (await group.getAttribute("aria-expanded") === "false") await group.click();
    await f.p.getByRole("group", { name: row.job + " 묶음 표시" }).getByRole("button", { name: "모두 빼기", exact: true }).click();
    await title(f.p, "위험 0개를 담았어요").waitFor();
    expect(await create.isDisabled()).toBe(true);
  }
  expect(await create.and(f.p.locator(":enabled")).count()).toBe(0);
  expect(await words(f.p, /현장 확인할 일 [1-9]/u).count()).toBe(0);
  expect(f.calls("first-time")).toHaveLength(0);
  expect(f.db.tables.cycles).toHaveLength(0);
});

// 5d44fc205: omitted fieldJobs cannot distinguish a genuine field-check row from a directly entered job.
it("§6 실제 현장 확인 일은 숫자로 세고 직접 적은 일은 따로 둔다", async () => {
  const customJob = "QA 수기로 적은 기계 점검";
  const job = { id: "T09999", label: "QA 라이브러리에 없는 공정", procCodes: ["T09999"] };
  const answers = { business: "99999", jobs: [job.id], customJob, presence: {} };
  const input = { answers, readIndustry: async () => ({ id: answers.business, jobs: [job] }), suggest: async () => [] };
  const draft = await firstTimeDraft(input);
  expect(draft.rows.map(row => [row.fields.process, row.fields.hazard])).toEqual([
    [job.label, "이 일에서 다칠 수 있는 상황을 적어 주세요"],
    [customJob, "이 일에서 다칠 수 있는 상황을 적어 주세요"],
  ]);
  expect(await firstTimePreview(input)).toMatchObject({ fieldJobs: 1, rows: [] });
  const direct = await firstTimePreview({ ...input, answers: { ...answers, jobs: [], customOnly: true } });
  expect(direct).toMatchObject({ fieldJobs: 0, rows: [] });
});
