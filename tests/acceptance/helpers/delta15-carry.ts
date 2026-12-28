import { randomUUID } from "node:crypto";
import type { Page } from "playwright";
import { expect } from "vitest";
import { button, oldKey, origin, start, type Json } from "./delta11";

export const makeAssessment = (page: Page) => button(page, /^(?:평가표 만들기|다시 저장)$/u);
export const carryDestination = (page: Page) => page.getByRole("combobox", { name: "어느 사업장에 저장할까요?" });
export const readCarryPacket = (page: Page) => page.evaluate(key => sessionStorage.getItem(key), oldKey);

export async function installCarryPacket(page: Page, raw: string) {
  await page.goto(origin + "/login");
  await page.evaluate(({ key, raw }) => sessionStorage.setItem(key, raw), { key: oldKey, raw });
  expect(await readCarryPacket(page)).toBe(raw);
}

export async function seedCarry(page: Page, answers: Json, attempted = true) {
  const requestId = randomUUID();
  await page.goto(origin + "/login");
  const savedAt = await page.evaluate(() => Date.now());
  await installCarryPacket(page, JSON.stringify({ v: 3, requestId, savedAt, attempted, answers: { ...answers, rowAnswers: {} } }));
  return requestId;
}

export async function chooseCarrySite(page: Page, siteId: string) {
  await start(page);
  await carryDestination(page).selectOption(siteId);
}
