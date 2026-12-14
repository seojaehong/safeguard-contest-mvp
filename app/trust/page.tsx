import type { Metadata } from "next";
import { LaunchShell } from "@/components/LaunchShell";
import styles from "@/components/LaunchShell.module.css";

export const metadata: Metadata = {
  title: "신뢰 기준 | SafeClaw",
  description: "위험성평가표를 검토하고 기록을 남길 때 확인할 사항을 안내합니다."
};

const trustItems = [
  ["현장에서 확인할 내용", "제안본은 초안입니다. 실제 작업 순서와 설비, 작업자가 겪은 위험을 함께 살펴보고 현장에 맞게 고쳐 주세요."],
  ["평가표 점검의 범위", "서식에서 찾지 못한 칸은 확인할 곳으로 표시합니다. 원본에 내용이 있는지 확인한 뒤 수정해 주세요. 점검 결과만으로 법적 의무를 모두 이행했는지 판단할 수 없습니다."],
  ["참여와 공유 기록", "평가에 누가 참여했고 어떤 대책을 정했는지 기록해 주세요. 자료를 만든 뒤에는 작업자에게 결과가 실제로 전달됐는지 확인해 주세요."],
  ["공개와 동의", "외부에 공개하는 인용문과 로고, 자문 정보는 사전 동의를 받은 경우에만 표시합니다."]
];

export default function TrustPage() {
  return (
    <LaunchShell
      title="신뢰 기준"
      description="평가표를 확정하기 전에 현장과 대조할 내용을 안내합니다."
    >
      <div className={styles.document}>
        {trustItems.map(([title, body]) => (
          <article key={title}>
            <h2>{title}</h2>
            <p>{body}</p>
          </article>
        ))}
      </div>
    </LaunchShell>
  );
}
