"use client";

import Link from "next/link";

import { CheckRunner, type CheckConfig } from "@/components/CheckRunner";
import { COLD_CHECK_AREAS, COLD_CHECK_SOURCE_URL, coldNotice } from "@/lib/cold-check/content";
import { FACTORY_CHECK_SOURCE_URL } from "@/lib/factory-check/content";

const config: CheckConfig = {
  areas: COLD_CHECK_AREAS,
  storageKey: "safeclaw:cold-check",
  everyArea: true,
  notice: coldNotice,
  startTitle: "다섯 가지를 차례로 확인해요",
  startHint: "추위로 생기는 병을 막는 일은 지금도 사업주의 의무예요(산업안전보건법 제39조). 무엇을 해야 하는지 정하는 세부 규칙은 2026년 12월 30일 현재 아직 개정 중이에요.",
  picked: "점검 범위",
  notPicked: "확인하지 않은 수칙",
  nothingApplies: "우리 회사에 해당하는 문항이 없어요",
  lawNote: "산업안전보건법 제39조는 추위로 생기는 병을 막을 의무를 정해요. 냉동고 안처럼 추운 곳에서 일하면 알맞게 쉬게 하는 것도 지금 있는 의무예요(산업안전보건기준에 관한 규칙 제566조). 한파특보 때 몇 시를 피하고 얼마나 쉴지는 노동부가 권하거나 SafeClaw가 제안하는 것이에요.",
  source: (
    <>
      <a href={COLD_CHECK_SOURCE_URL} target="_blank" rel="noreferrer">노동부 자료</a>를 바탕으로 SafeClaw가 다시 쓴 자체 점검이며 점검을 마쳐도 감독 대상에서 빠지는 것은 아니에요. 노동부 자료는 2026년 11월 13일에 나왔고, 감독 일정은 <a href={FACTORY_CHECK_SOURCE_URL} target="_blank" rel="noreferrer">12월 28일 발표</a>를 따랐어요.
    </>
  ),
  record: {
    title: "한파 5대 수칙 자체 점검 기록",
    fileName: "한파5대수칙_자체점검기록",
    lawNote: "산업안전보건법 제39조는 추위로 생기는 병을 막을 의무를 정합니다. 냉동고 안처럼 추운 곳에서 일하면 알맞게 쉬게 하는 것도 의무입니다(안전보건규칙 제566조). 한파특보 때의 시간대와 쉬는 시간은 노동부가 권하거나 SafeClaw가 제안하는 것입니다.",
    source: `노동부 자료(2026년 11월 13일)를 바탕으로 SafeClaw가 다시 쓴 자체 점검이며 점검을 마쳐도 감독 대상에서 빠지는 것은 아닙니다. 노동부 자료: ${COLD_CHECK_SOURCE_URL}`,
  },
  related: <>50인 미만 공장에서는 <Link prefetch={false} href="/tools/factory-check">제조업 6+1 사전점검</Link>도 해 보세요.</>,
};

export function ColdCheck() {
  return <CheckRunner config={config} />;
}
