"use client";

import { useEffect, useRef, useState } from "react";
import { Finish } from "./risk-first-time/Finish";
import { finishSteps as runFinishSteps } from "@/lib/risk-v0/first-time/finish";
import { firstTimeDefaults, preferredOwner } from "@/lib/risk-v0/first-time/defaults";
import { commonAssignment } from "@/lib/risk-v0/first-time/review";
import { Review, type FocusRisk } from "./risk-first-time/Review";

import { CONTROL_STAGE_LABELS, type ControlStage, ACTION_STATUS_LABELS, type ActionStatus } from "@/lib/risk-v0/action-status";
import { COURSE_LABEL, TBM_LOG_LABEL, PARTICIPATION_METHODS, SHARING_METHODS, SHARING_TIMINGS, isResultSharingMethod } from "@/lib/risk-v0/legal-records";
import { PARTICIPATION_STAGES } from "@/lib/risk-v0/quality";
import { ASSESSMENT_TYPE_LABEL, ASSESSMENT_TYPES, buildResultCards, cycleLabelPlaceholder, cycleOptionText, DEFAULT_ASSESSMENT_TYPE, defaultCycleLabel, newCycleRequest, placeOf, readingChecks, remainingOf, resultSummary, TARGET_LABEL, usageWarningCount, type AssessmentType } from "@/lib/risk-v0/result-view";
import { isNonRoutineTask, TARGET_KEYS, V0_SHEET_NAMES, type TargetKey } from "@/lib/risk-v0/sheet-binding";
import type { RecordTrace } from "@/lib/risk-v0/trial-records";
import type { ArtifactRow } from "@/lib/risk-v0/ledger-store";
import type { RiskV0Acceptable } from "@/lib/risk-v0/row";
import { rowLabel } from "@/lib/risk-v0/row-label";
import { suggestScale, type ScaleBoundary, type ScaleView } from "@/lib/risk-v0/scale-spec";
import { READ_FAIL_NEXT, readFailReason } from "@/lib/risk-v0/usage-reasons";
import { funnelClock, usageSessionId, type UsagePayload } from "@/lib/risk-v0/usage-client";
import { subscribeToPublicHomeAccount } from "@/lib/public-home-account";
import { ApiError, call, ConnectionError, LEDGER_REQUEST_ERROR, memberSession, reach, type Org } from "@/lib/risk-v0/ledger-client";
import { createBusyLabels } from "@/lib/risk-v0/busy-labels";


import { useMaterialReceipts } from "./risk-finish/useMaterialReceipts";
import { SharingRecord, issueTime, type MaterialReceipt, type SharingInput } from "./risk-finish/SharingForm";
import { RiskTbmJournal, type CardRisk } from "./RiskTbmJournal";
import { RiskAfterDownload } from "./RiskAfterDownload";
import type { IndustryOption } from "@/lib/risk-v0/first-time/industry-search";
import { FIRST_TIME_BUSINESSES } from "@/lib/risk-v0/first-time/choices";
import { clearCarry, ownsCarry, readCarry, updateCarry, type FirstTimeAnswers } from "@/lib/risk-v0/first-time/carry";
import { RiskFirstTimeFlow } from "./RiskFirstTimeFlow";
import { initialSite, RiskSiteBar, type SiteSession } from "./RiskSiteBar";
import { RiskReadingChecks, RiskResultBoard } from "./RiskFindingList";
import { RiskPhotoHazardPanel } from "./RiskPhotoHazardPanel";
import { RiskSampleTrial } from "./RiskSampleTrial";
import { AcceptanceInput, type AcceptanceDraft, CycleCriteriaInput, CycleScalePicker, ControlStageInput, RowRiskEditor, ScalePicker, type RiskSave, type ScaleChoice, type ScaleOptions } from "./RiskScaleInputs";
import { RiskSheetPreview, type PreviewFocus } from "./RiskSheetPreview";
import { FirstTimeMenu, RiskWorkflowMenu, riskWorkflowSteps, type RiskWorkflowStep } from "./RiskWorkflowMenu";

import styles from "./RiskLedgerWorkspace.module.css";
import { WorkerReportInbox } from "./WorkerReportInbox";
import { todayTaskText, type TodayTask } from "@/lib/risk-v0/today-task";

// 위험성평가 원장 수직 조각 화면. 파일은 브라우저가 서명 URL 로 저장소에 바로 올리고, 서버는 파일을 열지 않는다
// (읽기·채우기는 변환 작업자). 열 바인딩 후보는 머리글 사전에서 나오고 사람이 확정한다.

// 원장 칸 이름은 lib(result-view.TARGET_LABEL) 한 곳 — 판독 확인 목록과 같은 이름
const TARGET_OPTIONS: { value: TargetKey; label: string }[] = (["unbound", ...TARGET_KEYS.filter((k) => k !== "unbound")] as TargetKey[]).map((value) => ({ value, label: TARGET_LABEL[value] }));

type Cycle = { created_at?: string; id: string; cycle_label: string; status: string; assessment_type: string; conducted_from?: string | null; conducted_to?: string | null; person_in_charge?: string | null };
type Acceptable = RiskV0Acceptable;
type DecisionItem = { id: string; assessment_id: string | null; meeting_kind: "pre" | "final" | null; meeting_on: string | null; status: string; decision: string; confirmed_by_name: string; basis: string };
type Column = { col: string; header: string; target: TargetKey };
type RowRef = { row: number; reason: string };
type Proposal = {
  sheet: string;
  dims: string;
  printArea: string | null;
  merges: number;
  binding: { headerRows: number[]; dataStartRow: number; dataEndRow: number; columns: Column[]; idColumn: string | null; score: number };
  rows: { aboveHeader: number[]; header: number[]; adopted: number[]; excluded: RowRef[]; unresolved: RowRef[]; outside: RowRef[]; lastRow: number };
  sourceCriteria: { row: number; text: string }[];
  sourceAssessmentType: AssessmentType | null;
  samples: Record<string, unknown[]>;
  warnings: string[];
};
type SheetDecision = { name: string; status: "adopted" | "excluded" | "unknown"; reason?: string };
type Registered = { standard?: boolean; sourceFile: { id: string; file_name: string; sha256: string }; sheetDecisions: SheetDecision[]; proposals: Proposal[]; reusedPreviousBinding: boolean };
/** 시작 카드 — 큰 글씨는 하려던 일, 작은 꼬리표는 지금 상황. 버튼 이름은 꼬리표로 시작한다(수락 시험이 그 이름으로 찾는다) */
const START_CARDS = {
  new: { kicker: "처음 만들어요", title: "우리 업종 위험 바로 보기" },
  upload: { kicker: "쓰던 서식이 있어요", title: "내 엑셀 점검받기" },
} as const;
/** 서식 없이 만든 회차(처음 만들어요)의 척도 안내 — 서식에서 읽을 것이 없으므로 시작 기준과 바꾸는 법을 알린다 */
const SAVE_SKIPPED = "앞의 저장을 마치기 전에 누른 것은 저장하지 못했어요. 한 번 더 눌러 주세요.";
const FIRST_TIME_SCALE_NOTE = "처음 만든 평가표는 「위험성 수준 3단계(상·중·하)」로 시작해요. 회사에서 쓰는 다른 기준(3×3·5×4 등)이 있으면 아래에서 바꿀 수 있어요.";

export type Assessment = { firstTime?: boolean; defaultAssignment?: boolean; manualAssignment?: boolean; id: string; carriedFrom?: string | null; hazardId: string | null; anchorRow: number | null; anchorSheet?: string | null; cells?: Record<string, unknown>; scaleId: string | null; ops?: { who?: string; needsImprovement?: "yes" | "no" | null }; acceptable: Acceptable; fields: Record<string, string>; scale: Record<string, unknown>; recommended?: { riskLevel: string; severity: number } | null };
type ExportDownload = { url: string; fileName: string; expiresInSeconds: number };
type ReadyDownload = { url: string; summary: string; expiresAt: number; expired?: boolean };
type ExportReview = {
  sheet: string;
  changes: { cell: string; before: unknown; after: unknown }[];
  conflicts: { col: string; row: number; reason: string }[];
  counts: { updatedCells: number; idCells: number; newRows: number; missingMarked: number };
  idColumn: string;
};
type Finding = { ruleId: string; level: "required" | "warning"; message: string; basis: { ref: string }[]; target: { kind: "cycle" } | { kind: "row"; assessmentId: string; anchorRow: number | null; hazardId: string | null } | { kind: "action"; actionId: string; assessmentId: string }; field?: string };
type BindingView = { sheet: string; standard?: boolean; columns: Column[]; rowClassification?: {
  outside?: RowRef[]; excluded?: RowRef[]; sourceCriteria?: Proposal["sourceCriteria"]; recordTraces?: RecordTrace[]; recordScanLimited?: boolean;
} };
export type Quality = { policy: "reason" | "block"; summary: { required: number; warning: number }; findings: Finding[]; retention?: { label: string; recorded: boolean }[] };
type ActionItem = { id: string; assessment_id: string; measure: string; control_stage: ControlStage | null; owner: string; due_on: string | null; status: ActionStatus; allowedNext: ActionStatus[]; events: unknown[] };
type ParticipationItem = { id: string; fromWorkerReport?: boolean; anonymous?: boolean; stage: string; method: string; held_at: string; participant_count: number; participant_roles: string; worker_rep_requested?: boolean | null; worker_rep_participated?: boolean | null; walkthrough_exception_reason?: string | null; note?: string };
// An anonymous report cannot show who took part.
const isKnownParticipation = (item: ParticipationItem) => !item.anonymous && item.participant_count > 0;
type TbmCard = Pick<ArtifactRow, "id" | "issued_at" | "edition">;
type SharingItem = { id: string; timing: string; method: string; shared_at: string; audience: string; audience_count: number | null; method_detail?: string; note?: string; for_new_or_changed_workers: boolean; evidence_refs?: unknown[] };

// 회의 결정(FR-06) — 013 ra_decisions.status 네 값. 허용 가능 여부와는 따로 입력한다(결정에서 허용 가능 여부를 추론하지 않는다).
const DECISION_STATUSES = [
  { key: "adopted", label: "채택" },
  { key: "modified", label: "수정 채택" },
  { key: "deferred", label: "다음 회의로 미룸" },
  { key: "rejected", label: "기각" }
] as const;
const MEETING_KINDS = [
  { key: "pre", label: "사전 회의" },
  { key: "final", label: "최종 회의" }
] as const;

const labelOf = (list: readonly { key: string; label: string }[], key: string) => list.find((x) => x.key === key)?.label ?? "기타";
// 저장된 시각(UTC)을 KST 날짜로 보인다 — 날짜만 넣은 값은 KST 0시로 저장된다
function explainPreservedCell(reason: string) {
  if (reason.includes("수식 칸")) return "계산식이 들어 있는 칸이라 그대로 둬요.";
  const merged = /병합 칸\(([^)]+)\)/u.exec(reason);
  if (merged) return `${merged[1]}과 합쳐진 칸이라 그대로 둬요.`;
  const option = /「([^」]+)」/u.exec(reason);
  if (option) return `원래 서식에 ‘${option[1]}’을 표시할 곳이 없어 그대로 둬요.`;
  if (reason.includes("등급")) return "숫자와 등급이 함께 적혀 있어요. 등급을 확인할 수 없어 그대로 둬요.";
  if (reason.includes("값이 비어")) return "한 칸에 합쳐 적는 값 중 비어 있는 값이 있어 그대로 둬요.";
  return "원래 값을 그대로 둬요. 내려받은 파일에서 확인해 주세요.";
}

const kstToday = () => new Date().toLocaleDateString("sv-SE", { timeZone: "Asia/Seoul" });
// 회차 첫 점검의 남은 확인 수(「처음 N곳 → 지금 M곳」의 N) — 이 브라우저에만 남긴다(서버 칸은 결정 필요: 명세 8절 2번). 읽기·쓰기 실패는 무시
// 261128 결과 화면부터 카드 수(반복 묶음은 한 장, result-view.remainingOf)로 센다 — 뜻이 바뀌어 키를 바꿨다(예전 건수와 섞이지 않게)
const BASELINE_KEY = (cycleId: string) => `safeclaw-risk-first-remaining:${cycleId}`;
function readBaseline(cycleId: string): number | null {
  try {
    const value = window.localStorage.getItem(BASELINE_KEY(cycleId));
    return value !== null && /^\d+$/u.test(value) ? Number(value) : null;
  } catch {
    return null;
  }
}
function writeBaseline(cycleId: string, missing: number) {
  try {
    window.localStorage.setItem(BASELINE_KEY(cycleId), String(missing));
  } catch {
    // 저장 못 하면 다음 점검도 첫 점검으로 보인다
  }
}
function clearBaseline(cycleId: string) {
  try {
    window.localStorage.removeItem(BASELINE_KEY(cycleId));
  } catch (error) {
    console.warn("Could not clear the first risk check count", error);
  }
}
const kstDate = (iso: string) => new Date(iso).toLocaleDateString("sv-SE", { timeZone: "Asia/Seoul" });

async function readPhotoAccessToken() {
  try { return (await memberSession())?.access_token ?? null; }
  catch (error) {
    console.warn("Could not read photo analysis session", error);
    return null;
  }
}

// 사용 측정(022) — 정해진 낱말·숫자만 보낸다(파일 이름·셀 값·오류 메시지 없음). 실패해도 화면은 그대로 간다
function sendUsage(scope: { organizationId: string; siteId: string }, event: string, payload: UsagePayload = {}) {
  void call("POST", "usage", { ...scope, event, sessionId: usageSessionId(), ...payload }).catch(() => undefined);
}

// 처음 온 사람에게 보이는 「올릴 수 있는 서식」 — 판독기가 실제로 읽는 표기만 적는다
const FORM_EXAMPLES = [
  "빈도·강도(가능성·중대성)를 곱하는 서식 — 5×4, 3×3 등",
  "상·중·하 3단계로 적는 서식",
  "적정·보완·해당없음 칸에 √ 표시하는 점검표",
  "한 칸에 「2×4=8 높음」·「9 (Ⅲ)」처럼 점수와 등급을 같이 적는 서식",
  "담당자와 기한을 한 칸에 두 줄로 적는 서식"
] as const;

const cellText = (value: unknown) => (value === null || value === undefined ? "" : String(value)).slice(0, 40);

type LedgerContext = { organizations: Org[]; canAnalyzePhotos?: boolean };
type LedgerProps = { industries?: IndustryOption[]; guestEnabled?: boolean; /** 시작 화면에만 보이는 안내 */ promo?: React.ReactNode };

// 화면 맨 아래에 걸린 단추를 눌러도 안내가 화면 밖에 뜨지 않게, 나타날 때 한 번만 보이는 곳까지 내린다
const showInView = (element: HTMLElement | null) => element?.scrollIntoView({ block: "nearest", behavior: "instant" });

export function RiskLedgerWorkspace(props: LedgerProps) {
  const [identity, setIdentity] = useState<string>();
  const [guestOpen, setGuestOpen] = useState(false);
  useEffect(() => subscribeToPublicHomeAccount(user => setIdentity(user?.id ?? "guest")), []);
  // An open guest draft belongs to this tab. Never reuse a member session across accounts.
  return identity === undefined ? <p>로그인을 확인하고 있어요.</p>
    : <LedgerSession key={guestOpen ? "guest" : identity} {...props} guestOpen={guestOpen} setGuestOpen={setGuestOpen} />;
}

type SessionProps = LedgerProps & {
  guestOpen: boolean;
  setGuestOpen: (open: boolean) => void;
};

function LedgerSession(props: SessionProps) {
  const [selected, select] = useState<SiteSession>();
  // Remount all site-local state together, including pending callbacks and child editors.
  return <SiteLedger key={selected?.scope.siteId ?? "initial"} {...props} selected={selected} select={select} />;
}

function SiteLedger({ industries, promo, guestEnabled = false, guestOpen, setGuestOpen, selected, select }: SessionProps & {
  selected?: SiteSession;
  select: (site: SiteSession) => void;
}) {
  const [canAnalyzePhotos, setCanAnalyzePhotos] = useState(selected?.canAnalyzePhotos ?? false);
  const [orgs, setOrgs] = useState<Org[] | null>(selected?.organizations ?? null);
  const [scope, setScope] = useState<{ organizationId: string; siteId: string } | null>(selected?.scope ?? null);
  const [flowState, setFlowState] = useState<"working" | "saved" | "picking">("picking");
  const [cycles, setCycles] = useState<Cycle[]>([]);
  const [cycleId, setCycleId] = useState("");
  const currentCycle = useRef("");
  const [newLabel, setNewLabel] = useState("");
  const [newType, setNewType] = useState<AssessmentType>(DEFAULT_ASSESSMENT_TYPE);
  const [busy, setBusy] = useState("");
  const [message, setMessage] = useState<{ tone: "ok" | "error"; text: string; atSave?: boolean } | null>(null);
  // 서식을 못 읽었을 때 다음 할 일 — 올리기 칸 바로 아래에 둔다
  const [uploadNext, setUploadNext] = useState("");
  const [setupNotice, setSetupNotice] = useState(selected?.notice ?? "");
  const [separateCompany, setSeparateCompany] = useState(false);
  const [needsLogin, setNeedsLogin] = useState(false);
  const [registered, setRegistered] = useState<Registered | null>(null);
  const [decisions, setDecisions] = useState<SheetDecision[]>([]);
  const [proposal, setProposal] = useState<Proposal | null>(null);
  const [headerRowsText, setHeaderRowsText] = useState("");
  const [excludedText, setExcludedText] = useState("");
  const [reviewType, setReviewType] = useState<AssessmentType | null>(null);
  const [reviewScale, setReviewScale] = useState<ScaleChoice | null>(null);
  const [dataStart, setDataStart] = useState(0);
  const [dataEnd, setDataEnd] = useState(0);
  const [columns, setColumns] = useState<Column[]>([]);
  const [scaleOptions, setScaleOptions] = useState<ScaleOptions | null>(null);
  const [cycleScales, setCycleScales] = useState<ScaleView[]>([]);
  const [saveResult, setSaveResult] = useState<string>("");
  /** 표가 둘 이상 있어 보일 때 저장 전에 묻는 말. 물은 파일·시트·범위와 지금 것이 같을 때만 보인다 */
  const [askTables, setAskTables] = useState<{ text: string; about: string } | null>(null);
  const [assessments, setAssessments] = useState<Assessment[]>([]);
  /** 원본 행이 없는 행(처음 만들어요·직접 추가)의 이름에 쓰는 표 순서 */
  const orderOf = (id: string) => {
    const i = assessments.findIndex((a) => a.id === id);
    return i < 0 ? null : i + 1;
  };
  const [confirmName, setConfirmName] = useState(selected?.memberName ?? "");
  const [completedOn, setCompletedOn] = useState(kstToday);
  const memberName = useRef(selected?.memberName ?? "");
  const [exportReview, setExportReview] = useState<ExportReview | null>(null);
  const [previewError, setPreviewError] = useState("");
  const [previewAttempt, setPreviewAttempt] = useState(0);
  const [download, setDownload] = useState<ReadyDownload | null>(null);
  const [meetingDownload, setMeetingDownload] = useState<ReadyDownload | null>(null);
  const [tbmDate, setTbmDate] = useState(kstToday);
  const [educationDate, setEducationDate] = useState(kstToday);
  const [format, setFormat] = useState<"source" | "standard">("source");
  const [showReason, setShowReason] = useState(false);
  const [userId, setUserId] = useState(selected?.userId ?? "");
  const { receipts, items: issuedMaterials, remember } = useMaterialReceipts(userId, scope?.organizationId, scope?.siteId, cycleId);
  const recordRequest = useRef(false);
  // 값이 유지되므로 마지막 단계처럼 같은 입력을 다시 내지 않게(이중 클릭)
  const joinRequest = useRef<{ key: string; id: string } | null>(null);
  const lastParticipation = useRef({ key: "" });
  const [lastExcel, setLastExcel] = useState("");
  const [recordMaterials, setRecordMaterials] = useState<(MaterialReceipt & { kind: "broadcast" | "education" })[]>([]);
  const participantPanel = useRef<HTMLDetailsElement>(null);
  const sharingPanel = useRef<HTMLDetailsElement>(null);
  const educationPanel = useRef<HTMLDetailsElement>(null);
  const [eduCourse, setEduCourse] = useState<"regular" | "hire" | "change">("regular");
  const [quality, setQuality] = useState<Quality | null>(null);
  // 확정했지만 점검 결과를 아직 다시 읽지 못했다 — 확정 전 결과로 「남긴 것」을 말하지 않는다
  const [qualityStale, setQualityStale] = useState(false);
  const [overrideReason, setOverrideReason] = useState("");
  const [actions, setActions] = useState<ActionItem[]>([]);
  const [materialStart, setMaterialStart] = useState({ tbmDate, educationDate, eduCourse });
  const [dirtyForms, setDirtyForms] = useState<string[]>([]);
  const [showFinishBlock, setShowFinishBlock] = useState(false);
  const markForm = (form: string) => (dirty: boolean) => setDirtyForms(names =>
    names.includes(form) === dirty ? names : dirty ? [...names, form] : names.filter(name => name !== form));
  const [actionDraft, setActionDraft] = useState({ assessmentId: "", measure: "", controlStage: "", owner: "", dueOn: "" });
  const [eventDraft, setEventDraft] = useState({ evidence: "", checkedBy: "", checkedOn: "" });
  const [participation, setParticipation] = useState<ParticipationItem[]>([]);
  const [tbmCards, setTbmCards] = useState<TbmCard[]>([]);
  const [sharing, setSharing] = useState<SharingItem[]>([]);
  const [pendingDelete, setPendingDelete] = useState("");
  const emptyParticipation = { stage: PARTICIPATION_STAGES[0].key as string, method: PARTICIPATION_METHODS[0].key as string, heldAt: kstToday(), participantCount: "", participantRoles: "", workerRepParticipated: "", note: "", workerRepRequested: "", methodDetail: "", consultation: "", walkthroughExceptionReason: "" };
  const [partDraft, setPartDraft] = useState(emptyParticipation);

  // 확정 전 기록 칸 — 실시 시기·담당자(시행규칙 제37조의4제1항제1호). 저장은 PATCH cycles(빈 칸 = 지움이라 회차 값을 먼저 채워 둔다)
  const [dirtyRows, setDirtyRows] = useState<string[]>([]);
  const [bulkDirty, setBulkDirty] = useState<false | "typing" | "failed">(false);
  const [confirmationStart, setConfirmationStart] = useState({ confirmName, completedOn });
  const confirmationDirty = confirmName !== confirmationStart.confirmName || completedOn !== confirmationStart.completedOn;
  const [joinStart, setJoinStart] = useState(partDraft);
  /** 사용자가 참여한 날을 골랐다. 고르기 전에만 평가한 날을 따라간다 */
  const [heldPicked, setHeldPicked] = useState(false);
  // 참석 인원 0명은 비운 것과 같다. 저장할 기록이 없어 확정한 뒤에도 잠금이 남는다
  const joinDirty = Object.entries(partDraft).some(([key, value]) => key === "participantCount"
    ? (Number(joinStart.participantCount) || 0) !== (Number(value) || 0) : joinStart[key as keyof typeof partDraft] !== value);
  const [reasonDirty, setReasonDirty] = useState(false);
  const [recordDraft, setRecordDraft] = useState({ conductedFrom: "", conductedTo: "", personInCharge: "" });
  const [recordStart, showRecordStart] = useState(recordDraft);
  // 응답을 기다린 뒤에도 지금의 저장된 값과 견주려고 함께 둔다
  const recordBase = useRef(recordStart);
  const setRecordStart = (record: typeof recordStart) => {
    recordBase.current = record;
    showRecordStart(record);
  };
  // 저장 전 허용 가능 여부 입력(행 id 별) — 휴대폰 카드와 표가 같은 값을 보게 화면이 들고 있는다
  const [acceptanceDrafts, setAcceptanceDrafts] = useState<Record<string, AcceptanceDraft | undefined>>({});
  const recordDirty = recordDraft.personInCharge !== recordStart.personInCharge ||
    recordDraft.conductedFrom !== recordStart.conductedFrom || recordDraft.conductedTo !== recordStart.conductedTo;
  const [decisionList, setDecisionList] = useState<DecisionItem[]>([]);
  const emptyDecision = { meetingKind: "final", meetingOn: "", assessmentId: "", status: "adopted", decision: "", confirmedByName: "", basis: "" };
  const [decisionDraft, setDecisionDraft] = useState(emptyDecision);
  // 원장에 저장된 바인딩(시트·열) — 점검 항목의 「시트!칸」 위치와 서식 미리보기에 쓴다
  const [bindings, setBindings] = useState<BindingView[]>([]);
  const [focus, setFocus] = useState<PreviewFocus | null>(null);
  // 결과 머리 줄 — 이 회차 첫 점검의 남은 확인 수(재점검이면 「처음 N곳 → 지금 M곳」)
  useEffect(() => {
    const viewport = window.visualViewport;
    function revealInput() {
      const input = document.activeElement;
      if (input instanceof HTMLElement && input.matches("input, textarea") && input.closest("." + styles.onePath)) {
        input.scrollIntoView({ block: "center" });
      }
    }
    viewport?.addEventListener("resize", revealInput);
    return () => viewport?.removeEventListener("resize", revealInput);
  }, []);
  const [baseline, setBaseline] = useState<number | null>(null);
  const rowCount = useRef(0);
  const [focusRisk, setFocusRisk] = useState<FocusRisk | null>(null);
  const [createdSummary, setCreatedSummary] = useState("");
  const [quickJoined, setQuickJoined] = useState(false);
  const [assignmentDefaults, setAssignmentDefaults] = useState({ owner: "", due: "" });
  const [firstTimeCycle, setFirstTimeCycle] = useState(false);
  const [activeStep, setActiveStep] = useState<RiskWorkflowStep>("start");
  const [uploadProgress, setUploadProgress] = useState<string[]>([]);
  const cycleSelect = useRef<HTMLSelectElement>(null);
  const uploadInput = useRef<HTMLInputElement>(null);
  const loginCta = useRef<HTMLAnchorElement>(null);
  const stepHeading = useRef<HTMLHeadingElement>(null);
  const sampleDisclosure = useRef<HTMLDetailsElement>(null);
  const [entry, setEntryChoice] = useState<"upload" | "new" | { resume: FirstTimeAnswers; requestId: string; pendingSite: boolean; attempted: boolean; owned: boolean } | null>(null);
  const startedWithCarry = entry !== null && typeof entry === "object";
  const resume = startedWithCarry ? entry.resume : undefined;
  const entryChoice = startedWithCarry ? "new" : entry;
  const jumpRow = useRef<string | null>(null);
  const [draftVersion, setDraftVersion] = useState(0);
  /** 고치기 화면에서 그 줄 편집기를 열고 그리로 간다(휴대폰 카드·결과 카드 공용) */
  function openRowEditor(id: string) {
    const row = document.getElementById(`risk-edit-${id}`);
    const editor = row?.querySelector("details");
    if (editor) editor.open = true;
    row?.scrollIntoView({ block: "start", behavior: "smooth" });
    row?.focus({ preventScroll: true });
  }
  useEffect(() => {
    if (activeStep === "fix" && jumpRow.current) {
      const row = document.getElementById(`risk-edit-${jumpRow.current}`);
      const editor = row?.querySelector("details");
      if (editor) editor.open = true;
      row?.focus();
      jumpRow.current = null;
      return;
    }
    if (activeStep !== "start") stepHeading.current?.focus();
  }, [activeStep]);
  const [tasks, setTasks] = useState<TodayTask[]>();
  const [arrival, setArrival] = useState<TodayTask["kind"]>();
  // 할 일 단추로 왔으면 그 일을 하는 칸을 펼쳐 보인다
  useEffect(() => {
    if (!arrival) return;
    setArrival(undefined);
    const target = document.querySelector<HTMLElement>(`[data-today="${arrival}"]`);
    if (!target) return;
    for (let el: HTMLElement | null = target; el; el = el.parentElement) if (el instanceof HTMLDetailsElement) el.open = true;
    const focus = target.querySelector<HTMLElement>("summary, h2");
    focus?.focus({ preventScroll: true });
    target.scrollIntoView({ block: "start" });
  }, [arrival]);

  function openOwnUpload() {
    if (cycle?.status === "confirmed") resetCycle("");
    if (sampleDisclosure.current) sampleDisclosure.current.open = false;
    setEntryChoice("upload");
    setActiveStep("start");
    requestAnimationFrame(() => uploadInput.current?.focus());
  }

  const cycle = cycles.find((c) => c.id === cycleId) ?? null;
  // 윗줄의 맡을 사람과 기한은 저장된 줄에서 바로 센다. 따로 기억하면 저장한 뒤와 다시 열었을 때가 어긋난다
  const common = commonAssignment(assessments);
  const assignmentSummary = { owner: common.owner || assignmentDefaults.owner, due: common.due || assignmentDefaults.due };
  const confirmed = cycle?.status === "confirmed";
  // 자료를 받으면 그 기록 양식을 연다. 처음 만들어요에서는 바깥 묶음도 접혀 있어 함께 연다
  const finishShown = Boolean(cycle && quality);
  useEffect(() => { if (receipts.broadcast?.id) openPanel(sharingPanel.current); }, [receipts.broadcast?.id, cycleId, firstTimeCycle, finishShown]);
  useEffect(() => { if (receipts.education?.id) openPanel(educationPanel.current); }, [receipts.education?.id, cycleId, firstTimeCycle, finishShown]);
  // 고치고 저장하지 않은 평가 행(허용 조건 포함). 두 화면에 같은 행이 있어 행 번호로 센다
  const unsavedRows = new Set([...dirtyRows, ...dirtyForms.filter(name => /^(?:table-)?condition:/u.test(name)).map(name => name.slice(name.indexOf(":") + 1))]).size;
  /** 올린 서식에서 온 행이 하나라도 있나 — 없으면 처음 만들어요·직접 만든 회차 */
  const fromForm = assessments.some((a) => a.anchorRow !== null);
  useEffect(() => {
    setExportReview(null);
    setPreviewError("");
    if (activeStep !== "finish" || !scope || !cycleId || !bindings.length) return;
    let current = true;
    void call<ExportReview>("GET", "export-preview", undefined, { ...scope, cycleId }).then((result) => {
      if (current) setExportReview(result);
    }).catch((error: unknown) => {
      if (current) setPreviewError(error instanceof Error ? error.message : "변경 칸을 확인하지 못했습니다.");
    });
    return () => { current = false; };
  }, [activeStep, scope, cycleId, bindings, assessments, previewAttempt]);

  function openSourceCell(target: PreviewFocus) {
    setFocus(target);
  }

  const suggestion = proposal ? suggestScale(proposal.binding.columns.map((column) => ({ ...column, samples: proposal.samples[column.col] ?? [] }))) : null;
  // 퍼널 — 첫 화면 진입부터 첫 결과물(같은 서식 내려받기)까지 시간·클릭 수, 단계 진입/이탈
  const clock = useRef(funnelClock());
  const step = { start: busy === "upload" ? "upload" : "start", review: "binding", results: "quality", fix: "ledger", finish: "export" }[activeStep];
  const lastStep = useRef<string | null>(null);
  useEffect(() => {
    if (!scope) return;
    if (lastStep.current === null) sendUsage(scope, "landing_view");
    if (lastStep.current && lastStep.current !== step) sendUsage(scope, "step_leave", { step: lastStep.current });
    if (lastStep.current !== step) sendUsage(scope, "step_enter", { step });
    lastStep.current = step;
  }, [scope, step]);

  const saving = useRef<string | null>(null);
  const skipped = useRef(false);
  // 겹쳐 도는 작업이 모두 끝나야 진행 표시를 푼다 — 먼저 끝난 읽기가 저장 중인 단추를 다시 켜지 않게
  const [busyLabels] = useState(() => createBusyLabels(setBusy));
  // same: 같은 것을 두 번 누른 것인지 가르는 값 — 두 번 누름은 한 번만 저장하고 따로 알리지 않는다
  async function run<T>(label: string, task: () => Promise<T>, same?: unknown): Promise<T | undefined> {
    const write = ["add-risk", "setup", "record", "acceptable", "risk", "criteria", "cycle-scale", "decision", "action", "action-event", "create", "upload", "save", "confirm"].includes(label);
    const key = JSON.stringify([label, same]);
    if (write && saving.current !== null) {
      if (saving.current !== key) skipped.current = true;
      return;
    }
    if (write) saving.current = key;
    const done = busyLabels.begin(label);
    setMessage(null);
    try {
      return await task();
    } catch (error) {
      const text = error instanceof Error && error.message ? error.message : LEDGER_REQUEST_ERROR;
      const unavailable = activeStep === "finish" && error instanceof ApiError;
      setMessage({ tone: "error", atSave: label === "save", text: unavailable && error.code === "NOT_CONFIRMED" ? "평가를 확정하면 받을 수 있어요."
        : unavailable && error.code === "NO_ROWS" ? "자료에 넣을 위험요인이 없어요. 평가표를 먼저 확인해 주세요." : text });
      return undefined;
    } finally {
      if (write) {
        saving.current = null;
        if (skipped.current) setMessage(shown => ({ ...shown, tone: "error", text: [shown?.text, SAVE_SKIPPED].filter(Boolean).join(" ") }));
        skipped.current = false;
      }
      done();
    }
  }

  function openContext({ organizations, canAnalyzePhotos }: LedgerContext, memberId = userId) {
    setCanAnalyzePhotos(canAnalyzePhotos === true);
    setOrgs(organizations);
    const opened = initialSite(memberId, organizations);
    setScope(opened);
    return opened;
  }

  function loadContext() {
    if (selected) return;
    void run("context", async () => {
      // 로그인 전이면 견본 체험을 보인다(아래 needsLogin)
      const session = await memberSession();
      if (!session) {
        setNeedsLogin(true);
        return;
      }
      setUserId(session.user.id);
      const metadata = session.user.user_metadata;
      memberName.current = [metadata?.full_name, metadata?.name, metadata?.display_name].find((value: unknown): value is string => typeof value === "string" && Boolean(value.trim())) ?? "";
      setConfirmName(memberName.current);
      setConfirmationStart({ confirmName: memberName.current, completedOn: kstToday() });
      const data = await call<LedgerContext>("GET", "context");
      openContext(data, session.user.id);
    });
  }

  useEffect(loadContext, []);

  useEffect(() => {
    if (!needsLogin) return;
    function clearGuestCarry() {
      try { clearCarry(sessionStorage); } catch (error) { console.warn("Could not clear first-time carry on guest entry", error); }
    }
    clearGuestCarry();
    const onPageShow = (event: PageTransitionEvent) => {
      if (event.persisted) clearGuestCarry();
    };
    window.addEventListener("pageshow", onPageShow);
    return () => window.removeEventListener("pageshow", onPageShow);
  }, [needsLogin]);

  function discardCarry() {
    try { clearCarry(sessionStorage); }
    catch (error) { console.warn("Could not clear first-time carry", error); }
    setEntryChoice(null);
  }
  /** 이 계정이 저장하겠다고 눌렀다. 다른 계정으로 다시 열면 지워진다 */
  function claimCarry() {
    if (!startedWithCarry) return;
    try { updateCarry({ owner: userId, confirmSite: false }); }
    catch (error) { console.warn("Could not mark first-time carry", error); }
    setEntryChoice({ ...entry, pendingSite: false, owned: true });
  }
  const checkedCarry = useRef(Boolean(selected));
  useEffect(() => {
    if (!orgs || checkedCarry.current) return;
    checkedCarry.current = true;
    try {
      const options = industries ?? FIRST_TIME_BUSINESSES;
      const siteCount = orgs.flatMap(org => org.sites).length;
      let requestId = "", pendingSite = siteCount > 1, attempted = false;
      const owned = ownsCarry(sessionStorage, userId);
      const resume = readCarry(sessionStorage, Date.now(), id => options.some(option => option.id === id),
        (id, confirm, tried) => { requestId = id; pendingSite ||= confirm; attempted = tried; },
        () => setSetupNotice("사이트가 새로 바뀌어 고른 내용을 이어 쓰지 못했어요. 다시 골라 주세요."));
      // 같은 탭에서 다른 사람이 로그인했을 수 있다. 사업장이 하나여도 누르기 전에는 저장하지 않는다
      if (resume) setEntryChoice({ resume, requestId, pendingSite: pendingSite || (siteCount === 1 && !owned), attempted, owned });
    } catch (error) {
      console.warn("Could not read first-time carry from session storage", error);
    }
  }, [orgs, scope, industries, userId]);

  useEffect(() => {
    if (!scope) return;
    setTasks(undefined);
    void run("cycles", async () => {
      const listed = await call<{ cycles: Cycle[]; todayTasks?: TodayTask[] }>("GET", "cycles", undefined, { ...scope, today: "1" });
      setCycles(listed.cycles);
      setTasks(listed.todayTasks);
    });
  }, [scope]);

  // 일을 하고 돌아오면 할 일을 다시 읽는다. 처음에 받은 적이 없으면 묻지 않는다
  const leftStart = useRef(false);
  const [taskVersion, setTaskVersion] = useState(0);
  const knowsTasks = tasks !== undefined;
  useEffect(() => {
    if (activeStep !== "start") { leftStart.current = true; return; }
    if (!leftStart.current || !knowsTasks || !scope) return;
    leftStart.current = false;
    let active = true;
    setTasks([]);
    call<{ todayTasks?: TodayTask[] }>("GET", "cycles", undefined, { ...scope, today: "1" })
      .then(listed => { if (active) setTasks(listed.todayTasks ?? []); })
      .catch((error: Error) => console.warn("Today tasks unavailable", error.name));
    return () => { active = false; };
  }, [activeStep, knowsTasks, scope, taskVersion]);

  async function openTask(task: TodayTask) {
    if (!await chooseCycle(task.cycleId) || task.kind === "open_cycle") return;
    setActiveStep(task.kind === "overdue_actions" ? "fix" : "finish");
    setArrival(task.kind);
  }

  async function refreshAssessments(id = cycleId) {
    if (!scope || !id) return;
    const [data, options] = await Promise.all([
      call<{ cycle: Cycle; assessments: Assessment[]; scales: ScaleView[]; bindings?: BindingView[] }>("GET", "assessments", undefined, { ...scope, cycleId: id }),
      call<ScaleOptions>("GET", "scales", undefined, { ...scope, cycleId: id })
    ]);
    if (id !== currentCycle.current || data.cycle.id !== id) return;
    setDownload(null);
    setAssessments([...data.assessments].sort((a, b) => (a.anchorRow ?? 1e9) - (b.anchorRow ?? 1e9)));
    setBindings((data.bindings ?? []).map((b) => ({ ...b, columns: Array.isArray(b.columns) ? b.columns : [] })));
    rowCount.current = data.assessments.length;
    setCycleScales(data.scales);
    setScaleOptions(options);
    setCycles(all => all.some(item => item.id === data.cycle.id)
      ? all.map(item => item.id === data.cycle.id ? { ...item, ...data.cycle } : item) : [...all, data.cycle]);
    if (!firstTimeCycle || cycleId !== id) {
      const record = { conductedFrom: data.cycle.conducted_from ?? "", conductedTo: data.cycle.conducted_to ?? "", personInCharge: data.cycle.person_in_charge ?? "" };
      // 저장된 값이 그대로면 적던 칸을 남기고, 다른 창에서 바뀌었거나 확정됐으면 새 값을 보여 준다
      const base = recordBase.current;
      setRecordDraft(now => data.cycle.status === "confirmed" ? record : {
        conductedFrom: record.conductedFrom === base.conductedFrom ? now.conductedFrom : record.conductedFrom,
        conductedTo: record.conductedTo === base.conductedTo ? now.conductedTo : record.conductedTo,
        personInCharge: record.personInCharge === base.personInCharge ? now.personInCharge : record.personInCharge
      });
      setRecordStart(record);
    }
    return data;
  }

  async function persistRecord() {
    if (!scope || !cycleId) return;
    const patch = Object.fromEntries(Object.entries(recordDraft).filter(([key, value]) => recordStart[key as keyof typeof recordStart] !== value));
    if (!Object.keys(patch).length) return false;
    const data = await call<{ cycle: Cycle }>("PATCH", `cycles/${cycleId}`, { ...scope, ...patch });
    setCycles((all) => all.map((item) => item.id === data.cycle.id ? { ...item, ...data.cycle } : item));
    const saved = { conductedFrom: data.cycle.conducted_from ?? "", conductedTo: data.cycle.conducted_to ?? "", personInCharge: data.cycle.person_in_charge ?? "" };
    // 응답을 기다리는 동안 더 적은 칸은 남긴다
    setRecordDraft(now => Object.fromEntries(Object.entries(now).map(([name, value]) => {
      const field = name as keyof typeof saved;
      return [field, value === recordDraft[field] ? saved[field] : value];
    })) as typeof saved);
    setRecordStart(saved);
    setDownload(null);
    return true;
  }

  async function saveRecord() {
    await run("record", async () => {
      const changed = await persistRecord();
      setMessage({ tone: "ok", text: firstTimeCycle ? changed ? "평가한 날과 사람을 저장했어요." : "평가 기록에 바뀐 값이 없어요." : "실시 시기·담당자를 저장했습니다." });
      await refreshLifecycle();
    }, recordDraft);
  }

  // 허용 가능 여부는 사람이 행마다 정한다(척도 값·회의 결정에서 추론하지 않는다 — FR-06)
  async function setAcceptable(row: Assessment, acceptable: Acceptable, condition: string) {
    if (!scope) return;
    await run("acceptable", async () => {
      const { assessment } = await call<{ assessment: Assessment }>("PATCH", `assessments/${row.id}`, { ...scope, acceptable, fields: { acceptanceCondition: condition } });
      setDownload(null);
      setAssessments((all) => all.map((a) => (a.id === row.id ? { ...a, ...assessment } : a)));
      setAcceptanceDrafts(all => ({ ...all, [row.id]: undefined }));
      await refreshLifecycle();
    }, [row.id, acceptable, condition]);
  }

  // 행별 위험성 입력 — 한 행을 PATCH 한 번(척도 원값·담당자·예정일)으로 저장하고 품질 점검만 다시 읽는다
  async function saveRisk(row: Assessment, save: RiskSave) {
    if (!scope) return;
    return run("risk", async () => {
      const { fields, scale, ...rest } = save;
      const data = await call<{ assessment: Assessment }>("PATCH", `assessments/${row.id}`, { ...scope, ...rest,
        ...(Object.keys(fields).length && { fields }), ...(Object.keys(scale).length && { scale }) });
      setDownload(null);
      setAssessments(all => all.map(a => a.id === row.id ? { ...a, ...data.assessment } : a));
      try {
        acceptQuality(cycleId, await call<Quality>("GET", "quality", undefined, { ...scope, cycleId }));
      } catch (error) {
        if (!firstTimeCycle) throw error;
        console.warn("Risk saved but quality could not be refreshed", error);
        setMessage({ tone: "error", text: "위험은 저장했어요. 남은 것 자세히 보기에서 다시 불러와 주세요." });
        return true;
      }
      setMessage({ tone: "ok", text: firstTimeCycle ? "위험을 저장했어요." : `${rowLabel(row.anchorRow, orderOf(row.id))} 위험성을 저장했습니다.` });
      return true;
    }, [row.id, save]);
  }

  async function saveCriteria(scale: ScaleView, boundary: ScaleBoundary) {
    if (!scope || !cycleId || !scale.id) return;
    await run("criteria", async () => {
      await call("PATCH", `scales/${scale.id}`, { ...scope, cycleId, boundary });
      await refreshAssessments();
      await refreshLifecycle();
      setMessage({ tone: "ok", text: "회차 판단 기준을 저장했습니다." });
    }, [scale.id, boundary]);
  }

  async function applyCycleScale(cycleChoice: ScaleChoice) {
    if (!scope || !cycleId || !cycleChoice) return;
    await run("cycle-scale", async () => {
      const data = await call<{ scale: ScaleView; updated: number }>("POST", "cycle-scale", { ...scope, cycleId, choice: cycleChoice });
      markForm("scale")(false);
      markForm("review-scale")(false);
      setMessage({ tone: "ok", text: `척도 「${data.scale.name}」를 ${data.updated}행에 걸었습니다.` });
      await refreshAssessments();
      // 척도가 바뀌면 앞 척도의 관리기준 칸이 사라진다. 칸이 사라진 뒤에 적다 만 표시를 지운다
      setDirtyForms(names => names.filter(name => !name.startsWith("review:") && !cycleScales.some(scale => scale.id === name && scale.id !== data.scale.id)));
      await refreshLifecycle();
    });
  }

  async function addDecision() {
    if (!scope || !cycleId) return;
    await run("decision", async () => {
      await call("POST", "decisions", { ...scope, cycleId, ...decisionDraft, assessmentId: decisionDraft.assessmentId || null });
      setDownload(null);
      setDecisionDraft(emptyDecision);
      setMessage({ tone: "ok", text: "회의 결정을 기록했습니다." });
      await refreshLifecycle();
    });
  }

  function resetResult() {
    setDirtyRows([]);
    setBulkDirty(false);
    setReasonDirty(false);
    lastParticipation.current = { key: "" };
    joinRequest.current = null;
    setQuality(null);
    setQualityStale(false);
    setDownload(null);
    setLastExcel("");
    setRecordMaterials([]);
    setExportReview(null);
    setMeetingDownload(null);
    setBaseline(null);
    setFocus(null);
    jumpRow.current = null;
    setOverrideReason("");
    setConfirmName(memberName.current);
    setCompletedOn(kstToday());
    setTbmDate(kstToday());
    setEducationDate(kstToday());
    setShowReason(false);
    setFormat("source");
    setEduCourse("regular");
    setMaterialStart({ tbmDate: kstToday(), educationDate: kstToday(), eduCourse: "regular" });
    setActionDraft({ assessmentId: "", measure: "", controlStage: "", owner: "", dueOn: "" });
    setEventDraft({ evidence: "", checkedBy: "", checkedOn: "" });
    setDecisionDraft(emptyDecision);
    setDirtyForms([]);
    setPartDraft(emptyParticipation);
    setJoinStart(emptyParticipation);
    setHeldPicked(false);
    setConfirmationStart({ confirmName: memberName.current, completedOn: kstToday() });
    setAcceptanceDrafts({});
    setDraftVersion((version) => version + 1);
  }

  function resetCycle(id: string, keepUpload = false) {
    setFocusRisk(null);
    setCreatedSummary("");
    setQuickJoined(false);
    setFirstTimeCycle(false);
    resetResult();
    setMessage(null);
    currentCycle.current = id;
    setAskTables(null);
    setCycleId(id);
    setRegistered(null);
    setProposal(null);
    setDecisions([]);
    setSaveResult("");
    setUploadNext("");
    if (!keepUpload) {
      setUploadProgress([]);
      if (uploadInput.current) uploadInput.current.value = "";
    }
    setAssessments([]);
    setBindings([]);
    setActions([]);
    setDecisionList([]);
    setParticipation([]);
    setSharing([]);
    setPendingDelete("");
    setTbmCards([]);
    setCycleScales([]);
    setScaleOptions(null);
    setRecordDraft({ conductedFrom: "", conductedTo: "", personInCharge: "" });
    setRecordStart({ conductedFrom: "", conductedTo: "", personInCharge: "" });
    rowCount.current = 0;
    setActiveStep("start");
  }

  async function addRisk(hazard: string, controlMeasure?: string, process?: string) {
    if (!scope || !cycle || confirmed || busy) return false;
    const saved = await run("add-risk", async () => {
      const fields = { hazard, ...(process ? { process } : { identificationMethod: "사진 분석 후보" }) };
      let assignment: { controlMeasure: string; owner: string; due: string } | undefined;
      if (firstTimeCycle && controlMeasure) {
        assignment = { controlMeasure, ...assignmentSummary };
      }
      const { assessment } = await call<{ assessment: Assessment }>("POST", "assessments", {
        ...scope, cycleId, fields: { ...fields, ...assignment }, ...(assignment ? { defaultAssignment: true } : {})
      });
      setAssessments(all => [...all, assessment]);
      setCreatedSummary("");
      rowCount.current += 1;
      setDownload(null);
      if (!process) sendUsage(scope, "photo_suggest_add", { cycleId, rowCount: 1 });
      return true;
    }, [hazard, process]);
    if (saved) await run("refresh", () => refreshLifecycle());
    return saved === true;
  }

  async function chooseCycle(id: string) {
    resetCycle(id);
    if (!id) return false;
    return run("assessments", async () => {
      try {
        await loadCycleRows(id, true);
        return true;
      } catch (error) {
        resetCycle("");
        throw error;
      }
    });
  }

  async function loadCycleRows(id: string, openReview: boolean) {
    const data = await refreshAssessments(id);
    if (!data?.assessments.length) return false;
    const first = !data.bindings?.length && data.assessments.some(row => row.firstTime);
    if ((first || !openReview) && scope) {
      const created = Date.parse(data.cycle.created_at ?? "");
      const defaults = firstTimeDefaults(preferredOwner(scope.siteId, memberName.current), Number.isFinite(created) ? created : Date.now());
      setAssignmentDefaults({ owner: defaults.owner, due: defaults.due });
    }
    if ((first || !openReview) && scope && data.cycle.status !== "confirmed") {
      const personInCharge = data.cycle.person_in_charge ?? "";
      const participation = { ...emptyParticipation, heldAt: data.cycle.conducted_from || kstToday(), method: "site_walkthrough" };
      setPartDraft(participation);
      setJoinStart(participation);
      setConfirmName(memberName.current || personInCharge);
      setConfirmationStart({ confirmName: memberName.current || personInCharge, completedOn: kstToday() });
    }
    if (openReview && !first) setActiveStep("review");
    const result = await refreshLifecycle(id);
    if (!openReview || (first && result)) {
      // 이 화면에는 새 회차 칸이 없다. 다른 회차에서 적다 만 이름이 남으면 사업장을 바꿀 수 없다
      setNewLabel("");
      setNewType(DEFAULT_ASSESSMENT_TYPE);
    }
    if (openReview && first && result) {
      setFirstTimeCycle(true);
      const incomplete = result.findings.some(f => f.level === "required" && f.target.kind !== "cycle");
      const carried = data.assessments.some(row => row.firstTime && row.carriedFrom);
      setActiveStep(data.cycle.status === "confirmed" || (!carried && !incomplete) ? "finish" : "fix");
    }
    if (scope) sendUsage(scope, "revisit", { rowCount: data.assessments.length });
    return true;
  }

  // 점검 결과 받기 — 원장에 행이 생긴 뒤 처음 받은 남은 확인 수를 그 회차의 N 으로 남기고, 그 뒤에는 「처음 N곳 → 지금 M곳」으로 보인다
  function acceptQuality(id: string, qual: Quality) {
    setQualityStale(false);
    setQuality({ policy: qual.policy, summary: qual.summary, findings: qual.findings, retention: qual.retention });
    if (!id || rowCount.current === 0) return;
    const first = readBaseline(id);
    if (first === null) {
      writeBaseline(id, remainingOf(qual.findings));
      setBaseline(null);
    } else setBaseline(first);
  }

  // 품질 점검(규칙 기반, AI 없음)·조치·참여·공유 기록을 한 번에 다시 읽는다
  async function refreshLifecycle(id = cycleId) {
    if (!scope || !id) return;
    const q = { ...scope, cycleId: id };
    const [qual, act, rec, dec] = await Promise.all([
      call<Quality>("GET", "quality", undefined, q),
      call<{ actions: ActionItem[] }>("GET", "actions", undefined, q),
      call<{ participation: ParticipationItem[]; sharing: SharingItem[]; tbmCards: TbmCard[]; materials?: typeof recordMaterials }>("GET", "records", undefined, q),
      call<{ decisions: DecisionItem[] }>("GET", "decisions", undefined, q)
    ]);
    if (id !== currentCycle.current) return;
    acceptQuality(id, qual);
    setActions(act.actions);
    setDecisionList(dec.decisions);
    setParticipation(rec.participation);
    setQuickJoined(false);
    setSharing(rec.sharing);
    setTbmCards(rec.tbmCards);
    setRecordMaterials(rec.materials ?? []);
    return qual;
  }

  async function addAction() {
    if (!scope || !cycleId) return;
    const sent = actionDraft;
    await run("action", async () => {
      await call("POST", "actions", { ...scope, ...sent });
      setActionDraft(now => now === sent ? { assessmentId: "", measure: "", controlStage: "", owner: "", dueOn: "" } : now);
      await refreshLifecycle();
    });
  }

  async function moveAction(item: ActionItem, toStatus: ActionStatus) {
    if (!scope) return;
    const sent = eventDraft;
    // 확인자와 확인일은 효과를 확인할 때만 저장된다. 저장된 칸만 비운다
    const verified = toStatus === "effect_verified";
    await run("action-event", async () => {
      const evidenceRefs = eventDraft.evidence.split(",").map((s) => s.trim()).filter(Boolean);
      await call("POST", "action-events", { ...scope, actionId: item.id, toStatus, expectedFrom: item.status, evidenceRefs, checkedBy: eventDraft.checkedBy, checkedOn: eventDraft.checkedOn });
      setEventDraft(now => ({
        evidence: now.evidence === sent.evidence ? "" : now.evidence,
        checkedBy: verified && now.checkedBy === sent.checkedBy ? "" : now.checkedBy,
        checkedOn: verified && now.checkedOn === sent.checkedOn ? "" : now.checkedOn
      }));
      await refreshLifecycle();
    }, [item.id, toStatus]);
  }

  const hasParticipation = quickJoined || participation.some(isKnownParticipation);
  const hasParticipants = Number(partDraft.participantCount) > 0;

  async function saveParticipation(quick = false) {
    if (firstTimeCycle && !hasParticipants) return;
    if (!scope || !cycleId) return;
    const key = JSON.stringify([cycleId, partDraft]);
    if (key === lastParticipation.current.key) {
      if (quick) throw new Error("방금 저장한 기록이에요.");
      setMessage({ tone: "error", text: "방금 저장한 기록이에요. 다른 단계를 고른 뒤 저장해 주세요." });
      return;
    }
    const rep = partDraft.workerRepParticipated;
    if (quick && joinRequest.current?.key !== key) joinRequest.current = { key, id: crypto.randomUUID() };
    const saved = await call<{ participation?: ParticipationItem }>("POST", "participation", { ...scope, cycleId, ...partDraft, ...(quick ? { draftOnly: true, requestId: joinRequest.current?.id } : {}), participantCount: Number(partDraft.participantCount), workerRepParticipated: rep === "" ? null : rep === "true", workerRepRequested: partDraft.workerRepRequested || null });
    // 참여 인원 「수」만(이름·직책 없음)
    sendUsage(scope, "participation", { personCount: Number(partDraft.participantCount) || 0, cycleId });
    lastParticipation.current = { key };
    joinRequest.current = null;
    const next = (current: typeof partDraft) => {
      const index = PARTICIPATION_STAGES.findIndex(step => step.key === current.stage);
      return { ...current, ...(firstTimeCycle ? { participantCount: "" } : {}), stage: PARTICIPATION_STAGES[index + 1]?.key ?? current.stage,
        note: "", walkthroughExceptionReason: "" };
    };
    setPartDraft(next);
    setJoinStart(next(partDraft));
    if (quick) {
      setDownload(null);
      setQuickJoined(true);
      const item = saved.participation;
      if (item) setParticipation(old => [...old.filter(p => p.id !== item.id), item]);
    } else await refreshAfterSave();
  }

  // 저장은 끝났는데 목록만 못 불러온 경우 — 실패로 알리면 같은 기록을 다시 내게 된다
  async function refreshAfterSave() {
    setDownload(null);
    try { await refreshLifecycle(); }
    catch { setMessage({ tone: "error", text: "기록은 저장했어요. 목록을 다시 불러오지 못했으니 새로고침해 주세요." }); }
  }

  async function deleteRecord(path: string) {
    if (!scope || !cycleId || confirmed || recordRequest.current) return;
    recordRequest.current = true;
    try {
      await run("delete-record", async () => {
        await call("DELETE", path, undefined, { ...scope, cycleId });
        if (path.startsWith("participation/")) {
          lastParticipation.current = { key: "" };
          joinRequest.current = null;
          setQuickJoined(false);
          setParticipation(items => items.filter(item => path !== "participation/" + item.id));
        }
        setDownload(null);
        setPendingDelete("");
        try { await refreshLifecycle(); }
        catch { setMessage({ tone: "error", text: "기록은 지웠어요. 목록과 점검 결과를 다시 불러오려면 새로고침해 주세요." }); }
      });
    } finally {
      recordRequest.current = false;
    }
  }

  async function addParticipation() {
    if (recordRequest.current) return;
    recordRequest.current = true;
    try { await run("participation", saveParticipation); }
    finally { recordRequest.current = false; }
  }

  async function addSharing(input: SharingInput) {
    if (!scope || !cycleId || recordRequest.current) return false;
    recordRequest.current = true;
    try {
      return Boolean(await run("sharing", async () => {
        await call("POST", "sharing", { ...scope, cycleId, ...input });
        sendUsage(scope, "share", { personCount: input.audienceCount ?? undefined, cycleId });
        await refreshAfterSave();
        return true;
      }));
    } finally {
      recordRequest.current = false;
    }
  }

  function applyProposal(next: Proposal) {
    setExcludedText(next.rows.excluded.filter((row) => row.reason === "직접 제외한 행").map((row) => row.row).join(","));
    setAskTables(null);
    setProposal(next);
    setHeaderRowsText(next.binding.headerRows.join(","));
    setDataStart(next.binding.dataStartRow);
    setDataEnd(next.binding.dataEndRow);
    setColumns(next.binding.columns);
  }

  async function createCycle() {
    if (!scope || !newLabel.trim()) return;
    await run("create", async () => {
      const data = await call<{ cycle: Cycle }>("POST", "cycles", { ...scope, ...newCycleRequest({ label: newLabel, type: newType, cycles }) });
      setCycles([data.cycle, ...cycles]);
      setNewLabel("");
      setNewType(DEFAULT_ASSESSMENT_TYPE);
      resetCycle(data.cycle.id);
      await refreshAssessments(data.cycle.id);
    });
  }

  // Keep each saved cycle tied to one workbook. A different upload starts a new cycle once that workbook is bound.
  const coverCycle = useRef("");
  async function startCycleFor(): Promise<string> {
    if (!scope) throw new ApiError(400, "NO_SCOPE", "사업장이 없습니다.");
    const label = defaultCycleLabel(kstToday(), cycles.map((c) => c.cycle_label), newType);
    const data = await call<{ cycle: Cycle }>("POST", "cycles", { ...scope, ...newCycleRequest({ label, type: newType, cycles }) });
    setCycles((all) => [data.cycle, ...all]);
    setNewType(DEFAULT_ASSESSMENT_TYPE);
    coverCycle.current = newType === DEFAULT_ASSESSMENT_TYPE ? data.cycle.id : "";
    resetCycle(data.cycle.id, true);
    await refreshAssessments(data.cycle.id);
    return data.cycle.id;
  }

  async function upload(file: File | undefined) {
    if (!file || !scope || busy) return;
    setUploadNext("");
    if (file.size > 50 * 1024 * 1024) {
      if (uploadInput.current) uploadInput.current.value = "";
      setUploadProgress([]);
      setMessage({ tone: "error", text: "50MB 이하의 엑셀 파일을 올려 주세요." });
      return;
    }
    setUploadProgress(["파일을 확인하고 있습니다."]);
    const started = Date.now();
    sendUsage(scope, "upload_start");
    await run("upload", async () => {
      try {
        if (!/\.xlsx$/iu.test(file.name)) throw new ApiError(415, "XLSX_ONLY", "xlsx 파일만 올릴 수 있습니다.");
        const fresh = !cycleId || bindings.length > 0 || assessments.some(row => !row.carriedFrom);
        const id = fresh ? await startCycleFor() : cycleId;
        await readUpload(file, started, id, coverCycle.current === id || (!fresh && !assessments.length));
      } catch (error) {
        if (uploadInput.current) uploadInput.current.value = "";
        const reason = error instanceof ApiError ? readFailReason(error.code, error.status) : "other";
        const offline = error instanceof ConnectionError;
        setUploadNext(offline ? "" : READ_FAIL_NEXT[reason]);
        sendUsage(scope, "read_fail", { reason, durationMs: Date.now() - started });
        if (offline) throw error;
        // 작업자 내부 문구(「xlsx.inspect: …」) 대신 쉬운 한 줄 — 할 일은 올리기 칸 아래에 있다
        throw new ApiError(error instanceof ApiError ? error.status : 500, "READ_FAILED", reason === "login" ? "로그인이 필요합니다." : "서식을 읽지 못했습니다. 올리기 칸 아래 「다음에 할 일」을 확인해 주세요.");
      }
    });
  }

  async function readUpload(file: File, started: number, cycleId: string, useCoverType: boolean) {
    if (!scope || !cycleId) return;
    const signed = await call<{ path: string; upload: { url: string } }>("POST", "uploads", { ...scope, cycleId, fileName: file.name });
    const put = await reach(signed.upload.url, { method: "PUT", headers: { "content-type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }, body: file });
    if (!put.ok) throw new ApiError(put.status, "PUT_FAILED", "파일을 저장소에 올리지 못했습니다.");
    setUploadProgress((lines) => [...lines, "파일을 올렸습니다. 시트와 열을 읽고 있습니다."]);
    const data = await call<Registered>("POST", "sources", { ...scope, cycleId, path: signed.path, fileName: file.name });
    resetResult();
    clearBaseline(cycleId);
    setSaveResult("");
    setReviewType(data.standard && !useCoverType ? (cycle?.id === cycleId ? cycle.assessment_type as AssessmentType : newType) : null);
    setReviewScale(null);
    setRegistered(data);
    setProposal(null);
    setDecisions(data.sheetDecisions);
    const adopted = data.sheetDecisions.find((d) => d.status === "adopted");
    const first = data.proposals.find((p) => p.sheet === adopted?.name) ?? data.proposals[0];
    if (first) {
      applyProposal(first);
      // 서버는 정기 회차만 표지 종류로 바꾼다. 비어 있는 다른 종류의 회차는 화면에서 고른 것으로 저장한다
      if (data.standard && useCoverType && first.sourceAssessmentType && cycle?.id === cycleId && cycle.assessment_type !== DEFAULT_ASSESSMENT_TYPE) setReviewType(first.sourceAssessmentType);
    }
    sendUsage(scope, "read_ok", { formKind: first ? formKindOf(first) : "unknown", rowCount: first?.rows.adopted.length, durationMs: Date.now() - started });
    setUploadProgress((lines) => [...lines, "시트와 열을 읽었습니다."]);
    setMessage({ tone: "ok", text: `「${file.name}」을 읽었습니다. 시트·영역·열이 맞는지 확인해 주세요.${data.reusedPreviousBinding ? " 이전 회차에 확정한 열 연결을 불러왔습니다." : ""}` });
    setActiveStep("review");
  }

  function formKindOf(p: Proposal): string {
    return suggestScale(p.binding.columns.map((c) => ({ header: c.header, target: c.target, samples: p.samples[c.col] ?? [] })))?.id ?? "unknown";
  }

  function setDecision(name: string, patch: Partial<SheetDecision>) {
    setDecisions((all) => all.map((d) => (d.name === name ? { ...d, ...patch } : patch.status === "adopted" && d.status === "adopted" ? { ...d, status: "unknown" } : d)));
    if (patch.status === "adopted" && registered) {
      const next = registered.proposals.find((p) => p.sheet === name);
      if (next) {
        if (!registered.standard) setReviewType(null);
        setReviewScale(null);
        applyProposal(next);
      }
    }
  }

  async function repropose() {
    if (!scope || !registered || !proposal) return;
    await run("preview", async () => {
      const headerRows = headerRowsText.split(",").map((value) => Number(value.trim()));
      if (!headerRows.length || headerRows.some((row, index) => !Number.isInteger(row) || row < 1 || row > proposal.rows.lastRow || (index > 0 && row !== headerRows[index - 1] + 1)) || headerRows.length > 5) {
        throw new ApiError(400, "BAD_BINDING", "머리행은 원본에서 이어진 1~5개 행으로 지정해 주세요.");
      }
      const sameHeader = headerRows.join(",") === proposal.binding.headerRows.join(",");
      const data = await call<{ proposal: Proposal }>("POST", "preview", {
        ...scope, sourceFileId: registered.sourceFile.id, sheet: proposal.sheet, headerRows,
        ...(sameHeader ? { dataStartRow: dataStart, dataEndRow: dataEnd, columns, excludedRows: excludedText.trim() ? excludedText.split(",").map(Number) : [] } : {})
      });
      if (formKindOf(data.proposal) !== formKindOf(proposal) || !sameHeader) setReviewScale(null);
      if (registered.standard) data.proposal.sourceAssessmentType = proposal.sourceAssessmentType;
      applyProposal(data.proposal);
    });
  }

  const tablesAbout = JSON.stringify([registered?.sourceFile.id, proposal?.sheet, headerRowsText, dataStart, dataEnd, excludedText, columns.map((c) => c.target), decisions]);

  async function saveBinding(tablesConfirmed = false) {
    if (!scope || !registered || !proposal || saveResult) return;
    await run("save", async () => {
      setAskTables(null);
      const undecided = decisions.filter((d) => d.status === "unknown");
      if (undecided.length) throw new ApiError(400, "UNDECIDED", `시트 분류를 정해 주세요: ${undecided.map((d) => d.name).join(", ")}`);
      const type = reviewType ?? proposal.sourceAssessmentType ?? cycle?.assessment_type;
      const useCoverType = registered.standard && reviewType === null;
      const data = await call<{ saved: number; coverFailed?: boolean; idMatch: { withId: number; matched: number; unknownId: number; noId: number; duplicateId: number } }>("POST", "bindings", {
        ...(tablesConfirmed ? { tablesConfirmed } : {}),
        ...scope,
        sourceFileId: registered.sourceFile.id,
        sheet: proposal.sheet,
        headerRows: headerRowsText.split(",").map((s) => Number(s.trim())).filter((n) => n > 0),
        dataStartRow: dataStart,
        dataEndRow: dataEnd,
        columns: columns.map((c) => ({ col: c.col, target: c.target })),
        excludedRows: proposal.rows.excluded.filter((row) => row.reason === "직접 제외한 행").map((row) => row.row),
        sheetDecisions: decisions,
        // 종류는 행과 함께 보낸다. 먼저 바꾸면 저장이 거절돼도 회차 종류와 전 회차 연결이 바뀐 채 남는다
        ...(useCoverType ? { useCoverType: true } : type && type !== cycle?.assessment_type ? { assessmentType: type } : {}),
        scaleChoice: reviewScale ?? (suggestion ? { kind: "builtin", id: suggestion.id } : { kind: "none" })
      }).catch(error => {
        if (!(error instanceof ApiError && error.code === "TWO_TABLES")) throw error;
        setAskTables({ text: error.message, about: tablesAbout });
      });
      if (!data) return;
      const m = data.idMatch;
      sendUsage(scope, "save", { formKind: formKindOf(proposal), rowCount: data.saved });
      setSaveResult(`평가표에 ${data.saved}행을 저장했습니다. 파일에 실린 ID ${m.withId}개 중 ${m.matched}개가 기존 위험요인과 맞았습니다(모르는 ID ${m.unknownId} · ID 없음 ${m.noId} · 중복 ${m.duplicateId}).`);
      await refreshAssessments();
      await openResults();
      if (data.coverFailed) setMessage({ tone: "error", text: "위험은 저장했어요. 평가 종류, 담당자, 날짜는 옮기지 못했어요. 확인해서 적어 주세요." });
    });
  }

  async function openResults() {
    const qual = await refreshLifecycle();
    if (qual && rowCount.current > 0) {
      if (scope) sendUsage(scope, "quality_run", { warningCount: usageWarningCount(qual), rowCount: rowCount.current, cycleId });
      setActiveStep("results");
    }
  }

  async function confirmCycle() {
    if (!scope || !cycleId || !quality || recordDirty || unsavedRows) return;
    await run("confirm", async () => {
      const data = await call<{ cycle: Cycle; issued: number }>("POST", "confirm", { ...scope, cycleId, measuresCompletedOn: completedOn, confirmedByName: confirmName, overrideReason: quality.summary.required && quality.policy === "reason" && showReason ? overrideReason.trim() || undefined : undefined });
      setDownload(null);
      setCycles((all) => all.map((c) => (c.id === cycleId ? { ...c, status: data.cycle.status } : c)));
      setQualityStale(true);
      setMessage({ tone: "ok", text: "평가를 확정했어요." });
      try {
        await refreshAssessments();
        await refreshLifecycle();
      } catch (error) {
        console.warn("Cycle confirmed but could not be refreshed", error);
        setMessage({ tone: "error", text: "평가를 확정했어요. 화면을 다시 불러오지 못했으니 새로고침해 주세요." });
      }
    });
  }

  /** 처음 만들어요로 만든 회차 — 목록을 다시 읽고 그 회차를 연 뒤 점검 결과로 간다 */
  async function openFirstTimeCycle(id: string, summary: string) {
    if (!scope) throw new Error("사업장을 확인해 주세요.");
    if (startedWithCarry) {
      try { clearCarry(sessionStorage); }
      catch (error) { console.warn("Could not clear saved first-time carry", error); }
    }
    setBusy("assessments");
    try {
      const result = await call<{ cycles: Cycle[] }>("GET", "cycles", undefined, scope);
      setCycles(result.cycles);
      resetCycle(id);
      if (!await loadCycleRows(id, false)) throw new Error("평가표를 다시 열어 주세요.");
      setFirstTimeCycle(true);
      setEntryChoice(null);
      setActiveStep("fix");
      setCreatedSummary(summary);
    } catch (error) {
      resetCycle("");
      throw error;
    } finally {
      setBusy("");
    }
  }

  /** 만료 기준은 요청을 보낸 시각(서명은 그 뒤에 발급되므로 앞당겨 잡는다)에서 30초를 더 뺀다 */
  function openExport(setResult: (result: ReadyDownload) => void, file: ExportDownload, summary: string, requestedAt: number) {
    const seconds = Number.isFinite(file.expiresInSeconds) ? file.expiresInSeconds : 0;
    const expiresAt = requestedAt + (seconds - 30) * 1000;
    // 응답을 늦게 처리해(탭 절전 등) 이미 만료됐으면 낡은 주소로 이동하지 않고 만료 안내만 보인다
    const expired = Date.now() >= expiresAt;
    setResult({ url: file.url, summary, expiresAt, expired });
    if (!expired) window.location.assign(file.url);
    return !expired;
  }

  /** 다시 받기 — 만료 전이면 일반 링크 그대로. 만료됐으면 낡은 주소로 가지 않고 버튼으로 다시 만들라고 안내한다(자동 재생성은 하지 않는다) */
  function retryExport(event: React.MouseEvent<HTMLAnchorElement>, result: ReadyDownload, setResult: (result: ReadyDownload) => void) {
    if (busy) {
      event.preventDefault();
      return;
    }
    if (Date.now() < result.expiresAt) return;
    event.preventDefault();
    setResult({ ...result, expired: true });
  }

  function renderRetry(result: ReadyDownload, label: string, setResult: (result: ReadyDownload) => void) {
    return result.expired ? (
      <span className={styles.muted}>받기 주소가 만료됐어요. 위 버튼으로 다시 만들어 주세요.</span>
    ) : (
      <a href={result.url} aria-label={label} aria-disabled={Boolean(busy)} onClick={(event) => retryExport(event, result, setResult)} className={styles.download}>다시 받기</a>
    );
  }

  /** 올린 서식이 없는 회차(처음 만들어요) — 기본 서식(xlsx)으로 내려받는다 */
  async function exportStandard() {
    await run("standard-export", downloadStandard);
  }

  async function downloadStandard() {
    if (!scope || !cycleId) return;
    const requestedAt = Date.now();
    const siteName = orgs?.flatMap((o) => o.sites).find((s) => s.id === scope.siteId)?.name ?? "";
    const data = await call<{ download: ExportDownload; artifact: { edition: string } }>("POST", "standard-exports", { ...scope, cycleId, siteName });
    sendUsage(scope, "export", { rowCount: assessments.length, cycleId });
    const startedDownload = openExport(setDownload, data.download, `기본 서식 · 위험 ${assessments.length}개 · ${data.artifact.edition}`, requestedAt);
    if (startedDownload) setLastExcel(`기본 서식 · ${issueTime(new Date().toISOString())}`);
  }

  async function finishFirst(draft: boolean, reason?: string) {
    if (!scope || !cycle || recordRequest.current || busy) return;
    const record = async () => { await persistRecord(); };
    recordRequest.current = true;
    try {
      await run("confirm", async () => {
        if (draft) {
          await record();
          await downloadStandard();
          return;
        }
        if (!confirmed) {
          const { cycles } = await call<{ cycles: Cycle[] }>("GET", "cycles", undefined, scope);
          const current = cycles.find(item => item.id === cycleId);
          if (!current) throw new Error("평가표를 다시 열어 주세요.");
          const latest = { conductedFrom: current.conducted_from ?? "", conductedTo: current.conducted_to ?? "", personInCharge: current.person_in_charge ?? "" };
          if (current.status === "confirmed") {
            setCycles(cycles);
            setQualityStale(true);
            setRecordDraft(latest);
            setRecordStart(latest);
            setDownload(null);
            setMessage({ tone: "ok", text: "이미 확정된 평가표예요." });
            return;
          }
          const keys = ["conductedFrom", "conductedTo", "personInCharge"] as const;
          if (keys.some(key => latest[key] !== recordStart[key])) {
            const draft = { ...latest };
            for (const key of keys) if (recordDraft[key] !== recordStart[key]) draft[key] = recordDraft[key];
            setCycles(cycles);
            setRecordDraft(draft);
            setRecordStart(latest);
            setMessage({ tone: "error", text: "다른 창에서 평가한 날이나 사람이 바뀌었어요. 확인하고 다시 눌러 주세요." });
            return;
          }
          const fresh = await call<{ participation: ParticipationItem[] }>("GET", "records", undefined, { ...scope, cycleId });
          setParticipation(fresh.participation);
          setQuickJoined(false);
          const joined = fresh.participation.some(isKnownParticipation);
          if (!joined) lastParticipation.current = { key: "" };
          if (!hasParticipants && joined !== hasParticipation) {
            setMessage({ tone: "error", text: "참여 기록이 바뀌었어요. 확인하고 다시 눌러 주세요." });
            return;
          }
        }
        let already = false;
        await runFinishSteps({ confirmed, joined: false, skipJoin: !hasParticipants }, {
          record, join: () => saveParticipation(true).catch(async error => {
            if (error instanceof ApiError && error.code === "CONFIRMED") {
              const { cycles } = await call<{ cycles: Cycle[] }>("GET", "cycles", undefined, scope);
              setCycles(cycles);
              setDownload(null);
              already = true;
            }
            throw error;
          }), download: downloadStandard,
          confirm: async () => {
            let confirmedCycle: Cycle;
            try {
              const result = await call<{ cycle: Cycle }>("POST", "confirm", { ...scope, cycleId,
                measuresCompletedOn: completedOn, confirmedByName: confirmName, overrideReason: reason });
              confirmedCycle = result.cycle;
            } catch (error) {
              if (error instanceof ApiError && error.status < 500) {
                if (error.status === 422) await refreshLifecycle();
                throw error;
              }
              const latest = await call<{ cycles: Cycle[] }>("GET", "cycles", undefined, scope);
              const saved = latest.cycles.find(item => item.id === cycleId && item.status === "confirmed");
              if (!saved) throw error;
              confirmedCycle = saved;
            }
            setCycles(all => all.map(item => item.id === cycleId ? { ...item, ...confirmedCycle } : item));
            setDownload(null);
            setQualityStale(true);
            // 저장한 참여 기록과 평가한 날이 점검 결과에도 보이게 한다. 앞선 시도에서 저장했을 수도 있어 늘 읽는다.
            // 다시 읽지 못해도 확정과 받기는 이어 간다
            try {
              acceptQuality(cycleId, await call<Quality>("GET", "quality", undefined, { ...scope, cycleId }));
            } catch { /* 다시 열면 맞게 나온다 */ }
          }
        }).catch(error => {
          if (!already) throw error;
          setMessage({ tone: "ok", text: "이미 확정된 평가표예요." });
        });
      });
    } finally { recordRequest.current = false; }

  }

  async function exportWorkbook() {
    if (!scope || !cycleId || !exportReview) return;
    await run("export", async () => {
      const requestedAt = Date.now();
      const started = Date.now();
      const data = await call<{ download: ExportDownload; review: ExportReview; plan: { idColumn: string; counts: { updatedCells: number; idCells: number; newRows: number; missingMarked: number }; conflicts: unknown[] } }>("POST", "exports", { ...scope, cycleId });
      setExportReview(data.review);
      const c = data.plan.counts;
      sendUsage(scope, "export", { durationMs: Date.now() - started, rowCount: assessments.length, cycleId });
      const first = clock.current.firstResult();
      if (first) sendUsage(scope, "first_result", first);
      const startedDownload = openExport(setDownload, data.download, `바뀐 칸 ${c.updatedCells} · ID ${c.idCells}개(${data.plan.idColumn}열) · 새 행 ${c.newRows} · 평가표에 없는 행 표시 ${c.missingMarked} · 충돌 ${data.plan.conflicts.length}`, requestedAt);
      if (startedDownload) setLastExcel(`같은 서식 · ${issueTime(new Date().toISOString())}`);
    });
  }

  /** 회의자료 PPT — pre = 회의 전 검토안, final = 회의 후 확정본(확정 회차만) */
  async function exportMeeting(kind: "pre" | "final" | "broadcast") {
    if (!scope || !cycleId) return;
    await run(`meeting-${kind}`, async () => {
      const requestedAt = Date.now();
      const siteName = orgs?.flatMap((o) => o.sites).find((s) => s.id === scope.siteId)?.name ?? "";
      const data = await call<{ download: ExportDownload; artifact: { id: string; issued_at?: string }; slides?: unknown[]; overflowEstimates?: unknown[] }>("POST", "meeting-exports", { ...scope, cycleId, kind, siteName });
      const label = kind === "pre" ? "회의 전 검토안" : kind === "final" ? "회의 후 확정본" : "회의 결과 전파본";
      if (openExport(setMeetingDownload, data.download, label, requestedAt)) {
        remember(kind, { id: data.artifact.id, issuedAt: data.artifact.issued_at ?? new Date().toISOString(), fileName: data.download.fileName, date: kstToday() });
        if (kind !== "broadcast" && !partDraft.note) {
          // 파일 이름은 우리가 넣은 값이라 적다 만 것으로 치지 않는다
          setPartDraft(draft => draft.note ? draft : { ...draft, note: data.download.fileName });
          setJoinStart(start => ({ ...start, note: data.download.fileName }));
        }
      }
    });
  }

  /** TBM 카드 PPT — 작업 전 안전점검, 작업별 한 장(작업일을 고른다) */
  async function exportTbm() {
    if (!scope || !cycleId || !/^\d{4}-\d{2}-\d{2}$/.test(tbmDate)) return;
    await run("tbm", async () => {
      const requestedAt = Date.now();
      const siteName = orgs?.flatMap((o) => o.sites).find((s) => s.id === scope.siteId)?.name ?? "";
      const data = await call<{ artifact: TbmCard; shownRisks: CardRisk[]; shownAssessmentIds: string[]; download: ExportDownload; slides: unknown[]; overflowEstimates: unknown[] }>("POST", "tbm-exports", { ...scope, cycleId, workDate: tbmDate, siteName });
      setMaterialStart(old => ({ ...old, tbmDate }));
      setTbmCards((cards) => [data.artifact, ...cards.filter((card) => card.id !== data.artifact.id)]);
      if (openExport(setMeetingDownload, data.download, "작업 전 점검 자료", requestedAt)) {
        remember("tbm", { id: data.artifact.id, fileName: data.download.fileName, date: tbmDate, shownAssessmentIds: data.shownAssessmentIds ?? [], shownRisks: data.shownRisks });
      }
    });
  }

  /** 위험성평가 교육 교안 PPT — 규칙 별표 5 제1호(정기·채용 시·작업내용 변경 시). 날짜는 작업일 칸을 같이 쓴다 */
  async function exportEducation() {
    if (!scope || !cycleId || !/^\d{4}-\d{2}-\d{2}$/.test(educationDate)) return;
    await run("education", async () => {
      const requestedAt = Date.now();
      const siteName = orgs?.flatMap((o) => o.sites).find((s) => s.id === scope.siteId)?.name ?? "";
      const data = await call<{ artifact: { id: string; issued_at?: string }; download: ExportDownload; slides: unknown[]; omitted: string[]; overflowEstimates: unknown[] }>("POST", "education-exports", { ...scope, cycleId, educationDate: educationDate, course: eduCourse, siteName });
      if (openExport(setMeetingDownload, data.download, "교육 교안", requestedAt)) {
        setMaterialStart(old => ({ ...old, educationDate, eduCourse }));
        remember("education", { id: data.artifact.id, issuedAt: data.artifact.issued_at ?? new Date().toISOString(), fileName: data.download.fileName, date: educationDate, course: eduCourse });
      }
    });
  }

  if (needsLogin) {
    const loginHref = "/login?next=/tools/risk-ledger";
    return <>
      {guestOpen && <div data-guest-flow className={styles.wrap}>
        <FirstTimeMenu current="start" />
        <RiskFirstTimeFlow guest industries={industries} busy={false} onExit={() => setGuestOpen(false)} />
      </div>}
      <div hidden={guestOpen} className={guestOpen ? undefined : `${styles.wrap} ${styles.workflow}`}>
        <div id="risk-step-start" className={styles.wrap}>
          <div className={styles.start}>
          <h2 className={styles.startQuestion}>어떻게 시작할까요?</h2>
          <div className={styles.choiceCards}>
            <button type="button" aria-labelledby="risk-guest-new-kicker risk-guest-new" aria-describedby="risk-guest-new-help" aria-pressed={guestEnabled ? guestOpen : undefined}
              onClick={() => { if (guestEnabled) setGuestOpen(true); else loginCta.current?.focus(); }}>
              <span id="risk-guest-new-kicker" className={styles.choiceKicker}>{START_CARDS.new.kicker}</span>
              <strong id="risk-guest-new">{guestEnabled ? START_CARDS.new.title : "로그인하고 새로 만들기"}</strong>
              <small id="risk-guest-new-help">{industries ? "업종을" : "음식점 종류를"} 고르면 살펴볼 위험을 제안해요</small>
            </button>
            <button type="button" aria-labelledby="risk-guest-upload-kicker risk-guest-upload" aria-describedby="risk-guest-upload-help" onClick={() => window.location.assign(loginHref)}>
              <span id="risk-guest-upload-kicker" className={styles.choiceKicker}>{START_CARDS.upload.kicker}</span>
              <strong id="risk-guest-upload">{START_CARDS.upload.title}</strong>
              <small id="risk-guest-upload-help">로그인하고 엑셀을 올리면 고칠 칸을 짚어 드려요</small>
            </button>
          </div>
          </div>
          {promo}
          <section className={`${styles.block} ${styles.aside}`}>
            <p id="risk-guest-login-notice" className={styles.notice}>
              {guestEnabled ? "로그인하면 고른 내용을 내 사업장에 저장할 수 있어요."
                : industries ? "로그인하면 업종을 고르고 평가표 초안을 만들 수 있어요." : "로그인하면 음식점 종류를 고르고 바로 평가표 초안을 만들 수 있어요."}
            </p>
            <div className={styles.bar}><a ref={loginCta} data-testid="login-cta" aria-describedby="risk-guest-login-notice" href={loginHref} className={styles.download}>로그인</a></div>
          </section>
          <RiskSampleTrial loginHref={loginHref} />
        </div>
      </div>
    </>;
  }
  if (orgs === null) {
    return message ? <div className={styles.wrap}>
      <p role="alert">{message.text}</p>
      <div className={styles.bar}>
        <button type="button" onClick={loadContext}>다시 시도</button>
        <a className={styles.download} href="/login?next=/tools/risk-ledger">로그인</a>
      </div>
    </div> : <p className={styles.notice}>불러오는 중입니다.</p>;
  }
  if (!scope) {
    const carryWaiting = startedWithCarry;
    return <form className={`${styles.wrap} ${styles.block} ${styles.setup}`} onSubmit={event => {
      event.preventDefault();
      if (busy) return;
      const fields = new FormData(event.currentTarget);
      const siteName = String(fields.get("siteName") ?? "").trim();
      const companyName = String(fields.get("companyName") ?? siteName).trim();
      void run("setup", async () => {
        try {
          if (!companyName || !siteName) throw new Error("이름을 입력해 주세요.");
          if (carryWaiting) updateCarry({ attempted: true, confirmSite: true, owner: userId });
          const data = await call<LedgerContext>("POST", "context", { companyName, siteName });
          const typedOrg = data.organizations.find(org => org.name === companyName && org.sites.some(site => site.name === siteName));
          const typedSite = typedOrg?.sites.find(site => site.name === siteName);
          if (startedWithCarry) {
            // 다른 탭이 더 만들었거나 다른 회사에 만들어졌을 수 있다. 적은 이름 그대로 한 곳일 때만 묻지 않고 저장한다
            const only = Boolean(typedSite) && data.organizations.flatMap(org => org.sites).length === 1;
            if (only) updateCarry({ confirmSite: false });
            setEntryChoice({ ...entry, pendingSite: !only, owned: true });
          }
          const opened = openContext(data);
          // 다른 탭이 마지막에 연 곳이 아니라 방금 적은 사업장을 연다
          if (typedOrg && typedSite) setScope({ organizationId: typedOrg.id, siteId: typedSite.id });
          const saved = typedOrg ?? data.organizations.find(org => org.id === opened?.organizationId);
          if (saved && (orgs.length || !typedOrg)) {
            setSetupNotice(`${saved.name} · ${(typedSite ?? saved.sites.find(site => site.id === opened?.siteId))?.name}`);
          }
        } catch (error) {
          if (error instanceof ApiError && error.code === "WORKSPACE_CHANGED") {
            if (startedWithCarry) setEntryChoice({ ...entry, attempted: true, pendingSite: true, owned: true });
            const saved = await call<LedgerContext>("GET", "context");
            const opened = openContext(saved);
            const existing = saved.organizations.find(org => org.id === opened?.organizationId);
            if (existing) {
              setSetupNotice(`이미 만든 사업장을 열었어요. ${existing.name} · ${existing.sites.find(site => site.id === opened?.siteId)?.name}`);
              return;
            }
          }
          throw error;
        }
      });
    }}>
      <h2 className={styles.startQuestion}>내 사업장 만들기</h2>
      {setupNotice && <p role="status">{setupNotice}</p>}
      {carryWaiting && <p className={styles.notice} role="status">고른 내용은 10분 동안 이 창에 보관돼요. 사업장을 만들면 이어서 열려요. 직접 고른 내용이 아니면 먼저 지워 주세요.</p>}
      {carryWaiting && <button type="button" className={styles.quiet} disabled={Boolean(busy)} onClick={discardCarry}>고른 내용 지우기</button>}
      <label className={styles.field}>사업장(가게) 이름
        <input name="siteName" maxLength={60} required />
      </label>
      {!orgs.length && <button type="button" className={styles.quiet} aria-expanded={separateCompany}
        onClick={() => setSeparateCompany(value => !value)}>본사와 사업장 이름이 달라요</button>}
      {orgs.length > 0 ? <>
        <p>회사 이름 {orgs[0].name}</p>
        <input type="hidden" name="companyName" value={orgs[0].name} readOnly />
      </> : separateCompany && <label className={styles.field}>회사 이름
        <input name="companyName" maxLength={100} required />
      </label>}
      {message && <p role="alert">{message.text}</p>}
      <button type="submit" disabled={Boolean(busy)}>{busy ? "만드는 중이에요" : carryWaiting ? "저장하고 계속" : "시작하기"}</button>
    </form>;
  }

  // A remembered site is not consent to save guest answers there.
  if (startedWithCarry && entry.pendingSite) {
    const sites = orgs.flatMap(org => org.sites);
    if (sites.length === 1 && !(entry.attempted && entry.owned)) return <div className={styles.wrap} data-testid="risk-ledger">
      <h2>{sites[0].name}에 저장할까요?</h2>
      <p style={{ overflowWrap: "anywhere" }}>회사 이름 {orgs.find(org => org.sites.length)?.name}</p>
      <p>로그인하기 전에 고른 내용으로 평가표를 만들어요. 직접 고른 내용이 아니면 「처음 화면으로」를 눌러 주세요. 고른 내용은 지워져요.</p>
      <button type="button" className={styles.primary} disabled={Boolean(busy)} onClick={claimCarry}>여기에 저장</button>
      <button type="button" disabled={Boolean(busy)} onClick={discardCarry}>처음 화면으로</button>
    </div>;
    return <div className={styles.wrap} data-testid="risk-ledger">
      {entry.attempted && <>
        <p>이미 만든 사업장이 있어요. {orgs.find(org => org.id === scope.organizationId)?.name} · {sites.find(site => site.id === scope.siteId)?.name}</p>
        <button type="button" disabled={Boolean(busy)} onClick={claimCarry}>여기에 만들기</button>
      </>}
      <p>로그인하기 전에 고른 내용으로 평가표를 만들어요. 직접 고른 내용이 아니면 「처음 화면으로」를 눌러 주세요. 고른 내용은 지워져요.</p>
      <RiskSiteBar organizations={orgs} scope={scope} userId={userId} chooseDestination locked={Boolean(busy)}
        onBusy={pending => setBusy(pending ? "workspaces" : "")}
        onSelect={site => {
          setOrgs(site.organizations);
          // 목록을 못 받아도 앞 사업장의 평가표가 남지 않게 한다
          setCycles([]);
          setSetupNotice("");
          setScope(site.scope);
          claimCarry();
        }} />
      <button type="button" disabled={Boolean(busy)} onClick={discardCarry}>처음 화면으로</button>
    </div>;
  }

  const rows = proposal?.rows;
  const rangeChanged = proposal && (headerRowsText !== proposal.binding.headerRows.join(",") || dataStart !== proposal.binding.dataStartRow || dataEnd !== proposal.binding.dataEndRow ||
    columns.some((column, index) => column.target !== proposal.binding.columns[index]?.target) ||
    excludedText !== proposal.rows.excluded.filter((row) => row.reason === "직접 제외한 행").map((row) => row.row).join(","));
  const hazardColumn = proposal?.binding.columns.find((column) => column.target === "field:hazard");
  const preview = previewOf(bindings, assessments);
  // 결과 화면 카드(견본 체험과 같은 순수 함수) — 단계 셋, 반복 묶음, 남은 확인 = 꼭 고칠 것 + 확인해 볼 것 카드 수
  const findingPlace = (f: Finding) => {
    const anchorSheet = f.target.kind === "row" ? (assessments.find((a) => a.id === (f.target as { assessmentId: string }).assessmentId)?.anchorSheet ?? null) : null;
    return placeOf(f as Parameters<typeof placeOf>[0], bindings, anchorSheet);
  };
  const cards = quality ? buildResultCards({ findings: quality.findings, placeFor: (f) => findingPlace(f as Finding), orderOf }) : [];
  const referenceCount = registered?.standard ? decisions.filter(d => d.status === "excluded").length : 0;
  const pendingSource = Boolean(registered && !saveResult);
  const hasRows = !pendingSource && assessments.length > 0;
  const hasResult = hasRows && quality !== null;
  const required = quality?.summary.required ?? 0;
  const pendingRows = qualityStale ? 0 : new Set(quality?.findings.filter(item => item.level === "required" && item.target.kind !== "cycle")
    .map(item => item.target.kind !== "cycle" ? item.target.assessmentId : "")).size;
  const showRows = confirmed || activeStep === "finish";
  const remaining = showRows ? pendingRows : resultSummary(cards, baseline).remaining;
  const steps = riskWorkflowSteps({
    hasSource: registered !== null,
    hasRows,
    remaining: hasResult ? remaining : null,
    confirmed,
    showRows,
    needsRecordCheck: qualityStale || required > 0 || (quality?.summary.warning ?? 0) > 0,
    downloadReady: download !== null,
  });

  const reportInbox = cycle && <WorkerReportInbox key={cycleId} scope={scope} cycleId={cycleId} confirmed={confirmed} visible={activeStep === "finish"}
    onDirty={markForm("worker-report")} cycles={cycles}
    refresh={async () => {
      leftStart.current = true;
      setTaskVersion(v => v + 1);
      if (cycleId !== currentCycle.current) return;
      await refreshAssessments(cycleId);
      if (cycleId === currentCycle.current) await refreshLifecycle(cycleId);
    }} />;
  // 단계를 옮기면 이 양식들은 사라진다
  const finishBlock = !firstTimeCycle || confirmed ? "" : bulkDirty === "failed" ? "저장하지 못한 줄이 있어요. 다시 넣거나 「이 줄은 그대로 두기」를 눌러 주세요." : bulkDirty ? "한꺼번에 바꾸던 내용이 남아 있어요. 저장하거나 「한꺼번에 바꾸기」를 눌러 닫아 주세요."
    : dirtyForms.includes("risk") ? "적다 만 위험이 있어요. 「더하기」를 누르거나 지워 주세요."
    : actionDraft.measure || actionDraft.owner || actionDraft.dueOn ? "적다 만 조치가 있어요. 「조치 추가」를 누르거나 지워 주세요."
    : dirtyForms.some(name => name === "scale" || name === "criteria" || cycleScales.some(scale => scale.id === name)) ? "바꾸던 위험성 기준이 있어요. 저장하거나 되돌려 주세요." : "";
  function goToStep(next: RiskWorkflowStep) {
    if (next === "finish" && dirtyRows.length) {
      setMessage({ tone: "error", text: `저장 안 한 줄 ${dirtyRows.length}개가 있어요. 먼저 저장해 주세요.` });
      setFocusRisk({ id: dirtyRows[0] });
      return;
    }
    // 누른 단추 바로 위에 알린다. 화면 위쪽에 띄우면 아래에서 누른 사람은 못 본다
    if (next === "finish" && finishBlock) return setShowFinishBlock(true);
    setShowFinishBlock(false);
    setActiveStep(next);
  }
  const pickingFirstTime = entryChoice === "new" && activeStep === "start";
  const organization = orgs?.find(o => o.id === scope.organizationId);
  const siteName = organization?.sites.find(s => s.id === scope.siteId)?.name.trim();
  const sharedSiteName = siteName && orgs?.some(o => o.sites.some(s =>
    (o.id !== scope.organizationId || s.id !== scope.siteId) && s.name.trim() === siteName));
  const organizationName = organization?.name.trim();
  const saveSiteName = sharedSiteName && organizationName ? `${organizationName} · ${siteName}` : siteName;
  const firstTimeFlow = entryChoice === "new" ? <RiskFirstTimeFlow industries={industries} key={`${scope.organizationId}:${scope.siteId}`} memberName={memberName.current} scope={scope} resume={resume} siteName={saveSiteName}
    onStateChange={setFlowState}
    autoSaveId={startedWithCarry && !entry.attempted ? entry.requestId : undefined}
    canAnalyzePhotos={canAnalyzePhotos} readAccessToken={readPhotoAccessToken}
    onPhotoView={rowCount => sendUsage(scope, "photo_suggest_view", { rowCount })}
    onPhotoAdd={cycleId => sendUsage(scope, "photo_suggest_add", { cycleId, rowCount: 1 })}
    api={(method, path, body, requestId) => call(method, path, requestId ? Object.assign({}, body, { requestId }) : body,
      method === "GET" ? scope : undefined)}
    busy={Boolean(busy)} onCreated={openFirstTimeCycle} onExit={startedWithCarry ? discardCarry : () => setEntryChoice(null)} /> : null;

  const useSource = bindings.length > 0 && format === "source";
  const educated = sharing.filter(item => item.method === "safety_education");
  const isJournal = (item: SharingItem) => item.method === "periodic_meeting" && item.method_detail === TBM_LOG_LABEL;
  const shared = sharing.filter(item => isResultSharingMethod(item) || (item.method !== "safety_education" && !isJournal(item)));
  const anonymousReports = participation.filter(p => p.anonymous && p.stage === "hazard_identification").length;
  const done = [firstTimeCycle ? hasParticipation : participation.some(p => !p.anonymous), shared.some(item => item.timing === "after"), educated.length > 0];
  const retention = qualityStale ? [] : quality?.retention ?? [];
  const badge = (recorded: boolean, received: boolean) => <span className={styles.finishBadge} data-done={recorded}>{recorded ? "기록 남김" : received ? "자료 받음" : "안 함"}</span>;
  const firstSheet = preview ? { ...preview, rows: preview.rows.slice(0, 8) } : {
    sheet: cycle?.cycle_label ?? "평가표",
    columns: [{ col: "A", header: "작업" }, { col: "B", header: "위험요인" }, { col: "C", header: "대책" }],
    rows: assessments.slice(0, 8).map((row, i) => ({
      row: i + 1, cells: { A: row.fields.task || row.fields.process, B: row.fields.hazard, C: row.fields.controlMeasure },
    })),
  };
  const sheetPreview = activeStep === "finish" && <div className={styles.finishSheet}>
    <p>{siteName}</p><strong>{cycle?.cycle_label}</strong><RiskSheetPreview {...firstSheet} focus={null} />
  </div>;
  function recordTrace(kind: "participation" | "sharing") {
    return bindings.map(binding => {
      const scan = binding.rowClassification;
      const trace = scan?.recordTraces?.find(item => item.kind === kind);
      return <p key={binding.sheet} className={styles.muted}>원본 {kind === "participation" ? "참여" : "공유"} 기록 · {trace ? [trace.sheet, trace.cell, trace.text].filter(Boolean).join(" ") : "원본에서 위치를 확인해 주세요."}{scan?.recordScanLimited && " 일부 시트만 확인했어요."}</p>;
    });
  }
  function recordWarnings(prefix: string) {
    if (qualityStale) return null;
    return quality?.findings.filter(item => item.ruleId.startsWith(prefix)).map(item =>
      <p key={item.ruleId + item.message} className={styles.muted}>{finishFindingText(item.message)}</p>);
  }
  const busyHint = busy ? "finish-busy" : undefined;
  const meetingReview = <button type="button" aria-describedby={busyHint} disabled={Boolean(busy)} onClick={() => exportMeeting("pre")}>회의 전 검토안 PPT 받기</button>;
  const meetingFinal = <button type="button" aria-describedby={!confirmed ? "final-hint" : busyHint} disabled={Boolean(busy) || !confirmed} onClick={() => exportMeeting("final")}>회의 후 확정본 받기</button>;
  const meetingBroadcast = <button type="button" aria-describedby={!confirmed ? "broadcast-hint" : busyHint} disabled={Boolean(busy) || !confirmed} onClick={() => exportMeeting("broadcast")}>회의 결과 전파본 받기</button>;
  const educationExport = (
    <div className={styles.bar}>
      <label className={styles.field}>교육 종류<select value={eduCourse} onChange={e => setEduCourse(e.target.value as typeof eduCourse)}>
        {Object.entries(COURSE_LABEL).map(([key, label]) => <option value={key} key={key}>{label}</option>)}
      </select></label>
      <label className={styles.field}>교안에 넣을 날짜<input type="date" value={educationDate} onChange={e => setEducationDate(e.target.value)} /></label>
      <button type="button" aria-describedby={!educationDate ? "edu-hint" : busyHint} disabled={Boolean(busy) || !educationDate} onClick={exportEducation}>교육 교안 PPT 받기</button>
      {!educationDate && <p id="edu-hint">교안에 넣을 날짜를 골라 주세요.</p>}
    </div>
  );
  const tbmExport = (
    <div className={styles.bar}>
      <label className={styles.field}>작업일<input type="date" value={tbmDate} onChange={e => setTbmDate(e.target.value)} /></label>
      <button type="button" aria-describedby={!tbmDate ? "card-hint" : busyHint} disabled={Boolean(busy) || !tbmDate} onClick={exportTbm}>작업 전 점검(TBM) 자료 받기</button>
      {!tbmDate && <p id="card-hint">작업일을 골라 주세요.</p>}
    </div>
  );
  const pptRetry = meetingDownload && <div className={styles.bar}>{meetingDownload.summary} {renderRetry(meetingDownload, "PPT 다시 받기", setMeetingDownload)}</div>;
  const confirmedMaterials = (
    <details className={styles.finishMaterials}>
      <summary>회의·교육 자료</summary>
      <div className={styles.bar}>{meetingReview}{meetingFinal}{meetingBroadcast}</div>
      {educationExport}
      {tbmExport}
      {pptRetry}
    </details>
  );
  function materialsFor(kind: "education" | "broadcast") {
    const local = issuedMaterials.filter(item => item.kind === kind);
    const issued = recordMaterials.filter(item => item.kind === kind);
    const merged = new Map(issued.map(item => [item.id, item as MaterialReceipt]));
    for (const item of local) merged.set(item.id, { ...item, issuedAt: merged.get(item.id)?.issuedAt ?? item.issuedAt });
    return [...merged.values()];
  }

  function evidenceText(item: SharingItem) {
    const files = new Map<string, string>();
    const other = new Set<string>();
    for (const ref of item.evidence_refs ?? []) {
      if (typeof ref !== "string") continue;
      const linked = recordMaterials.find(material => ref === `사용 교안 · ${material.id}` || ref === `사용 전파본 · ${material.id}`);
      if (linked) files.set(linked.id, linked.fileName);
      else other.add(ref);
    }
    for (const name of files.values()) other.delete(name);
    const names = [...files.values(), ...other];
    const noteIndex = names.indexOf(item.note?.trim() ?? "");
    if (noteIndex >= 0) names.splice(noteIndex, 1);
    if (item.timing === "after") names.push(isResultSharingMethod(item) ? "네 항목 모두 공유" : "결과 공유 확인 필요");
    return names.join(", ");
  }

  function deleteControl(path: string) {
    if (confirmed) return null;
    return pendingDelete === path ? <span className={styles.bar}>
      <span>이 기록을 지울까요? 되돌릴 수 없어요</span>
      <button type="button" disabled={Boolean(busy)} onClick={() => setPendingDelete("")}>취소</button>
      <button type="button" disabled={Boolean(busy)} onClick={() => void deleteRecord(path)}>지우기 확인</button>
    </span> : <button type="button" disabled={Boolean(busy)} onClick={() => setPendingDelete(path)}>지우기</button>;
  }

  function recordHistory(records: SharingItem[]) {
    return records.map(item => <p key={item.id}>{kstDate(item.shared_at)} · {labelOf(SHARING_METHODS, item.method)} · {labelOf(SHARING_TIMINGS, item.timing)} · {item.audience} {item.audience_count != null && item.audience_count + "명"} {item.method_detail} {item.note} {item.for_new_or_changed_workers && "새로 오거나 작업이 바뀐 사람에게 공유했어요"} {evidenceText(item)} {item.method !== "safety_education" && !isJournal(item) && deleteControl(`sharing/${item.id}`)}</p>);
  }

  // 긴 열 목록 아래에서 누른 저장이 실패하면 화면 맨 위가 아니라 단추 아래에 알린다
  const scalesInUse = cycleScales.filter(scale => assessments.some(row => row.scaleId === scale.id));
  const saveError = message?.atSave && activeStep === "review" ? message.text : "";

  const unsaved = pendingSource
      || tbmDate !== materialStart.tbmDate || educationDate !== materialStart.educationDate || eduCourse !== materialStart.eduCourse
      || dirtyForms.some(name => !confirmed || name === "broadcast" || name === "education" || name === "tbm" || name === "worker-report") || joinDirty || Object.values(eventDraft).some(Boolean)
      || (!confirmed && (dirtyRows.length > 0 || !!bulkDirty || recordDirty || confirmationDirty || reasonDirty
        || !!overrideReason || Object.values(actionDraft).some(Boolean) || JSON.stringify(decisionDraft) !== JSON.stringify(emptyDecision)));
  /** 저장하지 않은 내용이 있으면 확인을 받고 넘어간다. 브라우저 확인창이라 답하기 전에는 화면이 바뀌지 않는다 */
  const lateRows = assessments.filter(a => quality?.findings.some(f => f.ruleId === "RQ-R08" && f.target.kind === "row" && f.target.assessmentId === a.id));
  const leaveWork = (go: () => void) => {
    if (!unsaved || window.confirm("저장하지 않은 내용이 있어요. 넘어가면 사라져요.\n\n저장하지 않고 넘어갈까요?")) go();
  };
  const startOwnUpload = () => confirmed ? leaveWork(openOwnUpload) : openOwnUpload();
  const pickUpload = (file: File | undefined) => {
    if (!file || busy) return;
    if (unsaved && uploadInput.current) uploadInput.current.value = "";
    leaveWork(() => void upload(file));
  };
  const siteLocked = Boolean(busy) || pendingSource || (activeStep === "finish" && useSource && !exportReview && !previewError)
      || (entryChoice === "new" && flowState !== "saved")
      || !!newLabel || newType !== DEFAULT_ASSESSMENT_TYPE || unsaved;

  return (
    <div className={styles.wrap} data-testid="risk-ledger" onClickCapture={() => clock.current.click()}>
      <RiskSiteBar organizations={orgs} scope={scope} userId={userId}
        locked={siteLocked}
        onBusy={pending => setBusy(pending ? "workspaces" : "")}
        onSelect={site => select({ ...site, userId, memberName: memberName.current, canAnalyzePhotos })}
        onRename={updated => { setOrgs(updated); setSetupNotice(""); setMessage({ tone: "ok", text: "이름을 바꿨어요. 이미 받은 엑셀에는 전 이름이 그대로 있어요." }); }} />
      {pendingSource && !busy && <button type="button" className={styles.quiet} onClick={() => { resetCycle(""); setEntryChoice(null); }}>처음 화면으로</button>}
      {firstTimeCycle && activeStep !== "start" && (cycles.length > 1 || tasks !== undefined) && !pendingSource && <button type="button" className={styles.link} disabled={siteLocked}
        onClick={() => { resetCycle(""); setEntryChoice(null); requestAnimationFrame(() => cycleSelect.current?.focus()); }}>{cycles.length > 1 ? "다른 평가표 열기" : "처음 화면으로"}</button>}
      {activeStep === "start" && setupNotice && <p role="status" style={{ overflowWrap: "anywhere" }}>{setupNotice}</p>}
      {message && !saveError ? <p ref={message.tone === "error" && firstTimeCycle ? showInView : undefined} style={{ scrollMarginBlock: 16 }}
        className={message.tone === "error" ? styles.error : styles.ok} role="status">{message.text}</p> : null}
      {busy ? <p className={styles.notice}>{activeStep === "finish" ? "처리하고 있어요…" : "처리 중입니다…"}</p> : null}
      <div className={pickingFirstTime ? undefined : styles.workflow}>
        {pickingFirstTime || firstTimeCycle
          ? <FirstTimeMenu current={activeStep} busy={Boolean(busy)} onStep={pickingFirstTime ? undefined : goToStep} />
          : (entryChoice === "upload" || activeStep !== "start" || hasRows) && <RiskWorkflowMenu current={activeStep} steps={steps} onStep={setActiveStep} busy={Boolean(busy)} />}
        <div>
          <div id="risk-step-start" hidden={activeStep !== "start"}>
            {!pickingFirstTime && entryChoice === null && activeStep === "start" && tasks?.[0] && <TodayTasks tasks={tasks} busy={Boolean(busy)}
              onOpen={task => leaveWork(() => void openTask(task))} />}
            {/* 다른 화면으로 나가는 안내라 저장하지 않은 내용이 있으면 띄우지 않는다 */}
            {!pickingFirstTime && entryChoice === null && !unsaved && !newLabel && newType === DEFAULT_ASSESSMENT_TYPE && promo && <div className={styles.startPromo}>{promo}</div>}
            {pickingFirstTime ? firstTimeFlow : <section className={`${styles.block} ${styles.start}`} data-testid="risk-start">
              <h2 className={styles.startQuestion}>어떻게 시작할까요?</h2>
              <div className={styles.choiceCards}>
                <button type="button" aria-pressed={entryChoice === "new"} onClick={() => leaveWork(() => setEntryChoice("new"))} disabled={Boolean(busy)}>
                  <span className={styles.choiceKicker}>{START_CARDS.new.kicker}</span>{" "}
                  <strong>{START_CARDS.new.title}</strong>{" "}
                  <small>업종을 고르면 우리 사업장에서 살펴볼 위험을 제안해요</small>
                </button>
                <button type="button" aria-pressed={entryChoice === "upload"} onClick={startOwnUpload} disabled={Boolean(busy)}>
                  <span className={styles.choiceKicker}>{START_CARDS.upload.kicker}</span>{" "}
                  <strong>{START_CARDS.upload.title}</strong>{" "}
                  <small>엑셀을 올리면 고칠 칸을 짚어 드려요</small>
                </button>
              </div>
              {firstTimeFlow}
              <details className={styles.examples} open={cycles.length > 0}>
                <summary onClick={event => {
                  if (cycles.length && event.currentTarget.parentElement?.hasAttribute("open")) {
                    event.preventDefault();
                    cycleSelect.current?.focus();
                  }
                }}>저장한 평가표 열기</summary>
                <div className={styles.bar}>
                  <label className={styles.field}>
                    <span>회차</span>
                    <select ref={cycleSelect} disabled={Boolean(busy)} value={cycleId} onChange={(e) => { const id = e.target.value; leaveWork(() => void chooseCycle(id)); }} data-testid="cycle-select">
                      <option value="">회차를 골라 주세요</option>
                      {cycles.map((c) => <option key={c.id} value={c.id}>{cycleOptionText(c)}</option>)}
                    </select>
                  </label>
                </div>
              </details>
              <div hidden={entryChoice !== "upload"}>
                {cycle?.status === "confirmed" ? (
                  <p className={styles.notice}>확정된 회차입니다. 새 서식을 올리려면 「저장한 평가표 열기」에서 회차 선택을 해제해 주세요.</p>
                ) : (
                  <div data-testid="risk-upload">
                    <p className={styles.lead}>쓰던 위험성평가 엑셀을 올리면 확인할 칸을 짚어 드리고, 같은 서식으로 돌려드립니다.</p>
                    {bindings.length > 0 ? <p className={styles.notice}>다른 원본을 올리면 새 회차에서 확인합니다.</p> : null}
                    <label className={styles.dropzone} onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); pickUpload(e.dataTransfer.files?.[0]); }}>
                      <strong>엑셀 파일을 여기로 끌어다 놓거나, 눌러서 고르세요</strong>
                      <small>xlsx · 50MB 이하</small>
                      <input ref={uploadInput} type="file" accept=".xlsx" className={styles.srOnly} onChange={(e) => pickUpload(e.target.files?.[0])} disabled={Boolean(busy)} data-testid="start-upload" />
                    </label>
                    <div role="log" aria-label="판독 진행">
                      {uploadProgress.map((line) => <div key={line}>{line}</div>)}
                    </div>
                    {uploadNext ? <p className={styles.next} data-testid="upload-next">다음에 할 일: {uploadNext}</p> : null}
                    <FormExamples />
                  </div>
                )}
              </div>
              <details className={styles.examples} ref={sampleDisclosure}>
                <summary>견본 서식으로 먼저 보기</summary>
                <RiskSampleTrial loginHref="" embedded onOwnUpload={startOwnUpload} />
              </details>
            </section>}
          </div>
          <div id="risk-step-review" hidden={activeStep !== "review"}>
            <h2 className={styles.stepTitle} tabIndex={-1} ref={activeStep === "review" ? stepHeading : undefined}>평가표 확인</h2>
            {pendingSource && registered && proposal && rows ? (
              <section className={styles.block}>
                <h3>시트·영역·열 확인</h3>
                <Fold when={referenceCount > 0 && referenceCount === decisions.length - 1 && decisions.some(d => d.status === "adopted")} title={`참고 시트 ${referenceCount}개는 평가표가 아니라 뺐어요`}>
                <table className={styles.table + " " + styles.sheetChoices}>
                  <thead><tr><th>시트</th><th>분류</th><th>제외 사유</th></tr></thead>
                  <tbody>
                    {decisions.map((d) => (
                      <tr key={d.name}>
                        <td>{d.name}</td>
                        <td>
                          <select aria-label={`${d.name} 분류`} value={d.status} onChange={(e) => setDecision(d.name, { status: e.target.value as SheetDecision["status"] })}>
                            <option value="adopted">채택</option>
                            <option value="excluded">제외</option>
                            <option value="unknown">미확인</option>
                          </select>
                        </td>
                        <td>{d.status === "excluded" ? <input aria-label={`${d.name} 제외 사유`} value={d.reason ?? ""} onChange={(e) => setDecision(d.name, { reason: e.target.value })} placeholder="예: 척도표" /> : null}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                </Fold>

                <div className={styles.bar}>
                  <label className={styles.field}><span>머리행(쉼표)</span><input value={headerRowsText} onChange={(e) => setHeaderRowsText(e.target.value)} /></label>
                  <label className={styles.field}><span>자료 범위에서 제외할 행(쉼표)</span><input value={excludedText} onChange={(e) => setExcludedText(e.target.value)} /></label>
                  <label className={styles.field}><span>자료 시작 행</span><input type="number" value={dataStart} onChange={(e) => setDataStart(Number(e.target.value))} /></label>
                  <label className={styles.field}><span>자료 끝 행</span><input type="number" value={dataEnd} onChange={(e) => setDataEnd(Number(e.target.value))} /></label>
                </div>
                <p className={styles.notice}>
                  「{proposal.sheet}」 {proposal.dims} · 인쇄영역 {proposal.printArea ?? "없음"} · 병합 {proposal.merges} — 행 {rows.lastRow}개 분류:
                  머리 위 {rows.aboveHeader.length} · 머리 {rows.header.length} · 채택 {rows.adopted.length} · 제외 {rows.excluded.length} · 판단 보류 {rows.unresolved.length} · 영역 밖 {rows.outside.length}
                </p>
                <p>실제 위험 문장 열 · {hazardColumn ? `${hazardColumn.col}열 · ${hazardColumn.header}` : "지정 필요"}</p>
                <p>자료 영역 밖·직접 제외한 행 · {[...rows.outside, ...rows.excluded].map((item) => `${item.row}행(${item.reason})`).join(", ") || "없음"}</p>
                <p>원본 판정 기준 · {proposal.sourceCriteria.map((entry) => `${entry.row}행 ${entry.text}`).join(" / ") || (decisions.some((d) => d.name === V0_SHEET_NAMES[1])
                  ? `「${V0_SHEET_NAMES[1]}」 시트에 따로 있어요. 아래 「적용할 판정 기준」이 그 시트와 같은지 확인해 주세요.` : "판독되지 않음 — 적용할 척도를 확인해 주세요.")}</p>
                <label className={styles.field}><span>이번 회차 평가 종류</span>
                  <select value={reviewType ?? proposal.sourceAssessmentType ?? cycle?.assessment_type ?? DEFAULT_ASSESSMENT_TYPE} onChange={(e) => setReviewType(e.target.value as AssessmentType)}>
                    {ASSESSMENT_TYPES.map((type) => <option key={type} value={type}>{ASSESSMENT_TYPE_LABEL[type]}</option>)}
                  </select>
                </label>
                <ScalePicker key={`${registered.sourceFile.id}:${proposal.sheet}:${proposal.binding.headerRows}:${suggestion?.id ?? "none"}`} label="적용할 판정 기준" options={scaleOptions} allowNone defaultValue={suggestion ? `builtin:${suggestion.id}` : "none"} onChoice={setReviewScale} />
                {/* 판독 확인(TOP5-5) — 확신이 낮은 열과 판단 보류 행을 한 목록으로. 아래 열 표에서 고친다 */}
                <RiskReadingChecks items={readingChecks({ sheet: proposal.sheet, columns: columns.filter((c) => proposal.binding.columns.find((p) => p.col === c.col)?.target === c.target), unresolved: rows.unresolved, reusedPrevious: registered.reusedPreviousBinding })} />

                <div className={styles.scroll}>
                  <table className={`${styles.table} ${styles.columnTable}`}>
                    <thead><tr><th>열</th><th>서식 머리글</th><th>앞 자료</th><th>평가표 칸(후보 → 사람 확정)</th></tr></thead>
                    <tbody>
                      {columns.map((c, i) => (
                        <tr key={c.col}>
                          <td>{c.col}</td>
                          <td>{c.header || <span className={styles.muted}>(머리글 없음)</span>}</td>
                          <td className={styles.muted}>{(proposal.samples[c.col] ?? []).map(cellText).filter(Boolean).join(" / ")}</td>
                          <td>
                            <select aria-label={`${c.col}열 평가표 칸`} value={c.target} onChange={(e) => setColumns(columns.map((x, j) => (j === i ? { ...x, target: e.target.value as TargetKey } : x)))}>
                              {TARGET_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                            </select>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                <button type="button" className={styles.quiet} onClick={repropose} disabled={Boolean(busy)}>판독 범위 다시 확인</button>
                {rangeChanged ? <p>수정한 열과 행으로 판독 범위를 다시 확인해 주세요.</p> : null}
                <button type="button" onClick={() => void saveBinding()} disabled={Boolean(busy) || Boolean(saveResult) || Boolean(rangeChanged) || !rows.adopted.length}>연결 확인 · 평가표 저장</button>
                {askTables?.about === tablesAbout && !rangeChanged && activeStep === "review" ? <div ref={showInView} role="group" aria-labelledby="ask-tables" className={styles.notice} style={{ scrollMarginBlock: 16 }}>
                  <strong id="ask-tables">표가 둘 이상 있어 보여요</strong>
                  <p role="status">{askTables.text}</p>
                  <div className={styles.bar}>
                    <button type="button" disabled={Boolean(busy)} onClick={() => { resetCycle(""); openOwnUpload(); }}>파일 나눠 올리기</button>
                    <button type="button" disabled={Boolean(busy)} onClick={() => void saveBinding(true)}>확인했어요, 그대로 저장</button>
                  </div>
                </div> : null}

              </section>
            ) : null}

            {saveError && <p ref={showInView} style={{ scrollMarginBlock: 16 }} className={styles.error} role="status">{saveError}</p>}
            {saveResult ? <p className={styles.ok} role="status">{saveResult}</p> : null}
            {hasRows ? (
              <section className={styles.block}>
                <h3>평가표({assessments.length}행)</h3>
                {scalesInUse.map((scale) =>
                  <CycleCriteriaInput onDirty={markForm("review:" + scale.id)} key={`${scale.id}:${JSON.stringify(scale.acceptableBoundary)}`} scale={scale}
                    disabled={Boolean(busy)} readOnly={cycle?.status === "confirmed"} onSave={(boundary) => void saveCriteria(scale, boundary)} />)}
                {!assessments.some((row) => row.scaleId) && <>
                  <p>이 회차에 적용한 척도가 없습니다.</p>
                  {cycle?.status === "draft" && <CycleScalePicker onDirty={markForm("review-scale")} key={cycleId} options={scaleOptions} disabled={Boolean(busy)} onApply={applyCycleScale} />}
                </>}
                <p>평가 종류 · {ASSESSMENT_TYPE_LABEL[cycle?.assessment_type as AssessmentType] ?? "미확인"}</p>
                {bindings.map((binding) => <div key={binding.sheet}>
                  <p>{binding.sheet} · 실제 위험 문장 열 {binding.columns.find((column) => column.target === "field:hazard")?.col ?? "미확인"}</p>
                  <p>제외한 행 · {[...(binding.rowClassification?.outside ?? []), ...(binding.rowClassification?.excluded ?? [])].map((item) => item.row).join(", ") || "없음"}</p>
                  <p>원본 판정 기준 · {binding.rowClassification?.sourceCriteria?.map((item) => `${item.row}행 ${item.text}`).join(" / ") || "저장된 판독 근거 없음"}</p>
                </div>)}
                {preview ? <RiskSheetPreview {...preview} focus={null} /> : <ul>{assessments.map((row) => <li key={row.id}>{row.fields.task} · {row.fields.hazard}</li>)}</ul>}
                <button type="button" onClick={() => void run("quality", openResults)} disabled={Boolean(busy)}>점검 결과 보기</button>
              </section>
            ) : null}
          </div>
          <div id="risk-step-results" hidden={activeStep !== "results"}>
            <h2 className={styles.stepTitle} tabIndex={-1} ref={activeStep === "results" ? stepHeading : undefined}>점검 결과</h2>
            {cycle && quality ? (
              <section className={styles.block} data-testid="risk-quality">
                <p className={styles.muted}>
                  규칙으로만 점검합니다. 꼭 고칠 것이 남으면 {quality.policy === "block" ? "확정할 수 없습니다" : "사유를 적어야 확정됩니다"}.
                  행을 짚은 카드의 문장을 누르면 해당 행을 엽니다. 「이 칸 보기」로 원본 서식의 칸을 볼 수 있습니다.
                </p>
                <button type="button" onClick={() => void run("quality", async () => {
                  const qual = await refreshLifecycle();
                  if (qual) sendUsage(scope, "quality_run", { warningCount: usageWarningCount(qual), rowCount: assessments.length, cycleId });
                })} disabled={Boolean(busy)}>다시 점검</button>
                <RiskResultBoard
                  cards={cards}
                  baseline={baseline}
                  preview={preview}
                  focus={focus}
                  onFocus={openSourceCell}
                  onEdit={(id) => {
                    if (busy) return;
                    jumpRow.current = id;
                    setActiveStep("fix");
                  }}
                  testId="quality-findings"
                />
                {focus && preview ? <button type="button" disabled={Boolean(busy)} onClick={() => {
                  const selected = assessments.find((row) => row.anchorSheet === preview.sheet && row.anchorRow === focus.row);
                  if (selected) {
                    jumpRow.current = selected.id;
                    setActiveStep("fix");
                  }
                }}>{preview.sheet} {focus.col}{focus.row}행 고치기</button> : null}
              </section>
            ) : null}

            <div className={styles.bar}>
              <button type="button" onClick={() => setActiveStep("fix")} disabled={Boolean(busy)}>고치기로</button>
              <button type="button" onClick={() => setActiveStep("finish")} disabled={Boolean(busy)}>확정·내려받기로</button>
            </div>
          </div>
          <div id="risk-step-fix" hidden={activeStep !== "fix"} key={draftVersion} className={firstTimeCycle ? styles.onePath : undefined}>
            <h2 className={styles.stepTitle} tabIndex={-1} ref={activeStep === "fix" ? stepHeading : undefined}>{firstTimeCycle ? "정하기" : "고치기"}</h2>
            {firstTimeCycle && quality && cycle && <>
              <p role="status">{createdSummary || `위험 ${assessments.length}개`}</p>
              <Review dirtyRows={dirtyRows} setDirtyRows={setDirtyRows} setBulkDirty={setBulkDirty} key={cycleId} rows={assessments} quality={quality} scales={cycleScales} confirmed={confirmed}
                busy={Boolean(busy)} focus={focusRisk} scope={scope} cycleId={cycleId} summary={assignmentSummary}
                save={async (row, save) => Boolean(await saveRisk(row, save))}
                update={row => {
                  setDownload(null);
                  setAssessments(all => all.map(a => a.id === row.id ? { ...a, ...row } : a));
                }}
                refresh={async () => acceptQuality(cycleId, await call<Quality>("GET", "quality", undefined, { ...scope, cycleId }))}
                lock={active => setBusy(active ? "bulk" : "")} />
              <details><summary>위험성 기준 바꾸기</summary>
                {dirtyRows.length > 0 && <p role="alert">저장 안 한 줄을 먼저 저장해 주세요.</p>}
                <fieldset disabled={dirtyRows.length > 0 || Boolean(busy)}>
                {(scalesInUse.length ? scalesInUse : cycleScales).map(scale => <CycleCriteriaInput key={JSON.stringify([scale.id,scale.acceptableBoundary])} onDirty={markForm(scale.id ?? "criteria")} scale={scale} disabled={Boolean(busy)}
                  readOnly={confirmed} onSave={boundary => void saveCriteria(scale, boundary)} />)}
                {!confirmed && <CycleScalePicker onDirty={markForm("scale")} testId="cycle-scale" options={scaleOptions} disabled={Boolean(busy)} onApply={applyCycleScale} />}
                </fieldset>
              </details>
              <details><summary>남은 것 자세히 보기</summary>
                {!qualityStale && quality.findings.map((finding, i) => <p key={i}>{finishFindingText(finding.message)}</p>)}
                <button type="button" disabled={Boolean(busy)} onClick={() => void run("quality", () => refreshLifecycle())}>다시 불러오기</button>
              </details>
            </>}
            {hasResult && !firstTimeCycle ? (
              <details className={styles.examples}>
                <summary>회차 설정</summary>
                <div className={styles.bar}>
                  <label className={styles.field}>
                    <span>평가 종류</span>
                    <select disabled={Boolean(busy)} value={newType} onChange={(e) => setNewType(e.target.value as AssessmentType)} data-testid="cycle-type">
                      {ASSESSMENT_TYPES.map((t) => <option key={t} value={t}>{ASSESSMENT_TYPE_LABEL[t]}</option>)}
                    </select>
                  </label>
                  <label className={styles.field}>
                    <span>새 회차 이름</span>
                    <input value={newLabel} onChange={(e) => setNewLabel(e.target.value)} placeholder={cycleLabelPlaceholder(kstToday(), cycles.map((c) => c.cycle_label), newType)} />
                  </label>
                  <button type="button" onClick={() => leaveWork(() => void createCycle())} disabled={!newLabel.trim() || Boolean(busy)}>회차 만들기</button>
                </div>
              </details>
            ) : null}
            {cycle ? (
              <section className={styles.block}>
                {!firstTimeCycle && <>
                <h3>평가표({assessments.length}행)</h3>
                {!confirmed ? (
                  <p className={styles.notice} data-testid="fix-guide">
                    할 일: 줄마다 위험성(상·중·하)·담당자·개선 예정일을 정하고, 허용할 수 있는지 고르세요. 아래 「행별 담당·기한·개선 후 위험성」에서 한 줄씩 저장합니다.
                  </p>
                ) : null}
                {/* 휴대폰: 표 대신 줄마다 카드 한 장 — 안 정한 줄을 먼저, 누르면 그 줄 편집기(261202 재홍님 「옆으로 넘친다」) */}
                <ul className={styles.fixCards} data-testid="fix-cards">
                  {[...assessments.entries()].sort(([, x], [, y]) => Number(!needsDecision(x)) - Number(!needsDecision(y))).map(([i, a]) => (
                    <li key={a.id}>
                      <button type="button" className={styles.rowCard} onClick={() => openRowEditor(a.id)} disabled={Boolean(busy)}>
                        <span className={styles.rowCardMeta}>{rowLabel(a.anchorRow, i + 1)} · {[a.fields.process, a.fields.task].filter(Boolean).join(" · ") || "작업 미기재"}</span>
                        <strong>{a.fields.hazard || "위험요인 미기재"}</strong>
                        <span className={styles.rowCardTags}>
                          <span>위험성 {cellText(a.scale.riskLevel) || "—"}</span>
                          <span>담당 {a.fields.owner || "—"}</span>
                          {needsDecision(a) && !confirmed ? <span className={styles.rowCardTodo}>정할 것</span> : null}
                        </span>
                      </button>
                      <div className={styles.cardAcceptance}>
                        <span>허용 가능 여부</span>
                        <AcceptanceInput onDirty={markForm("condition:" + a.id)} key={JSON.stringify([a.acceptable, a.fields.acceptanceCondition])}
                          label={`${rowLabel(a.anchorRow, i + 1)} 허용 가능 여부`} value={a.acceptable} condition={a.fields.acceptanceCondition ?? ""}
                          readOnly={confirmed} disabled={Boolean(busy)}
                          draft={acceptanceDrafts[a.id]} onDraft={draft => setAcceptanceDrafts(all => ({ ...all, [a.id]: draft }))}
                            onSave={(value, condition) => void setAcceptable(a, value, condition)} />
                      </div>
                    </li>
                  ))}
                </ul>
                <div className={`${styles.scroll} ${styles.tall} ${styles.fixTable}`}>
                  <table className={styles.table}>
                    <thead><tr><th>행</th><th>작업</th><th>유해·위험요인</th><th>개선대책</th><th>위험성</th><th>허용 가능 여부</th><th>담당자</th>{confirmed ? <th>위험요인 ID</th> : null}</tr></thead>
                    <tbody>
                      {assessments.map((a, i) => (
                        <tr key={a.id} id={cycle.status === "confirmed" ? `risk-edit-${a.id}` : undefined} tabIndex={cycle.status === "confirmed" ? -1 : undefined}>
                          <td>{rowLabel(a.anchorRow, i + 1)}</td>
                          <td>{[a.fields.process, a.fields.task, a.fields.taskDetail].filter(Boolean).join(" · ")}
                            {isNonRoutineTask(a.fields.taskType) && <strong> · 비정형 작업</strong>}</td>
                          <td>{a.fields.hazard}</td>
                          <td className={styles.preLine}>{a.fields.controlMeasure}</td>
                          <td>{cellText(a.scale.riskLevel)}</td>
                          <td>
                            <AcceptanceInput onDirty={markForm("table-condition:" + a.id)} key={JSON.stringify([a.acceptable, a.fields.acceptanceCondition])}
                              label={`${rowLabel(a.anchorRow, i + 1)} 허용 가능 여부`} value={a.acceptable} condition={a.fields.acceptanceCondition ?? ""}
                              readOnly={cycle.status === "confirmed"} disabled={Boolean(busy)}
                              draft={acceptanceDrafts[a.id]} onDraft={draft => setAcceptanceDrafts(all => ({ ...all, [a.id]: draft }))}
                            onSave={(value, condition) => void setAcceptable(a, value, condition)} />
                          </td>
                          <td>{a.fields.owner}</td>
                          {confirmed ? <td className={styles.mono}>{a.hazardId ? a.hazardId.slice(0, 8) : ""}</td> : null}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                {assessments.length > 0 ? (
                  <section className={styles.fieldset} data-testid="risk-level-input">
                    <h3>행별 담당·기한·개선 후 위험성</h3>
                <p className={styles.muted} data-testid="scale-suggestion">
                  {fromForm ? (suggestion ? `서식에서 읽은 제안: ${scaleOptions?.builtins.find((s) => s.key === suggestion.id)?.name ?? suggestion.id} (${suggestion.reason})` : "서식에서 척도를 읽지 못했습니다(위험성 칸이 비었거나 표기가 내장 척도와 다름)") : FIRST_TIME_SCALE_NOTE}
                </p>
                    <p className={styles.notice}>
                      이 회차 척도: {cycleScales.length ? cycleScales.map((s) => `${s.name}(${assessments.filter((a) => a.scaleId === s.id).length}행)`).join(", ") : "없음"}
                      {assessments.some((a) => !a.scaleId) ? ` · 척도 없는 행 ${assessments.filter((a) => !a.scaleId).length}` : ""}
                    </p>
                    {cycle.status !== "confirmed" ? (
                      <CycleScalePicker onDirty={markForm("scale")} testId="cycle-scale" options={scaleOptions} disabled={Boolean(busy)} onApply={applyCycleScale} />
                    ) : null}
                    {cycle.status !== "confirmed"
                      ? assessments.map((a, i) => (
                          <div key={a.id} id={`risk-edit-${a.id}`} tabIndex={-1}>
                          <RowRiskEditor
                            key={`${a.scaleId}:${JSON.stringify(a.scale)}:${JSON.stringify(a.ops ?? {})}:${JSON.stringify({ ...a.fields, acceptanceCondition: undefined })}`}
                            row={a}
                            onDirty={dirty => setDirtyRows(ids => dirty === ids.includes(a.id) ? ids : dirty ? [...ids, a.id] : ids.filter(id => id !== a.id))}
                            order={i + 1}
                            scale={cycleScales.find((s) => s.id === a.scaleId) ?? null}
                            disabled={Boolean(busy)}
                            onSave={async save => { await saveRisk(a, save); }}
                          />
                          </div>
                        ))
                      : null}
                  </section>
                ) : null}
                {assessments.length > 0 ? (
                  <fieldset className={styles.fieldset} data-testid="risk-confirm-record">
                    <legend>{confirmed ? "실시 시기·담당자" : "확정 전 기록 — 실시 시기·담당자(시행규칙 제37조의4제1항)"}</legend>
                    <div className={styles.bar}>
                      <label className={styles.field}><span>실시 시작일</span><input type="date" readOnly={confirmed} value={recordDraft.conductedFrom} onChange={(e) => setRecordDraft({ ...recordDraft, conductedFrom: e.target.value })} /></label>
                      <label className={styles.field}><span>실시 끝날</span><input type="date" readOnly={confirmed} value={recordDraft.conductedTo} onChange={(e) => setRecordDraft({ ...recordDraft, conductedTo: e.target.value })} /></label>
                      <label className={styles.field}><span>평가 담당자</span><input readOnly={confirmed} value={recordDraft.personInCharge} maxLength={100} onChange={(e) => setRecordDraft({ ...recordDraft, personInCharge: e.target.value })} placeholder="예: 안전관리자" /></label>
                      {!confirmed && <button type="button" onClick={saveRecord} disabled={Boolean(busy)}>실시 시기·담당자 저장</button>}
                    </div>
                  </fieldset>
                ) : null}
                </>}
                <Fold when={firstTimeCycle} title="회의에서 정한 것 적기">
                {assessments.length > 0 ? (
                  <fieldset className={styles.fieldset} data-testid="risk-decision">
                    <legend>회의 결정(상태·확인자·근거 — 허용 가능 여부는 위 표에서 행마다)</legend>
                    {!confirmed && <div className={styles.bar}>
                      <label className={styles.field}>
                        <span>회의</span>
                        <select value={decisionDraft.meetingKind} onChange={(e) => setDecisionDraft({ ...decisionDraft, meetingKind: e.target.value })}>
                          {MEETING_KINDS.map((m) => <option key={m.key} value={m.key}>{m.label}</option>)}
                        </select>
                      </label>
                      <label className={styles.field}><span>회의일</span><input type="date" value={decisionDraft.meetingOn} onChange={(e) => setDecisionDraft({ ...decisionDraft, meetingOn: e.target.value })} /></label>
                      <label className={styles.field}>
                        <span>결정 대상</span>
                        <select value={decisionDraft.assessmentId} onChange={(e) => setDecisionDraft({ ...decisionDraft, assessmentId: e.target.value })}>
                          <option value="">회차 전체</option>
                          {assessments.map((a, i) => <option key={a.id} value={a.id}>{rowLabel(a.anchorRow, i + 1)} · {cellText(a.fields.hazard)}</option>)}
                        </select>
                      </label>
                      <label className={styles.field}>
                        <span>결정</span>
                        <select value={decisionDraft.status} onChange={(e) => setDecisionDraft({ ...decisionDraft, status: e.target.value })}>
                          {DECISION_STATUSES.map((s) => <option key={s.key} value={s.key}>{s.label}</option>)}
                        </select>
                      </label>
                      <label className={styles.field}><span>결정 내용</span><input value={decisionDraft.decision} maxLength={2000} onChange={(e) => setDecisionDraft({ ...decisionDraft, decision: e.target.value })} /></label>
                      <label className={styles.field}><span>결정 확인자</span><input value={decisionDraft.confirmedByName} maxLength={100} onChange={(e) => setDecisionDraft({ ...decisionDraft, confirmedByName: e.target.value })} /></label>
                      <label className={styles.field}><span>결정 근거</span><input value={decisionDraft.basis} maxLength={2000} onChange={(e) => setDecisionDraft({ ...decisionDraft, basis: e.target.value })} placeholder="예: 회의록 2쪽" /></label>
                      <button type="button" onClick={addDecision} disabled={!decisionDraft.confirmedByName.trim() || !decisionDraft.basis.trim() || Boolean(busy)}>결정 기록</button>
                    </div>}
                    {decisionList.length ? (
                      <ul className={styles.findings}>
                        {decisionList.map((d) => (
                          <li key={d.id}>
                            결정 · {labelOf(DECISION_STATUSES, d.status)} · {d.meeting_kind ? labelOf(MEETING_KINDS, d.meeting_kind) : "회의 미기재"} {d.meeting_on ?? ""} · {d.assessment_id ? `${rowLabel(assessments.find((a) => a.id === d.assessment_id)?.anchorRow, orderOf(d.assessment_id))}` : "회차 전체"} · {d.decision} · 확인 {d.confirmed_by_name} · 근거 {d.basis}
                          </li>
                        ))}
                      </ul>
                    ) : null}
                  </fieldset>
                ) : null}
                </Fold>
              </section>
            ) : null}
            {(!firstTimeCycle || !confirmed) && <Fold when={firstTimeCycle} title="위험 더하기">
              {firstTimeCycle && <form key={cycleId} className={styles.bar}
                onChange={event => markForm("risk")([...new FormData(event.currentTarget).values()].some(Boolean))}
                onReset={() => markForm("risk")(false)} onSubmit={async event => {
                event.preventDefault();
                const form = event.currentTarget;
                const data = new FormData(form);
                const process = String(data.get("process")).trim();
                const hazard = String(data.get("hazard")).trim();
                const measure = String(data.get("measure")).trim();
                if (!process || !hazard || !measure) {
                  setMessage({ tone: "error", text: "일, 위험, 대책을 모두 적어 주세요." });
                  return;
                }
                if (await addRisk(hazard, measure, process)) form.reset();
              }}>
                <label className={styles.field} style={{ flexBasis: "100%" }}>일<input name="process" style={{ width: "100%" }} list="risk-work-names" placeholder="고르거나 새 일 이름을 적어 주세요" required disabled={Boolean(busy)} /></label>
                <datalist id="risk-work-names">
                  {[...new Set(assessments.map(({ fields }) => fields.task?.trim() || fields.process?.trim()).filter(Boolean))]
                    .map(name => <option key={name} value={name} />)}
                </datalist>
                <label className={styles.field}>위험<textarea name="hazard" required disabled={Boolean(busy)} /></label>
                <label className={styles.field}>대책<textarea name="measure" required disabled={Boolean(busy)} /></label>
                <button type="submit" disabled={Boolean(busy)}>더하기</button>
                <button type="reset" disabled={Boolean(busy)}>지우기</button>
              </form>}
              <Fold when={firstTimeCycle && Boolean(canAnalyzePhotos)} title="사진으로 위험 더하기">
                {canAnalyzePhotos ? <RiskPhotoHazardPanel onDirty={markForm("photo")} key={`${cycleId}:${confirmed}`} disabled={!cycle || confirmed || Boolean(busy)}
                  readAccessToken={readPhotoAccessToken}
                  onView={(rowCount) => sendUsage(scope, "photo_suggest_view", { cycleId, rowCount })}
                  onAdd={addRisk}
                /> : firstTimeCycle ? null : <p className={styles.notice}>사진 분석은 현재 초대 회원만 쓸 수 있어요.</p>}
              </Fold>
            </Fold>}
            <Fold when={firstTimeCycle} title="조치 진행 적기">
            {cycle && assessments.length > 0 ? (
              <section className={styles.block} data-testid="risk-actions" data-today="overdue_actions">
                <h2 tabIndex={-1}>조치({actions.length}건)</h2>
                {!confirmed && lateRows.length > 0 && <div data-testid="late-rows">
                  <p>평가표 줄에 적은 기한이 지났어요. 끝났으면 완료일을, 아니면 새 기한을 적어 주세요.</p>
                  {lateRows.map(row => <div className={styles.bar} key={row.id}><span>{cellText(row.fields.hazard)}</span>
                    <button type="button" disabled={Boolean(busy)} onClick={() => firstTimeCycle ? setFocusRisk({ id: row.id, field: "기한" }) : openRowEditor(row.id)}>이 줄 고치기</button></div>)}
                </div>}
                {cycle.status !== "confirmed" ? (
                  <div className={styles.bar}>
                    <label className={styles.field}>
                      <span>대상 행</span>
                      <select value={actionDraft.assessmentId} onChange={(e) => setActionDraft({ ...actionDraft, assessmentId: e.target.value, measure: "", controlStage: "" })}>
                        <option value="">골라 주세요</option>
                        {assessments.map((a, i) => <option key={a.id} value={a.id}>{rowLabel(a.anchorRow, i + 1)} · {cellText(a.fields.hazard)}</option>)}
                      </select>
                    </label>
                    <ControlStageInput source={assessments.find((row) => row.id === actionDraft.assessmentId)?.fields.controlMeasure ?? ""} value={actionDraft.controlStage}
                      onStage={(controlStage) => setActionDraft({ ...actionDraft, controlStage })}
                      onProposal={(proposal) => setActionDraft({ ...actionDraft, ...proposal })} />
                    <label className={styles.field}><span>개선대책</span><input value={actionDraft.measure} onChange={(e) => setActionDraft({ ...actionDraft, measure: e.target.value })} /></label>
                    <label className={styles.field}><span>담당</span><input value={actionDraft.owner} onChange={(e) => setActionDraft({ ...actionDraft, owner: e.target.value })} /></label>
                    <label className={styles.field}><span>개선 예정일</span><input type="date" value={actionDraft.dueOn} onChange={(e) => setActionDraft({ ...actionDraft, dueOn: e.target.value })} /></label>
                    <button type="button" onClick={addAction} disabled={!actionDraft.assessmentId || !actionDraft.measure.trim() || !actionDraft.controlStage || Boolean(busy)}>조치 추가</button>
                  </div>
                ) : null}
                {actions.length ? (
                  <>
                    <div className={styles.bar}>
                      <label className={styles.field}><span>증빙(쉼표로 구분)</span><input value={eventDraft.evidence} onChange={(e) => setEventDraft({ ...eventDraft, evidence: e.target.value })} placeholder="예: 사진-01" /></label>
                      <label className={styles.field}><span>효과 확인자</span><input value={eventDraft.checkedBy} onChange={(e) => setEventDraft({ ...eventDraft, checkedBy: e.target.value })} /></label>
                      <label className={styles.field}><span>효과 확인일</span><input type="date" value={eventDraft.checkedOn} onChange={(e) => setEventDraft({ ...eventDraft, checkedOn: e.target.value })} /></label>
                    </div>
                    <ul className={styles.findings}>
                      {actions.map((a) => (
                        <li key={a.id}>
                          <strong>{ACTION_STATUS_LABELS[a.status]}</strong> · {a.measure} · {a.control_stage ? CONTROL_STAGE_LABELS[a.control_stage] : "단계 미기재"} · {a.owner || "담당 없음"} · {a.due_on ?? "기한 없음"} · 이력 {a.events.length}
                          <div className={styles.bar}>
                            {a.allowedNext.map((s) => <button key={s} type="button" onClick={() => void moveAction(a, s)} disabled={Boolean(busy)}>{ACTION_STATUS_LABELS[s]}(으)로</button>)}
                          </div>
                        </li>
                      ))}
                    </ul>
                  </>
                ) : null}
              </section>
            ) : null}
            </Fold>
            {firstTimeCycle ? <div className={styles.stickyActions}>
              {showFinishBlock && finishBlock && <p role="alert" className={styles.error}>{finishBlock}</p>}
              <button id="first-review-finish" type="button" onClick={() => goToStep("finish")} disabled={Boolean(busy)}>확인하고 받기</button>
            </div> : <>
            <button type="button" onClick={() => void run("quality", openResults)} disabled={Boolean(busy)}>수정 후 다시 점검</button>
              <button type="button" onClick={() => setActiveStep("finish")} disabled={Boolean(busy)}>확정·내려받기로</button>
            </>}
          </div>
          <div id="risk-step-finish" hidden={activeStep !== "finish"}>
            {cycle && <section key={cycle.id} className={firstTimeCycle ? styles.finish + " " + styles.onePath : styles.finish}>
              <header className={styles.finishHead}>
                <div className={confirmed ? styles.settled : undefined}><p>{siteName} · {cycle.cycle_label}</p>
                  {confirmed && <strong>쉽네.</strong>}
                  <h2 tabIndex={-1} ref={activeStep === "finish" ? stepHeading : undefined}>평가표가 준비됐어요</h2>
                </div>
                {busy && <span className={styles.srOnly} id="finish-busy">앞선 요청을 처리하고 있어요.</span>}
                {!firstTimeCycle && <div className={styles.bar}>
                  {/* 받기 단추보다 먼저 읽혀야 예전 내용을 모르고 받지 않는다 */}
                  {unsavedRows > 0 && <p role="status" id="excel-stale-rows">저장하지 않은 줄 {unsavedRows}개는 엑셀에 이전 내용으로 나가요.</p>}
                  {!useSource && recordDirty && <p role="status" id="excel-stale-record">저장하지 않은 실시 시기나 담당자는 엑셀에 이전 내용으로 나가요.</p>}
                  {bindings.length > 0 && <label className={styles.field}>엑셀 서식<select value={format} disabled={Boolean(busy)} onChange={e => {
                    setFormat(e.target.value === "standard" ? "standard" : "source");
                    setDownload(null);
                  }}>
                    <option value="source">같은 서식</option><option value="standard">기본 서식</option>
                  </select></label>}
                  <button type="button" className={styles.finishPrimary} data-testid={useSource ? undefined : "standard-export"}
                    aria-describedby={!hasRows || (useSource && !exportReview) ? "excel-hint" : busyHint ?? ([unsavedRows > 0 && "excel-stale-rows", !useSource && recordDirty && "excel-stale-record"].filter(Boolean).join(" ") || undefined)} disabled={!hasRows || Boolean(busy) || (useSource && !exportReview)} onClick={useSource ? exportWorkbook : exportStandard}>
                    {busy === "standard-export" || busy === "export" ? "만드는 중…" : "엑셀 받기"}
                  </button>
                  {download && renderRetry(download, "엑셀 다시 받기", setDownload)}
                  {(!hasRows || (useSource && !exportReview)) && <p id="excel-hint">{!hasRows ? "평가 행을 먼저 추가해 주세요." : "원본과 바뀐 칸을 먼저 확인해요."}</p>}
                  {lastExcel && <p>마지막으로 받은 파일 · {lastExcel} (한국 시각)</p>}
                </div>}
                {useSource && bindings.some(item => item.standard) &&
                  <p className={styles.finishConflict}>「같은 서식」은 위험성평가표 시트만 바꿔요. 표지와 개선대책 실행, 참여 기록 같은 다른 시트는 올린 파일 그대로예요.
                    모두 맞추려면 「기본 서식」으로 받아 주세요. 대신 올린 파일에만 적은 값(확인자 등)은 빠져요.</p>}
                {confirmed && !firstTimeCycle && confirmedMaterials}
                {useSource && Boolean(exportReview?.conflicts.length) && <p className={styles.finishConflict}>
                  원본에서 바꿀 수 없는 칸이 있어요. <a href="#finish-changes">변경 내용 보기</a>
                </p>}
              </header>
              {firstTimeCycle && quality && <>
                <Finish rows={assessments} quality={qualityStale ? { ...quality, findings: [] } : quality} busy={Boolean(busy)} confirmed={confirmed}
                  record={recordDraft} changeRecord={next => {
                    if (!heldPicked && next.conductedFrom) {
                      setPartDraft(old => ({ ...old, heldAt: next.conductedFrom }));
                      setJoinStart(old => ({ ...old, heldAt: next.conductedFrom }));
                    }
                    setRecordDraft(next);
                  }}
                  join={partDraft} changeJoin={next => { if (next.heldAt !== undefined) setHeldPicked(true); setPartDraft(old => ({ ...old, ...next })); }}
                  onReasonChange={setReasonDirty}
                  joined={hasParticipation}
                  name={confirmName} changeName={setConfirmName} date={completedOn} changeDate={setCompletedOn}
                  save={saveRecord} go={finishFirst} edit={target => { setFocusRisk(target); setActiveStep("fix"); }} />
                {download && renderRetry(download, "엑셀 다시 받기", setDownload)}
                {lastExcel && <p>마지막으로 받은 파일 · {lastExcel} (한국 시각)</p>}
                {confirmed && confirmedMaterials}
              </>}
              {firstTimeCycle && reportInbox}
              <Fold when={firstTimeCycle} title="참여·공유·교육 기록과 보존 항목">
              <section className={styles.finishProgress} aria-label="기록 진행">
                {anonymousReports > 0 && <p className={styles.muted}>익명 제보 {anonymousReports}건(참여자 확인 불가)</p>}
                <strong>참여·공유·교육 기록 3가지 중 {done.filter(Boolean).length}가지 남김</strong>
                <div>{["근로자 참여", "결과 공유", "교육"].map((name, i) => <span key={name} data-complete={done[i]}>{done[i] && <span aria-hidden="true">✓ </span>}{name}<small className={styles.srOnly}>{done[i] ? " 완료" : " 미완료"}</small></span>)}</div>
                {/* 노동부 안내서(2026.12.) 61쪽 — 판정하지 않고 보존 항목 이름만 안내한다. */}
                <p className={styles.muted}>평가 결과는 실시 시기·담당자, 참여 노동자·노동자대표, 유해·위험 요인, 위험성 수준 결정 결과, 개선대책 수립 내용·이행 결과를 남기고, 개선대책 수립을 마친 다음 날부터 3년 보존해요.</p>
                {retention.length > 0 && <p aria-label="보존 항목 입력 확인">보존 항목 입력 확인 · {retention.filter(item => item.recorded).length}/5 — {retention.map(({ label, recorded }) => `${label} ${recorded ? "입력됨" : "확인 필요"}`).join(" · ")}. 입력된 칸만 봐요. 참여한 사람을 확인할 명단·서명부는 따로 보관해 주세요.</p>}
              </section>
              {!firstTimeCycle && reportInbox}
              <div className={styles.finishGrid}>
                <section className={styles.finishPaper}>
                  <h3>평가표 첫 장</h3>
                  <div className={styles.desktopPaper}>{sheetPreview}</div>
                  <details className={styles.mobilePaper}><summary>첫 장 미리보기 · 크게 보기</summary>{sheetPreview}</details>
                </section>
                <section data-testid="risk-records" aria-label="근로자 참여·공유 기록" className={styles.finishRecords}>
                  <h3>이 문서로 할 수 있는 일</h3>
                  <article>
                    <div className={styles.finishRowHead}><h4>근로자 참여</h4>{badge(done[0], Boolean(receipts.pre || receipts.final))}</div>
                    {!confirmed && <>
                      <div className={styles.bar}>{meetingReview}{meetingFinal}</div>
                      <p id="final-hint">회의 후 확정본은 <span>평가를 확정하면 받을 수 있어요</span>.</p>
                    </>}
                    {recordTrace("participation")}
                    {recordWarnings("RQ-P")}
                    <details ref={participantPanel}><summary>근로자 참여 기록하기</summary>
                      <p>참석한 사람의 역할과 인원을 저장하면 참여 기록에 남아요. 회의자료에는 아직 표시되지 않아요.</p>
                <fieldset className={styles.bar} disabled={Boolean(busy)}>
                  <label className={styles.field}>
                    <span>참여 단계</span>
                    <select value={partDraft.stage} onChange={(e) => setPartDraft({ ...partDraft, stage: e.target.value })}>
                      {PARTICIPATION_STAGES.map((s) => <option key={s.key} value={s.key}>{s.label}</option>)}
                    </select>
                  </label>
                  <label className={styles.field}>
                    <span>방법</span>
                    <select value={partDraft.method} onChange={(e) => setPartDraft({ ...partDraft, walkthroughExceptionReason: "", methodDetail: e.target.value === partDraft.method ? partDraft.methodDetail : "", method: e.target.value })}>
                      {PARTICIPATION_METHODS.map((s) => <option key={s.key} value={s.key}>{s.label}</option>)}
                    </select>
                  </label>
                  <label className={styles.field}><span>참여한 날</span><input type="date" value={partDraft.heldAt} onChange={(e) => { setHeldPicked(true); setPartDraft({ ...partDraft, heldAt: e.target.value }); }} /></label>
                  <label className={styles.field}><span>참석 인원</span><input type="number" min={0} value={partDraft.participantCount} onChange={(e) => setPartDraft({ ...partDraft, participantCount: e.target.value })} /></label>
                  <label className={styles.field}><span>참석 역할</span><input value={partDraft.participantRoles} onChange={(e) => setPartDraft({ ...partDraft, participantRoles: e.target.value })} /></label>
                  <label className={styles.field}>
                    <span>근로자대표 참여</span>
                    <select value={partDraft.workerRepParticipated} onChange={(e) => setPartDraft({ ...partDraft, workerRepParticipated: e.target.value })}>
                      <option value="">미기재</option>
                      <option value="true">참여</option>
                      <option value="false">불참</option>
                    </select>
                  </label>
                  <label className={styles.field}><span>근로자대표 참여 요구</span>
                    <select value={partDraft.workerRepRequested} onChange={(e) => setPartDraft({ ...partDraft, workerRepRequested: e.target.value })}>
                      <option value="">미기재</option><option value="true">요구함</option><option value="false">요구 없음</option>
                    </select>
                  </label>
                  <label className={styles.field}><span>근로자대표와 협의한 일정·범위·방법</span>
                    <input value={partDraft.consultation} maxLength={1500} onChange={e => setPartDraft({ ...partDraft, consultation: e.target.value })} />
                  </label>
                  {partDraft.method !== "site_walkthrough" && <label className={styles.field}><span>순회 점검을 못 한 사정(해당 시)</span>
                    <input value={partDraft.walkthroughExceptionReason} maxLength={1000} onChange={e => setPartDraft({ ...partDraft, walkthroughExceptionReason: e.target.value })} />
                  </label>}
                  {partDraft.method === "other" ? <label className={styles.field}><span>참여 방법 설명</span><input value={partDraft.methodDetail} onChange={(e) => setPartDraft({ ...partDraft, methodDetail: e.target.value })} /></label> : null}
                  <details><summary aria-label="근로자 참여 기록 증빙 위치 바꾸기">증빙 위치 바꾸기</summary><label className={styles.field}><span>참여 증빙 위치(회의록 등)</span><input value={partDraft.note} maxLength={2000} onChange={(e) => setPartDraft({ ...partDraft, note: e.target.value })} /></label></details>
                  <button type="button" onClick={addParticipation} aria-describedby="part-save-hint" disabled={!partDraft.heldAt || (firstTimeCycle ? !hasParticipants : partDraft.participantCount === "") || Boolean(busy)}>참여 기록 추가</button>
                </fieldset>
                      <p id="part-save-hint">참여한 날과 인원을 적은 뒤 저장해 주세요. 저장할 때마다 참여 기록이 하나씩 추가돼요.</p>
                      {participation.map(p => <p key={p.id}>{kstDate(p.held_at)} · {labelOf(PARTICIPATION_STAGES, p.stage)} · {labelOf(PARTICIPATION_METHODS, p.method)} · {p.anonymous ? "익명 참여" : `${p.participant_roles} ${p.participant_count}명`} · 근로자대표 요구 {p.worker_rep_requested == null ? "미기재" : p.worker_rep_requested ? "있음" : "없음"}{` · 참여 ${p.worker_rep_participated === true ? "확인" : p.worker_rep_participated === false ? "불참" : "미기재"}`}{p.walkthrough_exception_reason ? ` · 순회 점검 못 한 사정: ${p.walkthrough_exception_reason}` : ""} {p.note} {!p.fromWorkerReport && deleteControl(`participation/${p.id}`)}</p>)}
                    </details>
                  </article>
                  <article>
                    <div className={styles.finishRowHead}><h4>결과 공유</h4>{badge(done[1], Boolean(receipts.broadcast))}</div>
                    {!confirmed && <>
                      {meetingBroadcast}
                      <p id="broadcast-hint">전파본은 평가를 확정한 뒤에 받을 수 있어요.</p>
                    </>}
                    {recordTrace("sharing")}
                    {recordWarnings("RQ-S")}
                    <details ref={sharingPanel} data-today="share_result">
                      <summary>결과 공유 기록하기</summary>
                      <SharingRecord onDirty={markForm("broadcast")} materials={materialsFor("broadcast")} today={kstToday()} busy={Boolean(busy)} onSave={addSharing} />
                      {recordHistory(shared)}
                    </details>
                  </article>
                  <article>
                    <div className={styles.finishRowHead}><h4>교육</h4>{badge(done[2], Boolean(receipts.education || receipts.tbm))}</div>
                    {!confirmed && educationExport}
                    <details ref={educationPanel}>
                      <summary>교육 기록하기</summary>
                      <SharingRecord onDirty={markForm("education")} materials={materialsFor("education")} education today={kstToday()} busy={Boolean(busy)} onSave={addSharing} />
                      {recordHistory(educated)}
                    </details>
                    {!confirmed && tbmExport}
                <RiskTbmJournal onDirty={markForm("tbm")} received={receipts.tbm} rows={assessments} cards={tbmCards.map(card => ({ ...card, ...issuedMaterials.find(item => item.kind === "tbm" && item.id === card.id) }))} records={sharing} today={kstToday()} busy={Boolean(busy)}
                  onSave={async (entry) => {
                    if (!scope || recordRequest.current) return false;
                    recordRequest.current = true;
                    let saved: boolean | undefined;
                    try {
                      saved = await run("tbm-log", async () => {
                        await call("POST", "tbm-logs", { ...scope, cycleId, ...entry });
                        setDownload(null);
                        return true;
                      });
                    } finally { recordRequest.current = false; }
                    if (saved) {
                      await run("records", () => refreshLifecycle());
                    }
                    return Boolean(saved);
                  }} />
                  </article>
                  {!confirmed && pptRetry}
                </section>
              </div>
              </Fold>
            {bindings.length ? <section id="finish-changes" className={styles.block}>
              <h3>내려받기 전 변경 확인</h3>
              {exportReview ? <>
                <p>{exportReview.sheet}에서 {exportReview.counts.updatedCells}칸을 바꾸고 새 행 {exportReview.counts.newRows}개를 추가해요. 원래대로 두는 칸은 {exportReview.conflicts.length}개예요. {exportReview.idColumn}열에는 다음에 같은 위험요인을 찾는 번호를 넣어요.</p>
                <ul>{exportReview.changes.map((change) => <li key={change.cell}>{change.cell} · {cellText(change.before) || "(빈칸)"} → {cellText(change.after) || "(빈칸)"}</li>)}</ul>
                <ul>{exportReview.conflicts.map((item) => <li key={item.col + item.row}>{item.col}{item.row}은 {explainPreservedCell(item.reason)}</li>)}</ul>
              </> : previewError ? <p role="alert">{previewError} <button type="button" onClick={() => setPreviewAttempt((attempt) => attempt + 1)}>다시 확인</button></p> : <p>원본과 바뀐 칸을 확인하고 있어요.</p>}
            </section> : null}
              {!firstTimeCycle && <details className={styles.finishConfirm}>
                <summary>평가 확정 {confirmed ? "완료" : pendingRows ? "· 정할 것 " + pendingRows + "행" : required ? "· 기록 확인" : ""}</summary>
                {confirmed ? <p>{pendingRows ? pendingRows + "행은 정하지 않고 확정했어요. 확정한 평가표는 고칠 수 없어요." : "평가를 확정했어요."}</p> : <>
                  <div className={styles.bar}>
                    <label className={styles.field}>개선대책 수립 완료일<input type="date" value={completedOn} onChange={e => setCompletedOn(e.target.value)} /></label>
                    <label className={styles.field}>확정한 사람<input value={confirmName} onChange={e => setConfirmName(e.target.value)} /></label>
                  </div>
                  {quality?.findings.filter(item => item.level === "required" && item.target.kind === "cycle").map(item => <p key={item.ruleId}>{finishFindingText(item.message)}</p>)}
                  {required > 0 && <div className={styles.bar}>
                    <button type="button" onClick={() => {
                      if (!pendingRows && quality?.findings.filter(item => item.level === "required").every(item => item.ruleId === "RQ-P01") && participantPanel.current) {
                        participantPanel.current.open = true;
                        participantPanel.current.querySelector("input")?.focus();
                      } else setActiveStep("fix");
                    }}>고치러 가기</button>
                    {quality?.policy === "reason" && <button type="button" aria-expanded={showReason} onClick={() => setShowReason(!showReason)}>그래도 지금 확정할래요</button>}
                  </div>}
                  {required > 0 && showReason && quality?.policy === "reason" && <label className={styles.field}>{pendingRows ? "정할 것 " + pendingRows + "행이 남은 이유" : "아직 기록을 채우지 못한 이유"}
                    <textarea value={overrideReason} onChange={e => setOverrideReason(e.target.value)} />
                  </label>}
                  {(!required || (showReason && quality?.policy === "reason")) && <button className={styles.finishPrimary} type="button" onClick={confirmCycle}
                    aria-describedby={busyHint ?? "confirm-hint"} disabled={!quality || recordDirty || unsavedRows > 0 || !completedOn || !confirmName.trim() || Boolean(busy) || (required > 0 && !overrideReason.trim())}>평가 확정하기</button>}
                  {unsavedRows > 0 && <p role="alert">저장하지 않은 줄이 {unsavedRows}개 있어요. 저장한 뒤 확정해 주세요. <button type="button" onClick={() => setActiveStep("fix")}>저장하러 가기</button></p>}
                  {recordDirty && <p role="alert">저장하지 않은 실시 시기나 담당자가 있어요. 저장한 뒤 확정해 주세요. <button type="button" onClick={() => setActiveStep("fix")}>저장하러 가기</button></p>}
                  <p id="confirm-hint">점검 결과를 확인하고 완료일과 확정한 사람을 적어 주세요.{showReason && " 남은 항목이 있으면 사유도 적어 주세요."}</p>
                </>}
              </details>}
              {lastExcel && <RiskAfterDownload onEvent={(event, payload) => sendUsage(scope, event, { ...payload, cycleId })} />}
            </section>}
          </div>
        </div>
      </div>
    </div>
  );
}

function openPanel(panel: HTMLDetailsElement | null) {
  for (let node = panel; node; node = node.parentElement?.closest("details") ?? null) node.open = true;
}

function TodayTasks({ tasks: [first, ...rest], busy, onOpen }: { tasks: TodayTask[]; busy: boolean; onOpen: (task: TodayTask) => void }) {
  const text = todayTaskText(first);
  return <section className={styles.block} data-testid="today-task" aria-labelledby="today-task-title">
    <p className={styles.choiceKicker}>오늘 할 일</p>
    <h2 id="today-task-title" className={styles.startQuestion}>{text.title}</h2>
    <p>{text.reason}</p>
    <button type="button" className={styles.todayAction} disabled={busy} onClick={() => onOpen(first)}>{text.action}</button>
    {text.why && <details><summary>왜 필요한가요?</summary><p>{text.why}</p></details>}
    {rest.length > 0 && <details><summary>다른 할 일 {rest.length}개</summary>
      {rest.map(task => {
        const { title, reason, action } = todayTaskText(task);
        return <div key={task.kind + task.cycleId}><p><strong>{title}</strong> {reason}</p>
          <button type="button" disabled={busy} onClick={() => onOpen(task)}>{action}</button></div>;
      })}
    </details>}
  </section>;
}

function Fold({ when, title, children }: { when: boolean; title: string; children: React.ReactNode }) {
  return when ? <details><summary>{title}</summary>{children}</details> : <>{children}</>;
}

function finishFindingText(message: string) {
  return message.replace(/비어 있습니다\. 확인 필요$/u, "비어 있어요.")
    .replace(/없습니다\. 확인 필요$/u, "없어요.")
    .replace(/없습니다\(해당자가 없으면 무시\)\. 확인 필요$/u, "없어요. 해당자가 있을 때 기록해 주세요.")
    .replace(/기록되지 않았습니다\. 확인 필요$/u, "기록되지 않았어요.");
}

// 원장에 저장된 원본 칸 값으로 그리는 서식 미리보기 — 행이 가장 많은 시트 하나(파일을 다시 읽지 않는다)
function previewOf(bindings: readonly BindingView[], assessments: readonly Assessment[]) {
  const anchored = assessments.filter((a) => a.anchorRow);
  const counts = new Map<string, number>();
  for (const a of anchored) if (a.anchorSheet) counts.set(a.anchorSheet, (counts.get(a.anchorSheet) ?? 0) + 1);
  const sheet = [...counts.entries()].sort((x, y) => y[1] - x[1])[0]?.[0];
  const binding = bindings.find((b) => b.sheet === sheet);
  if (!sheet || !binding) return null;
  return {
    sheet,
    columns: binding.columns.map((c) => ({ col: c.col, header: c.header })),
    rows: anchored.filter((a) => a.anchorSheet === sheet).map((a) => ({ row: a.anchorRow as number, cells: a.cells ?? {} }))
  };
}

function FormExamples() {
  return (
    <details className={styles.examples}>
      <summary>이런 서식을 읽습니다</summary>
      <ul>
        {FORM_EXAMPLES.map((text) => <li key={text}>{text}</li>)}
      </ul>
      <p className={styles.muted}>한글·파워포인트에 만든 표는 엑셀에 붙여 넣어 xlsx 로 저장한 뒤 올려 주세요.</p>
    </details>
  );
}

/** 고치기 카드 — 위험성·허용 가능 여부·담당 중 하나라도 비었으면 「정할 것」 */
function needsDecision(a: { scale: { riskLevel?: unknown }; acceptable?: string | null; fields: { owner?: string | null } }): boolean {
  const level = a.scale.riskLevel;
  return level === undefined || level === null || level === "" || !a.acceptable || a.acceptable === "unknown" || !a.fields.owner;
}
