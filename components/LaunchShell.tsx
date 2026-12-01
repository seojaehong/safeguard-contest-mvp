import type { ReactNode } from "react";

import styles from "./LaunchShell.module.css";

/**
 * 런칭 화면 틀(261201). 확정 시안(docs/risk-v0/design-decided-261201)의 토스형 색·글꼴·여백을
 * 이 틀 안에서만 덮어쓴다 — 예전 화면(SafeClawModuleShell)은 주소가 살아 있어 그대로 둔다.
 * 머리글은 로고 · 「위험성평가」 하나 · 계정 링크만 둔다(한 화면 한 일).
 */
export function LaunchShell(props: {
  title?: string;
  description?: string;
  /** 좁은 기둥(로그인 등) 또는 넓은 작업 화면 */
  width?: "narrow" | "wide";
  children: ReactNode;
}) {
  const width = props.width ?? "wide";
  return (
    <div className={styles.launch}>
      <header className={styles.header}>
        <div className={styles.headerInner}>
          <a href="/tools/risk-ledger" className={styles.brand} aria-label="SafeClaw 위험성평가">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/brand/ClawMark.svg" alt="" width={24} height={24} />
            <span>SafeClaw</span>
          </a>
          <nav className={styles.nav} aria-label="주 메뉴">
            <a href="/tools/risk-ledger">위험성평가</a>
          </nav>
          <a href="/login" className={styles.account}>로그인·내 계정</a>
        </div>
      </header>
      <main className={width === "narrow" ? styles.mainNarrow : styles.mainWide}>
        {props.title ? (
          <div className={styles.intro}>
            <h1>{props.title}</h1>
            {props.description ? <p>{props.description}</p> : null}
          </div>
        ) : null}
        {props.children}
      </main>
    </div>
  );
}
