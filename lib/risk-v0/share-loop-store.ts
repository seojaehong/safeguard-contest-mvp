import type { SupabaseClient } from "@supabase/supabase-js";
import { requireProcessingAgreement } from "@/lib/processing-agreement-store";
import type { WorkspaceDatabase } from "@/lib/supabase-admin";
import { LedgerServiceError } from "./ledger-error";
import type { Scope } from "./ledger-store";
import {
  shareLoopParticipation, summarizeShareLoopAcks,
  type ShareLoopAck, type ShareLoopAckInput, type ShareLoopContent, type ShareLoopTiming,
} from "./share-loop";

export type ShareLink = { id: string; timing: ShareLoopTiming; token: string; expiresAt: string; status: string };
export type AckRow = ShareLoopAck & { id: string; linkId: string; candidate: boolean };
export type LinkRecords = {
  id: string;
  sharing: ReturnType<typeof summarizeShareLoopAcks>;
  participation: ReturnType<typeof shareLoopParticipation>;
};
type ActiveLink = { id: string; timing: ShareLoopTiming; revision: number; content: ShareLoopContent };
const linkFields = "id,timing,token,expiresAt:expires_at,status";
const ackFields = "id,linkId:link_id,displayName:display_name,hazardNote:hazard_note,newOrChanged:new_or_changed,ackedAt:acked_at,candidate";

function checked<T>({ data, error }: { data: T; error: { code?: string } | null }): NonNullable<T> {
  if (error || data == null) throw new LedgerServiceError(500, "SHARE_STORE", "공유 기록을 처리하지 못했어요.", { reason: error?.code });
  return data;
}

async function allRows<T>(read: (offset: number, end: number) => PromiseLike<{ data: unknown[] | null; error: { code?: string } | null }>) {
  const rows: T[] = [];
  for (;;) {
    const page = checked(await read(rows.length, rows.length + 499)) as T[];
    rows.push(...page);
    if (page.length < 500) return rows;
  }
}

export function shareLoopStore(admin: SupabaseClient<WorkspaceDatabase>) {
  const db = admin as unknown as SupabaseClient;
  const keys = (scope: Scope, cycleId: string) => ({
    organization_id: scope.organizationId, site_id: scope.siteId, cycle_id: cycleId,
  });
  return {
    async requireAgreement(organizationId: string) {
      const denied = await requireProcessingAgreement(admin, organizationId);
      if (denied) {
        const body = await denied.json();
        throw new LedgerServiceError(denied.status, body.code ?? "AGREEMENT_ERROR", body.message ?? "먼저 개인정보 처리에 동의해 주세요.");
      }
    },
    async create(scope: Scope, cycleId: string, content: ShareLoopContent) {
      return checked(await db.from("ra_share_links").insert({ ...keys(scope, cycleId), timing: content.timing, content })
        .select(linkFields).single()) as unknown as ShareLink;
    },
    links(scope: Scope, cycleId: string) {
      return allRows<ShareLink>((start, end) => db.from("ra_share_links").select(linkFields)
        .match(keys(scope, cycleId)).order("created_at", { ascending: false }).order("id").range(start, end));
    },
    records(scope: Scope, cycleId: string) {
      return allRows<LinkRecords>((start, end) => db.from("ra_share_links").select("id,sharing,participation")
        .match(keys(scope, cycleId)).not("sharing", "is", null).order("id").range(start, end));
    },
    acks(scope: Scope, cycleId: string, opinionsOnly = false) {
      return allRows<AckRow>((start, end) => {
        const query = db.from("ra_share_acks").select(ackFields).match(keys(scope, cycleId));
        if (opinionsOnly) query.not("hazard_note", "is", null);
        return query.order("acked_at").order("id").range(start, end);
      });
    },
    async markCandidate(scope: Scope, cycleId: string, ackId: string) {
      const result = await db.from("ra_share_acks").update({ candidate: true }).match(keys(scope, cycleId))
        .eq("id", ackId).not("hazard_note", "is", null).select("id");
      if (!checked(result).length) throw new LedgerServiceError(404, "NOT_FOUND", "의견을 찾지 못했어요.");
    },
    async active(token: string): Promise<ActiveLink | null> {
      const { data, error } = await db.from("ra_share_links").select("id,timing,revision,content")
        .eq("token", token).eq("status", "active").gt("expires_at", new Date().toISOString()).maybeSingle();
      if (error) throw new Error("Share link lookup failed");
      return data as ActiveLink | null;
    },
    history(linkId: string) {
      return allRows<ShareLoopAck>((start, end) => db.from("ra_share_acks").select(ackFields)
        .eq("link_id", linkId).order("acked_at").order("id").range(start, end));
    },
    async commit(token: string, revision: number, ack: ShareLoopAck, records: LinkRecords) {
      return checked(await db.rpc("ra_ack_share_link", {
        p_token: token, p_revision: revision, p_ack: ack,
        p_sharing: records.sharing, p_participation: records.participation,
      })) === true;
    },
  };
}

export type ShareLoopStore = ReturnType<typeof shareLoopStore>;
export type OwnerShares = Omit<ShareLoopStore, "active" | "history" | "commit">;

export async function acknowledge(store: Pick<ShareLoopStore, "active" | "history" | "commit">, token: string, input: ShareLoopAckInput) {
  // A competing write advances the revision. Keep retrying while the link
  // makes progress, within the public write lease, even for a full burst.
  const deadline = Date.now() + 12_000;
  let previousRevision = -1;
  while (Date.now() < deadline) {
    const link = await store.active(token);
    if (!link) return false;
    if (link.revision <= previousRevision) throw new Error("Share link revision did not advance");
    previousRevision = link.revision;
    const history = await store.history(link.id);
    if (history.length !== link.revision) continue;
    const ack = { ...input, ackedAt: new Date().toISOString() };
    history.push(ack);
    if (await store.commit(token, link.revision, ack, {
      id: link.id, sharing: summarizeShareLoopAcks(history, link), participation: shareLoopParticipation(history, link),
    })) return true;
  }
  throw new Error("Share link revision changed repeatedly");
}

// A link owner can also insert via RLS. Never return the stored JSON object directly.
export function publicContent(content: ShareLoopContent): ShareLoopContent {
  const text = (value: string) => typeof value === "string" ? value : "-";
  const basic = { siteName: text(content.siteName), cycleLabel: text(content.cycleLabel) };
  if (content.timing === "before") return { ...basic, timing: "before", scheduleText: text(content.scheduleText) };
  return { ...basic, timing: "after", items: content.items.map(item => ({
    hazard: text(item.hazard), riskLevel: text(item.riskLevel), controls: text(item.controls), result: text(item.result),
  })) };
}
