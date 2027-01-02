"use client";

import { useEffect, useMemo, useState } from "react";
import { stripGuide } from "@/lib/risk-v0/first-time/review";

import { TASK_CLASSIFICATION, TASK_CLASS_FIELDS, isNonRoutineTask } from "@/lib/risk-v0/sheet-binding";

import { boundaryGrades, type ScaleBoundary, computeLevel, computes, gradeFor, withinBoundary, type ScaleView } from "@/lib/risk-v0/scale-spec";

import { CONTROL_STAGES, CONTROL_STAGE_LABELS } from "@/lib/risk-v0/action-status";
import { splitHierarchyMeasures, type StagedMeasure } from "@/lib/risk-v0/multi-value";

import { ACCEPTABLE_OPTIONS, acceptableLabel } from "@/lib/risk-v0/result-view";
import type { RiskV0Acceptable } from "@/lib/risk-v0/row";
import { recommendedReason } from "@/lib/risk-v0/recommended-reason";
import { rowLabel } from "@/lib/risk-v0/row-label";
import styles from "./RiskLedgerWorkspace.module.css";

// 위험성 수준 입력 — 척도 고르기(내장·이 조직 등록 척도·새 자체 척도)와 행별 입력칸.
// 계산·등급 표시는 scale-spec(서버와 같은 순수 함수)으로 미리 보이고, 저장 값은 서버가 다시 검사·계산한다.

export type ScaleOptions = { builtins: ScaleView[]; registered: ScaleView[]; suggestedScaleId?: string | null };
export type ScaleChoice = { kind: "none" } | { kind: "builtin"; id: string } | { kind: "registered"; scaleId: string } | { kind: "custom"; scale: Record<string, unknown> };

const split = (text: string) =>
  text
    .split(/[,，、]/u)
    .map((s) => s.trim())
    .filter(Boolean);

type CustomDraft = {
  name: string;
  shape: "frequency_severity" | "level";
  formula: "matrix" | "product" | "sum";
  likelihoodLabel: string;
  likelihoodValues: string;
  severityLabel: string;
  severityValues: string;
  levelValues: string;
  bands: string;
  matrix: Record<string, Record<string, string>>;
  acceptable: string;
};

const EMPTY_CUSTOM: CustomDraft = {
  name: "",
  shape: "frequency_severity",
  formula: "matrix",
  likelihoodLabel: "가능성(빈도)",
  likelihoodValues: "1,2,3,4,5",
  severityLabel: "중대성(강도)",
  severityValues: "1,2,3,4",
  levelValues: "상,중,하",
  bands: "",
  matrix: {},
  acceptable: ""
};

/** 「1-2:낮음, 3-5:보통」 → 구간 */
function parseBands(text: string) {
  return split(text).map((part) => {
    const m = /^(\d+)\s*[-~]\s*(\d+)\s*[:：]\s*(.+)$/u.exec(part);
    return m ? { min: Number(m[1]), max: Number(m[2]), grade: m[3].trim() } : { min: NaN, max: NaN, grade: part };
  });
}

function customPayload(d: CustomDraft): Record<string, unknown> {
  // 곱·합 척도에서 숫자 하나만 적으면 「이 점수 이하 허용」(사업장이 정하는 경계)
  const score = d.shape === "frequency_severity" && d.formula !== "matrix" && /^\d+$/u.test(d.acceptable.trim()) ? Number(d.acceptable.trim()) : null;
  const acceptableGrades = score === null ? split(d.acceptable) : [];
  if (d.shape === "level") return { name: d.name, shape: "level", axes: [{ label: "위험성 수준", values: split(d.levelValues) }], acceptableGrades };
  return {
    name: d.name,
    shape: "frequency_severity",
    formula: d.formula,
    axes: [
      { label: d.likelihoodLabel, values: split(d.likelihoodValues) },
      { label: d.severityLabel, values: split(d.severityValues) }
    ],
    ...(d.formula === "matrix" ? { matrix: d.matrix } : { bands: parseBands(d.bands) }),
    acceptableGrades,
    ...(score === null ? {} : { maxAcceptableScore: score })
  };
}

/** 척도 고르기 — value 는 select 값(`none` · `builtin:<id>` · `registered:<id>` · `custom`) */
export function ScalePicker(props: { label: string; options: ScaleOptions | null; allowNone?: boolean; defaultValue?: string; onChoice: (choice: ScaleChoice | null) => void; testId?: string }) {
  const { options } = props;
  const [value, setValue] = useState(props.defaultValue ?? (props.allowNone ? "none" : ""));
  const [custom, setCustom] = useState<CustomDraft>(EMPTY_CUSTOM);

  const toChoice = (v: string, d: CustomDraft): ScaleChoice | null => {
    if (v === "none") return { kind: "none" };
    if (v.startsWith("builtin:")) return { kind: "builtin", id: v.slice(8) };
    if (v.startsWith("registered:")) return { kind: "registered", scaleId: v.slice(11) };
    if (v === "custom") return { kind: "custom", scale: customPayload(d) };
    return null;
  };
  const choose = (v: string) => {
    setValue(v);
    props.onChoice(toChoice(v, custom));
  };
  const editCustom = (patch: Partial<CustomDraft>) => {
    const next = { ...custom, ...patch };
    setCustom(next);
    if (value === "custom") props.onChoice(toChoice("custom", next));
  };

  const lValues = split(custom.likelihoodValues);
  const sValues = split(custom.severityValues);
  const selected = value.startsWith("builtin:")
    ? options?.builtins.find((s) => `builtin:${s.key}` === value)
    : value.startsWith("registered:")
      ? options?.registered.find((s) => `registered:${s.id}` === value)
      : undefined;

  return (
    <div className={styles.fieldset} data-testid={props.testId}>
      <label className={styles.field}>
        <span>{props.label}</span>
        <select value={value} onChange={(e) => choose(e.target.value)}>
          {props.allowNone ? <option value="none">미등록 — 원값만 보존(회차 비교 보류)</option> : <option value="">척도를 골라 주세요</option>}
          <optgroup label="매뉴얼 방법(내장)">
            {(options?.builtins ?? []).map((s) => (
              <option key={s.key} value={`builtin:${s.key}`}>
                {s.name}
              </option>
            ))}
          </optgroup>
          {options?.registered.length ? (
            <optgroup label="이 조직에 등록된 자체 척도">
              {options.registered.map((s) => (
                <option key={s.id} value={`registered:${s.id}`}>
                  {s.name}
                </option>
              ))}
            </optgroup>
          ) : null}
          <option value="custom">새 자체 척도 등록…</option>
        </select>
      </label>
      {selected ? <p className={styles.muted}>{selected.method} · {selected.note}
        {selected.bands.map((band) => ` · ${band.min}~${band.max} ${band.grade}`).join("")}
        {selected.acceptableBoundary?.maxAcceptableScore != null ? ` · ${selected.acceptableBoundary.maxAcceptableScore} 이하 허용` : ""}
        {selected.acceptableBoundary?.acceptableGrades?.length ? ` · 허용 등급 ${selected.acceptableBoundary.acceptableGrades.join(", ")}` : ""}</p> : null}
      {value === "custom" ? (
        <div className={styles.fieldset} data-testid="custom-scale">
          <div className={styles.bar}>
            <label className={styles.field}>
              <span>척도 이름</span>
              <input value={custom.name} maxLength={60} onChange={(e) => editCustom({ name: e.target.value })} placeholder="예: 5×4 행렬(Ⅰ~Ⅵ)" />
            </label>
            <label className={styles.field}>
              <span>모양</span>
              <select value={custom.shape} onChange={(e) => editCustom({ shape: e.target.value as CustomDraft["shape"] })}>
                <option value="frequency_severity">빈도·강도(두 축)</option>
                <option value="level">수준 하나 고르기</option>
              </select>
            </label>
          </div>
          {custom.shape === "level" ? (
            <label className={styles.field}>
              <span>수준 값(쉼표로, 2~10개)</span>
              <input value={custom.levelValues} onChange={(e) => editCustom({ levelValues: e.target.value })} />
            </label>
          ) : (
            <>
              <div className={styles.bar}>
                <label className={styles.field}><span>첫째 축 이름</span><input value={custom.likelihoodLabel} onChange={(e) => editCustom({ likelihoodLabel: e.target.value })} /></label>
                <label className={styles.field}><span>첫째 축 값(쉼표)</span><input value={custom.likelihoodValues} onChange={(e) => editCustom({ likelihoodValues: e.target.value })} /></label>
                <label className={styles.field}><span>둘째 축 이름</span><input value={custom.severityLabel} onChange={(e) => editCustom({ severityLabel: e.target.value })} /></label>
                <label className={styles.field}><span>둘째 축 값(쉼표)</span><input value={custom.severityValues} onChange={(e) => editCustom({ severityValues: e.target.value })} /></label>
                <label className={styles.field}>
                  <span>계산 방식</span>
                  <select value={custom.formula} onChange={(e) => editCustom({ formula: e.target.value as CustomDraft["formula"] })}>
                    <option value="matrix">행렬표</option>
                    <option value="product">곱셈</option>
                    <option value="sum">덧셈</option>
                  </select>
                </label>
              </div>
              {custom.formula === "matrix" ? (
                <div className={styles.scroll}>
                  <table className={styles.table} aria-label="행렬표">
                    <thead>
                      <tr>
                        <th>{custom.likelihoodLabel} \ {custom.severityLabel}</th>
                        {sValues.map((s) => <th key={s}>{s}</th>)}
                      </tr>
                    </thead>
                    <tbody>
                      {lValues.map((l) => (
                        <tr key={l}>
                          <th>{l}</th>
                          {sValues.map((s) => (
                            <td key={s}>
                              <input
                                aria-label={`행렬 ${l}×${s}`}
                                size={3}
                                value={custom.matrix[l]?.[s] ?? ""}
                                onChange={(e) => editCustom({ matrix: { ...custom.matrix, [l]: { ...(custom.matrix[l] ?? {}), [s]: e.target.value } } })}
                              />
                            </td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <label className={styles.field}>
                  <span>등급 구간(예: 1-2:낮음, 3-5:보통, 6-9:높음)</span>
                  <input value={custom.bands} onChange={(e) => editCustom({ bands: e.target.value })} />
                </label>
              )}
            </>
          )}
          <label className={styles.field}>
            <span>허용 경계 — 허용 가능한 등급(쉼표) 또는 곱·합의 허용 점수 상한(숫자), 참고 표시만</span>
            <input value={custom.acceptable} onChange={(e) => editCustom({ acceptable: e.target.value })} placeholder="예: Ⅰ,Ⅱ" />
          </label>
        </div>
      ) : null}
    </div>
  );
}

// ── 행별 입력칸 ─────────────────────────────────────────────

export type OpsValues = { who?: string; needsImprovement?: "yes" | "no" | null };
export type RiskRow = {
  id: string; anchorRow: number | null; scaleId: string | null; fields: Record<string, string>; scale: Record<string, unknown>; ops?: OpsValues;
  /** 처음 만든 평가표의 추천값(261201) — 지금 값과 같으면 이유 한 줄을 보인다 */
  recommended?: { riskLevel: string; severity: number } | null;
};
export type RiskSave = { acceptable?: RiskV0Acceptable; scale: Record<string, unknown>; fields: Record<string, string>; ops?: OpsValues };

const txt = (v: unknown) => (v === null || v === undefined ? "" : String(v));
const PHASES = [
  { key: "before", title: "개선 전", l: "likelihood", s: "severity", r: "riskLevel" },
  { key: "after", title: "개선 후", l: "residualLikelihood", s: "residualSeverity", r: "residualRiskLevel" }
] as const;

/** 한 행의 위험성(개선 전·후)·담당자·개선 예정일 입력. 척도 모양에 맞춰 칸이 바뀐다 */
export function RowRiskEditor(props: { inline?: boolean; onDirty?: (dirty: boolean) => void; row: RiskRow & { acceptable?: RiskV0Acceptable }; order: number; scale: ScaleView | null; disabled: boolean; onSave: (save: RiskSave) => Promise<void> }) {
  const { scale } = props;
  // 펼쳐 둔 사이 다른 창의 값이 들어와도 이 창에서 고친 칸만 보낸다
  const [opened] = useState(props.row);
  const row = props.inline ? opened : props.row;
  const [acceptable, setAcceptable] = useState<RiskV0Acceptable>(row.acceptable ?? "unknown");
  const [condition, setCondition] = useState(row.fields.acceptanceCondition ?? "");
  const label = rowLabel(row.anchorRow, props.order);
  const initial = useMemo(() => {
    const out: Record<string, string> = {};
    for (const p of PHASES) for (const k of [p.l, p.s, p.r]) out[k] = txt(row.scale[k]);
    return out;
  }, [row.scale]);
  const [draft, setDraft] = useState(initial);
  const [classification, setClassification] = useState({
    process: row.fields.process ?? "", task: row.fields.task ?? "", taskDetail: row.fields.taskDetail ?? "",
    taskType: row.fields.taskType ?? ""
  });
  const [hazard, setHazard] = useState(row.fields.hazard ?? "");
  const [owner, setOwner] = useState(row.fields.owner ?? "");
  const [due, setDue] = useState(row.fields.due ?? "");
  // 핵심요인 기술법(OPS): ①-2 누가 어떻게 피해를 입는가(원값) · ②-1 현재 시행중인 조치(원장 칸) · ②-2 추가적으로 필요한 조치(원장 개선대책 칸) · 추가 개선 필요 여부(원값)
  const [who, setWho] = useState(row.ops?.who ?? "");
  const [controls, setControls] = useState(row.fields.currentControls ?? "");
  const [implementation, setImplementation] = useState({
    interimMeasure: row.fields.interimMeasure ?? "", completedDate: row.fields.completedDate ?? "",
    verificationDate: row.fields.verificationDate ?? ""
  });
  const [measure, setMeasure] = useState(row.fields.controlMeasure ?? "");
  const [needs, setNeeds] = useState<string>(row.ops?.needsImprovement ?? "");
  const shape = scale?.shape ?? "unregistered";
  const axis = (key: "likelihood" | "severity" | "riskLevel") => scale?.axes.find((a) => a.key === key);

  function changes(): RiskSave {
    const changed: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(draft)) {
      if (v === initial[k]) continue;
      // 축 값이 숫자면 숫자로 보낸다(서버가 다시 글자 비교로 검사)
      const value = v === "" ? null : (scale?.axes.flatMap((a) => a.values).find((x) => String(x) === v) ?? v);
      changed[k] = value;
    }
    const fields: Record<string, string> = {};
    for (const key of [...TASK_CLASS_FIELDS, "taskType"] as const) {
      if (classification[key] !== (row.fields[key] ?? "")) fields[key] = classification[key];
    }
    if (hazard !== (row.fields.hazard ?? "")) fields.hazard = hazard;
    if (owner !== (row.fields.owner ?? "")) fields.owner = owner;
    if (due !== (row.fields.due ?? "")) fields.due = due;
    if (controls !== (row.fields.currentControls ?? "")) fields.currentControls = controls;
    for (const [key, value] of Object.entries(implementation)) if (value !== (row.fields[key] ?? "")) fields[key] = value;
    if (measure !== (row.fields.controlMeasure ?? "")) fields.controlMeasure = measure;
    const ops: OpsValues = {};
    // 서버가 앞뒤 빈칸을 뗀다. 빈칸만 다르면 바뀐 것이 아니다
    if (who.trim() !== (row.ops?.who ?? "").trim()) ops.who = who.trim();
    if (needs !== (row.ops?.needsImprovement ?? "")) ops.needsImprovement = needs === "" ? null : (needs as "yes" | "no");
    const changedAcceptance = props.inline && acceptable !== (row.acceptable ?? "unknown");
    if (props.inline && acceptable === "conditional" && condition.trim() !== (row.fields.acceptanceCondition ?? "").trim()) {
      fields.acceptanceCondition = condition.trim();
    } else if (changedAcceptance && acceptable !== "conditional" && row.fields.acceptanceCondition) {
      fields.acceptanceCondition = "";
    }
    return { scale: changed, fields, ...(changedAcceptance ? { acceptable } : {}), ...(Object.keys(ops).length ? { ops } : {}) };
  }
  const patch = changes();
  const dirty = Boolean(Object.keys(patch.fields).length || Object.keys(patch.scale).length || patch.ops || patch.acceptable);
  const { onDirty } = props;
  useEffect(() => { onDirty?.(dirty); }, [dirty, onDirty]);
  const save = () => props.onSave(patch);

  const summary = shape === "none" ? `수준 칸 없음${row.ops?.needsImprovement ? ` · 추가 개선 ${row.ops.needsImprovement === "yes" ? "필요" : "불필요"}` : ""}` : [txt(row.scale.riskLevel) || "위험성 미입력", row.scale.residualRiskLevel ? `→ ${txt(row.scale.residualRiskLevel)}` : ""].join(" ");

  const taskFields = (
      <fieldset className={styles.fieldset} disabled={props.disabled}><legend>작업 분류</legend>
        {TASK_CLASS_FIELDS.map((key) => <label key={key} className={styles.field}><span>{TASK_CLASSIFICATION[key]}</span>
          <input value={classification[key]} onChange={(e) => setClassification({ ...classification, [key]: e.target.value })} /></label>)}
        <label className={styles.field}><span>작업 구분</span>
          <select value={isNonRoutineTask(classification.taskType) ? "비정형 작업" : classification.taskType}
            onChange={(e) => setClassification({ ...classification, taskType: e.target.value })}>
            <option value="">미입력</option><option>일상 작업</option><option value="비정형 작업">비정형 작업(평소와 다른 작업)</option>
            {classification.taskType && classification.taskType !== "일상 작업" && !isNonRoutineTask(classification.taskType)
              && <option value={classification.taskType}>원본 표기 확인 필요</option>}
          </select>
        </label>
      </fieldset>
  );
  const phases = PHASES.map((p) => {
        const values = { likelihood: draft[p.l], severity: draft[p.s], level: draft[p.r] };
        if (shape === "none")
          return p.key === "before" ? (
            <div key={p.key} className={styles.fieldset}>
              <p className={styles.muted}>{scale?.name}: 위험성 수준 칸이 없습니다 — 유해·위험요인, 누가 어떻게 피해를 입는지, 현재 시행중인 조치, 추가로 필요한 조치로 판단합니다. 추가 조치가 필요 없으면 「추가 조치 없음」 또는 「현재 조치 유지」라고 적습니다.</p>
              <div className={styles.bar}>
                <label className={styles.field}><span>①-2 누가 어떻게 피해를 입는가</span><input aria-label={`${label} 누가 어떻게 피해를 입는가`} value={who} maxLength={200} onChange={(e) => setWho(e.target.value)} disabled={props.disabled} /></label>
                <label className={styles.field}><span>②-1 현재 시행중인 조치</span><input aria-label={`${label} 현재 시행중인 조치`} value={controls} maxLength={500} onChange={(e) => setControls(e.target.value)} disabled={props.disabled} /></label>
                <label className={styles.field}><span>②-2 추가적으로 필요한 조치</span><input aria-label={`${label} 추가적으로 필요한 조치`} value={measure} maxLength={500} placeholder="추가 조치 없음" onChange={(e) => setMeasure(e.target.value)} disabled={props.disabled} /></label>
                <label className={styles.field}>
                  <span>추가 개선 필요</span>
                  <select aria-label={`${label} 추가 개선 필요`} value={needs} onChange={(e) => setNeeds(e.target.value)} disabled={props.disabled}>
                    <option value="">미입력</option>
                    <option value="yes">필요</option>
                    <option value="no">불필요</option>
                  </select>
                </label>
              </div>
            </div>
          ) : null;
        if (shape === "level") {
          const a = axis("riskLevel")!;
          const grade = scale ? gradeFor(scale, values) : null;
          return (
            <div key={p.key} className={styles.bar}>
              <label className={styles.field}>
                <span>{props.inline && p.key === "before" ? "위험성" : p.title + " " + a.label}</span>
                <select aria-label={props.inline && p.key === "before" ? "위험성" : `${label} ${p.title} 위험성`} value={draft[p.r]} onChange={(e) => setDraft({ ...draft, [p.r]: e.target.value })} disabled={props.disabled}>
                  <option value="">미입력</option>
                  {a.values.map((v) => <option key={String(v)} value={String(v)}>{String(v)}</option>)}
                </select>
              </label>
              {grade && grade !== draft[p.r] ? <span className={styles.muted}>등급 {grade}</span> : null}
              {p.key === "before" && row.recommended && draft[p.r] === row.recommended.riskLevel ? (
                <span className={styles.muted} data-testid="recommended-reason">{recommendedReason(row.recommended.riskLevel, row.recommended.severity)}</span>
              ) : null}
              {scale && withinBoundary(scale, values) !== null ? <span className={styles.muted}>{withinBoundary(scale, values) ? "허용 경계 안(참고)" : "허용 경계 밖(참고)"}</span> : null}
            </div>
          );
        }
        if (shape === "frequency_severity" && scale && axis("likelihood")) {
          const l = axis("likelihood")!;
          const s = axis("severity")!;
          const computed = computes(scale) ? computeLevel(scale, values.likelihood, values.severity) : null;
          const grade = gradeFor(scale, values);
          const inside = withinBoundary(scale, values);
          return (
            <div key={p.key} className={styles.bar}>
              <label className={styles.field}>
                <span>{p.title} {l.label}</span>
                <select aria-label={`${label} ${p.title} 가능성`} value={draft[p.l]} onChange={(e) => setDraft({ ...draft, [p.l]: e.target.value })} disabled={props.disabled}>
                  <option value="">미입력</option>
                  {l.values.map((v) => <option key={String(v)} value={String(v)}>{String(v)}</option>)}
                </select>
              </label>
              <label className={styles.field}>
                <span>{p.title} {s.label}</span>
                <select aria-label={`${label} ${p.title} 중대성`} value={draft[p.s]} onChange={(e) => setDraft({ ...draft, [p.s]: e.target.value })} disabled={props.disabled}>
                  <option value="">미입력</option>
                  {s.values.map((v) => <option key={String(v)} value={String(v)}>{String(v)}</option>)}
                </select>
              </label>
              {computes(scale) ? (
                <span data-testid="risk-computed">
                  위험성 <strong>{computed === null ? "—" : String(computed)}</strong>
                  {grade && String(grade) !== String(computed) ? ` · 등급 ${grade}` : ""}
                  {inside === null ? "" : inside ? " · 허용 경계 안(참고)" : " · 허용 경계 밖(참고)"}
                </span>
              ) : (
                <label className={styles.field}>
                  <span>{p.title} 위험성(서식 표기대로)</span>
                  <input aria-label={`${label} ${p.title} 위험성`} value={draft[p.r]} maxLength={40} onChange={(e) => setDraft({ ...draft, [p.r]: e.target.value })} disabled={props.disabled} />
                </label>
              )}
            </div>
          );
        }
        // 미등록 척도 — 원값을 글자로
        return (
          <div key={p.key} className={styles.bar}>
            <label className={styles.field}>
              <span>{p.title} 위험성(원값)</span>
              <input aria-label={`${label} ${p.title} 위험성`} value={draft[p.r]} maxLength={40} onChange={(e) => setDraft({ ...draft, [p.r]: e.target.value })} disabled={props.disabled} />
            </label>
          </div>
        );
      });
  if (props.inline) {
    const field = stripGuide(row.fields.hazard ?? "") !== row.fields.hazard;
    const sentence = <label className={styles.field}>위험요인 문장<span className={styles.grow} data-value={hazard}><textarea value={hazard} onChange={e => setHazard(e.target.value)} /></span></label>;
    return <fieldset className={styles.fieldset} disabled={props.disabled} data-testid="risk-row-editor">
      {field && sentence}
      {stripGuide(hazard) !== hazard && <button type="button" className={styles.quiet} onClick={() => setHazard(stripGuide(hazard))}>안내 문구 지우기</button>}
      <div className={styles.inlineFields}>
        {phases[0]}
        <label className={styles.field}>허용 가능 여부<select value={acceptable} onChange={e => setAcceptable(e.target.value as RiskV0Acceptable)}>
          {ACCEPTABLE_OPTIONS.map(option => <option key={option.key} value={option.key}>{option.label}</option>)}
        </select></label>
        {acceptable === "conditional" && <label className={styles.field}>허용 조건<input value={condition} onChange={e => setCondition(e.target.value)} /></label>}
        {shape !== "none" && <label className={`${styles.field} ${styles.fullRow}`}>대책<span className={styles.grow} data-value={measure}><textarea value={measure} onChange={e => setMeasure(e.target.value)} /></span></label>}
        <label className={styles.field}>맡을 사람<input maxLength={100} value={owner} onChange={e => setOwner(e.target.value)} /></label>
        <label className={styles.field}>기한<input type="date" value={due} onChange={e => setDue(e.target.value)} /></label>
      </div>
      <details><summary>더 적기</summary>
        {!field && sentence}
        {phases[1]}
        {taskFields}
        {shape !== "none" && <label className={styles.field}>현재 안전조치<input value={controls} onChange={e => setControls(e.target.value)} /></label>}
        {([["interimMeasure", "잠정조치"], ["completedDate", "조치 마친 날"], ["verificationDate", "위험 감소 확인일"]] as const).map(([key, title]) =>
          <label key={key} className={styles.field}><span>{title}</span>
            <input aria-label={`${label} ${title}`} value={implementation[key]} placeholder={key === "interimMeasure" ? "장기 조치 시" : "YYYY-MM-DD"}
              onChange={e => setImplementation({ ...implementation, [key]: e.target.value })} disabled={props.disabled} />
          </label>)}
      </details>
      <button type="button" disabled={!hazard.trim() || (acceptable === "conditional" && !condition.trim())} onClick={() => void save()}>저장하고 다음 줄</button>
    </fieldset>;
  }
  return (
    <details className={styles.fieldset} data-testid="risk-row-editor">
      <summary>
        {label} · {(row.fields.hazard ?? "").slice(0, 40)} · <strong>{summary}</strong>
      </summary>
      {taskFields}
      <label className={styles.field}><span>위험요인 문장</span><input aria-label={`${label} 위험요인 문장`} value={hazard} onChange={(e) => setHazard(e.target.value)} disabled={props.disabled} /></label>
      {phases}
      {shape !== "none" ? <div className={styles.bar}>
        <label className={styles.field}><span>현재 안전조치</span><input aria-label={`${label} 현재 안전조치`} value={controls} onChange={(e) => setControls(e.target.value)} disabled={props.disabled} /></label>
        <label className={styles.field}><span>위험성 개선대책</span><input aria-label={`${label} 위험성 개선대책`} value={measure} onChange={(e) => setMeasure(e.target.value)} disabled={props.disabled} /></label>
      </div> : null}
      <div className={styles.bar}>
        <label className={styles.field}><span>담당자</span><input aria-label={`${label} 담당자`} value={owner} maxLength={100} onChange={(e) => setOwner(e.target.value)} disabled={props.disabled} /></label>
        {([["interimMeasure", "잠정조치"], ["completedDate", "조치 마친 날"], ["verificationDate", "위험 감소 확인일"]] as const).map(([key, title]) =>
          <label key={key} className={styles.field}><span>{title}</span>
            <input aria-label={`${label} ${title}`} value={implementation[key]} placeholder={key === "interimMeasure" ? "장기 조치 시" : "YYYY-MM-DD"}
              onChange={e => setImplementation({ ...implementation, [key]: e.target.value })} disabled={props.disabled} />
          </label>)}
        <label className={styles.field}><span>개선 예정일</span><input aria-label={`${label} 개선 예정일`} type="date" value={/^\d{4}-\d{2}-\d{2}$/u.test(due) ? due : ""} onChange={(e) => setDue(e.target.value)} disabled={props.disabled} /></label>
        <button type="button" onClick={() => void save()} disabled={props.disabled}>{label} 저장</button>
      </div>
    </details>
  );
}

export function ControlStageInput({ source, value, onStage, onProposal }: {
  source: string; value: string; onStage: (stage: string) => void; onProposal: (proposal: StagedMeasure) => void;
}) {
  return <>
    <label className={styles.field}><span>대책 단계</span>
      <select value={value} onChange={(event) => onStage(event.target.value)}>
        <option value="">골라 주세요</option>
        {CONTROL_STAGES.map((stage) => <option key={stage} value={stage}>{CONTROL_STAGE_LABELS[stage]}</option>)}
      </select>
    </label>
    {splitHierarchyMeasures(source)?.map((proposal, index) => <button key={index} type="button" onClick={() => onProposal(proposal)}>
      제안 선택 · {CONTROL_STAGE_LABELS[proposal.controlStage]} · {proposal.measure}
    </button>)}
  </>;
}

/** 저장 전 허용 가능 여부 입력 — 「조건부 허용」을 고르는 중인지와 적던 조건 */
export type AcceptanceDraft = { editing: boolean; condition: string; /** 고치기 시작할 때 저장돼 있던 허용 가능 여부와 조건 */ from: string };

// onDraft 를 주면 미저장 값을 부모가 맡는다 — 같은 행을 그리는 다른 입력(휴대폰 카드·표)과 나눠 쓰려는 것
export function AcceptanceInput({ onDirty, label, value, condition, readOnly, disabled, onSave, draft, onDraft }: {
  onDirty?: (value: boolean) => void; label: string; value: RiskV0Acceptable; condition: string; readOnly: boolean; disabled: boolean;
  onSave: (value: RiskV0Acceptable, condition: string) => void;
  draft?: AcceptanceDraft; onDraft?: (draft: AcceptanceDraft | undefined) => void;
}) {
  const stored: AcceptanceDraft = { editing: value === "conditional", condition, from: `${value}:${condition}` };
  const [own, setOwn] = useState<AcceptanceDraft>();
  const typed = onDraft ? draft : own;
  // 저장된 값이 바뀌면(다른 창에서 고친 뒤 다시 읽음) 적던 글을 비우고 새 값을 보여 준다
  const outdated = !!typed && typed.from !== stored.from;
  const state = typed && !outdated ? typed : stored;
  useEffect(() => { if (outdated) (onDraft ?? setOwn)(undefined); }, [outdated, onDraft]);
  // 저장된 값으로 되돌리면 미저장 값을 비운다 — 뒤에 새로 읽은 값을 옛 글이 가리지 않게
  const change = (next: AcceptanceDraft) => (onDraft ?? setOwn)(next.editing === stored.editing && next.condition === stored.condition ? undefined : next);
  const open = state.editing || value === "conditional";
  useEffect(() => onDirty?.(open && (value !== "conditional" || state.condition.trim() !== condition.trim())), [open, state.condition, value, condition, onDirty]);
  if (readOnly) return <>{acceptableLabel(value)}{value === "conditional" && <p>{condition || "조건 미기재"}</p>}</>;
  return <>
    <select aria-label={label} value={state.editing ? "conditional" : value} disabled={disabled}
      onChange={(event) => {
        const next = event.target.value as RiskV0Acceptable;
        change({ ...state, editing: next === "conditional" });
        if (next !== "conditional") onSave(next, "");
      }}>
      {ACCEPTABLE_OPTIONS.map((option) => <option key={option.key} value={option.key}>{option.label}</option>)}
    </select>
    {open && <>
      <label className={styles.field}><span>허용 조건</span><input value={state.condition} onChange={(event) => change({ ...state, condition: event.target.value })} disabled={disabled} /></label>
      <button type="button" disabled={disabled || !state.condition.trim()} onClick={() => onSave("conditional", state.condition.trim())}>조건 저장</button>
    </>}
  </>;
}

export function CycleCriteriaInput({ onDirty, scale, disabled, readOnly, onSave }: {
  onDirty?: (value: boolean) => void; scale: ScaleView; disabled: boolean; readOnly: boolean; onSave: (boundary: ScaleBoundary) => void;
}) {
  const boundary = scale.acceptableBoundary;
  const grades = boundaryGrades(scale);
  const [rows, setRows] = useState(() => grades.map((grade) => ({
    grade, decision: boundary?.acceptableGrades?.includes(grade) ? "acceptable" : boundary?.conditionalGrades?.includes(grade) ? "conditional" : "",
    deadline: "", work: "", approver: "", ...boundary?.management?.find((item) => item.grade === grade)
  })));
  const [maximum, setMaximum] = useState(String(boundary?.maxAcceptableScore ?? ""));
  const hasGradeBoundary = rows.some((row) => row.decision === "acceptable");
  const next: ScaleBoundary = {
    acceptableGrades: rows.filter((row) => row.decision === "acceptable").map((row) => row.grade),
    conditionalGrades: rows.filter((row) => row.decision === "conditional").map((row) => row.grade),
    ...(!hasGradeBoundary && maximum !== "" ? { maxAcceptableScore: Number(maximum) } : {}),
    management: rows.map(({ grade, work, approver, deadline }) => ({ grade, work: work.trim(), approver: approver.trim(), deadline: deadline.trim() }))
      .filter((row) => row.work || row.approver || row.deadline)
  };
  // 저장하면 같은 값이 되는 차이(앞뒤 빈칸 등)는 고친 것으로 치지 않는다
  const current = JSON.stringify(next);
  const [start] = useState(current);
  useEffect(() => onDirty?.(current !== start), [onDirty, current, start]);
  const edit = (grade: string, key: "decision" | "deadline" | "work" | "approver", value: string) =>
    setRows((current) => current.map((row) => row.grade === grade ? { ...row, [key]: value } : row));
  return <fieldset className={styles.fieldset} disabled={readOnly || disabled}>
    <legend>회차 판단 기준 · {scale.name}</legend>
    {grades.length > 0 && <div className={styles.scroll}><table className={styles.table}><caption>등급별 관리기준</caption>
      <thead><tr>{["등급", "허용 경계", "조치 기한", "작업 가능 여부", "승인 역할"].map((text) => <th key={text}>{text}</th>)}</tr></thead>
      <tbody>{rows.map((row) => <tr key={row.grade}><th scope="row">{row.grade}</th><td>
        <select aria-label={row.grade + " 허용 경계"} value={row.decision} onChange={(e) => edit(row.grade, "decision", e.target.value)}>
          <option value="">지정 안 함</option><option value="acceptable">허용</option><option value="conditional">조건부 허용</option>
        </select></td>
        {([["deadline", "조치 기한"], ["work", "작업 가능 여부"], ["approver", "승인 역할"]] as const).map(([key, label]) => <td key={key}>
          <input aria-label={row.grade + " " + label} value={row[key]} onChange={(e) => edit(row.grade, key, e.target.value)} />
        </td>)}
      </tr>)}</tbody></table></div>}
    {!grades.length && <p>이 척도에는 등급이 없습니다.</p>}
    {(scale.formula === "product" || scale.formula === "sum") && <label className={styles.field}><span>허용 상한값 (허용 등급을 고르지 않을 때)</span>
      <input type="number" disabled={hasGradeBoundary} value={maximum} onChange={(e) => setMaximum(e.target.value)} /></label>}
    {!readOnly && (grades.length > 0 || scale.formula === "sum" || scale.formula === "product") && <button type="button" onClick={() => onSave(next)}>이 척도의 기준 저장</button>}
  </fieldset>;
}

export function CycleScalePicker({ onDirty, options, disabled, onApply, testId }: {
  onDirty?: (value: boolean) => void; options: ScaleOptions | null; disabled: boolean; onApply: (choice: ScaleChoice) => void; testId?: string;
}) {
  const [choice, setChoice] = useState<ScaleChoice | null>(null);
  return <fieldset className={styles.inlineFields} disabled={disabled}>
    <ScalePicker label="척도 바꾸기(이 회차 모든 행)" options={options} onChoice={next => { setChoice(next); onDirty?.(!!next); }} testId={testId} />
    <button type="button" disabled={!choice || disabled} onClick={() => choice && onApply(choice)}>이 회차 모든 행에 척도 적용</button>
  </fieldset>;
}
