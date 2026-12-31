"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { FACTORY_CHECK_DATES } from "@/lib/factory-check/content";
import { factoryPromoOpen, periodNotice } from "@/lib/factory-check/result";
import { watchToday } from "@/lib/factory-check/watch-today";
import styles from "./FactoryPromo.module.css";

function useToday(opened: string) {
  const [today, setToday] = useState(opened);
  useEffect(() => watchToday(setToday), []);
  return today;
}

/** 크게 알리는 기간이 끝나면 화면 아래에 남는 한 줄 */
export function FactoryLine({ today: opened }: { today: string }) {
  if (factoryPromoOpen(useToday(opened))) return null;
  return <p>50인 미만 공장이라면 <Link prefetch={false} href="/tools/factory-check">제조업 6+1 사전점검</Link>도 로그인 없이 해 보세요.</p>;
}

export function FactoryPromo({ today: opened }: { today: string }) {
  const today = useToday(opened);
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
