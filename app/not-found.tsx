import Link from "next/link";
import { LaunchShell } from "@/components/LaunchShell";
import styles from "@/components/LaunchShell.module.css";

export default function NotFound() {
  return (
    <LaunchShell width="narrow" title="찾을 수 없는 문서">
      <section className={styles.document} data-audit-boundary="not-found">
        <p>지금은 이 문서를 열 수 없습니다. 주소를 확인해 주세요.</p>
        <Link href="/">첫 화면으로</Link>
      </section>
    </LaunchShell>
  );
}
