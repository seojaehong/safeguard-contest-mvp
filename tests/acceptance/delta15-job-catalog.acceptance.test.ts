import { expect, it, vi } from "vitest";
import type { JobOption } from "@/lib/risk-v0/first-time/industry-search";
import reviewData from "@/lib/risk-v0/first-time/library-review.json";
import reviewedTypes from "@/lib/risk-v0/first-time/type-review.json";
import { fixture } from "./helpers/delta11";

vi.mock(import("@/lib/risk-v0/first-time/library-review.json"), async original => ({
  default: structuredClone((await original()).default),
}));

const hidden: Record<string, string[]> = reviewData.hidden;
const ids = (job: JobOption) => job.codes ?? [job.id];
const label = (job: JobOption) => job.displayLabel ?? job.label;

async function menus(business: string, typeId: string) {
  const f = fixture();
  const guest = await f.guest("jobs", { business, typeId });
  const member = await f.write("first-time-jobs", { business, typeId });
  expect(guest.status).toBe(200);
  expect(member.status).toBe(200);
  expect(member.body.jobs).toEqual(guest.body.jobs);
  return guest.body.jobs as JobOption[];
}

function expectUniqueLabels(jobs: JobOption[]) {
  const perSelection = new Map<string, string[][]>();
  for (const job of jobs) {
    const key = label(job); // delta_19 4항: 처음 켜짐이 달라도 이름이 같으면 한 칸이다.
    perSelection.set(key, [...(perSelection.get(key) ?? []), ids(job)]);
  }
  expect([...perSelection].filter(([, entries]) => entries.length > 1)).toEqual([]);
}

// 5d44fc205: the two initially selected water-intake codes render as separate "입수" entries.
it("§7 생수 공장에서는 감춘 일을 빼고 같은 이름의 일을 한 줄로 합친다", async () => {
  const jobs = await menus("20009", "water");
  const intake = jobs.filter(job => label(job) === "입수" && job.initial);
  expect.soft(intake).toHaveLength(1);
  expect.soft(intake.flatMap(ids).sort()).toEqual(["T01458", "T01472"]);
  for (const id of ["T00128", "T01464", "T01465", "T01468", "T01470"]) {
    expect.soft(jobs.flatMap(ids)).not.toContain(id);
  }
  expectUniqueLabels(jobs);
});

// 5d44fc205: filtering whole options leaves a hidden code selected inside a group with a visible sibling.
it("§7 봉제 공장에서 감춘 재단 코드만 묶음과 초기 선택에서 빼고 나머지 재단은 남긴다", async () => {
  const key = "20204/sew";
  const before = await menus("20204", "sew");
  expect(before.some(job => job.initial && ids(job).includes("T01534") && ids(job).includes("T01523"))).toBe(true);
  const old = hidden[key];
  hidden[key] = [...(old ?? []), "T01534"];
  try {
    const jobs = await menus("20204", "sew");
    expect.soft(jobs.flatMap(ids)).not.toContain("T01534");
    expect.soft(jobs.filter(job => job.initial).flatMap(ids)).toContain("T01523");
    expect.soft(jobs.filter(job => job.initial).flatMap(ids)).not.toContain("T01534");
    expectUniqueLabels(jobs);
  } finally {
    if (old) hidden[key] = old;
    else delete hidden[key];
  }
});

it("§7 따로 검수한 87개 사업의 메뉴와 초기 선택은 검수 자료 그대로다", async () => {
  const f = fixture();
  // 261226: 앞서 검수한 85개는 하나도 빠지지 않고, 주유소와 수영장만 늘었다.
  const added = ["90716/pool", "91001/fuel"], names = reviewedTypes.map(item => item.industry + "/" + item.typeId);
  expect(new Set(names).size).toBe(87);
  expect(names).toHaveLength(87);
  expect(names.filter(name => added.includes(name)).sort()).toEqual(added);
  expect(names.filter(name => !added.includes(name))).toHaveLength(85);
  for (const { industry, typeId, menu } of reviewedTypes) {
    const result = await f.write("first-time-jobs", { business: industry, typeId });
    expect.soft(result.status, `${industry}/${typeId}`).toBe(200);
    const jobs = result.body.jobs as JobOption[];
    expect.soft(jobs.map(job => ({ label: label(job), codes: ids(job), initial: job.initial })), `${industry}/${typeId}`).toEqual(menu);
  }
});
