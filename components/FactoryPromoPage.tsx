import Link from "next/link";

import { FACTORY_CHECK_AREAS, FACTORY_CHECK_DATES, FACTORY_CHECK_SOURCE_URL, type FactoryCheckArea } from "@/lib/factory-check/content";
import { CHECK_PICTURES } from "@/lib/factory-check/pictures";
import { factoryPromoOpen } from "@/lib/factory-check/result";

import styles from "./FactoryPromoPage.module.css";

const CHECK = "/tools/factory-check";
const questions = FACTORY_CHECK_AREAS.reduce((sum, area) => sum + area.items.length, 0);
const shortDate = (date: string) => `${Number(date.slice(5, 7))}월\u00a0${Number(date.slice(8))}일`;
const PICTURE: Record<FactoryCheckArea["id"], string> = { crane: "C4", forklift: "F1", truck: "T1", stack: "H1", height: "P1", fire: "I4", lockout: "L3" };

const WORKER = { width: 1200, height: 1600 };

const PAPERS = [
  { file: "record", height: 792, title: "점검 기록", text: `${questions}개 문항의 결과가 표 하나로 정리돼요. 결재 칸과 참여 근로자 칸도 있어요.` },
  { file: "plan", height: 635, title: "개선 계획", text: "고칠 것마다 할 일과 관련 조문이 적혀 있어요. 고치기 전과 후 사진도 넣을 수 있어요." },
  { file: "ledger", height: 545, title: "위험성평가표 초안", text: "답한 내용이 평가표로 옮겨져요. 노란 칸은 작업하는 사람과 함께 정해서 채우세요." },
];

function Start({ children = "무료로 점검하기" }: { children?: string }) {
  return <Link prefetch={false} className={styles.start} href={CHECK}>{children}</Link>;
}

/** 광고나 공유 링크로 처음 온 사람이 보는 소개. 점검은 /tools/factory-check 에서 한다. */
export function FactoryPromoPage({ today }: { today: string }) {
  const { precheck, inspection } = FACTORY_CHECK_DATES;
  const open = factoryPromoOpen(today);
  return (
    <div className={styles.page}>
      <header className={styles.hero}>
        <div className={styles.say}>
          <h1><span>위험성평가,</span> 쉽네.</h1>
          <div className={styles.pitch}>
            <p className={styles.lead}><strong>{today < inspection[0] ? "1월 집중감독 전에" : "오늘"}, 우리 공장부터 점검하세요.</strong> 그림을 보고 답하면 위험성평가표 초안까지 엑셀로 나와요.</p>
            <Start />
            <p className={styles.free}>50인 미만 제조업, 로그인 없이 무료</p>
          </div>
        </div>
        <img className={styles.worker} src="/factory/worker.webp" alt="" width={WORKER.width} height={WORKER.height} fetchPriority="high" />
        <img className={styles.mark} src="/brand/safeclaw-white.svg" alt="" width={1394} height={286} />
      </header>

      {open && <section className={styles.dates} aria-label="노동부 일정">
        <dl>
          <div><dt>노동부 사전점검 기간</dt><dd>{shortDate(precheck[0])}~{shortDate(precheck[1])}</dd></div>
          <div><dt>집중감독</dt><dd>{shortDate(inspection[0])}~{shortDate(inspection[1])}</dd></div>
        </dl>
        <p>2026년 12월 28일 발표 · <a href={FACTORY_CHECK_SOURCE_URL} target="_blank" rel="noreferrer">노동부 자료 보기</a></p>
      </section>}

      <section aria-labelledby="promo-risks">
        <h2 id="promo-risks">우리 공장에 있는 것만 골라요</h2>
        <p className={styles.sub}>제조업에서 살펴볼 위험 6가지에 「멈추고 잠그기」를 더한 것이 6+1이에요.</p>
        <ul className={styles.risks}>
          {FACTORY_CHECK_AREAS.map((area) => (
            <li key={area.id}>
              <span className={styles.crop}><img src={`/check/${PICTURE[area.id]}.webp`} alt="" width={840} height={CHECK_PICTURES[PICTURE[area.id]].height} loading="lazy" /></span>
              <h3>{area.label}</h3>
              <p>{area.pick}</p>
            </li>
          ))}
          <li className={styles.only}>
            <h3>고른 위험만 물어봐요</h3>
            <Start>골라서 시작하기</Start>
          </li>
        </ul>
      </section>

      <section className={styles.how} aria-labelledby="promo-how">
        <div>
          <h2 id="promo-how">법을 몰라도 그림으로 비교해요</h2>
          <p className={styles.sub}>괜찮은 모습과 고칠 모습을 나란히 보여 드려요. 현장과 견줘 보고 하나만 누르세요. 잘 모르겠으면 확인하는 방법도 알려 드려요.</p>
        </div>
        <figure className={styles.question}>
          <p>{FACTORY_CHECK_AREAS[1].items[3].question}</p>
          <img src="/check/F4.webp" alt="왼쪽은 운전석에만 사람이 탄 지게차, 오른쪽은 포크 위 팔레트에 사람이 탄 지게차" width={840} height={CHECK_PICTURES.F4.height} loading="lazy" />
          <div><span><strong>괜찮은 예</strong> {CHECK_PICTURES.F4.good}</span><span><strong>고칠 예</strong> {CHECK_PICTURES.F4.bad}</span></div>
          <figcaption>점검 문항 견본</figcaption>
        </figure>
      </section>

      <section aria-labelledby="promo-papers">
        <h2 id="promo-papers">점검을 마치면 서류가 남아요</h2>
        <p className={styles.sub}>엑셀로 받아 고쳐 쓰거나 바로 인쇄하세요. 아래는 실제로 나오는 모양이에요.</p>
        <ul className={styles.papers}>
          {PAPERS.map((paper) => (
            <li key={paper.file}>
              <span><img src={`/factory/${paper.file}.webp`} alt={`${paper.title} 견본`} width={1040} height={paper.height} loading="lazy" /></span>
              <h3>{paper.title}</h3>
              <p>{paper.text}</p>
            </li>
          ))}
        </ul>
      </section>

      <section className={styles.faq} aria-labelledby="promo-faq">
        <h2 id="promo-faq">시작하기 전에 알아 두세요</h2>
        <dl>
          <dt>점검하면 감독 대상에서 빠지나요?</dt>
          <dd>아니에요. 스스로 위험을 찾아 고치는 데 쓰는 자체 점검이고, 노동부에 내는 서류가 아니에요.</dd>
          <dt>답한 내용이 밖으로 나가나요?</dt>
          <dd>답과 사진은 지금 쓰는 브라우저에만 남아요. 로그인하고 「이 사진 보내고 위험 찾기」를 누를 때만 그 사진을 분석하려고 해외 AI 사업자에게 보내요.</dd>
          <dt>위험성평가를 대신하나요?</dt>
          <dd>대신하지 않아요. 초안을 받아 위험성의 크기를 작업하는 사람과 함께 정하고, 점검하지 않은 작업도 더해야 해요.</dd>
        </dl>
      </section>

      <section className={styles.last}>
        <h2>오늘, 한 가지<br /> 위험부터 살펴보세요</h2>
        <Start />
        <img className={styles.mark} src="/brand/safeclaw-white.svg" alt="" width={1394} height={286} loading="lazy" />
      </section>
      <p className={styles.credit}>첫 화면의 작업자 사진은 AI로 만든 이미지예요.</p>
    </div>
  );
}
