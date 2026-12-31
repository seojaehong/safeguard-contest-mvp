import { afterEach, expect, it, vi } from "vitest";
import { watchToday } from "@/lib/factory-check/watch-today";

afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

it("한국 시각 0시가 되는 순간 날짜를 알리고, 그만두면 멈춘다", () => {
  vi.stubGlobal("document", { addEventListener: vi.fn(), removeEventListener: vi.fn() });
  vi.useFakeTimers({ now: new Date("2027-01-22T23:59:10+09:00") });
  const days: string[] = [];
  const stop = watchToday(day => days.push(day));
  vi.advanceTimersByTime(49_999);
  expect(days).toEqual(["2027-01-22"]);
  vi.advanceTimersByTime(1);
  expect(days.at(-1)).toBe("2027-01-23");
  vi.advanceTimersByTime(86_400_000);
  expect(days.at(-1)).toBe("2027-01-24");
  stop();
  const count = days.length;
  vi.advanceTimersByTime(86_400_000 * 2);
  expect(days).toHaveLength(count);
});
