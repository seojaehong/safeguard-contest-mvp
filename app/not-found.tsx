export default function NotFound() {
  return (
    <main className="container grid">
      <section className="card list special-state" data-audit-boundary="not-found">
        <h1 className="special-state-title">찾을 수 없는 문서</h1>
        <div className="muted">현재 열 수 없는 문서입니다. 위험성평가표에서 다시 시작해 주세요.</div>
        <a className="button" href="/tools/risk-ledger">위험성평가표 열기</a>
      </section>
    </main>
  );
}
