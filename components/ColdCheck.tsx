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
  startHint: "한파특보가 내린 곳에서 바깥일을 오래 시키면 추위에 덜 노출되게 작업시간대를 조정하고, 쉬는 시간을 주고, 증상과 응급조치를 미리 알리고, 따뜻한 옷을 입게 지도해야 해요(산업안전보건기준에 관한 규칙 제563조). 2026년 12월 31일에 시행된 새 의무예요.",
  picked: "점검 범위",
  notPicked: "확인하지 않은 수칙",
  nothingApplies: "우리 회사에 해당하는 문항이 없어요",
  lawNote: "한파특보가 내린 곳에서 바깥일을 오래 시키면 작업시간대 조정, 휴식, 증상과 응급조치 알리기, 따뜻한 옷 지도가 의무예요. 추위로 아픈 것이 의심되면 바로 119에 신고하는 등 조치해야 해요(산업안전보건기준에 관한 규칙 제563조). 냉동고나 냉장고 안에서 일할 때 알맞게 쉬게 하는 것도 의무예요(같은 규칙 제566조). 몇 시를 피하고 얼마나 쉴지와 그 밖의 자세한 방법에는 노동부가 권하거나 SafeClaw가 제안하는 것이 섞여 있어요.",
  source: (
    <>
      <a href={COLD_CHECK_SOURCE_URL} target="_blank" rel="noreferrer">노동부 자료</a>를 바탕으로 SafeClaw가 다시 쓴 자체 점검이며 점검을 마쳐도 감독 대상에서 빠지는 것은 아니에요. 노동부 자료는 2026년 11월 13일에 나왔고, 감독 일정은 <a href={FACTORY_CHECK_SOURCE_URL} target="_blank" rel="noreferrer">12월 28일 발표</a>를 따랐어요.
    </>
  ),
  record: {
    title: "한파 5대 수칙 자체 점검 기록",
    fileName: "한파5대수칙_자체점검기록",
    lawNote: "한파특보가 내린 곳에서 바깥일을 오래 시키면 작업시간대 조정, 휴식, 증상과 응급조치 알리기, 따뜻한 옷 지도가 의무입니다. 추위로 아픈 것이 의심되면 바로 119에 신고하는 등 조치해야 합니다(안전보건규칙 제563조). 냉동고나 냉장고 안에서 일할 때 알맞게 쉬게 하는 것도 의무입니다(안전보건규칙 제566조). 몇 시를 피하고 얼마나 쉴지와 그 밖의 자세한 방법에는 노동부가 권하거나 SafeClaw가 제안하는 것이 섞여 있습니다.",
    source: `노동부 자료(2026년 11월 13일)를 바탕으로 SafeClaw가 다시 쓴 자체 점검이며 점검을 마쳐도 감독 대상에서 빠지는 것은 아닙니다. 노동부 자료: ${COLD_CHECK_SOURCE_URL}`,
  },
  related: <>50인 미만 공장에서는 <Link prefetch={false} href="/tools/factory-check">제조업 6+1 사전점검</Link>도 해 보세요.</>,
};

export function ColdCheck() {
  return <CheckRunner config={config} />;
}
