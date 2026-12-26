import type { Page } from "playwright";

/** 제안 화면의 묶음을 하나씩 펼쳐 「모두 빼기」를 누른다 */
export async function removeEveryRow(page: Page) {
  const heads = page.getByRole("button", { name: /· 위험 \d+개/ });
  await heads.first().waitFor();
  for (let i = 0; i < await heads.count(); i++) {
    const head = heads.nth(i);
    if (await head.getAttribute("aria-expanded") !== "true") await head.click();
    const name = (await head.textContent())!.split(" · 위험")[0].trim();
    await page.getByRole("group", { name: name + " 묶음 표시", exact: true }).getByRole("button", { name: "모두 빼기" }).click();
  }
}
