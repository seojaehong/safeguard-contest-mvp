import styles from "./RiskLedgerWorkspace.module.css";

const STEPS = [
  ["start", "시작하기"],
  ["review", "평가표 확인"],
  ["results", "점검 결과"],
  ["fix", "고치기"],
  ["finish", "확정·내려받기"],
] as const;

export type RiskWorkflowStep = (typeof STEPS)[number][0];

export function riskWorkflowSteps({ hasSource, hasRows, remaining, confirmed, downloadReady, showRows = confirmed, needsRecordCheck = false }: {
  hasSource: boolean;
  hasRows: boolean;
  remaining: number | null;
  confirmed: boolean;
  downloadReady: boolean;
  showRows?: boolean;
  needsRecordCheck?: boolean;
}) {
  const hasResult = remaining !== null;
  const fixStatus = showRows
    ? remaining ? `${confirmed ? "남긴 것" : "정할 것"} ${remaining}행` : needsRecordCheck ? "기록 확인" : "끝남"
    : remaining ? `고칠 것 ${remaining}` : hasResult ? "끝남" : "아직";
  const reason = hasRows ? "점검 결과를 먼저 불러와 주세요." : "평가표를 먼저 확인해 주세요.";
  return STEPS.map(([id, label], index) => {
    const status = [
      hasSource || hasRows ? "끝남" : "아직",
      hasRows ? "끝남" : "아직",
      hasResult ? "끝남" : "아직",
      fixStatus,
      confirmed ? (downloadReady ? "끝남" : "확정함") : "아직",
    ][index];
    const lock = [null, hasSource || hasRows ? null : "서식을 먼저 올려 주세요.", hasResult ? null : reason, hasResult ? null : reason, hasResult ? null : reason][index];
    return { id, label, status, reason: lock };
  });
}

export function RiskWorkflowMenu({ current, steps, onStep, busy = false }: {
  current: RiskWorkflowStep;
  steps: ReturnType<typeof riskWorkflowSteps>;
  onStep?: (step: RiskWorkflowStep) => void;
  busy?: boolean;
}) {
  const reasons = [...new Set(steps.flatMap((step) => step.reason ? [step.reason] : []))];
  const reviewLocked = steps.some(step => step.id === "review" && step.reason);
  return (
    <nav aria-label="위험성평가 진행 단계" className={styles.workflowMenu}>
      <ol>
        {steps.map(({ id, label, status, reason }, index) => (
          <li key={id} className={status === "끝남" ? styles.stepDone : current === id ? styles.stepNow : undefined}>
            <button type="button" className={current === id ? undefined : styles.quiet} aria-label={`${label} ${status}`} aria-current={current === id ? "step" : undefined} aria-controls={onStep || id === current ? `risk-step-${id}` : undefined} aria-describedby={reason ? `risk-step-reason-${reasons.indexOf(reason)}` : undefined} disabled={Boolean(reason) || busy} onClick={() => onStep?.(id)}>
              <span className={styles.stepDot} aria-hidden="true">{status === "끝남" ? "✓" : index + 1}</span>
              <span>{id === "finish" ? <>확정·<wbr />내려받기</> : label}</span>
              {status === "아직" ? null : <small>{status}</small>}
            </button>
          </li>
        ))}
      </ol>
      {/* 막힌 이유는 화면에 하나(가장 앞 것)만 보이고, 나머지는 화면 낭독기에만 읽힌다(261201 — 두 줄이 겹쳐 보였다) */}
      {reasons.map((reason, index) => <small key={reason} id={`risk-step-reason-${index}`} className={!reviewLocked && index === 0 ? styles.stepHint : styles.srOnly}>{reason}</small>)}
    </nav>
  );
}

export function FirstTimeMenu({ current, busy, onStep }: {
  current: RiskWorkflowStep; busy?: boolean; onStep?: (step: RiskWorkflowStep) => void;
}) {
  const steps = [["start", "고르기"], ["fix", "정하기"], ["finish", "받기"]] as const;
  return <nav aria-label="위험성평가 진행 단계" className={styles.workflowMenu}>
    <ol style={{ gridTemplateColumns: "repeat(3, minmax(0, 1fr))" }}>
      {steps.map(([id, label], i) => <li key={id} className={current === id ? styles.stepNow : id === "start" ? styles.stepDone : undefined}>
        <button type="button" aria-description={id === "start" && current !== id ? "끝난 단계" : undefined} aria-current={current === id ? "step" : undefined} disabled={id === "start" || busy || !onStep}
          onClick={() => onStep?.(id)}><span className={styles.stepDot} aria-hidden="true">{i + 1}</span>{label}</button>
      </li>)}
    </ol>
  </nav>;
}
