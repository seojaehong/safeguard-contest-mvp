import type { Presence } from "./questions";

export const CARRY_KEY = "safeclaw:first-time-carry";
export const CARRY_TTL_MS = 30 * 60_000;

export type FirstTimeAnswers = {
  business: string;
  jobs: string[];
  customJob?: string;
  customOnly?: boolean;
  customConcept?: string;
  presence: Record<string, Presence>;
};

function carryAnswers({ business, jobs, customJob, customOnly, customConcept, presence }: FirstTimeAnswers): FirstTimeAnswers {
  return {
    business, jobs, presence,
    ...(customJob === undefined ? {} : { customJob: [...customJob].slice(0, 30).join("") }),
    ...(customOnly === undefined ? {} : { customOnly }),
    ...(typeof customConcept === "string" && /^[\w.:-]{1,120}$/u.test(customConcept) ? { customConcept } : {}),
  };
}

export function clearCarry(storage?: Pick<Storage, "removeItem">): void {
  try {
    (storage ?? window.sessionStorage).removeItem(CARRY_KEY);
  } catch (error) {
    console.warn("Could not clear first-time carry from session storage", error);
  }
}

export function saveCarry(storage: Pick<Storage, "setItem">, answers: FirstTimeAnswers, now: number): void {
  storage.setItem(CARRY_KEY, JSON.stringify({ v: 1, savedAt: now, answers: carryAnswers(answers) }));
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function isAnswers(value: unknown): value is FirstTimeAnswers {
  return isRecord(value) && typeof value.business === "string"
    && Array.isArray(value.jobs) && value.jobs.every(id => typeof id === "string")
    && (value.customJob === undefined || typeof value.customJob === "string")
    && (value.customOnly === undefined || typeof value.customOnly === "boolean")
    && isRecord(value.presence) && Object.values(value.presence).every(
      mark => mark === "yes" || mark === "no" || mark === "unknown",
    );
}

export function readCarry(
  storage: Pick<Storage, "getItem" | "removeItem">, now: number, isAllowedBusiness: (id: string) => boolean,
): FirstTimeAnswers | null {
  const raw = storage.getItem(CARRY_KEY);
  if (raw === null) return null;
  storage.removeItem(CARRY_KEY);
  let packet: unknown;
  try {
    packet = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!isRecord(packet) || packet.v !== 1 || typeof packet.savedAt !== "number"
    || !Number.isSafeInteger(packet.savedAt) || packet.savedAt > now || now - packet.savedAt >= CARRY_TTL_MS
    || !isAnswers(packet.answers) || !isAllowedBusiness(packet.answers.business)) return null;
  return carryAnswers(packet.answers);
}

export function hasCarry(storage: Pick<Storage, "getItem">): boolean {
  return storage.getItem(CARRY_KEY) !== null;
}
