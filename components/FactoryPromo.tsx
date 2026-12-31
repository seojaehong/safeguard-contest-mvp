import Link from "next/link";
import { FACTORY_CHECK_DATES } from "@/lib/factory-check/content";
import { periodNotice } from "@/lib/factory-check/result";
import styles from "./FactoryPromo.module.css";

/** 집중감독이 끝나는 날까지만 크게 알린다. 그 뒤에는 화면 아래 한 줄로 돌아간다. */
export function factoryPromoOpen(today: string) {
  return today <= FACTORY_CHECK_DATES.inspection[1];
}

export function FactoryPromo({ today }: { today: string }) {
  if (!factoryPromoOpen(today)) return null;
  const started = today >= FACTORY_CHECK_DATES.inspection[0];
  return <aside className={styles.promo} aria-labelledby="factory-promo-title">
    <div>
      <p className={styles.who}>50인 미만 제조업 공장이라면</p>
      <h2 id="factory-promo-title">{started ? "감독 기간, 우리 공장부터 살펴보세요" : "1월 집중감독 전에 먼저 점검해 보세요"}</h2>
      <p>{periodNotice(today)}</p>
    </div>
    <Link prefetch={false} href="/tools/factory-check">6+1 사전점검 하기<small>로그인 없이 무료</small></Link>
  </aside>;
}
