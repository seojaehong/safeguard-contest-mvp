import Link from "next/link";
import type { ComponentProps, ReactNode } from "react";

import brand from "./BrandPage.module.css";

export function Arrow() {
  return <svg className={brand.arrow} viewBox="0 0 40 24" fill="none" stroke="currentColor" strokeWidth="2.6" aria-hidden="true"><path d="M0 12h37M27 2l10 10-10 10" /></svg>;
}

/** 포스터: 왼쪽 면은 한마디, 오른쪽은 사진. 둘은 로고의 e가 끝나는 선에서 만난다. 로고와 한마디 사이에는 아무것도 두지 않는다. */
export function BrandPoster(props: { children: ReactNode; photo: string; width: number; height: number; focus: string; tone?: "deep" }) {
  return (
    <header className={props.tone === "deep" ? `${brand.hero} ${brand.deep}` : brand.hero}>
      {props.children}
      <img className={brand.worker} src={props.photo} alt="" width={props.width} height={props.height} style={{ objectPosition: props.focus }} fetchPriority="high" />
      <img className={brand.mark} src="/brand/safeclaw-white.svg" alt="" width={1394} height={286} />
    </header>
  );
}

/** 누르는 면. 글자만이 아니라 면 전체가 눌린다. */
export function BrandDoor(props: { href: ComponentProps<typeof Link>["href"]; tone: "first" | "other"; kicker?: string; note?: string; children: string; prefetch?: false }) {
  return (
    <div className={`${brand.door} ${brand[props.tone]}`}>
      <div>
        {props.kicker && <p>{props.kicker}</p>}
        <Link prefetch={props.prefetch} className={brand.start} href={props.href}>{props.children}</Link>
        {props.note && <p className={brand.free}>{props.note}</p>}
      </div>
      <Arrow />
    </div>
  );
}
