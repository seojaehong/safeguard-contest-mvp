"use client";

import Link from "next/link";

import { CheckRunner, type CheckConfig } from "@/components/CheckRunner";
import { FactoryLanding } from "@/components/FactoryLanding";
import { FACTORY_CHECK_AREAS, FACTORY_CHECK_SOURCE_URL } from "@/lib/factory-check/content";
import { factoryPromoOpen, periodNotice } from "@/lib/factory-check/result";

import styles from "./FactoryLanding.module.css";

const config: CheckConfig = {
  areas: FACTORY_CHECK_AREAS,
  storageKey: "safeclaw:factory-check:2",
  oldStorageKey: "safeclaw:factory-check",
  title: "제조업 6+1 사전점검",
  // 감독이 끝나는 날까지는 안내 화면이 날짜를 크게 보이므로 같은 말을 두 번 적지 않는다
  notice: (today) => (factoryPromoOpen(today) ? "" : periodNotice(today)),
  landing: (check, today) => <FactoryLanding check={check} today={today} />,
  startTitle: "우리 공장에 있는 일을 모두 골라 주세요",
  startHint: "기계가 한 대라도 있으면 「멈추고 잠그기」도 골라 주세요.",
  picked: "고른 위험",
  notPicked: "고르지 않아 확인하지 않은 위험",
  nothingApplies: "우리 공장에 해당하는 문항이 없어요",
  lawNote: "할 일에는 법에 적힌 것과 SafeClaw가 권하는 것이 함께 있어요. 정확한 기준은 관련 조문에서 확인하세요.",
  source: (
    <>
      <a href={FACTORY_CHECK_SOURCE_URL} target="_blank" rel="noreferrer">노동부 자료</a>를 바탕으로 SafeClaw가 다시 쓴 자체 점검이며 점검을 마쳐도 감독 대상에서 빠지는 것은 아니에요. 노동부 자료는 2026년 12월 28일에 나왔어요.
    </>
  ),
  record: {
    title: "제조업 6+1 자체 점검 기록",
    fileName: "제조업6+1_자체점검기록",
    lawNote: "할 일에는 법에 적힌 것과 SafeClaw가 권하는 것이 함께 있습니다. 정확한 기준은 관련 조문에서 확인하세요.",
    source: `노동부 자료(2026년 12월 28일)를 바탕으로 SafeClaw가 다시 쓴 자체 점검이며 점검을 마쳐도 감독 대상에서 빠지는 것은 아닙니다. 노동부 자료: ${FACTORY_CHECK_SOURCE_URL}`,
  },
  related: <>추운 곳에서 일하는 사람이 있으면 <Link prefetch={false} href="/tools/cold-check">한파 5대 수칙 점검</Link>도 해 보세요.</>,
};

export function FactoryCheck({ today }: { today?: string }) {
  return <div className={styles.room}><CheckRunner config={config} openedOn={today} /></div>;
}
