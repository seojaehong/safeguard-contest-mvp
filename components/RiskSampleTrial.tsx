"use client";

// 로그인 전 견본 체험 — 우리 견본 서식(천장크레인 모델 사업장, 교육용 예시)으로 「올리기 → 점검 결과 → 같은 서식 내려받기」를 끝까지.
// 저장하지 않는다: 점검은 브라우저 메모리에서(lib/risk-v0/sample-trial), 파일은 브라우저에서 만들어 바로 내려받는다.
// 측정은 익명 세션 해시로 이벤트만(lib/risk-v0/usage-client). 마지막에 「내 서식으로 하기」 = 로그인.
import { useEffect, useRef, useState } from "react";

import { funnelClock, sendAnonymousUsage } from "@/lib/risk-v0/usage-client";
import { runSampleCheck, SAMPLE_FILE_NAME, SAMPLE_HEADERS, SAMPLE_ROWS, sampleWorkbookRows, type SampleResult } from "@/lib/risk-v0/sample-trial";

import { RiskAfterDownload } from "./RiskAfterDownload";
import styles from "./RiskLedgerWorkspace.module.css";

const kstToday = () => new Date().toLocaleDateString("sv-SE", { timeZone: "Asia/Seoul" });

async function downloadRows(rows: readonly (readonly unknown[])[], fileName: string, noteColumn: boolean) {
  const ExcelJS = (await import("exceljs")).default;
  const book = new ExcelJS.Workbook();
  const sheet = book.addWorksheet("위험성평가표");
  rows.forEach((row) => sheet.addRow([...row]));
  sheet.getRow(1).font = { bold: true };
  sheet.columns.forEach((column, i) => (column.width = i === 2 || i === 9 ? 36 : i === SAMPLE_HEADERS.length && noteColumn ? 60 : 14));
  sheet.eachRow((row) => row.eachCell((cell) => (cell.alignment = { wrapText: true, vertical: "top" })));
  const buffer = await book.xlsx.writeBuffer();
  const url = URL.createObjectURL(new Blob([buffer], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = fileName;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function RiskSampleTrial({ loginHref }: { loginHref: string }) {
  const [result, setResult] = useState<SampleResult | null>(null);
  const [downloaded, setDownloaded] = useState(false);
  const [error, setError] = useState("");
  const clock = useRef(funnelClock());

  useEffect(() => {
    sendAnonymousUsage("landing_view");
  }, []);

  function check() {
    const started = Date.now();
    sendAnonymousUsage("upload_start");
    const next = runSampleCheck(kstToday());
    setResult(next);
    sendAnonymousUsage("read_ok", { formKind: next.scaleId ?? "unknown", rowCount: next.rowCount, durationMs: Date.now() - started });
    sendAnonymousUsage("quality_run", { warningCount: next.missing, rowCount: next.rowCount });
    sendAnonymousUsage("step_enter", { step: "sample_check" });
  }

  async function download() {
    if (!result) return;
    setError("");
    const started = Date.now();
    try {
      await downloadRows(sampleWorkbookRows(result), SAMPLE_FILE_NAME.replace(".xlsx", "_점검결과.xlsx"), true);
      setDownloaded(true);
      sendAnonymousUsage("export", { durationMs: Date.now() - started, rowCount: result.rowCount });
      sendAnonymousUsage("step_enter", { step: "sample_download" });
      const first = clock.current.firstResult();
      if (first) sendAnonymousUsage("first_result", first);
    } catch {
      setError("파일을 만들지 못했습니다. 한 번 더 눌러 주십시오.");
    }
  }

  const rowNotes = result ? result.findings.filter((f) => f.target.kind === "row").length : 0;

  return (
    <div className={styles.wrap} data-testid="risk-sample-trial" onClickCapture={() => clock.current.click()}>
      <section className={styles.block}>
        <h2>쓰던 서식 그대로 올리면 빠진 곳을 찾아 드립니다</h2>
        <p className={styles.lead}>로그인 없이 견본 서식으로 먼저 해 보십시오. 올린 서식과 결과는 저장하지 않습니다(이용 횟수만 셉니다).</p>
        <ol className={styles.steps}>
          <li>견본 서식을 올립니다(천장크레인 작업 12행, 교육용 예시).</li>
          <li>빠진 곳과 근거 조문을 봅니다.</li>
          <li>같은 서식에 점검 결과를 붙여 내려받습니다.</li>
        </ol>
        <div className={styles.bar}>
          <button type="button" onClick={check} data-testid="sample-check">견본 서식 올려 보기</button>
          <button type="button" className={styles.quiet} onClick={() => void downloadRows([[...SAMPLE_HEADERS], ...SAMPLE_ROWS], SAMPLE_FILE_NAME, false)}>견본 서식 먼저 보기</button>
        </div>
      </section>

      {result ? (
        <section className={styles.block} data-testid="sample-result">
          <p className={styles.resultLine}>
            빠진 곳 <strong>{result.missing}</strong> · 근거 조문 <strong>{result.basisCount}</strong> ·{" "}
            <button type="button" onClick={() => void download()} data-testid="sample-download">같은 서식 내려받기</button>
          </p>
          <p className={styles.muted}>행마다 {rowNotes}곳, 평가 전체(실시 시기·참여·공유 기록)에서 {result.missing - rowNotes}곳입니다.</p>
          <ul className={styles.findings}>
            {result.findings.slice(0, 8).map((f, i) => (
              <li key={`${f.ruleId}-${i}`} className={f.level === "required" ? styles.error : styles.notice}>
                <span data-rule={f.ruleId}>{f.message}</span>
                {f.basis.length ? <span className={styles.muted}> ({f.basis.map((b) => b.ref).join(", ")})</span> : null}
              </li>
            ))}
          </ul>
          {result.findings.length > 8 ? <p className={styles.muted}>외 {result.findings.length - 8}곳은 내려받은 파일의 「점검 결과」 열에 있습니다.</p> : null}
          {error ? <p className={styles.error} role="status">{error}</p> : null}
          {downloaded ? <RiskAfterDownload onEvent={(event, payload) => sendAnonymousUsage(event, payload)} /> : null}
          <div className={styles.bar}>
            <a href={loginHref} className={styles.download} data-testid="sample-login">내 서식으로 하기(로그인)</a>
            <span className={styles.muted}>로그인하면 쓰던 서식을 올려 같은 방법으로 점검하고, 원장에 남겨 다음 평가 때 이어 씁니다.</span>
          </div>
        </section>
      ) : null}
    </div>
  );
}
