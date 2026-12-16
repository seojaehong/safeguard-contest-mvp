import type { Metadata } from "next";
import Link from "next/link";
import { LaunchShell } from "@/components/LaunchShell";
import styles from "@/components/LaunchShell.module.css";

export const metadata: Metadata = {
  title: "이용약관 | SafeClaw",
  description: "SafeClaw 위험성평가 도구의 이용 조건, 책임 범위, 탈퇴와 문의 방법을 안내합니다."
};

const termItems = [
  ["서비스", "SafeClaw는 사업장이 쓰던 위험성평가표를 올려 확인할 칸을 짚고, 같은 서식으로 기록을 이어 쓰도록 돕는 도구를 무료로 제공합니다."],
  ["책임 범위", "SafeClaw가 짚어 드리는 확인할 칸과 안내는 작성을 돕기 위한 것입니다. 평가표의 내용과 법령상 의무의 이행 책임은 사업주에게 있으며, SafeClaw는 법정 요건 충족을 보장하지 않습니다."],
  ["이용자 의무", "다른 사람의 개인정보를 동의 없이 올리지 않습니다. 서비스 운영을 방해하는 자동 요청을 보내지 않습니다."],
  ["기능 변경·중단", "기능은 바뀌거나 중단될 수 있습니다. 이용자에게 영향이 큰 변경은 7일 전에 화면에 알립니다."],
  ["탈퇴·삭제", "탈퇴나 데이터 삭제를 원하면 jaehong@safeclaw.kr 로 알려 주십시오. 확인 뒤 지체 없이 계정과 사업장 정보를 지웁니다."],
  ["문의", "서비스 문의는 jaehong@safeclaw.kr 로 보내 주십시오."]
];

export default function TermsPage() {
  return (
    <LaunchShell
      title="이용약관"
      description="SafeClaw를 쓰기 전에 알아 두실 이용 조건과 책임 범위입니다."
    >
      <div className={styles.document}>
        {termItems.map(([title, body]) => (
          <article key={title}>
            <h2>{title}</h2>
            <p>{body}</p>
          </article>
        ))}
        <p>
          개인정보를 어떻게 처리하는지는 <Link prefetch={false} href="/privacy">개인정보 처리방침</Link>에서 볼 수 있습니다.
        </p>
        <p>시행일: 2026년 12월 16일</p>
      </div>
    </LaunchShell>
  );
}
