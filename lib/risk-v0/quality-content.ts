// 내용 품질 점검(RQ-Q01~Q09) — 칸이 채워졌는지(quality.ts)가 아니라 적힌 내용이 형식적이거나 과소평가로 의심되는지를 본다.
// AI 없음: 낱말 사전(harm-lexicon)·척도 위치(scale-spec.axisPosition)·라이브러리 집계(content-reference, 서버가 주입)뿐이다.
//   · 전부 warning·근거 없음(basis []) — 경험칙이라 확정을 막지 않는다. 메시지는 「…후보」·「…의심」, 끝은 「확인 필요」.
//   · 사업장(회차) 단위 지적(Q01·Q03·Q05)은 행마다 반복하지 않고 1건. 행 단위(Q02·Q06·Q07·Q08)는 행마다.
//     Q04 는 대책 대부분(80%)이 같으면 회차 1건, 아니면 서로 다른 위험요인 2행 이상에 같은 대책인 행마다.
//   · 등급 칸 없는 서식(OPS·체크리스트·3단계 수준)은 척도로 판단하는 규칙(Q02·Q05)에서 뺀다. 「추가 조치 없음」·「해당 없음」은 대책 규칙에서 뺀다.
//   · 응답·메시지에는 우리 어휘(재해형태 이름)만 싣는다. KRAS 코드·원문 문장은 넣지 않는다.
// ★ 순수 모듈.
import { HARM_PRECISION_OK, HARM_RECALL_OK, matchHarms, mentionsHarms, type HarmCode } from "@/lib/risk-v0/harm-lexicon";
import type { XlsxRaw } from "@/lib/risk-v0/office-contract";
import type { QualityFinding, QualityRowInput, QualityScaleInput, QualityTarget } from "@/lib/risk-v0/quality";
import { axisPosition, shapeOf, type ScaleSpec } from "@/lib/risk-v0/scale-spec";
import type { LedgerField, ScaleAxis } from "@/lib/risk-v0/sheet-binding";

/** 라이브러리에서 집계한 재해형태 하나. prevalence = 같은 업종 공정 중 이 재해형태가 걸린 공정 비율(업종·공정을 안 주면 null) */
export type ContentReferenceHarm = { harmCode: string; label: string; prevalence: number | null; severityFloor: number | null };
export type ContentReference = { harms: ContentReferenceHarm[]; basis: "library" | "offline" };
/** 공정 칸 낱말 하나에 매단 참고 데이터(오프라인 표 — process-harm-reference). present = 사전 밖에서 「있음」으로 볼 낱말 */
export type ProcessReferenceEntry = { name: string; process: RegExp; reference: ContentReference; present?: RegExp };
export type ContentPreviousRow = { fields: Partial<Record<LedgerField, string>>; scale: Partial<Record<ScaleAxis, XlsxRaw>> };
export type ContentQualityInput = {
  /** 라이브러리 참고 데이터(서버 주입). 없으면 Q01·Q02 를 건너뛴다(익명 체험·견본) */
  reference?: ContentReference | null;
  /** 직전 회차 행(위험요인 id → 행). 없으면 Q03 을 건너뛴다 */
  previousRows?: ReadonlyMap<string, ContentPreviousRow> | null;
  /** 공정별 흔한 위험 오프라인 표(체험 경로가 준다). reference 가 있으면 쓰지 않는다(RQ-Q09) */
  processReference?: readonly ProcessReferenceEntry[] | null;
};

/** 「흔한」 재해형태 — 같은 업종 공정의 절반 이상에 걸린 것 */
export const COMMON_PREVALENCE = 0.5;
/** 과소평가 하한을 쓰는 재해형태 — 라이브러리 중대성 최솟값이 이 값 이상(1~4) */
export const SEVERITY_FLOOR_MIN = 3;
const MIN_ROWS = 5;
const DATE_FIELDS = new Set<string>(["due", "completedDate", "verificationDate"]);
// 서식이 쓰는 「조치 없음」 문구. 새로 넣은 것(현재의 안전대책 유지·현행 유지·현 상태/수준 유지, 꼬리 「(허용 가능)」)은 칸 전체일 때만 — 뒤에 대책이 붙으면 대책으로 본다
const NO_ACTION = /추가\s*조치\s*없음|현재\s*조치\s*유지|^해당\s*없음$|^(?:현재의?\s*(?:안전\s*)?(?:대책|조치)\s*유지|현행\s*유지|현\s*(?:상태|수준)\s*유지)\s*(?:\(\s*허용\s*가능\s*\))?[.\s]*$/u;

const blank = (v: unknown) => v === null || v === undefined || String(v).trim() === "";
const norm = (v: unknown) => String(v ?? "").trim();
/** 공백·문장부호를 지운 글(같은 문장 판정용) */
const squash = (v: unknown) => norm(v).replace(/[\s\p{P}\p{S}]+/gu, "");

type Axis = { key: string; values?: unknown[] };
function specOf(scale: QualityScaleInput | undefined): Pick<ScaleSpec, "key" | "formula" | "axes"> | null {
  if (!scale) return null;
  const axes = (Array.isArray(scale.axes) ? (scale.axes as unknown[]) : []).filter((a): a is Axis => typeof a === "object" && a !== null && typeof (a as Axis).key === "string");
  return { key: scale.scaleKey ?? "", formula: scale.formula, axes: axes.map((a) => ({ key: a.key, label: a.key, values: Array.isArray(a.values) ? a.values : [] })) as ScaleSpec["axes"] };
}

// ── 일반어 사전(Q06·Q07) ──
// 일반어를 「포함」하는 것으로는 내지 않는다(공공 6,905행에서 포함 1.2~4.2% · 일반어뿐 0.2~0.7%). 일반어를 지우고 남는 글이 4자 이하일 때만.
const GENERIC_HAZARD = /안전\s*수칙\s*(?:미\s*준수|위반|불이행)|불안전\s*한?\s*(?:행동|상태)|안전\s*의식\s*(?:부족|결여|미흡)|(?:작업자|근로자)\s*(?:의\s*)?(?:부주의|실수|과실)|부주의|숙련도\s*부족|미숙|실수/gu;
const GENERIC_MEASURE = /안전\s*교육\s*(?:실시|강화)?|교육\s*(?:실시|강화)|주의\s*(?:철저|환기|당부)|안전\s*수칙\s*준수|수칙\s*준수|관리\s*감독\s*(?:철저|강화)|철저/gu;
const STOP_WORDS = new Set(["인한", "의한", "따른", "사고", "발생", "작업자", "근로자", "기타", "및", "등", "실시", "강화", "철저"]);
const PARTICLE = /(?:으로|에서|로|의|에|이|가|을|를|과|와|은|는|도)$/u;
const MAX_LEFT = 4;

/** 일반어가 하나 이상 있고, 일반어·조사·허사를 지운 나머지가 4자 이하인가 */
function genericOnly(text: string, generic: RegExp): boolean {
  if (!text.trim()) return false;
  generic.lastIndex = 0;
  if (!generic.test(text)) {
    generic.lastIndex = 0;
    return /^기타$/u.test(text.trim());
  }
  generic.lastIndex = 0;
  const rest = text
    .replace(generic, " ")
    .split(/[\s\p{P}\p{S}]+/u)
    .map((t) => t.replace(PARTICLE, ""))
    .filter((t) => t && !STOP_WORDS.has(t))
    .join("");
  return rest.length <= MAX_LEFT;
}

const clip = (text: string, n = 30) => (text.length > n ? `${text.slice(0, n)}…` : text);

// ── 높은 곳 떨어짐(Q08) ──
/** 이 높이(m) 이상의 떨어짐은 중대성을 낮게 잡기 어렵다(산업안전보건기준에 관한 규칙의 추락 방지 기준 높이) */
export const FALL_HEIGHT_MIN_METERS = 2;
// 「2m」·「2.5 m」·「2미터」 — mm·cm·㎡ 는 높이로 읽지 않는다
const HEIGHT = /(?<![\d.a-zA-Z])(\d+(?:\.\d+)?)\s*(?:미터|m(?![a-zA-Z²³\d]))/gu;

/** 위험요인 문장에 적힌 높이(m, 여럿이면 가장 높은 값) — 위험요인이나 재해형태 칸에 사람이 떨어지는 낱말이 없으면 null */
export function fallHeightMeters(hazard: string | null | undefined, accidentType?: string | null): number | null {
  const falls = [hazard, accidentType].some((t) => matchHarms(t).includes("FALL_HEIGHT"));
  if (!falls) return null;
  const heights = [...String(hazard ?? "").matchAll(HEIGHT)].map((m) => Number(m[1])).filter((n) => Number.isFinite(n));
  return heights.length ? Math.max(...heights) : null;
}

export function evaluateContentQuality(rows: readonly QualityRowInput[], scales: readonly QualityScaleInput[], content: ContentQualityInput): QualityFinding[] {
  const findings: QualityFinding[] = [];
  const cycle = { kind: "cycle" } as const;
  const add = (ruleId: QualityFinding["ruleId"], target: QualityTarget, message: string, field?: LedgerField | ScaleAxis) =>
    findings.push({ ruleId, level: "warning", target, message, basis: [], ...(field ? { field } : {}) });
  const scaleById = new Map(scales.map((s) => [s.id, s]));
  const specFor = (row: QualityRowInput) => specOf(row.scaleId ? scaleById.get(row.scaleId) : undefined);
  const targetOf = (row: QualityRowInput): QualityTarget => ({ kind: "row", assessmentId: row.id, anchorRow: row.anchorRow, hazardId: row.hazardId });
  const where = (row: QualityRowInput) => (row.anchorRow ? `${row.anchorRow}행` : "추가한 행");
  const reference = content.reference ?? null;
  const harmOf = new Map((reference?.harms ?? []).map((h) => [h.harmCode, h]));

  // ── RQ-Q01 누락 후보(회차) — 업종·공정에서 흔한 재해형태가 서식 어디에도 없음. 재현율 낮은 갈래(질식·깔림·교통)는 넣지 않는다 ──
  //   체크리스트 척도 행은 점검 문항이지 위험요인 목록이 아니라 뺀다. 분류 칸(재해형태·위험 분류·원인)은 옛 분류어까지, 위험요인 문장은 matchHarms 그대로 본다
  const hazardRows = rows.filter((r) => specFor(r)?.key !== "checklist_v1");
  if (reference && hazardRows.length > 0) {
    const present = new Set<HarmCode>(
      hazardRows.flatMap((r) => [
        ...[r.fields.accidentType, r.fields.hazardCategory, r.fields.cause].flatMap((t) => mentionsHarms(t, "category")),
        ...mentionsHarms(r.fields.hazard, "sentence")
      ])
    );
    const missing = HARM_RECALL_OK.filter((code) => {
      const h = harmOf.get(code);
      return h && h.prevalence !== null && h.prevalence >= COMMON_PREVALENCE && !present.has(code);
    });
    if (missing.length) {
      const names = missing.map((c) => `「${harmOf.get(c)!.label}」`).join(", ");
      add("RQ-Q01", cycle, `동종 공정에서 흔한 ${names} 위험이 서식에 없습니다(누락 후보) — 해당 없으면 사유를 적어 주세요. 확인 필요`);
    }
  }

  // ── RQ-Q09 공정별 흔한 위험 누락 후보(회차, 공정마다 1건) — 라이브러리 참고 데이터가 없을 때만 오프라인 표로 ──
  //   공정 칸이 표 낱말에 맞는 행을 한 묶음으로 보고(칸 값별이 아니라 표 항목별), 그 묶음 어디에도 기대 재해형태가 없으면 낸다.
  //   누락이 아니라 추가 제안이라 재현율 낮은 갈래(깔림)도 쓴다 — 대신 present 낱말로 「있음」을 넓게 본다
  if (!reference && content.processReference?.length) {
    for (const entry of content.processReference) {
      const group = hazardRows.filter((r) => entry.process.test(norm(r.fields.process)));
      if (!group.length) continue;
      const texts = (r: QualityRowInput) => [r.fields.hazard, r.fields.accidentType, r.fields.hazardCategory, r.fields.cause].map(norm);
      const present = new Set<string>(
        group.flatMap((r) => [...[r.fields.accidentType, r.fields.hazardCategory, r.fields.cause].flatMap((t) => mentionsHarms(t, "category")), ...mentionsHarms(r.fields.hazard, "sentence")])
      );
      const extra = entry.present && group.some((r) => texts(r).some((t) => entry.present!.test(t)));
      const missing = entry.reference.harms.filter((h) => !present.has(h.harmCode) && !extra);
      if (!missing.length) continue;
      const numbered = group.filter((r) => r.anchorRow).map((r) => r.anchorRow);
      const span = [numbered.length ? `${numbered.join("·")}행` : "", group.length > numbered.length ? "추가한 행" : ""].filter(Boolean).join("·");
      const names = missing.map((h) => `「${h.label}」`).join(", ");
      add("RQ-Q09", cycle, `${entry.name} 공정(${span})에 ${names} 위험이 없어요. ${entry.name} 작업에서 흔히 생기는 위험이에요 — 위험요인으로 추가할까요? 해당 없으면 그대로 두셔도 돼요. 확인 필요`);
    }
  }

  // ── RQ-Q02 과소평가 의심(행) — 라이브러리 중대성 최솟값이 3 이상인 재해형태인데 중대성이 척도 아래쪽 절반 ──
  const q02Rows = new Set<string>();
  if (reference) {
    for (const row of rows) {
      const spec = specFor(row);
      if (!spec) continue;
      const position = axisPosition(spec, "severity", row.scale.severity);
      if (position === null || position >= 0.5) continue;
      // 재해형태 칸은 그대로, 위험요인 문장은 정밀도 높은 갈래(감전·화재폭발·질식)만 짐작한다
      const codes = new Set<string>([...matchHarms(row.fields.accidentType), ...matchHarms(row.fields.hazard).filter((c) => HARM_PRECISION_OK.includes(c))]);
      const hits = [...codes].map((c) => harmOf.get(c)).filter((h): h is ContentReferenceHarm => Boolean(h && h.severityFloor !== null && h.severityFloor >= SEVERITY_FLOOR_MIN));
      if (!hits.length) continue;
      const values = spec.axes.find((a) => a.key === "severity")!.values;
      const names = hits.map((h) => `「${h.label}」`).join(", ");
      q02Rows.add(row.id);
      add(
        "RQ-Q02",
        targetOf(row),
        `${where(row)}: ${names}은(는) 참고 라이브러리에서 중대성이 낮게 잡힌 예가 없는 재해형태인데, 중대성이 척도 아래쪽(${norm(row.scale.severity)}/${String(values[values.length - 1])})으로 적혀 있습니다. 과소평가 의심. 확인 필요`,
        "severity"
      );
    }
  }

  // ── RQ-Q08 높이 2m 이상 떨어짐인데 중대성이 척도 최대의 절반 이하(행) — 라이브러리 없이 문장으로. RQ-Q02 가 난 행은 건너뛴다 ──
  for (const row of rows) {
    if (q02Rows.has(row.id)) continue;
    const spec = specFor(row);
    if (!spec || axisPosition(spec, "severity", row.scale.severity) === null) continue;
    const values = spec.axes.find((a) => a.key === "severity")!.values.map(Number);
    const max = Math.max(...values);
    if (Number(norm(row.scale.severity)) > max / 2) continue;
    const meters = fallHeightMeters(row.fields.hazard, row.fields.accidentType);
    if (meters === null || meters < FALL_HEIGHT_MIN_METERS) continue;
    add(
      "RQ-Q08",
      targetOf(row),
      `${where(row)}: 높이 ${String(meters)}m에서 떨어질 수 있는 작업인데 중대성이 ${norm(row.scale.severity)}/${String(max)}로 낮게 적혀 있어요. 2m 이상 높이에서 떨어지면 크게 다칠 수 있어요 — 중대성을 이렇게 매긴 까닭이 있는지 확인 필요`,
      "severity"
    );
  }

  // ── RQ-Q03 날짜만 바뀐 행 비율(회차) — 이 회차에 파일로 올린 행이 있을 때만(이월만 한 초안은 정의상 같다) ──
  const previous = content.previousRows;
  if (previous && previous.size > 0) {
    const uploaded = rows.filter((r) => r.anchorRow !== null);
    const matched = uploaded.filter((r) => r.hazardId !== null && previous.has(r.hazardId));
    if (matched.length >= MIN_ROWS) {
      const sameExceptDates = matched.filter((r) => {
        const before = previous.get(r.hazardId!)!;
        const fieldKeys = new Set([...Object.keys(r.fields), ...Object.keys(before.fields)].filter((k) => !DATE_FIELDS.has(k)));
        const scaleKeys = new Set([...Object.keys(r.scale), ...Object.keys(before.scale)]);
        return (
          [...fieldKeys].every((k) => norm(r.fields[k as LedgerField]) === norm(before.fields[k as LedgerField])) &&
          [...scaleKeys].every((k) => norm(r.scale[k as ScaleAxis]) === norm(before.scale[k as ScaleAxis]))
        );
      }).length;
      if (sameExceptDates / matched.length >= 0.9) {
        add("RQ-Q03", cycle, `직전 회차와 짝지은 ${matched.length}행 가운데 ${sameExceptDates}행이 날짜 칸만 바뀌고 나머지가 같습니다 — 형식적 갱신 의심. 실제로 다시 평가했는지 확인 필요`);
      }
    }
  }

  // ── RQ-Q04 감소대책이 같은 문장 — 거의 모두 같으면 회차 1건, 아니면 서로 다른 위험요인 2행 이상에 같은 문장인 행마다 ──
  const measured = rows.filter((r) => {
    const m = norm(r.fields.controlMeasure);
    return m && !NO_ACTION.test(m) && squash(m);
  });
  if (measured.length >= MIN_ROWS) {
    const groups = new Map<string, QualityRowInput[]>();
    for (const r of measured) {
      const key = squash(r.fields.controlMeasure);
      groups.set(key, [...(groups.get(key) ?? []), r]);
    }
    const top = Math.max(...[...groups.values()].map((g) => g.length));
    if (top / measured.length >= 0.8) add("RQ-Q04", cycle, `감소대책이 적힌 ${measured.length}행 가운데 ${top}행이 같은 문장입니다 — 위험요인마다 대책을 따로 정했는지 확인 필요`);
    else {
      for (const group of groups.values()) {
        if (group.length < 2 || new Set(group.map((r) => squash(r.fields.hazard))).size < 2) continue;
        for (const r of group) {
          const others = group.filter((o) => o !== r);
          const numbered = others.filter((o) => o.anchorRow).map((o) => o.anchorRow);
          const list = [numbered.length ? `${numbered.join("·")}행` : "", others.length > numbered.length ? "추가한 행" : ""].filter(Boolean).join("·");
          add("RQ-Q04", targetOf(r), `${where(r)}: 감소대책이 ${list}과 같은 문장이에요. 위험요인이 다른데 대책이 같아요 — 위험요인마다 맞는 대책을 따로 정했는지 확인 필요`, "controlMeasure");
        }
      }
    }
  }

  // ── RQ-Q05 개선 후 위험성이 전부 같음(회차) — 빈도·강도 척도만(3단계에서 전부 「하」는 정상 결과) ──
  const fs = rows.filter((r) => {
    const spec = specFor(r);
    return spec !== null && shapeOf(spec) === "frequency_severity";
  });
  const residual = fs.filter((r) => !blank(r.scale.residualRiskLevel));
  if (residual.length >= MIN_ROWS) {
    const after = new Set(residual.map((r) => squash(r.scale.residualRiskLevel)));
    const before = new Set(residual.map((r) => squash(r.scale.riskLevel)).filter(Boolean));
    if (after.size === 1 && before.size >= 2) {
      add("RQ-Q05", cycle, `개선 후 위험성이 적힌 ${residual.length}행이 모두 「${norm(residual[0].scale.residualRiskLevel)}」입니다(개선 전은 ${before.size}가지) — 대책마다 개선 후 위험성을 따로 판단했는지 확인 필요`);
    }
  }

  // ── RQ-Q06·Q07 위험요인·감소대책이 일반어뿐(행) ──
  for (const row of rows) {
    const hazard = norm(row.fields.hazard);
    if (genericOnly(hazard, GENERIC_HAZARD)) add("RQ-Q06", targetOf(row), `${where(row)}: 위험요인이 「${clip(hazard)}」처럼 일반어뿐입니다 — 어떤 설비·작업에서 어떤 재해가 나는지 적혀 있는지 확인 필요`, "hazard");
    const measure = norm(row.fields.controlMeasure);
    if (!NO_ACTION.test(measure) && genericOnly(measure, GENERIC_MEASURE)) {
      add("RQ-Q07", targetOf(row), `${where(row)}: 감소대책이 「${clip(measure)}」처럼 일반어뿐입니다 — 설비·작업 방법을 바꾸는 대책이 있는지 확인 필요`, "controlMeasure");
    }
  }
  return findings;
}
