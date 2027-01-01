import { PHOTO_LABEL, PHOTO_SIDES, photoKey } from "@/lib/factory-check/photos";
import { LAW_NAME, NO_PLAN, type CheckRecord } from "@/lib/factory-check/record";

import styles from "./CheckRecordPrint.module.css";
import type { ShownPhoto } from "./useCheckPhotos";

/** 화면에는 보이지 않고 인쇄할 때만 나오는 A4 기록. 엑셀과 같은 내용을 쓴다 */
export function CheckRecordPrint({ record, photos = {} }: { record: CheckRecord; photos?: Readonly<Record<string, ShownPhoto | undefined>> }) {
  return (
    <div className={styles.record}>
      <div className={styles.head}>
        <p className={styles.title}>{record.title}</p>
        <table className={styles.approval}>
          <tbody>
            <tr><th>담당</th><th>검토</th><th>승인</th></tr>
            <tr><td /><td /><td /></tr>
          </tbody>
        </table>
      </div>
      <table className={styles.info}>
        <tbody>
          <tr><th>사업장</th><td /><th>점검한 사람</th><td /></tr>
          <tr><th>마지막으로 답한 날</th><td>{record.answeredOn}</td><th>참여 근로자</th><td /></tr>
        </tbody>
      </table>
      <p className={styles.count}>문항 {record.rows.length}개: {record.counts.map(([label, count]) => `${label} ${count}`).join(", ")}</p>
      <table>
        <colgroup><col className={styles.no} /><col className={styles.area} /><col /><col className={styles.answer} /></colgroup>
        <thead><tr><th>번호</th><th>위험</th><th>점검 내용</th><th>점검 결과</th></tr></thead>
        <tbody>
          {record.rows.map((row) => (
            <tr key={row.no}><td>{row.no}</td><td>{row.area}</td><td>{row.question}</td><td>{row.answer}</td></tr>
          ))}
        </tbody>
      </table>
      <p className={styles.section}>개선 계획</p>
      {record.plans.length === 0 ? <p>{NO_PLAN}</p> : null}
      {record.plans.map((plan) => (
        <table key={plan.no} className={styles.plan}>
          <colgroup><col className={styles.label} /><col /><col className={styles.label} /><col /></colgroup>
          <tbody>
            <tr><th>{plan.no}. {plan.area}</th><td colSpan={3}><strong>{plan.question}</strong> ({plan.answer})</td></tr>
            <tr><th>오늘 할 일</th><td colSpan={3}>{plan.today}</td></tr>
            <tr><th>개선 대책</th><td colSpan={3}>{plan.fix}</td></tr>
            <tr><th>남길 기록</th><td colSpan={3}>{plan.proof}</td></tr>
            {plan.laws ? <tr><th>관련 조문</th><td colSpan={3}>{plan.laws}</td></tr> : null}
            <tr><th>담당자</th><td /><th>끝낼 날</th><td /></tr>
            <tr><th colSpan={2}>고치기 전 사진</th><th colSpan={2}>고친 뒤 사진</th></tr>
            <tr className={styles.photos}>
              {PHOTO_SIDES.map((side) => {
                const photo = photos[photoKey(plan.id, side)];
                return (
                  <td key={side} colSpan={2}>
                    {/* eslint-disable-next-line @next/next/no-img-element -- 이 브라우저 안의 사진이라 주소가 없다 */}
                    {photo ? <img src={photo.url} alt={`${PHOTO_LABEL[side]} 사진`} /> : null}
                  </td>
                );
              })}
            </tr>
            <tr><th>끝낸 날</th><td /><th>확인자</th><td /></tr>
          </tbody>
        </table>
      ))}
      {[...record.notes, ...(record.plans.length > 0 ? [record.lawNote, LAW_NAME] : []), record.source].map((text) => <p key={text}>{text}</p>)}
    </div>
  );
}
