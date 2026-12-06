import { LedgerServiceError } from "@/lib/risk-v0/ledger-service";

export function parseCustomJob(raw: unknown): string | undefined {
  if (raw === undefined) return undefined;
  if (typeof raw !== "string" || /[\p{Cc}\p{Zl}\p{Zp}]/u.test(raw)) {
    throw new LedgerServiceError(400, "BAD_INPUT", "일 이름을 한 줄로 적어 주세요.");
  }
  const name = raw.trim().normalize("NFC");
  if ([...name].length > 30) throw new LedgerServiceError(400, "BAD_INPUT", "일 이름은 30자까지 적어 주세요.");
  return name || undefined;
}

export function keywordFilter(name: string): string {
  const words = new Set(name.normalize("NFC").match(/[\p{L}\p{N}]+/gu));
  return [...words].map((word) => `hazard.ilike.*${word}*`).join(",");
}
