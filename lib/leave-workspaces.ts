/**
 * 사업장 — 노무사는 **자문사를 여러 개** 관리하고, 회사 담당자는 **우리 회사** 하나다.
 *
 * 왜 필요한가: 이 도구는 두 갈래 미끼다.
 *   노무사 → 자문사를 사업장으로 만들어 관리 (사무소 업무자동화·급여프로그램으로 이어짐)
 *   인사담당자 → 우리 회사 하나 (자문으로 이어짐)
 * 그런데 그전에는 명부가 탭을 닫으면 사라져서, 매번 엑셀을 다시 올려야 했다.
 * 그건 「사업장에서 진행」이 아니다.
 *
 * ★ 개인정보를 어디에 둘지는 **사업장마다 사용자가 직접 고른다.**
 *   `remember: false` (기본) → sessionStorage. 탭을 닫으면 사라진다
 *   `remember: true`        → localStorage. 그 브라우저에 남는다
 *   자문사를 계속 관리하는 노무사는 켤 것이고, 한 번 계산해보는 사람은 켜지 않는다.
 *   내가 「브라우저에 남겨도 되나」를 대신 결정하지 않는다. 공용 PC 사정은 쓰는 사람이 안다.
 *
 * ★ 서버로는 어떤 경우에도 나가지 않는다. 전송 코드가 없다(테스트로 고정).
 */

export const WORKSPACES_CHANGED = "safeclaw:leave-workspaces-changed";

const INDEX_KEY = "safeclaw.leave.workspaces.v1";
const ACTIVE_KEY = "safeclaw.leave.workspace.active.v1";
export const MEMBERS_PREFIX = "safeclaw.leave.members.v1:";
/** 사용자가 노무사인지 회사 담당자인지 — 다음 안내가 갈린다 */
const AUDIENCE_KEY = "safeclaw.leave.audience.v1";

export type Audience = "advisor" | "employer";
export type WorkspaceKind = "client" | "own";

export type Workspace = {
  id: string;
  name: string;
  /** client = 자문사, own = 우리 회사 */
  kind: WorkspaceKind;
  /** 이 브라우저에 남길지 — 사용자가 켠다 */
  remember: boolean;
};

export type WorkspaceMember = {
  name: string;
  /** YYYY-MM-DD */
  hireDate: string;
};

// ── 저장소 고르기 ─────────────────────────────────────────────
function session(): Storage | null {
  if (typeof window === "undefined") return null;
  try { return window.sessionStorage; } catch { return null; }
}
function local(): Storage | null {
  if (typeof window === "undefined") return null;
  try { return window.localStorage; } catch { return null; }
}
/** 사업장 목록·활성 선택·역할은 항상 localStorage — 사람 정보가 없다 */
function meta(): Storage | null {
  return local();
}
function membersStore(ws: Workspace): Storage | null {
  return ws.remember ? local() : session();
}

function read<T>(store: Storage | null, key: string, fallback: T): T {
  if (!store) return fallback;
  try {
    const raw = store.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}
/** 저장됐으면 true. 용량 초과나 저장 차단이면 false */
function write(store: Storage | null, key: string, value: unknown): boolean {
  if (!store) return false;
  try { store.setItem(key, JSON.stringify(value)); return true; } catch { return false; }
}
function notify(): void {
  if (typeof window === "undefined") return;
  try { window.dispatchEvent(new Event(WORKSPACES_CHANGED)); } catch { /* 무시 */ }
}

/** 이 탭과 다른 탭의 변경을 함께 듣는다. 돌려준 함수를 부르면 그만 듣는다. */
export function onWorkspacesChanged(sync: () => void): () => void {
  window.addEventListener(WORKSPACES_CHANGED, sync);
  window.addEventListener("storage", sync);
  return () => {
    window.removeEventListener(WORKSPACES_CHANGED, sync);
    window.removeEventListener("storage", sync);
  };
}

// ── 검증 ─────────────────────────────────────────────────────
function isWorkspace(v: unknown): v is Workspace {
  if (typeof v !== "object" || v === null) return false;
  const w = v as Record<string, unknown>;
  return (
    typeof w.id === "string" && w.id !== "" &&
    typeof w.name === "string" && w.name.trim() !== "" &&
    (w.kind === "client" || w.kind === "own") &&
    typeof w.remember === "boolean"
  );
}
function isMember(v: unknown): v is WorkspaceMember {
  if (typeof v !== "object" || v === null) return false;
  const m = v as Record<string, unknown>;
  return (
    typeof m.name === "string" && m.name.trim() !== "" &&
    typeof m.hireDate === "string" && /^\d{4}-\d{2}-\d{2}$/.test(m.hireDate)
  );
}

function newId(): string {
  // crypto.randomUUID 가 없는 환경(구형 사파리)도 있다
  try {
    if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
      return crypto.randomUUID();
    }
  } catch { /* 아래로 */ }
  return `w${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
}

// ── 역할 ─────────────────────────────────────────────────────
export function getAudience(): Audience | null {
  const v = read<string | null>(meta(), AUDIENCE_KEY, null);
  return v === "advisor" || v === "employer" ? v : null;
}
export function setAudience(a: Audience): void {
  write(meta(), AUDIENCE_KEY, a);
  notify();
}

// ── 사업장 ───────────────────────────────────────────────────
export function listWorkspaces(): Workspace[] {
  const raw = read<unknown[]>(meta(), INDEX_KEY, []);
  return Array.isArray(raw) ? raw.filter(isWorkspace) : [];
}

/** 고른 사업장은 탭마다 따로 둔다. 처음 보여 준 사업장도 이 탭에 적어, 다른 탭에서 바꿔도 하던 입력의 주인이 바뀌지 않게 한다. */
export function getActiveWorkspace(): Workspace | null {
  const all = listWorkspaces();
  const byId = (id: string | null) => all.find((w) => w.id === id);
  const pinned = byId(read<string | null>(session(), ACTIVE_KEY, null));
  if (pinned) return pinned;
  const first = byId(read<string | null>(meta(), ACTIVE_KEY, null)) ?? all[0] ?? null;
  if (first) write(session(), ACTIVE_KEY, first.id);
  return first;
}

export function setActiveWorkspace(id: string): void {
  if (!listWorkspaces().some((w) => w.id === id)) return;
  write(session(), ACTIVE_KEY, id);
  write(meta(), ACTIVE_KEY, id);
  notify();
}

export function createWorkspace(
  name: string,
  kind: WorkspaceKind,
  remember = false
): Workspace | null {
  const trimmed = name.trim();
  if (trimmed === "") return null;
  const ws: Workspace = { id: newId(), name: trimmed, kind, remember };
  write(meta(), INDEX_KEY, [...listWorkspaces(), ws]);
  write(session(), ACTIVE_KEY, ws.id);
  write(meta(), ACTIVE_KEY, ws.id);
  notify();
  return ws;
}

export function renameWorkspace(id: string, name: string): void {
  const trimmed = name.trim();
  if (trimmed === "") return;
  write(meta(), INDEX_KEY, listWorkspaces().map((w) => (w.id === id ? { ...w, name: trimmed } : w)));
  notify();
}

/** 기억 여부를 바꾼다. 새 저장소에 먼저 적고, 적힌 뒤에만 이전 저장소에서 지운다. 못 적으면 그대로 두고 false. */
export function setRemember(id: string, remember: boolean): boolean {
  const all = listWorkspaces();
  const ws = all.find((w) => w.id === id);
  if (!ws || ws.remember === remember) return true;
  const members = getMembers(ws);
  const next = { ...ws, remember };
  // 전부 지운 명부([])는 옮겨 적는다. 안 그러면 옛 명부가 되살아난다.
  // 담은 적이 없으면 옮길 것도 없다. 그때 적으면 이 탭에 따로 남아 있던 명부를 빈 것으로 덮는다
  const moved = read<unknown>(membersStore(ws), MEMBERS_PREFIX + id, null) !== null;
  const undo = () => { if (moved) try { membersStore(next)?.removeItem(MEMBERS_PREFIX + id); } catch { /* 무시 */ } };
  if (moved && !write(membersStore(next), MEMBERS_PREFIX + id, members)) return false;
  if (!write(meta(), INDEX_KEY, all.map((w) => (w.id === id ? next : w)))) {
    undo();
    return false;
  }
  try {
    membersStore(ws)?.removeItem(MEMBERS_PREFIX + id);
  } catch {
    // 옛 저장소에서 못 지웠으면 바꾸지 않은 것으로 되돌린다
    write(meta(), INDEX_KEY, all);
    undo();
    return false;
  }
  notify();
  return true;
}

/** 사업장과 그 명부를 함께 지운다. 두 저장소 모두에서 지운다. */
export function deleteWorkspace(id: string): void {
  write(meta(), INDEX_KEY, listWorkspaces().filter((w) => w.id !== id));
  try { session()?.removeItem(MEMBERS_PREFIX + id); } catch { /* 무시 */ }
  try { local()?.removeItem(MEMBERS_PREFIX + id); } catch { /* 무시 */ }
  const active = read<string | null>(meta(), ACTIVE_KEY, null);
  if (active === id) write(meta(), ACTIVE_KEY, listWorkspaces()[0]?.id ?? null);
  notify();
}

// ── 명부 ─────────────────────────────────────────────────────
export function getMembers(ws: Workspace | null): WorkspaceMember[] {
  if (!ws) return [];
  const raw = read<unknown[]>(membersStore(ws), MEMBERS_PREFIX + ws.id, []);
  if (!Array.isArray(raw)) return [];
  const map = new Map<string, WorkspaceMember>();
  for (const m of raw.filter(isMember)) map.set(`${m.name} ${m.hireDate}`, m);
  return [...map.values()];
}

/**
 * 명부를 **통째로 바꾼다.** 화면에서 「명부에 담기」를 눌렀을 때만 부른다. 입력창이 바뀔 때마다
 * 부르면 화면을 열거나 사업장을 바꾸는 것만으로 명부가 지워지고 섞인다(2026-12-30).
 *
 * 다른 탭에서 지우거나 기억하기를 바꿨을 수 있으니 사업장은 저장소에서 다시 읽는다.
 * 저장하지 못했거나 이미 지운 사업장이면 null.
 */
export function setMembers(target: Workspace | null, members: WorkspaceMember[]): WorkspaceMember[] | null {
  const ws = listWorkspaces().find((w) => w.id === target?.id);
  if (!ws) return null;
  const map = new Map<string, WorkspaceMember>();
  for (const m of members.filter(isMember)) {
    map.set(`${m.name} ${m.hireDate}`, { name: m.name, hireDate: m.hireDate });
  }
  const clean = [...map.values()];
  if (!write(membersStore(ws), MEMBERS_PREFIX + ws.id, clean)) return null;
  notify();
  return clean;
}

export function memberKey(m: WorkspaceMember): string {
  return `${m.name} ${m.hireDate}`;
}

/** 이 브라우저에 남아 있는 것을 전부 지운다 — 공용 PC 에서 쓰는 비상 버튼. */
export function forgetEverything(): void {
  // 사업장 목록이 깨졌으면 목록으로는 찾지 못하는 명부가 있다. 저장소의 키로 지운다
  for (const store of [session(), local()]) {
    if (!store) continue;
    try {
      const keys = Array.from({ length: store.length }, (_, i) => store.key(i));
      for (const key of keys) if (key?.startsWith(MEMBERS_PREFIX)) store.removeItem(key);
    } catch { /* 무시 */ }
  }
  try {
    meta()?.removeItem(INDEX_KEY);
    meta()?.removeItem(ACTIVE_KEY);
    session()?.removeItem(ACTIVE_KEY);
    meta()?.removeItem(AUDIENCE_KEY);
  } catch { /* 무시 */ }
  notify();
}
