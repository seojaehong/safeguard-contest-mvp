import { parseLooseDate } from "./quality";

export type ShareLoopTiming = "before" | "after";
export type ShareLoopCycleSnapshot = {
  siteName: string;
  cycleLabel: string;
  scheduleText: string | null;
  rows: {
    hazard: string;
    riskLevel: string | null;
    controls: string | null;
    completedAt: string | null;
    status: string | null;
  }[];
  ownerEmail?: string;
  ownerId?: string;
  internalNote?: string;
};

export type ShareLoopContent =
  | { timing: "before"; siteName: string; cycleLabel: string; scheduleText: string }
  | { timing: "after"; siteName: string; cycleLabel: string; items: {
      hazard: string; riskLevel: string; controls: string; result: string;
    }[] };

export function buildShareLoopContent(snapshot: ShareLoopCycleSnapshot, timing: ShareLoopTiming): ShareLoopContent | { error: string } {
  const hidden = [snapshot.ownerEmail, snapshot.ownerId, snapshot.internalNote];
  function visible(value: string | null) {
    const text = value?.trim() ?? "";
    return hidden.some(secret => secret?.trim() && text.toLowerCase().includes(secret.trim().toLowerCase())) ? "" : text;
  }
  const siteName = visible(snapshot.siteName) || "-";
  const cycleLabel = visible(snapshot.cycleLabel) || "-";
  if (timing === "before") {
    const scheduleText = visible(snapshot.scheduleText);
    if (!scheduleText) return { error: "먼저 실시 일정을 입력해 주세요." };
    return { timing, siteName, cycleLabel, scheduleText };
  }
  return {
    timing, siteName, cycleLabel,
    items: snapshot.rows.map(row => ({
      hazard: visible(row.hazard) || "-",
      riskLevel: visible(row.riskLevel) || "-",
      controls: visible(row.controls) || "-",
      result: parseLooseDate(visible(row.completedAt)) ?? (row.status?.trim() ? "진행 중" : "-"),
    })),
  };
}

export type ShareLoopAckInput = { displayName: string; hazardNote: string | null; newOrChanged: boolean };
export type ShareLoopAck = ShareLoopAckInput & { ackedAt: string };

export function validateShareLoopAck(body: unknown): { value: ShareLoopAckInput } | { errors: { field: string; message: string }[] } {
  const input = body && typeof body === "object" && !Array.isArray(body) ? body as Record<string, unknown> : {};
  const displayName = typeof input.displayName === "string" ? input.displayName.trim() : "";
  const hazardNote = typeof input.hazardNote === "string" && input.hazardNote.trim() ? input.hazardNote : null;
  const errors: { field: string; message: string }[] = [];
  if (!displayName || Array.from(displayName).length > 20) {
    errors.push({ field: "displayName", message: "이름은 1~20자로 적어 주세요." });
  }
  if (input.hazardNote != null && (typeof input.hazardNote !== "string" || Array.from(input.hazardNote).length > 300)) {
    errors.push({ field: "hazardNote", message: "의견은 300자 안으로 적어 주세요." });
  }
  if (input.newOrChanged !== undefined && typeof input.newOrChanged !== "boolean") {
    errors.push({ field: "newOrChanged", message: "신규·작업 변경 여부를 다시 선택해 주세요." });
  }
  for (const [field, value] of Object.entries({ displayName, hazardNote })) {
    if (value && /\d{6}-\d{7}|01\d-\d{4}-\d{4}/.test(value.normalize("NFKC"))) {
      errors.push({ field, message: "주민등록번호나 전화번호는 빼 주세요." });
    }
  }
  return errors.length ? { errors } : { value: { displayName, hazardNote, newOrChanged: input.newOrChanged === true } };
}

function attendance(acks: ShareLoopAck[]) {
  const count = new Set(acks.map(ack => ack.displayName.trim().toLowerCase())).size;
  const first = acks.reduce((a, b) => Date.parse(a.ackedAt) <= Date.parse(b.ackedAt) ? a : b);
  return { count, at: first.ackedAt };
}

export function summarizeShareLoopAcks(acks: ShareLoopAck[], link: { id: string; timing: ShareLoopTiming }) {
  if (!acks.length) return null;
  const { count, at } = attendance(acks);
  const evidence_refs: ({ shareLinkId: string } | { resultConfirmed: true })[] = [{ shareLinkId: link.id }];
  if (link.timing === "after") evidence_refs.push({ resultConfirmed: true });
  return {
    timing: link.timing, method: "electronic" as const, shared_at: at,
    audience: "근로자", audience_count: count,
    for_new_or_changed_workers: acks.some(ack => ack.newOrChanged),
    evidence_refs, note: "SafeClaw 공유 링크 확인",
  };
}

export function shareLoopParticipation(acks: ShareLoopAck[], _link: { id: string }) {
  const opinions = acks.filter(ack => ack.hazardNote?.trim());
  if (!opinions.length) return null;
  const { count, at } = attendance(opinions);
  return {
    stage: "hazard_identification" as const, method: "survey" as const,
    method_detail: "SafeClaw 공유 링크 의견 회신", held_at: at,
    participant_count: count, participant_roles: "근로자",
    walkthrough_exception_reason: null, worker_rep_requested: null, worker_rep_participated: null, note: "",
  };
}
