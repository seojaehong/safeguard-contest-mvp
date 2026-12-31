import { AsyncLocalStorage } from "node:async_hooks";
import type { fixture } from "./delta11";

type Fixture = ReturnType<typeof fixture>;
/**
 * 회사 이름이 다른 두 「POST context」를 적은 순서대로 한 걸음씩 엇갈리게 한다.
 * 한 걸음 = 원장 읽기, 회사 만들기, 사업장 만들기 가운데 하나. 끝난 쪽의 순서는 건너뛴다.
 */
export function takeTurns(f: Fixture, order: string[]) {
  const who = new AsyncLocalStorage<string>();
  const waiting = new Map<string, () => void>(), done = new Set<string>(), queue = [...order];
  const all = new Set(order), steps: string[] = [];
  let active = "";
  const pump = () => {
    if (active) return;
    while (queue.length && done.has(queue[0])) queue.shift();
    const next = queue[0] ?? [...waiting.keys()][0];
    const go = next && waiting.get(next);
    if (!go) return;
    queue.shift();
    waiting.delete(next);
    active = next;
    go();
  };
  const turn = async (step: string) => {
    const name = who.getStore();
    if (!name) return;
    if (active === name) active = "";
    const mine = new Promise<void>(resolve => waiting.set(name, resolve));
    pump();
    await mine;
    steps.push(name + ":" + step);
  };
  const { store } = f.db, owned = store.organizationsOwnedBy.bind(store);
  store.organizationsOwnedBy = async id => { await turn("읽기"); return owned(id); };
  const { createOrganization, createSite } = f.workspace;
  f.workspace.createOrganization = async (...args) => { await turn("회사"); return createOrganization(...args); };
  f.workspace.createSite = async (...args) => { await turn("사업장"); return createSite(...args); };
  const route = f.route;
  f.route = (method, action, body, query) => {
    const name = String(body.companyName);
    if (method !== "POST" || action !== "context" || !all.has(name) || done.has(name)) return route(method, action, body, query);
    return who.run(name, async () => {
      try { return await route(method, action, body, query); }
      finally { done.add(name); if (active === name) active = ""; pump(); }
    });
  };
  return steps;
}
