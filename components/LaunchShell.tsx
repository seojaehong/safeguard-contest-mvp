import Link from "next/link";
import type { ReactNode } from "react";

import styles from "./LaunchShell.module.css";

import { NavLink } from "./NavLink";
import { LogoutNotice, PublicHomeAccountLink } from "./PublicHomeAccountLink";
import { CONTACT_EMAIL, CONTACT_MAILTO } from "@/lib/contact";
import { LAUNCH_HOME } from "@/lib/launch-home";

export const LOGO = { src: "/brand/Wordmark.svg?v=20270102", width: 1394, height: 286 };

export function LaunchHeader({ assessmentHref = LAUNCH_HOME }: { assessmentHref?: typeof LAUNCH_HOME | "/?composer=1" }) {
  return (
    <header className="site-header">
      <div className="landing-container header-inner">
        <Link prefetch={false} className="brand-link" href="/" aria-label="SafeClaw 홈">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img className="brand-wordmark" {...LOGO} alt="safeclaw" />
        </Link>
        <nav className="site-nav" aria-label="SafeClaw 메뉴">
          <div className="nav-links">
            <NavLink className="nav-link" href={assessmentHref}>위험성평가표</NavLink>
            <NavLink className="nav-link" href="/factory"><span><span className="nav-long">제조업 </span>6+1 <span className="nav-long">사전</span>점검</span></NavLink>
          </div>
          <PublicHomeAccountLink assessmentHref={assessmentHref} />
        </nav>
      </div>
      <LogoutNotice />
    </header>
  );
}

export function LaunchFooter({ assessmentHref = LAUNCH_HOME }: { assessmentHref?: typeof LAUNCH_HOME | "/?composer=1" }) {
  return (
    <footer className="site-footer">
      <div className="landing-container">
        <div className="footer-top">
          <div className="footer-brand">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img className="footer-wordmark" {...LOGO} alt="safeclaw" />
            <p className="footer-tagline">사업장에서 함께 만드는 위험성평가표</p>
          </div>
          <nav className="footer-nav" aria-label="푸터 메뉴">
            <NavLink className="footer-link" href={assessmentHref}>위험성평가표</NavLink>
            <NavLink className="footer-link" href="/factory">제조업 6+1 사전점검</NavLink>
            <NavLink className="footer-link" href="/tools/cold-check">한파 5대 수칙 점검</NavLink>
            <NavLink className="footer-link" href="/about">SafeClaw 소개</NavLink>
            <NavLink className="footer-link" href="/trust">신뢰 기준</NavLink>
            <NavLink className="footer-link" href="/terms">이용약관</NavLink>
          </nav>
        </div>
        <div className="footer-meta">
          <p>문의·의견은 <a href={CONTACT_MAILTO}>{CONTACT_EMAIL}</a>로 보내 주세요. <NavLink href="/privacy">개인정보 처리방침</NavLink></p>
          <p>© {new Date().getFullYear()} safeclaw · 안전 문서는 사람의 검토를 전제로 합니다.</p>
        </div>
      </div>
    </footer>
  );
}

export function LaunchShell(props: {
  title?: string;
  description?: string;
  /** 좁은 기둥, 넓은 작업 화면, 화면 끝까지(로그인) */
  width?: "narrow" | "wide" | "full";
  /** 본문을 화면 너비까지 쓰는 소개 화면 */
  bleed?: boolean;
  /** 점검 화면. 머리글도 본문과 같은 폭에서 쌓는다 */
  check?: boolean;
  children: ReactNode;
}) {
  const width = props.width ?? "wide";
  return (
    <>
      <div className={`public-home ${styles.frame}`}><a className="skip-link" href="#main">본문으로 바로가기</a><LaunchHeader /></div>
      <div className={props.bleed ? `${styles.launch} ${styles.bleed}` : styles.launch}>
        <main id="main" tabIndex={-1} className={width === "narrow" ? styles.mainNarrow : width === "full" ? styles.mainFull : styles.mainWide}>
          {props.title ? (
            <div className={props.check ? `${styles.intro} ${styles.introCheck}` : styles.intro}>
              <h1>{props.title}</h1>
              {props.description ? <p>{props.description}</p> : null}
            </div>
          ) : null}
          {props.children}
        </main>
      </div>
      <div className={`public-home ${styles.frame}`}><LaunchFooter /></div>
    </>
  );
}
