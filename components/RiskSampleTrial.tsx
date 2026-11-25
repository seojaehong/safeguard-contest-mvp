"use client";

// 로그인 전 견본 체험 — 우리 견본 서식(천장크레인 모델 사업장, 교육용 예시)으로 「올리기 → 점검 결과 → 같은 서식 내려받기」를 끝까지.
// 저장하지 않는다: 점검은 브라우저 메모리에서(lib/risk-v0/sample-trial), 파일은 브라우저에서 만들어 바로 내려받는다.
// 측정은 익명 세션 해시로 이벤트만(lib/risk-v0/usage-client). 마지막에 「내 서식으로 하기」 = 로그인.
import { useEffect, useRef, useState } from "react";

import { funnelClock, sendAnonymousUsage as sendAnonymous } from "@/lib/risk-v0/usage-client";
import { basisCountOf, placeOf, readingChecks, resultHeadline } from "@/lib/risk-v0/result-view";
import { runSampleCheck, SAMPLE_FILE_NAME, SAMPLE_HEADERS, SAMPLE_ROWS, SAMPLE_SHEET, sampleWorkbookRows, type SampleResult } from "@/lib/risk-v0/sample-trial";
import { numberToCol } from "@/lib/risk-v0/sheet-binding";

import { RiskAfterDownload } from "./RiskAfterDownload";
import { RiskFindingList, RiskReadingChecks } from "./RiskFindingList";
import { RiskSheetPreview, type PreviewFocus } from "./RiskSheetPreview";
import styles from "./RiskLedgerWorkspace.module.css";

// 견본 서식 미리보기 — 머리글 1행, 자료 2행부터(판독과 같은 칸 주소)
const PREVIEW_COLUMNS = SAMPLE_HEADERS.map((header, i) => ({ col: numberToCol(i + 1), header }));
const PREVIEW_ROWS = SAMPLE_ROWS.map((values, r) => ({ row: r + 2, cells: Object.fromEntries(values.map((v, i) => [numberToCol(i + 1), v])) }));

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

// embedded = 로그인한 원장 첫 화면 안에서 펼쳐 보는 견본(로그인 단추·익명 측정 없음 — 원장 측정과 섞지 않는다)
export function RiskSampleTrial({ loginHref, embedded = false }: { loginHref: string; embedded?: boolean }) {
  const sendAnonymousUsage: typeof sendAnonymous = (...args) => (embedded ? undefined : sendAnonymous(...args));
  const [result, setResult] = useState<SampleResult | null>(null);
  const [downloaded, setDownloaded] = useState(false);
  const [error, setError] = useState("");
  const [focus, setFocus] = useState<PreviewFocus | null>(null);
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
          {embedded ? null : <a href={loginHref} className={styles.download} data-testid="own-upload">내 서식 올리기(로그인)</a>}
        </div>
      </section>

      {result ? (
        <section className={styles.block} data-testid="sample-result">
          <p className={styles.resultLine} data-testid="sample-headline">
            <span>{resultHeadline({ missing: result.missing, basisCount: basisCountOf(result.findings), baseline: null })}</span>
            <button type="button" onClick={() => void download()} data-testid="sample-download">같은 서식 내려받기</button>
          </p>
          <p className={styles.muted}>행마다 {rowNotes}곳, 평가 전체(실시 시기·참여·공유 기록)에서 {result.missing - rowNotes}곳입니다. 「이 칸 보기」를 누르면 아래 서식에서 그 칸을 보여 드립니다.</p>
          <RiskFindingList
            findings={result.findings}
            placeFor={(_, i) => placeOf(result.findings[i], [{ sheet: SAMPLE_SHEET.name, columns: result.binding.columns }], SAMPLE_SHEET.name)}
            onShow={setFocus}
            limit={60}
            testId="sample-findings"
          />
          <RiskReadingChecks items={readingChecks({ sheet: SAMPLE_SHEET.name, columns: result.binding.columns, unresolved: [] })} onShow={setFocus} firstDataRow={2} />
          <h3>서식 미리보기 — {SAMPLE_SHEET.name}</h3>
          <RiskSheetPreview sheet={SAMPLE_SHEET.name} columns={PREVIEW_COLUMNS} rows={PREVIEW_ROWS} focus={focus} />
          {error ? <p className={styles.error} role="status">{error}</p> : null}
          {downloaded ? <RiskAfterDownload onEvent={(event, payload) => sendAnonymousUsage(event, payload)} /> : null}
          {embedded ? null : (
          <div className={styles.bar}>
            <a href={loginHref} className={styles.download} data-testid="sample-login">내 서식으로 하기(로그인)</a>
            <span className={styles.muted}>로그인하면 쓰던 서식을 올려 같은 방법으로 점검하고, 원장에 남겨 다음 평가 때 이어 씁니다.</span>
          </div>
          )}
        </section>
      ) : null}
    </div>
  );
}
