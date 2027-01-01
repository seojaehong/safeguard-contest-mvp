import Link from "next/link";
import type { ReactNode } from "react";

import styles from "./LaunchShell.module.css";

import { LogoutNotice, PublicHomeAccountLink } from "./PublicHomeAccountLink";
import { CONTACT_EMAIL, CONTACT_MAILTO } from "@/lib/contact";
import { LAUNCH_HOME } from "@/lib/launch-home";

const WORDMARK = { src: "/brand/Wordmark.svg?v=20261218", ratio: 42 / 129 };
/** 새 로고타입(2027-01-01). 새 브랜드로 바꾼 화면부터 하나씩 쓴다. */
const LOGOTYPE = { src: "/brand/safeclaw.svg", ratio: 286 / 1394 };

export function LaunchHeader({ assessmentHref = LAUNCH_HOME, logo = WORDMARK }: { assessmentHref?: typeof LAUNCH_HOME | "/?composer=1"; logo?: typeof WORDMARK }) {
  return (
    <header className="site-header">
      <div className="landing-container header-inner">
        <Link prefetch={false} className="brand-link" href="/" aria-label="SafeClaw 홈">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img className="brand-wordmark" src={logo.src} alt="safeclaw" width={129} height={Math.round(129 * logo.ratio)} />
        </Link>
        <nav className="site-nav" aria-label="SafeClaw 메뉴">
          <Link prefetch={false} className="nav-link" href={assessmentHref}>위험성평가표</Link>
          <PublicHomeAccountLink assessmentHref={assessmentHref} />
        </nav>
      </div>
      <LogoutNotice />
    </header>
  );
}

export function LaunchFooter({ assessmentHref = LAUNCH_HOME, logo = WORDMARK }: { assessmentHref?: typeof LAUNCH_HOME | "/?composer=1"; logo?: typeof WORDMARK }) {
  return (
    <footer className="site-footer">
      <div className="landing-container">
        <div className="footer-top">
          <div className="footer-brand">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img className="footer-wordmark" src={logo.src} alt="safeclaw" width={110} height={Math.round(110 * logo.ratio)} />
            <p className="footer-tagline">사업장에서 함께 만드는 위험성평가표</p>
          </div>
          <nav className="footer-nav" aria-label="푸터 메뉴">
            <Link prefetch={false} className="footer-link" href={assessmentHref}>위험성평가표</Link>
            <Link prefetch={false} className="footer-link" href="/tools/factory-check">제조업 6+1 사전점검</Link>
            <Link prefetch={false} className="footer-link" href="/tools/cold-check">한파 5대 수칙 점검</Link>
            <Link prefetch={false} className="footer-link" href="/about">SafeClaw 소개</Link>
            <Link prefetch={false} className="footer-link" href="/trust">신뢰 기준</Link>
            <Link prefetch={false} className="footer-link" href="/terms">이용약관</Link>
          </nav>
        </div>
        <div className="footer-meta">
          <p>문의·의견은 <a href={CONTACT_MAILTO}>{CONTACT_EMAIL}</a>로 보내 주세요. <Link prefetch={false} href="/privacy">개인정보 처리방침</Link></p>
          <p>© {new Date().getFullYear()} safeclaw · 안전 문서는 사람의 검토를 전제로 합니다.</p>
        </div>
      </div>
    </footer>
  );
}

export function LaunchShell(props: {
  title?: string;
  description?: string;
  /** 좁은 기둥(로그인 등) 또는 넓은 작업 화면 */
  width?: "narrow" | "wide";
  /** 새 브랜드(로고타입·오렌지·물빛)로 바꾼 화면. 본문을 화면 너비까지 쓴다 */
  rebrand?: boolean;
  children: ReactNode;
}) {
  const width = props.width ?? "wide";
  const logo = props.rebrand ? LOGOTYPE : WORDMARK;
  const skin = props.rebrand ? ` ${styles.rebrand}` : "";
  return (
    <>
      <div className={`public-home${skin}`}><a className="skip-link" href="#main">본문으로 바로가기</a><LaunchHeader logo={logo} /></div>
      <div className={`${styles.launch}${skin}`}>
        <main id="main" tabIndex={-1} className={width === "narrow" ? styles.mainNarrow : styles.mainWide}>
          {props.title ? (
            <div className={styles.intro}>
              <h1>{props.title}</h1>
              {props.description ? <p>{props.description}</p> : null}
            </div>
          ) : null}
          {props.children}
        </main>
      </div>
      <div className={`public-home${skin}`}><LaunchFooter logo={logo} /></div>
    </>
  );
}
