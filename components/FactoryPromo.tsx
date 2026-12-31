"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { FACTORY_CHECK_DATES } from "@/lib/factory-check/content";
import { factoryPromoOpen, koreanToday, periodNotice } from "@/lib/factory-check/result";
import styles from "./FactoryPromo.module.css";

export function FactoryPromo({ today: opened }: { today: string }) {
  const [today, setToday] = useState(opened);
  useEffect(() => {
    // 열어 둔 채 날이 바뀐 탭도 돌아오면 맞는 안내를 보인다
    const refresh = () => setToday(koreanToday());
    document.addEventListener("visibilitychange", refresh);
    return () => document.removeEventListener("visibilitychange", refresh);
  }, []);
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
