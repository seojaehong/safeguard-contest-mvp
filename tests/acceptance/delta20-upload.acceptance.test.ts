import { readFileSync } from "node:fs";
import type { Locator, Page } from "playwright";
import { Workbook } from "exceljs";
import { expect, it } from "vitest";
import { browserTests, button, columns, defaults, fixture, start, title, workbook, type Preview } from "./helpers/delta11";
import { chooseUpload, hazard, reviewUpload, standardExcel } from "./helpers/delta13-upload";

const browser = browserTests();
const save = "연결 확인 · 평가표 저장";
const outage = "QA 일시 저장 장애. 다시 시도해 주세요.";
const long = "지게차가 후진으로 원자재 팔레트를 옮기다가 통로를 지나던 작업자를 보지 못해 부딪히고 바퀴와 바닥 사이에 발이 끼일 위험";

async function company() {
  const book = new Workbook();
  const sheet = book.addWorksheet("협력사 위험성평가");
  sheet.addRow(["공정", "작업", "위험요인", "감소대책", "담당", "기한"]);
  sheet.addRow(["QA 원자재 입고 공정", "QA 팔레트 옮기기", long, "통로에 울타리를 세우고 유도자를 둔다", "QA 원래 담당", "2027-01-10"]);
  return Buffer.from(await book.xlsx.writeBuffer());
}

async function inView(p: Page, target: Locator) {
  const box = await target.boundingBox();
  const size = p.viewportSize()!;
  expect(box).not.toBeNull();
  expect(box!.y).toBeGreaterThanOrEqual(0);
  expect(box!.y + box!.height).toBeLessThanOrEqual(size.height);
  expect(box!.x).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width).toBeLessThanOrEqual(size.width);
  return box!;
}

it.each([
  { width: 390, height: 844, form: "기본 서식" }, { width: 390, height: 844, form: "다른 회사 서식" },
  { width: 1280, height: 800, form: "기본 서식" }, { width: 1280, height: 800, form: "다른 회사 서식" },
])("delta 20 §3 · $width px $form 저장 실패 → 단추 바로 아래 안내 한 번 → 다시 누르면 저장", async ({ width, height, form }) => {
  const f = await browser();
  await f.p.setViewportSize({ width, height });
  await start(f.p);
  await chooseUpload(f.p, form === "기본 서식" ? await standardExcel() : await company());
  await reviewUpload(f.p);
  f.failOnce("bindings");
  const press = button(f.p, save);
  await press.click();
  await expect.poll(() => f.calls("bindings").at(-1)?.status).toBe(503);
  const notice = f.p.getByText(outage);
  await notice.first().waitFor();
  expect(await notice.count()).toBe(1);
  expect(await title(f.p, "시트·영역·열 확인").isVisible()).toBe(true);
  const under = await inView(f.p, notice);
  const pressed = await inView(f.p, press);
  expect(under.y).toBeGreaterThanOrEqual(pressed.y + pressed.height);
  expect(under.y - pressed.y - pressed.height).toBeLessThanOrEqual(48);
  expect(f.db.tables.bindings).toEqual([]);

  await press.click();
  await expect.poll(() => f.calls("bindings").at(-1)?.status).toBe(201);
  await title(f.p, "점검 결과").waitFor();
  expect(await notice.count()).toBe(0);
  const rows = await f.rows(f.db.tables.cycles[0].id);
  expect(rows.map(row => row.fields.hazard)).toEqual([form === "기본 서식" ? hazard : long]);
});

// 긴 열 목록을 내리다 단추가 막 보인 자리에서 누르는 경우. 안내가 화면 아래로 벗어나면 누른 사람은 실패를 모른다.
it.each([{ width: 390, height: 844 }, { width: 1280, height: 800 }])(
  "delta 20 §3 · $width px 화면 맨 아래에 걸린 단추를 눌러도 실패 안내가 화면 안에 보인다", async ({ width, height }) => {
  const f = await browser();
  await f.p.setViewportSize({ width, height });
  await start(f.p);
  await chooseUpload(f.p, await company());
  await reviewUpload(f.p);
  f.failOnce("bindings");
  const press = button(f.p, save);
  await press.evaluate(element => window.scrollBy({ top: element.getBoundingClientRect().bottom - innerHeight + 4, behavior: "instant" }));
  const at = await inView(f.p, press);
  await f.p.mouse.click(at.x + at.width / 2, at.y + at.height / 2);
  await expect.poll(() => f.calls("bindings").at(-1)?.status).toBe(503);
  const notice = f.p.getByText(outage);
  await notice.first().waitFor();
  expect(await notice.count()).toBe(1);
  await expect.poll(async () => {
    const box = (await notice.boundingBox())!;
    return box.y >= 0 && box.y + box.height <= height;
  }, { timeout: 3_000 }).toBe(true);
});

it.each([
  { width: 360, form: "다른 회사 서식" }, { width: 390, form: "기본 서식" },
  { width: 390, form: "다른 회사 서식" }, { width: 600, form: "다른 회사 서식" },
])("delta 20 §4 · $width px $form 열 확인 표는 열마다 위아래로 쌓이고 넘치지 않는다", async ({ width, form }) => {
  const f = await browser();
  await f.p.setViewportSize({ width, height: 844 });
  await start(f.p);
  await chooseUpload(f.p, form === "기본 서식" ? await standardExcel() : await company());
  await reviewUpload(f.p);
  const table = f.p.locator("table").filter({ has: f.p.locator("th", { hasText: "서식 머리글" }) }).first();
  const measured = await table.evaluate(element => {
    const heads = [...element.querySelectorAll("thead th")].map(head => head.textContent!.trim());
    const at = (name: string) => heads.findIndex(head => head.startsWith(name));
    const header = at("서식 머리글"), sample = at("앞 자료"), target = at("평가표 칸");
    const holder = element.parentElement!;
    return {
      page: document.documentElement.scrollWidth, holder: holder.scrollWidth - holder.clientWidth,
      table: element.getBoundingClientRect().width,
      rows: [...element.querySelectorAll("tbody tr")].map(row => {
        const [a, b, c] = [header, sample, target].map(index => row.children[index].getBoundingClientRect().toJSON());
        return { header: a, sample: b, target: c };
      }),
    };
  });
  expect(measured.rows.length).toBeGreaterThanOrEqual(6);
  expect(measured.page).toBeLessThanOrEqual(width);
  expect(measured.holder).toBeLessThanOrEqual(0);
  // 앞 자료 칸은 표의 폭을 다 쓰고, 표는 화면 폭을 쓴다(양옆 여백만 뺀다).
  expect(measured.table).toBeGreaterThanOrEqual(width * 0.75);
  measured.rows.forEach((row, index) => {
    expect(row.sample.top).toBeGreaterThanOrEqual(row.header.bottom - 1);
    expect(row.target.top).toBeGreaterThanOrEqual(row.sample.bottom - 1);
    expect(row.sample.width).toBeGreaterThanOrEqual(measured.table * 0.95);
    for (const cell of [row.header, row.sample, row.target]) {
      expect(cell.left).toBeGreaterThanOrEqual(0);
      expect(cell.right).toBeLessThanOrEqual(width);
    }
    if (index > 0) expect(row.header.top).toBeGreaterThanOrEqual(measured.rows[index - 1].target.bottom - 1);
  });
});

it("delta 20 §5 · 철구조물 용접 질식 위험은 새 문구와 새 대책(delta_21 68항)이 제안·평가표·엑셀에 나온다", async () => {
  const text = "밀폐된 좁은 작업장에 용접 가스가 차올라 작업자가 질식할 위험";
  const old = "좁은 작업장에 용접 가스가 차올라 작업자가 질식할 위험";
  const earlier = "밀폐된 곳에서는 직접 용접하지 않는다\n작업 공간 밖에서 내부를 환기하고 안쪽 공기의 산소와 유해가스 농도를 측정할 수 있는 전문업체에 맡긴다";
  const measure = "들어가기 전과 작업하는 동안 산소와 유해가스 농도를 재고 송풍기로 계속 환기한다\n환기해도 안전한 농도를 지키기 어려우면 송기마스크를 쓴다\n공간 밖에 감시인을 두고 이상이 있으면 바로 멈추고 나온다\n쉬거나 일을 마칠 때는 가스 호스를 밖으로 빼 둔다";
  const basis = JSON.parse(readFileSync("evaluation/kosha261224/revisions.json", "utf8"))[39];
  expect(basis).toMatchObject({ industry: "21809", typeId: "structure", currentHazard: old, currentMeasure: earlier, hazard: text, measure });

  const f = fixture();
  const selection = { business: "21809", typeId: "structure" };
  const options = (await f.post("first-time-jobs", selection, 200)).jobs as { id: string; codes?: string[] }[];
  const answers = { ...selection, jobs: options.flatMap(option => option.codes ?? [option.id]), presence: {} };
  const proposal = (await f.post("first-time-preview", { answers }, 200)).rows as Preview[];
  const shown = proposal.filter(row => row.hazard.includes("용접 가스가 차올라"));
  expect(shown.map(row => [row.hazard, row.controlMeasure])).toEqual([[text, measure]]);

  const id = String((await f.post("first-time", { answers, defaults })).cycleId);
  const saved = (await f.rows(id)).filter(row => row.fields.hazard.includes("용접 가스가 차올라"));
  expect(saved.map(row => [row.fields.hazard, row.fields.controlMeasure])).toEqual([[text, measure]]);
  const cells = columns(await workbook(await f.exportBytes(id))).rows.flatMap(row => Object.values(row).map(String));
  expect(cells).toContain(text);
  expect(cells).not.toContain(old);
});
