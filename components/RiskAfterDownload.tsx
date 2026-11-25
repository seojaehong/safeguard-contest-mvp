"use client";

// 같은 서식을 내려받은 직후 — 1문항(지난 작성 시간, 건너뛸 수 있음)과 행동 약속 2개.
// 누른 것만 센다: 결제·연락처·이름을 받지 않는다. 원장 화면과 견본 체험이 같이 쓴다.
import { useState } from "react";

import styles from "./RiskLedgerWorkspace.module.css";

const TIME_CHOICES = [
  { key: "0_1", label: "1시간 이내" },
  { key: "1_3", label: "1~3시간" },
  { key: "3_8", label: "3~8시간" },
  { key: "8_plus", label: "8시간 넘게" },
  { key: "unknown", label: "모르겠음" }
] as const;

type Props = {
  onEvent: (event: "time_survey" | "intent_paid_alert" | "intent_share_peer", payload?: { timeBand?: string }) => void;
};

export function RiskAfterDownload({ onEvent }: Props) {
  const [survey, setSurvey] = useState<"open" | "answered" | "skipped">("open");
  const [paid, setPaid] = useState(false);
  const [shared, setShared] = useState("");

  async function sharePeer() {
    onEvent("intent_share_peer");
    const url = `${window.location.origin}/tools/risk-ledger`;
    try {
      if (navigator.share) {
        await navigator.share({ title: "위험성평가 서식 점검", url });
        setShared("보냈습니다.");
        return;
      }
      await navigator.clipboard.writeText(url);
      setShared("주소를 복사했습니다. 메신저에 붙여 넣어 보내 주십시오.");
    } catch {
      setShared(`주소: ${url}`);
    }
  }

  return (
    <div className={styles.after} data-testid="risk-after-download">
      {survey === "open" ? (
        <fieldset className={styles.survey}>
          <legend>지난 위험성평가 서식을 채우는 데 몇 시간 걸리셨습니까? (답하지 않아도 됩니다)</legend>
          <div className={styles.bar}>
            {TIME_CHOICES.map((c) => (
              <button key={c.key} type="button" className={styles.quiet} onClick={() => { onEvent("time_survey", { timeBand: c.key }); setSurvey("answered"); }}>
                {c.label}
              </button>
            ))}
            <button type="button" className={styles.link} onClick={() => setSurvey("skipped")}>건너뛰기</button>
          </div>
        </fieldset>
      ) : survey === "answered" ? (
        <p className={styles.muted}>답해 주셔서 고맙습니다.</p>
      ) : null}
      <div className={styles.bar}>
        <button type="button" className={styles.quiet} onClick={() => { if (!paid) onEvent("intent_paid_alert"); setPaid(true); }} disabled={paid}>
          {paid ? "의향을 셌습니다" : "유료가 되어도 쓰겠습니다"}
        </button>
        <button type="button" className={styles.quiet} onClick={() => void sharePeer()}>동료에게 보내기</button>
      </div>
      {paid ? <p className={styles.muted}>누른 수만 셉니다. 결제·연락처는 받지 않습니다.</p> : null}
      {shared ? <p className={styles.muted} role="status">{shared}</p> : null}
    </div>
  );
}
