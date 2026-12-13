import type { Metadata } from "next";

import { LaunchShell } from "@/components/LaunchShell";

// 261213 — 누가 만들었는지 검색엔진·AI 검색이 알 수 있게 소개 화면을 둔다.
// 사업자 등록 전이라 운영 주체 표기는 처리방침과 같이 「SafeClaw」로 둔다(261127 결정).
// 서비스 문구 규칙: AGENTS.md·PRD v1.1 금지어를 따른다.

const DESCRIPTION =
  "SafeClaw는 사업장 담당자가 쓰던 위험성평가표를 그대로 쓰면서 참여·공유·기록·보존과 회차 관리를 이어 갈 수 있게 돕는 도구예요.";

export const metadata: Metadata = {
  title: "SafeClaw 소개",
  description: DESCRIPTION,
  alternates: { canonical: "https://www.safeclaw.kr/about" },
  openGraph: {
    title: "SafeClaw 소개",
    description: DESCRIPTION,
    url: "https://www.safeclaw.kr/about",
    siteName: "SafeClaw",
    locale: "ko_KR",
    type: "website"
  }
};

const ORGANIZATION_JSON_LD = {
  "@context": "https://schema.org",
  "@type": "Organization",
  name: "SafeClaw",
  alternateName: "세이프클로",
  url: "https://www.safeclaw.kr",
  logo: "https://www.safeclaw.kr/brand/ClawMark.svg",
  description: DESCRIPTION,
  founder: { "@type": "Person", name: "서재홍" },
  award: "제5회 고용노동 공공데이터·인공지능 활용 공모전 장려상(2026)"
};

export default function AboutPage() {
  return (
    <LaunchShell title="SafeClaw 소개" description={DESCRIPTION} width="narrow">
      <section aria-labelledby="about-what">
        <h2 id="about-what">하는 일</h2>
        <p>
          회사가 쓰던 위험성평가 서식을 올리면 평가표로 묶고, 확인할 칸부터 짚어 드려요. 처음이라면 업종에 맞는
          제안본으로 시작할 수 있어요. 회의 자료·전파본·교육 자료로 근로자 참여와 결과 공유 기록을 남기고, 다음
          회차로 이어 써요.
        </p>
        <p>
          <a href="/tools/risk-ledger">위험성평가표 시작하기</a> · <a href="/tools/leave">연차 일수 계산</a>
        </p>
      </section>

      <section aria-labelledby="about-who">
        <h2 id="about-who">만든 사람</h2>
        <p>
          서재홍 대표가 2012년부터 사업장 노동·안전 실무를 하며 본, 서랍 속 엑셀로만 남는 위험성평가 문제를 풀려고
          만들었어요.
        </p>
        <ul>
          <li>제5회 고용노동 공공데이터·인공지능 활용 공모전 장려상(2026년 7월, 고용노동부)</li>
          <li>스파크랩 1기 프로그램 참여</li>
        </ul>
      </section>

      <section aria-labelledby="about-contact">
        <h2 id="about-contact">연락</h2>
        <p>
          서비스와 개인정보 문의는 <a href="/privacy">개인정보 처리방침</a>에 적힌 연락처로 보내 주세요.
        </p>
      </section>

      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(ORGANIZATION_JSON_LD) }} />
    </LaunchShell>
  );
}
