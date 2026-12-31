import { readFileSync } from "node:fs";
import { NextRequest } from "next/server";
import { afterEach, expect, it, vi } from "vitest";
import { GET } from "@/app/api/risk-v0/report-retention/route";
import * as admin from "@/lib/supabase-admin";

const run = (token?: string) => GET(new NextRequest("http://localhost/api/risk-v0/report-retention", {
  headers: token ? { authorization: "Bearer " + token } : {}
}));
function client(result: { data?: unknown; error?: { code: string; message: string } }) {
  const rpc = vi.fn(async () => ({ data: result.data ?? null, error: result.error ?? null }));
  vi.spyOn(admin, "createSupabaseAdminClient").mockReturnValue({ rpc } as never);
  return rpc;
}
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

it("runs only for the scheduler", async () => {
  const rpc = client({ data: 1 });
  vi.stubEnv("CRON_SECRET", "");
  expect((await run("x")).status).toBe(501);
  vi.stubEnv("CRON_SECRET", "cron-secret");
  expect((await run()).status).toBe(401);
  expect((await run("wrong")).status).toBe(401);
  expect(rpc).not.toHaveBeenCalled();
});

it("purges through the database function and reports failures by code only", async () => {
  vi.stubEnv("CRON_SECRET", "cron-secret");
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  const rpc = client({ data: 3 });
  expect(await (await run("cron-secret")).json()).toEqual({ ok: true, configured: true, purged: 3 });
  expect(rpc.mock.calls).toEqual([["ra_purge_dismissed_worker_reports"]]);
  client({ error: { code: "PGRST202", message: "synthetic detail" } });
  const missing = await run("cron-secret");
  expect([missing.status, await missing.json()]).toEqual([503, { ok: false, configured: true, code: "report_retention_not_migrated" }]);
  client({ error: { code: "57014", message: "synthetic detail" } });
  expect((await run("cron-secret")).status).toBe(500);
  expect(JSON.stringify(vi.mocked(console.error).mock.calls)).not.toContain("synthetic detail");
});

it("is scheduled daily", () => {
  const { crons } = JSON.parse(readFileSync("vercel.json", "utf8"));
  expect(crons).toContainEqual({ path: "/api/risk-v0/report-retention", schedule: "20 19 * * *" });
});
