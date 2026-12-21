import { afterEach, expect, it, vi } from "vitest";
import { guestApi } from "@/components/RiskFirstTimeFlow";

const busy = () => Response.json({ ok: false, code: "GUEST_CONCURRENCY_LIMIT", message: "잠시 뒤에 다시 시도해 주세요." }, { status: 503 });

afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

it("자리가 차면 기다렸다가 다시 보내 결과를 받는다", async () => {
  vi.useFakeTimers();
  const fetcher = vi.fn().mockResolvedValueOnce(busy()).mockResolvedValueOnce(busy()).mockResolvedValue(Response.json({ ok: true, rows: 3 }));
  vi.stubGlobal("fetch", fetcher);
  const result = guestApi("POST", "preview", {});
  await vi.runAllTimersAsync();
  await expect(result).resolves.toMatchObject({ rows: 3 });
  expect(fetcher).toHaveBeenCalledTimes(3);
});

it("계속 붐비면 세 번만 더 보내고 안내한다", async () => {
  vi.useFakeTimers();
  const fetcher = vi.fn(async () => busy());
  vi.stubGlobal("fetch", fetcher);
  const result = expect(guestApi("POST", "preview", {})).rejects.toThrow("잠시 뒤에 다시 시도해 주세요.");
  await vi.runAllTimersAsync();
  await result;
  expect(fetcher).toHaveBeenCalledTimes(4);
});

it("하루 한도 같은 다른 거절은 다시 보내지 않는다", async () => {
  const fetcher = vi.fn(async () => Response.json({ ok: false, code: "LIMIT", message: "오늘은 여기까지예요." }, { status: 429 }));
  vi.stubGlobal("fetch", fetcher);
  await expect(guestApi("POST", "preview", {})).rejects.toThrow("오늘은 여기까지예요.");
  expect(fetcher).toHaveBeenCalledTimes(1);
});
