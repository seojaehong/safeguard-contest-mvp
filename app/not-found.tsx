import Link from "next/link";
import { LaunchShell } from "@/components/LaunchShell";
import styles from "@/components/LaunchShell.module.css";

export default function NotFound() {
  return (
    <LaunchShell width="narrow">
      <div className={styles.document}>
        <section className="card list special-state" data-audit-boundary="not-found">
          <h1 className="special-state-title">찾을 수 없는 문서</h1>
          <p>지금은 이 문서를 열 수 없습니다. 주소를 확인해 주세요.</p>
          <Link href="/">첫 화면으로</Link>
        </section>
      </div>
    </LaunchShell>
  );
}
