import { expect, it } from "vitest";
import { browserTests, button, fixture, restaurant, start, title, xlsxMime } from "./acceptance/helpers/delta11";

const setup = browserTests();
const save = "연결 확인 · 평가표 저장";

it.each([390, 1280])("shows a failed workbook save next to its button at %ipx", async width => {
  const donor = fixture();
  const bytes = await donor.exportBytes(await donor.make({ ...restaurant, jobs: ["T07285"] }));
  const f = await setup();
  await f.p.setViewportSize({ width, height: 844 });
  await start(f.p);
  await button(f.p, /^쓰던 서식이 있어요/u).click();
  await f.p.getByTestId("start-upload").setInputFiles({ name: "합성.xlsx", mimeType: xlsxMime, buffer: bytes });
  await title(f.p, "시트·영역·열 확인").waitFor();
  const cell = await f.p.locator("tr").filter({ has: f.p.getByLabel(/열 평가표 칸$/u) }).first().locator("td").nth(2).boundingBox();
  if (width === 390) expect(cell!.width).toBeGreaterThan(250);
  expect(await f.p.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
  f.failOnce("bindings", "POST");
  await button(f.p, save).click();
  const alert = f.p.locator("section, div").getByRole("status").filter({ hasText: /./u });
  await expect.poll(() => f.calls("bindings").at(-1)?.status).toBe(503);
  await expect.poll(() => button(f.p, save).isEnabled()).toBe(true);
  expect(await alert.count()).toBe(1);
  const box = (await alert.boundingBox())!;
  const at = (await button(f.p, save).boundingBox())!;
  expect(box.y).toBeGreaterThan(at.y);
  expect(box.y - at.y).toBeLessThan(200);
  expect(box.y + box.height).toBeLessThanOrEqual(844);
  await button(f.p, save).click();
  await expect.poll(() => f.calls("bindings").at(-1)?.status).toBe(201);
}, 30_000);

it("explains a dropped connection in Korean and saves on the next try", async () => {
  const donor = fixture();
  const bytes = await donor.exportBytes(await donor.make({ ...restaurant, jobs: ["T07285"] }));
  const f = await setup();
  await start(f.p);
  await button(f.p, /^쓰던 서식이 있어요/u).click();
  await f.p.getByTestId("start-upload").setInputFiles({ name: "합성.xlsx", mimeType: xlsxMime, buffer: bytes });
  await title(f.p, "시트·영역·열 확인").waitFor();
  await f.p.route("**/ledger/bindings", route => route.abort(), { times: 1 });
  await button(f.p, save).click();
  await f.p.getByText("인터넷 연결이 끊겼어요. 연결을 확인하고 다시 눌러 주세요.", { exact: true }).waitFor();
  expect(await f.p.locator("body").innerText()).not.toContain("Failed to fetch");
  await button(f.p, save).click();
  await expect.poll(() => f.calls("bindings").at(-1)?.status).toBe(201);
}, 30_000);
