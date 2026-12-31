import { expect, it } from "vitest";
import { browserTests, button, pick, start } from "./helpers/delta11";
import { mark, openJobs, preview, saveVisibleRows, setJobs, shownMark, startProposal, toggleJob } from "./helpers/delta17-proposal";

const browser = browserTests();
const mat = "출입구 매트가 들뜨거나 바닥이 젖으면 발이 걸리거나 미끄러질 위험";
const greet = "창구 고객 안내";
const join = "조합원 가입·예금과 대출 상담";
const sewing = "봉제 공장 · 봉제";
const cutting = "봉제 공장 · 재단";
const belt = "C-CAUGHT_IN-MACHINE-GENERAL";
type Mark = "있어요" | "빼기";

// 아스트라 7차 1-1. 「입출금·대출 상환과 연체 관리」와 「사무 업무」는 처음부터 끝까지 켜 둔다.
it("delta 18 §1 · 00001/credit 매트 위험을 빼고 두 일을 맞바꾼 뒤 있어요를 누르고 되돌려도 마지막 표시가 남는다", async () => {
  const f = await startProposal(await browser(), "00001", "credit");
  const row = () => preview(f).find(item => item.hazard === mat)!;
  await toggleJob(f, greet, false);
  await mark(f, row(), "빼기");
  await setJobs(f, { [greet]: true, [join]: false });
  expect(await shownMark(f, mat)).toBe("빼기");
  await mark(f, row(), "있어요");
  await setJobs(f, { [greet]: false, [join]: true });
  expect(await shownMark(f, mat)).toBe("있어요");
  const { saved } = await saveVisibleRows(f);
  expect(saved.filter(item => item.fields.hazard === mat)).toHaveLength(1);
});

// 솔 7차 1번. 공통 위험이 화면에서 사라졌다가 처음 일로 돌아온다. 표시를 뒤집은 순서도 함께 본다.
it.each<[Mark, Mark]>([["있어요", "빼기"], ["빼기", "있어요"]])(
  "delta 18 §1 · 20204/sew 벨트에 %s → 봉제 끄기 → %s → 재단도 끄기 → 봉제만 켜기", async (first, last) => {
    const f = await startProposal(await browser(), "20204", "sew");
    const shared = preview(f).find(row => row.key.endsWith(":" + belt) && row.job === sewing)!;
    expect(shared).toBeDefined();
    const row = () => preview(f).find(item => item.hazard === shared.hazard)!;
    await mark(f, shared, first);
    await toggleJob(f, sewing, false);
    expect(row().job).toBe(cutting); // delta_19 3항: 짧은 이름이 겹쳐 온전한 이름을 쓴다
    expect(await shownMark(f, shared.hazard)).toBe(first);
    await mark(f, row(), last);
    const gone = await toggleJob(f, cutting, false);
    expect(gone.some(item => item.hazard === shared.hazard)).toBe(false);
    await toggleJob(f, sewing, true);
    expect(await shownMark(f, shared.hazard)).toBe(last);
    await toggleJob(f, cutting, true);
    expect(await shownMark(f, shared.hazard)).toBe(last);
    const { saved } = await saveVisibleRows(f);
    expect(saved.filter(item => item.fields.hazard === shared.hazard)).toHaveLength(last === "빼기" ? 0 : 1);
  },
);

it("delta 18 §1 · 표시를 다시 눌러 제안으로 되돌린 것도 마지막 표시다", async () => {
  const f = await startProposal(await browser(), "20204", "sew");
  const shared = preview(f).find(row => row.key.endsWith(":" + belt) && row.job === sewing)!;
  await mark(f, shared, "빼기");
  await toggleJob(f, sewing, false);
  expect(await shownMark(f, shared.hazard)).toBe("빼기");
  await f.p.getByRole("article").filter({ hasText: shared.hazard }).getByRole("button", { name: "빼기", exact: true }).click();
  expect(await shownMark(f, shared.hazard)).toBe("제안");
  await setJobs(f, { [sewing]: true, [cutting]: false });
  expect(await shownMark(f, shared.hazard)).toBe("제안");
});

it("delta 18 §1 · 사업을 바꾸면 같은 문장에도 앞 사업의 표시가 남지 않는다", async () => {
  const f = await browser();
  await start(f.p);
  await pick(f.p, "신협·새마을금고");
  await toggleJob(f, greet, false);
  await mark(f, preview(f).find(row => row.hazard === mat)!, "빼기");
  await toggleJob(f, greet, true);
  expect(await shownMark(f, mat)).toBe("빼기");
  const search = f.p.getByRole("searchbox", { name: "업종 검색" });
  const reopen = async (name: string) => {
    await openJobs(f);
    for (let step = 0; step < 4 && !(await search.isVisible()); step++) await button(f.p, "이전").click();
    await search.waitFor();
    await pick(f.p, name);
  };
  await reopen("은행 지점");
  expect(preview(f).some(row => row.hazard === mat), "은행에도 같은 문장이 있어야 비교가 된다").toBe(true);
  expect(await shownMark(f, mat)).toBe("제안");
  await reopen("신협·새마을금고");
  expect(await shownMark(f, mat)).toBe("제안");
});
