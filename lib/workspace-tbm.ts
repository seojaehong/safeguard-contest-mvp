import {
  buildHazardPhotoCandidateKey, canAcceptHazardPhotoCandidate, photoEvidenceLabel,
  type HazardPhotoGenerationCandidate
} from "@/lib/operation-improvements";

export type LedgerAssessment = { id: string; fields: Record<string, string> };
export type WorkspaceCycle = { id: string; label: string; organizationId: string; siteId: string };
type LedgerOrg = { id: string; name: string; sites: { id: string; name: string }[] };
type LedgerGet = <T>(path: string, token: string, query?: Record<string, string>, signal?: AbortSignal) => Promise<T>;

const ledgerGet: LedgerGet = async (path, token, query, signal) => {
  const params = new URLSearchParams(query);
  const response = await fetch(`/api/risk-v0/ledger/${path}?${params}`, {
    headers: { authorization: `Bearer ${token}` }, cache: "no-store", signal
  });
  if (!response.ok) throw new Error(`Ledger ${path}: HTTP ${response.status}`);
  return response.json();
};

export async function loadWorkspaceCycles(token: string | null, get = ledgerGet, signal?: AbortSignal): Promise<WorkspaceCycle[]> {
  if (!token) return [];
  const { organizations } = await get<{ organizations: LedgerOrg[] }>("context", token, undefined, signal);
  const requests = organizations.flatMap(org => org.sites.map(async site => {
    const scope = { organizationId: org.id, siteId: site.id };
    const { cycles } = await get<{ cycles: { id: string; cycle_label: string }[] }>("cycles", token, scope, signal);
    return cycles.map(cycle => ({ ...scope, id: cycle.id, label: [org.name, site.name, cycle.cycle_label].join(" · ") }));
  }));
  return (await Promise.all(requests)).flat();
}

export async function loadWorkspaceRows(token: string, cycle: WorkspaceCycle, signal: AbortSignal) {
  const { assessments } = await ledgerGet<{ assessments: LedgerAssessment[] }>("assessments", token, {
    organizationId: cycle.organizationId, siteId: cycle.siteId, cycleId: cycle.id
  }, signal);
  return assessments;
}

export type TodayHazard = {
  id: string; hazard: string; control: string; source: string; selectable: boolean;
  evidence?: { sourceId: string; title: string; excerpt: string }[];
};

export function buildTodayHazards(rows: LedgerAssessment[], photos: HazardPhotoGenerationCandidate[]): TodayHazard[] {
  const ledger = rows.filter(row => row.fields.hazard?.trim()).map(({ id, fields }) => ({
    id: `ledger:${id}`, hazard: fields.hazard, control: fields.controlMeasure?.trim() || fields.currentControls || "",
    source: "위험성평가", selectable: true
  }));
  return [...ledger, ...photos.map(photo => ({
    id: `photo:${photo.id || buildHazardPhotoCandidateKey(photo)}`,
    hazard: [photo.label, photo.detail].filter(Boolean).join(" · "),
    control: photo.harness?.confirmedControls.map(item => item.text).join("\n") ?? "",
    source: `사진 · ${photoEvidenceLabel(photo)}`, selectable: canAcceptHazardPhotoCandidate(photo),
    evidence: photo.harness?.evidence
  }))];
}

export function buildTbmDocuments(work: string, hazards: TodayHazard[], selected: string[], date: string) {
  const lines = hazards.filter(item => item.selectable && selected.includes(item.id))
    .map(item => `□ ${item.hazard}\n   대책 · ${item.control || "현장에서 확인해 적어 주세요."}`);
  const topic = [date, work.trim(), ...lines].join("\n\n");
  return [
    { title: "TBM 브리핑", body: `${topic}\n\n작업을 시작하기 전에 위 대책을 갖췄는지 함께 확인하세요.` },
    { title: "TBM 기록", body: `${topic}\n\n회의 시각 ·\n진행자와 참석자 ·\n확인한 조치 ·\n남은 조치와 담당자 ·` }
  ];
}
