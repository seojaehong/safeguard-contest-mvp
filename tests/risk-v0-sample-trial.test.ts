// 로그인 전 견본 체험 — 우리 견본 서식(천장크레인 모델 사업장 사례 A, 실명 없음)을 실제 판독·점검 경로로 돌린다.
// 저장 없음: 전부 메모리. 결과는 숫자 한 줄(빠진 곳 N · 근거 조문 N)과 같은 서식(머리글·열 순서 그대로)에 점검 결과를 붙인 표.
import { describe, expect, it } from "vitest";

import { CASE_A_ROWS } from "./fixtures/risk-v0/crane-cases";
import { runSampleCheck, SAMPLE_HEADERS, SAMPLE_ROWS, sampleResultLine, sampleWorkbookRows } from "@/lib/risk-v0/sample-trial";

const TODAY = "2026-11-25";

describe("견본 체험", () => {
  it("견본은 크레인 사례 A 12행 그대로(사람 이름·연락처 없음)", () => {
    expect(SAMPLE_ROWS).toHaveLength(CASE_A_ROWS.length);
    expect(SAMPLE_ROWS.map((r) => r[2])).toEqual(CASE_A_ROWS.map((r) => r.hazard));
    expect(JSON.stringify(SAMPLE_ROWS)).not.toMatch(/\d{6}-\d{7}|010-\d{4}/u);
  });

  it("실제 판독(머리글 → 원장 칸)·척도 제안·품질 점검 경로를 탄다", () => {
    const result = runSampleCheck(TODAY);
    expect(result.rowCount).toBe(12);
    expect(result.scaleId).toBe("kras_5x4");
    // 연도 없는 기한(「12. 15.」) 등 행별 경고와 실시 시기·참여·공유 기록 없음(회차)이 실제 규칙으로 나온다
    expect(result.findings.length).toBeGreaterThan(0);
    expect(result.findings.some((f) => f.target.kind === "row")).toBe(true);
    expect(result.findings.some((f) => f.target.kind === "cycle")).toBe(true);
    expect(result.missing).toBe(result.findings.length);
    expect(result.basisCount).toBe(new Set(result.findings.flatMap((f) => f.basis.map((b) => b.ref))).size);
    expect(result.basisCount).toBeGreaterThan(0);
  });

  it("runSampleCheck 결과(findings·missing·basisCount·binding)가 리팩터 전 스냅숏과 같다", async () => {
    // 조각 2(조합 공용화) 전 값으로 고정했다. 공용 함수로 옮겨도 견본 결과는 한 글자도 바뀌지 않는다.
    const { binding, scaleId, rowCount, findings, missing, basisCount } = runSampleCheck(TODAY);
    const text = `${JSON.stringify({ binding, scaleId, rowCount, findings, missing, basisCount }, null, 2)}\n`;
    await expect(text).toMatchFileSnapshot("./fixtures/risk-v0/sample-check.snapshot.json");
  });

  it("결과 한 줄은 숫자와 행동만 — 「AI」 주어·내부 코드 없음", () => {
    const line = sampleResultLine(runSampleCheck(TODAY));
    expect(line).toMatch(/^빠진 곳 \d+ · 근거 조문 \d+ · 같은 서식 내려받기$/u);
    expect(line).not.toMatch(/AI|RQ-/u);
  });

  it("내려받을 표는 같은 서식(머리글·열 순서·원래 값 그대로) 오른쪽에 「점검 결과」 열만 더한다", () => {
    const result = runSampleCheck(TODAY);
    const rows = sampleWorkbookRows(result);
    expect(rows[0]).toEqual([...SAMPLE_HEADERS, "점검 결과"]);
    rows.slice(1, 1 + SAMPLE_ROWS.length).forEach((row, i) => expect(row.slice(0, SAMPLE_HEADERS.length)).toEqual(SAMPLE_ROWS[i]));
    const notes = rows.slice(1, 1 + SAMPLE_ROWS.length).map((r) => r[SAMPLE_HEADERS.length]);
    expect(notes.some((n) => String(n).length > 0)).toBe(true);
    expect(JSON.stringify(notes)).not.toMatch(/RQ-/u);
  });
});
