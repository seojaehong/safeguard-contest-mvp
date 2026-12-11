import { writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { it, expect, vi } from "vitest";
import { enableGuest, guest, member, samples } from "./batch-cases";
import { fixtures } from "./batch-snapshot";

it("captures raw response bodies and member inputs from 5571ba13", async () => {
  execFileSync("git", ["diff", "--quiet", "5571ba13", "--", "lib", "app", "components", "tests/helpers/risk-ledger-fakes.ts"]);
  enableGuest();
  try {
    for (const sample of samples) {
      for (const action of ["preview", "draft"]) {
        const { response } = await guest(action, sample);
        expect(response.status).toBe(200);
        writeFileSync(`${fixtures}/${sample.id}.${action}.json`, Buffer.from(await response.arrayBuffer()));
      }
      const inputs = await member(sample);
      for (const [name, value] of Object.entries(inputs)) {
        writeFileSync(`${fixtures}/${sample.id}.${name}.json`, JSON.stringify(value));
      }
    }
  } finally {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
  }
}, 120_000);
