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
