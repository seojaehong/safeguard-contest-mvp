import { FIELD_GUIDE } from "./choices";

type Item = { id: string; fields: Record<string, string>; defaultAssignment?: boolean; manualAssignment?: boolean };
export type Assignment = { id: string; expectedAssignment?: { owner: string; due: string }; fields: Partial<Record<"owner" | "due", string>> };
export type Missing = Map<string, Set<string>>;

export function stripGuide(text: string) {
  if (text === FIELD_GUIDE) return "";
  return text.replace(/ — (?:어떤 상황인지 현장에서 확인해 적어 주세요|준비된 질문이 없어요\. 이 일의 위험을 현장에서 확인해 적어 주세요)$/u, "");
}

export function groupRisks<T extends Item & { scale: Record<string, unknown> }>(rows: T[]) {
  const groups = new Map<string, T[]>();
  const rank = (item: T) => {
    const index = ["상", "중", "하"].indexOf(String(item.scale.riskLevel));
    return index < 0 ? 3 : index;
  };
  for (const row of rows) {
    const { hazard = "", task, process } = row.fields;
    const name = hazard.endsWith(" — 어떤 상황인지 현장에서 확인해 적어 주세요") ? "" : task?.trim() || process?.trim() || "기타 작업";
    if (!groups.has(name)) groups.set(name, []);
    groups.get(name)!.push(row);
  }
  return Array.from(groups, ([name, items]) => ({
    name, rows: items.sort((a, b) => rank(a) - rank(b))
  })).sort((a, b) => Number(!!a.name) - Number(!!b.name));
}

export function assignmentChanges(rows: Item[], required: Missing, values: Assignment["fields"], editing: string | null) {
  const changes: Assignment[] = [];
  for (const row of rows) {
    if (row.manualAssignment || row.id === editing) continue;
    const fields: Assignment["fields"] = {};
    for (const key of ["owner", "due"] as const) {
      const value = values[key]?.trim();
      const blank = !row.fields[key]?.trim() && required.get(row.id)?.has(key === "owner" ? "RQ-R03" : "RQ-R04");
      if (value && value !== row.fields[key] && (row.defaultAssignment || blank)) fields[key] = value;
    }
    if (Object.keys(fields).length) changes.push({ id: row.id, fields, expectedAssignment: { owner: row.fields.owner ?? "", due: row.fields.due ?? "" } });
  }
  return changes;
}

export function assignmentMatches(item: Assignment, row: Pick<Item, "id" | "fields">) {
  return item.id === row.id && Object.entries(item.fields).every(([key, value]) => row.fields[key] === value);
}

type Failed = Assignment & { reason: string };
const wait = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));
export async function saveAssignments(items: Assignment[], handlers: {
  write: (item: Assignment) => Promise<Assignment | void>;
  reconcile: (item: Assignment) => Promise<Assignment | "preserved" | null>;
  preserved?: (item: Assignment) => void;
  progress: (count: number) => void;
  stop: () => boolean;
}) {
  const failures: Failed[] = [];
  let saved = 0;
  let halted = "";
  let pausedUntil = 0;
  let nextStart = 0;
  let limited = false;
  const queue = items.map(item => ({ item, original: item, retry: false }));
  async function worker() {
    while (queue.length && !halted && !handlers.stop()) {
      const delay = Math.max(nextStart, pausedUntil) - Date.now();
      if (delay > 0) { await wait(Math.min(delay, 250)); continue; }
      // Leave 50 ms for dispatch jitter so the server still sees a quarter-second gap.
      nextStart = Date.now() + 300;
      const { item, original, retry } = queue.shift()!;
      try {
        const result = await handlers.write(item);
        if (result && !assignmentMatches(original, result)) handlers.preserved?.(original);
        else handlers.progress(++saved);
      } catch (error) {
        const { status, retryAfter } = error as { status?: number; retryAfter?: number };
        const reason = error instanceof Error ? error.message : "저장하지 못했어요.";
        if (status === 401 || status === 403) halted = reason;
        if (status === 429) {
          if (!limited) {
            limited = true;
            pausedUntil = Date.now() + (retryAfter ?? 5000);
            queue.unshift({ item, original, retry: true });
            continue;
          }
          halted = reason;
        } else if (!status || status >= 500 || status === 409) {
          try {
            const pending = await handlers.reconcile(original);
            if (status === 409 || pending === "preserved") handlers.preserved?.(original);
            else if (!pending) handlers.progress(++saved);
            else if (!retry) queue.unshift({ item: pending, original, retry: true });
            else { failures.push({ ...original, reason }); continue; }
            continue;
          } catch (readError) {
            halted = readError instanceof Error ? readError.message : "다시 불러오지 못했어요.";
          }
        }
        failures.push({ ...original, reason });
      }
    }
  }
  await Promise.all([worker(), worker()]);
  return failures.concat(queue.map(({ original }) => ({ ...original, reason: halted || "저장을 멈췄어요." })));
}

/** 윗줄에 보일 맡을 사람과 기한. 직접 고친 줄까지 모든 줄에서 가장 많은 값이고, 같으면 뒤쪽 줄이다. 빈칸은 세지 않는다 */
export function commonAssignment(rows: { fields: Record<string, string | undefined> }[]) {
  const pick = (key: "owner" | "due") => {
    const counts = new Map<string, number>();
    let best = "";
    const values = rows.map(row => row.fields[key]?.trim() ?? "").filter(Boolean);
    for (const value of values) counts.set(value, (counts.get(value) ?? 0) + 1);
    for (const value of values) if (counts.get(value)! >= (counts.get(best) ?? 0)) best = value;
    return best;
  };
  return { owner: pick("owner"), due: pick("due") };
}
