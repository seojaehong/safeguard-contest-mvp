import { LedgerServiceError } from "@/lib/risk-v0/ledger-error";

export function parseCustomJob(raw: unknown): string | undefined {
  if (raw === undefined) return undefined;
  if (typeof raw !== "string" || /[\p{Cc}\p{Zl}\p{Zp}]/u.test(raw)) {
    throw new LedgerServiceError(400, "BAD_INPUT", "일 이름을 한 줄로 적어 주세요.");
  }
  const name = raw.trim().normalize("NFC");
  if ([...name].length > 30) throw new LedgerServiceError(400, "BAD_INPUT", "일 이름은 30자까지 적어 주세요.");
  return name || undefined;
}

export const MAX_CUSTOM_JOBS = 5;
export type CustomSelection = {
  customJob?: string;
  customJobs?: string[];
};

export function customNames(selection: CustomSelection): string[] {
  return selection.customJobs ?? (selection.customJob ? [selection.customJob] : []);
}

export function parseCustomJobs(raw: unknown): string[] {
  if (!Array.isArray(raw) || raw.length > MAX_CUSTOM_JOBS) {
    throw new LedgerServiceError(400, "BAD_INPUT", "직접 적는 일은 5개까지 더할 수 있어요.");
  }
  const names = raw.map(value => parseCustomJob(value));
  if (names.some(name => !name)) throw new LedgerServiceError(400, "BAD_INPUT", "일 이름을 적어 주세요.");
  return [...new Set(names.filter((name): name is string => Boolean(name)))];
}

export const customJobId = (index: number) => index === 0 ? "custom" : "custom-" + (index + 1);
