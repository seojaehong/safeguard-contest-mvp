import { expect, it } from "vitest";
import { browserTests, openCycle, restaurant } from "./acceptance/helpers/delta11";

const browser = browserTests();

it("makes and copies a report link on the first-time finish step without opening a fold", async () => {
  const f = await browser();
  const p = f.p;
  let signed = false;
  await p.addInitScript(() => Object.defineProperty(navigator, "clipboard", { configurable: true, value: {
    writeText: async (text: string) => {
      if ((window as unknown as { denied?: boolean }).denied) throw new Error("denied");
      (window as unknown as { copied?: string }).copied = text;
    }
  } }));
  await p.route("**/api/processing-agreement", r => {
    signed = true;
    return r.fulfill({ json: { ok: true, version: r.request().postDataJSON().version, agreed: true } });
  });
  await p.route("**/ledger/worker-reports**", r => r.fulfill({ json: { reports: [] } }));
  await p.route("**/ledger/report-links**", r => r.request().method() === "GET" ? r.fulfill({ json: { links: [] } })
    : signed ? r.fulfill({ json: { id: "link", token: "fixture", expiresAt: "2027-03-31T00:00:00Z" } })
      : r.fulfill({ status: 409, json: { code: "processing_agreement_required" } }));
  const id = await f.make({ ...restaurant, jobs: ["T07285"] });
  await openCycle(p, id, "받기");
  await p.getByRole("button", { name: "참여 링크 만들기" }).click();
  const agree = p.getByRole("button", { name: "동의하고 계속" });
  await agree.waitFor();
  for (const width of [1280, 390]) {
    await p.setViewportSize({ width, height: 900 });
    const gaps = await p.locator(".processing-agreement .consent-check").evaluateAll(rows => rows.map(row => {
      const [mark, words] = [row.querySelector("input")!, row.querySelector("span")!].map(e => e.getBoundingClientRect());
      return Math.abs(mark.top + mark.height / 2 - words.top - words.height / 2);
    }));
    expect(gaps).toHaveLength(3);
    expect(Math.max(...gaps), "choice marks line up with their words").toBeLessThanOrEqual(1);
    expect(await p.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
  }
  expect(await agree.isDisabled()).toBe(true);
  await p.getByRole("radio", { name: "대표자입니다" }).check();
  await p.getByRole("checkbox", { name: /개인정보 처리위탁/ }).check();
  // The shared button rules once painted this white.
  const blue = (e: Element) => getComputedStyle(e).backgroundColor;
  await expect.poll(() => agree.evaluate(blue)).toBe(await p.getByRole("button", { name: "확정하고 엑셀 받기" }).evaluate(blue));
  await agree.click();
  const address = p.getByLabel("지금 복사할 참여 링크");
  await address.waitFor();
  await p.getByRole("button", { name: "링크 복사" }).click();
  await p.getByText("복사했어요. 작업자에게 보내 주세요.").waitFor();
  expect(await p.evaluate(() => (window as unknown as { copied?: string }).copied)).toBe(await address.inputValue());
  await p.evaluate(() => { (window as unknown as { denied?: boolean }).denied = true; });
  await p.getByRole("button", { name: "링크 복사" }).click();
  await p.getByText(/자동으로 복사하지 못했어요/).waitFor();
  expect(await address.evaluate((e: HTMLInputElement) => e.selectionEnd! - e.selectionStart! === e.value.length)).toBe(true);
}, 90_000);
