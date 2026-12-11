import type { Presence } from "./questions";
import type { RowAnswer, RowAnswers } from "./row-answers";

export const CARRY_KEY = "safeclaw:first-time-carry";
export const CARRY_TTL_MS = 10 * 60_000;

type Selection = {
  business: string;
  jobs: string[];
  customJob?: string;
  customOnly?: boolean;
  customConcept?: string;
};

export type FirstTimeAnswers = Selection & ({ presence: Record<string, Presence> } | { rowAnswers: RowAnswers });

function selection({ business, jobs, customJob, customOnly, customConcept }: Selection): Selection {
  return {
    business, jobs,
    ...(customJob === undefined ? {} : { customJob: [...customJob].slice(0, 30).join("") }),
    ...(customOnly === undefined ? {} : { customOnly }),
    ...(typeof customConcept === "string" && /^[\w.:-]{1,120}$/u.test(customConcept) ? { customConcept } : {}),
  };
}

export function carryRows(answers: FirstTimeAnswers): RowAnswers {
  if ("rowAnswers" in answers) return answers.rowAnswers;
  return Object.fromEntries(Object.entries(answers.presence).map(([key, value]): [string, RowAnswer] =>
    [key, value === "unknown" ? { value, source: "question" } : { value, source: "proposal", legacy: true }]));
}

export function saveCarry(storage: Pick<Storage, "setItem" | "removeItem">, answers: FirstTimeAnswers, now: number): void {
  clearCarry(storage);
  storage.setItem(CARRY_KEY, JSON.stringify({ v: 2, savedAt: now,
    answers: { ...selection(answers), rowAnswers: carryRows(answers) } }));
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function isSelection(value: unknown): value is Selection & Record<string, unknown> {
  return isRecord(value) && typeof value.business === "string"
    && Array.isArray(value.jobs) && value.jobs.every(id => typeof id === "string")
    && (value.customJob === undefined || typeof value.customJob === "string")
    && (value.customOnly === undefined || typeof value.customOnly === "boolean");
}

function isPresence(value: unknown): value is Presence {
  return value === "yes" || value === "no" || value === "unknown";
}

function readRowAnswer(answer: unknown): RowAnswer | null {
  if (!isRecord(answer)) return null;
  const { source, value, legacy } = answer;
  if (source === "question" && isPresence(value) && legacy === undefined) return { source, value };
  if (source !== "proposal") return null;
  if (value === "unanswered" && legacy === undefined) return { source, value };
  if (value === "yes" || value === "no") {
    if (legacy === true) return { source, value, legacy };
    if (legacy === undefined) return { source, value };
  }
  return null;
}

export function clearCarry(storage: Pick<Storage, "removeItem">): void {
  storage.removeItem(CARRY_KEY);
}

export function readCarry(
  storage: Pick<Storage, "getItem" | "removeItem">, now: number, isAllowedBusiness: (id: string) => boolean,
): FirstTimeAnswers | null {
  const raw = storage.getItem(CARRY_KEY);
  if (raw === null) return null;
  clearCarry(storage);
  let packet: unknown;
  try {
    packet = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!isRecord(packet) || typeof packet.savedAt !== "number"
    || !Number.isSafeInteger(packet.savedAt) || packet.savedAt > now || now - packet.savedAt >= CARRY_TTL_MS
    || !isSelection(packet.answers) || !isAllowedBusiness(packet.answers.business)) return null;
  const { presence, rowAnswers } = packet.answers;
  if (packet.v === 1 && isRecord(presence)) {
    const entries = Object.entries(presence);
    if (entries.every((entry): entry is [string, Presence] => isPresence(entry[1])))
      return { ...selection(packet.answers), presence: Object.fromEntries(entries) };
  }
  if (packet.v === 2 && isRecord(rowAnswers)) {
    const entries: [string, RowAnswer][] = [];
    for (const [key, rawAnswer] of Object.entries(rowAnswers)) {
      const answer = readRowAnswer(rawAnswer);
      if (!answer) return null;
      entries.push([key, answer]);
    }
    return { ...selection(packet.answers), rowAnswers: Object.fromEntries(entries) };
  }
  return null;
}

export function hasCarry(storage: Pick<Storage, "getItem">): boolean {
  return storage.getItem(CARRY_KEY) !== null;
}
