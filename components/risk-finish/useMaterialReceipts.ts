import { useEffect, useState } from "react";
import { COURSE_LABEL } from "@/lib/risk-v0/legal-records";
import type { CardRisk } from "../RiskTbmJournal";
import type { MaterialReceipt } from "./SharingForm";

type MaterialKind = "pre" | "final" | "broadcast" | "education" | "tbm";
type Receipt = MaterialReceipt & { shownAssessmentIds?: string[]; shownRisks?: CardRisk[] };
type Issued = Receipt & { kind: MaterialKind };
const kinds = ["pre", "final", "broadcast", "education", "tbm"];
const empty: Issued[] = [];

function read(key: string): Issued[] {
  try {
    const raw: unknown = JSON.parse(sessionStorage.getItem(key) ?? "[]");
    if (!Array.isArray(raw)) return [];
    return raw.filter((item): item is Issued => Boolean(item && kinds.includes(item.kind)
      && typeof item.id === "string" && typeof item.fileName === "string" && typeof item.date === "string"
      && (item.shownRisks === undefined || (Array.isArray(item.shownRisks) && item.shownRisks.every(
        (risk: Partial<CardRisk> | null) => risk && typeof risk.id === "string" && typeof risk.task === "string" && typeof risk.hazard === "string")))
      && (item.kind !== "education" || Object.hasOwn(COURSE_LABEL, item.course))
      && (item.kind !== "tbm" || (Array.isArray(item.shownAssessmentIds) && item.shownAssessmentIds.every((id: unknown) => typeof id === "string")))));
  } catch (error) {
    console.warn("Could not restore material receipts", error);
    return [];
  }
}

export function useMaterialReceipts(userId: string, organizationId: string | undefined, siteId: string | undefined, cycleId: string) {
  const key = userId && organizationId && siteId && cycleId ? ["safeclaw:finish", userId, organizationId, siteId, cycleId].join(":") : "";
  const [state, setState] = useState<{ key: string; items: Issued[] }>({ key: "", items: empty });
  useEffect(() => { if (key) setState({ key, items: read(key) }); }, [key]);
  const items = state.key === key ? state.items : empty;
  function remember(kind: MaterialKind, receipt: Receipt) {
    if (!key) return;
    const next = [{ ...receipt, kind }, ...items.filter(item => item.id !== receipt.id)];
    setState({ key, items: next });
    try { sessionStorage.setItem(key, JSON.stringify(next)); }
    catch (error) { console.warn("Could not retain material receipts", error); }
  }
  const receipts: Partial<Record<MaterialKind, Issued>> = {};
  for (const item of items) receipts[item.kind] ??= item;
  return { receipts, items, remember };
}
