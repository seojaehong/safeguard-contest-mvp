// 원장 화면의 저장 줄 — 값이 실린 수정은 진행 중인 저장 뒤에 차례로 보내고,
// 한 번만 실행해야 하는 쓰기(만들기·확정·올리기 등)는 다른 저장이 도는 동안 실행하지 않는다.

/** 한 번만 실행하는 쓰기가 다른 저장 때문에 실행되지 않았다는 표시 */
export const SKIPPED = Symbol("skipped");

export type SaveQueue = {
  /**
   * 앞선 저장이 끝난 뒤(성공·실패 무관) 누른 순서대로 실행한다. 버리지 않는다.
   * same 을 주면, 줄 맨 끝에서 아직 끝나지 않은 저장과 내용이 같을 때만 그 저장에 합친다(더블클릭).
   * 사이에 다른 값이 끼어 있으면(A→B→A) 합치지 않고 다시 보낸다.
   */
  enqueue<T>(task: () => Promise<T>, same?: string): Promise<T>;
  /** 줄이 비어 있을 때만 실행한다. 다른 저장이 진행 중이면 SKIPPED 를 돌려준다. */
  exclusive<T>(task: () => Promise<T>): Promise<T | typeof SKIPPED>;
  busy(): boolean;
};

export function createSaveQueue(): SaveQueue {
  let tail: Promise<void> = Promise.resolve();
  let waiting = 0;
  let last: { same: string; result: Promise<unknown> } | null = null;

  function push<T>(task: () => Promise<T>, same?: string): Promise<T> {
    if (same !== undefined && last?.same === same) return last.result as Promise<T>;
    waiting++;
    const result = tail.then(task);
    const entry = same === undefined ? null : { same, result };
    last = entry;
    const settle = () => {
      waiting--;
      if (entry && last === entry) last = null;
    };
    tail = result.then(settle, settle);
    return result;
  }

  return {
    enqueue: push,
    exclusive: (task) => waiting > 0 ? Promise.resolve(SKIPPED) : push(task),
    busy: () => waiting > 0,
  };
}

/** 겹쳐 도는 작업의 진행 표시 — 가장 늦게 시작해 아직 도는 작업을 보여 주고, 모두 끝나면 비운다. */
export function createBusyLabels(show: (label: string) => void) {
  const active: { label: string }[] = [];
  return {
    begin(label: string) {
      const entry = { label };
      active.push(entry);
      show(label);
      return () => {
        const at = active.indexOf(entry);
        if (at < 0) return;
        active.splice(at, 1);
        show(active.at(-1)?.label ?? "");
      };
    },
  };
}
