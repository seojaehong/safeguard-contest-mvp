import { MAX_CUSTOM_JOBS, type CustomSelection } from "./custom-job";
import type { Presence } from "./questions";
import type { RowAnswer, RowAnswers } from "./row-answers";

export const CARRY_KEY = "safeclaw:first-time-carry";
export const CARRY_TTL_MS = 10 * 60_000;

type Selection = CustomSelection & {
  business: string;
  typeId?: string;
  jobs: string[];
  customOnly?: boolean;
};

export type FirstTimeAnswers = Selection & ({ presence: Record<string, Presence> } | { rowAnswers: RowAnswers; /** 지금 화면에 없는 위험의 마지막 표시까지 */ lastAnswers?: RowAnswers });

function selection({ business, typeId, jobs, customJob, customOnly, customJobs }: Selection): Selection {
  return {
    business, jobs, ...(typeId ? { typeId } : {}),
    ...(customJob === undefined ? {} : { customJob: [...customJob].slice(0, 30).join("") }),
    ...(customOnly === undefined ? {} : { customOnly }),
    ...(customJobs ? { customJobs: customJobs.map(name => [...name].slice(0, 30).join("")) } : {}),
  };
}

// Only these two types changed address. The server expands an empty list to the new defaults.
function resumedSelection(answers: Selection): Selection {
  const saved = selection(answers);
  if (saved.business === "91101" && saved.typeId === "room") {
    return { ...saved, business: "91002", typeId: "stay", jobs: saved.jobs.filter(id => id.startsWith("S-")) };
  }
  if (saved.business === "20001" && saved.typeId === "butcher") {
    return { ...saved, business: "91001", jobs: [] };
  }
  if (saved.business === "90714" && saved.typeId === "clinic") {
    // The revised clinic table no longer offers the optional X-ray job.
    saved.jobs = saved.jobs.filter(id => id !== "S-6f1b0ac92984b886");
  }
  return saved;
}

export function carryRows(answers: FirstTimeAnswers): RowAnswers {
  if ("rowAnswers" in answers) return answers.rowAnswers;
  return Object.fromEntries(Object.entries(answers.presence).map(([key, value]): [string, RowAnswer] =>
    [key, value === "unknown" ? { value, source: "question" } : { value, source: "proposal", legacy: true }]));
}

export function updateCarry(change?: { requestId?: string; answers?: FirstTimeAnswers; attempted?: true; confirmSite?: boolean; owner?: string; fingerprint?: string; attempts?: Record<string, unknown> }) {
  const packet: unknown = JSON.parse(sessionStorage.getItem(CARRY_KEY) ?? "null");
  if (!isRecord(packet) || packet.v !== 3) return;
  if (change) sessionStorage.setItem(CARRY_KEY, JSON.stringify({ ...packet, ...change }));
  return packet;
}

export function saveCarry(storage: Pick<Storage, "setItem" | "removeItem">, answers: FirstTimeAnswers, now: number): void {
  clearCarry(storage);
  storage.setItem(CARRY_KEY, JSON.stringify({ v: 3, savedAt: now, requestId: crypto.randomUUID(),
    answers: { ...selection(answers), rowAnswers: carryRows(answers),
      ...("lastAnswers" in answers && answers.lastAnswers ? { lastAnswers: answers.lastAnswers } : {}) } }));
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function isSelection(value: unknown): value is Selection & Record<string, unknown> {
  return isRecord(value) && typeof value.business === "string"
    && (value.typeId === undefined || typeof value.typeId === "string")
    && Array.isArray(value.jobs) && value.jobs.every(id => typeof id === "string")
    && (value.customJob === undefined || typeof value.customJob === "string")
    && (value.customJobs === undefined || (value.customJob === undefined && Array.isArray(value.customJobs)
      && value.customJobs.length <= MAX_CUSTOM_JOBS && value.customJobs.every(name => typeof name === "string" && name.trim())))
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

function readRowAnswers(value: Record<string, unknown>): RowAnswers | null {
  const entries: [string, RowAnswer][] = [];
  for (const [key, raw] of Object.entries(value)) {
    const answer = readRowAnswer(raw);
    if (!answer) return null;
    entries.push([key, answer]);
  }
  return Object.fromEntries(entries);
}

export function clearCarry(storage: Pick<Storage, "removeItem">): void {
  storage.removeItem(CARRY_KEY);
}

export function readCarry(
  storage: Pick<Storage, "getItem" | "removeItem"> & Partial<Pick<Storage, "setItem">>, now: number, isAllowedBusiness: (id: string) => boolean,
  onRequestId?: (id: string, confirmSite: boolean, attempted: boolean) => void, onLegacy?: () => void,
): FirstTimeAnswers | null {
  const raw = storage.getItem(CARRY_KEY);
  if (raw === null) return null;
  const invalid = () => { clearCarry(storage); return null; };
  let packet: unknown;
  try {
    packet = JSON.parse(raw);
  } catch {
    // 오류 원문에는 적은 답이 섞일 수 있다
    console.warn("Invalid first-time carry");
    return invalid();
  }
  if (!isRecord(packet) || typeof packet.savedAt !== "number"
    || !Number.isSafeInteger(packet.savedAt) || packet.savedAt > now || now - packet.savedAt >= CARRY_TTL_MS
    || !isSelection(packet.answers)) return invalid();
  if (packet.v !== 3 || !isRecord(packet.answers.rowAnswers)) {
    if (packet.v === 1 || packet.v === 2) onLegacy?.();
    return invalid();
  }
  const resumed = resumedSelection(packet.answers);
  if (!isAllowedBusiness(resumed.business)) return invalid();
  const requestId = typeof packet.requestId === "string" && /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(packet.requestId)
    ? packet.requestId : crypto.randomUUID();
  const rowAnswers = readRowAnswers(packet.answers.rowAnswers);
  if (!rowAnswers) return invalid();
  const lastAnswers = isRecord(packet.answers.lastAnswers) ? readRowAnswers(packet.answers.lastAnswers) : null;
  const answers = { ...resumed, rowAnswers, ...(lastAnswers ? { lastAnswers } : {}) };
  const attempted = packet.attempted === true || !!packet.attempt || packet.confirmSite === true;
  if (packet.requestId !== requestId || packet.attempt)
    storage.setItem?.(CARRY_KEY, JSON.stringify({ v: 3, savedAt: packet.savedAt, requestId, attempted, confirmSite: packet.confirmSite, answers }));
  onRequestId?.(requestId, packet.confirmSite === true, attempted);
  return answers;
}

/**
 * 저장하겠다고 누른 계정의 답인지 본다. 다른 계정이 누른 답이면 지운다(같은 탭에서 사람이 바뀐 경우).
 * 아무도 누르지 않았으면 false 라서 화면이 먼저 묻는다.
 */
export function ownsCarry(storage: Pick<Storage, "getItem" | "removeItem">, userId: string): boolean {
  let owner: unknown;
  try { owner = Object(JSON.parse(storage.getItem(CARRY_KEY) ?? "null")).owner; }
  catch { return false; }
  if (typeof owner !== "string" || !owner) return false;
  if (owner === userId) return true;
  clearCarry(storage);
  return false;
}

export function hasCarry(storage: Pick<Storage, "getItem">): boolean {
  return storage.getItem(CARRY_KEY) !== null;
}
