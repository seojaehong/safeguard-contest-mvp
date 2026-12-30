import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { SKIPPED, createBusyLabels, createSaveQueue } from "@/lib/risk-v0/save-queue";

/** 바깥에서 끝낼 수 있는 작업 */
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}
const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

describe("저장 줄 — 값이 실린 수정은 버리지 않고 뒤이어 저장한다", () => {
  it("같은 순간의 두 번째 수정도 실행한다(앞 저장이 끝난 뒤, 누른 순서대로)", async () => {
    const queue = createSaveQueue();
    const first = deferred<string>();
    const order: string[] = [];

    const a = queue.enqueue(async () => { order.push("첫째 시작"); const out = await first.promise; order.push("첫째 끝"); return out; });
    const b = queue.enqueue(async () => { order.push("둘째 시작"); return "둘째 값"; });
    await tick();
    expect(order).toEqual(["첫째 시작"]);
    expect(queue.busy()).toBe(true);

    first.resolve("첫째 값");
    expect(await a).toBe("첫째 값");
    expect(await b).toBe("둘째 값");
    expect(order).toEqual(["첫째 시작", "첫째 끝", "둘째 시작"]);
    await tick();
    expect(queue.busy()).toBe(false);
  });

  it("앞 저장이 실패해도 뒤 저장은 실행한다", async () => {
    const queue = createSaveQueue();
    const a = queue.enqueue(async () => { throw new Error("합성 실패"); });
    const b = queue.enqueue(async () => "뒤 저장");

    await expect(a).rejects.toThrow("합성 실패");
    expect(await b).toBe("뒤 저장");
  });

  it("같은 내용을 같은 순간에 두 번 누르면 한 번만 보낸다(더블클릭)", async () => {
    const queue = createSaveQueue();
    let sent = 0;
    const save = () => queue.enqueue(async () => { await tick(); return ++sent; }, "행1:허용");

    expect(await Promise.all([save(), save()])).toEqual([1, 1]);
    expect(sent).toBe(1);
    // 끝난 뒤 같은 내용을 다시 누르면 다시 보낸다
    expect(await save()).toBe(2);
  });

  it("사이에 다른 값이 끼면 같은 값도 다시 보낸다(허용 → 불가 → 허용)", async () => {
    const queue = createSaveQueue();
    const sent: string[] = [];
    const save = (value: string) => queue.enqueue(async () => { await tick(); sent.push(value); }, `행1:${value}`);

    await Promise.all([save("허용"), save("불가"), save("허용")]);
    expect(sent).toEqual(["허용", "불가", "허용"]);
  });

  it("구분 키를 주지 않은 저장은 합치지 않는다", async () => {
    const queue = createSaveQueue();
    let sent = 0;
    await Promise.all([queue.enqueue(async () => { sent++; }), queue.enqueue(async () => { sent++; })]);
    expect(sent).toBe(2);
  });

  it("한 번만 실행해야 하는 저장은 다른 저장이 진행 중이면 실행하지 않는다", async () => {
    const queue = createSaveQueue();
    const first = deferred<void>();
    let ran = 0;

    const a = queue.exclusive(async () => { await first.promise; ran++; return "만들기"; });
    const b = queue.exclusive(async () => { ran++; return "더블클릭"; });
    expect(await b).toBe(SKIPPED);

    first.resolve();
    expect(await a).toBe("만들기");
    expect(ran).toBe(1);
    await tick();
    // 줄이 비면 다시 실행한다
    expect(await queue.exclusive(async () => "다시")).toBe("다시");
  });

  it("한 번만 실행하는 저장 뒤에 누른 수정은 기다렸다가 실행한다", async () => {
    const queue = createSaveQueue();
    const first = deferred<void>();
    const order: string[] = [];

    const a = queue.exclusive(async () => { await first.promise; order.push("확정"); });
    const b = queue.enqueue(async () => { order.push("허용 여부"); });
    await tick();
    expect(order).toEqual([]);
    first.resolve();
    await Promise.all([a, b]);
    expect(order).toEqual(["확정", "허용 여부"]);
  });
});

describe("진행 표시 — 겹친 작업이 모두 끝나야 풀린다", () => {
  it("먼저 끝난 작업이 아직 도는 작업의 표시를 지우지 않는다", () => {
    const shown: string[] = [];
    const labels = createBusyLabels((label) => shown.push(label));

    const endSave = labels.begin("acceptable");
    const endRead = labels.begin("photo-refresh");
    endRead();
    expect(shown.at(-1)).toBe("acceptable");
    endSave();
    expect(shown).toEqual(["acceptable", "photo-refresh", "acceptable", ""]);
  });

  it("끝내기를 두 번 불러도 한 번만 센다", () => {
    const shown: string[] = [];
    const labels = createBusyLabels((label) => shown.push(label));
    const endA = labels.begin("record");
    const endB = labels.begin("record");
    endA();
    endA();
    expect(shown.at(-1)).toBe("record");
    endB();
    expect(shown.at(-1)).toBe("");
  });
});

describe("원장 화면 연결", () => {
  const source = readFileSync(join(process.cwd(), "components", "RiskLedgerWorkspace.tsx"), "utf8");

  it("저장 실행기가 진행 중이라는 이유로 수정을 조용히 버리지 않는다", () => {
    expect(source).not.toContain("if (write && saving.current) return;");
    expect(source).toContain("createSaveQueue");
    expect(source).toMatch(/EDIT_SAVES\.has\(label\)\) return await saves\.enqueue\(job, same === undefined \? undefined : JSON\.stringify\(\[label, same\]\)\);/u);
  });

  it("수정 저장 네 곳이 대상과 값을 구분 키로 넘긴다", () => {
    expect(source).toContain("}, [cycleId, recordDraft]);");
    expect(source).toContain("}, [row.id, acceptable, condition]);");
    expect(source).toContain("}, [row.id, save]);");
    expect(source).toContain("}, [scale.id, boundary]);");
  });

  it("행·회차 값 수정 네 가지만 줄을 세우고, 나머지 쓰기는 종전대로 한 번만 실행한다", () => {
    expect(source).toMatch(/const EDIT_SAVES = new Set\(\["record", "acceptable", "risk", "criteria"\]\);/u);
    expect(source).toMatch(/const ONCE_SAVES = new Set\(\["add-risk", "setup", "cycle-scale", "decision", "action", "action-event", "create", "upload", "save", "confirm"\]\);/u);
  });
});
