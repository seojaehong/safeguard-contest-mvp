import { redirect } from "next/navigation";
import { riskLedgerEnabled } from "@/lib/risk-v0/ledger-enabled";
import type { Metadata } from "next";
import { SafeGuardCommandCenter } from "@/components/SafeGuardCommandCenter";
import { DailyTbmWorkspace } from "@/components/DailyTbmWorkspace";
import { defaultFieldExample, fieldExamples } from "@/lib/field-examples";
import { shouldAutoGenerate, type WorkspaceEntryParams } from "@/lib/workspace-autogenerate";

export const metadata: Metadata = {
  title: "작업공간 | SafeClaw",
  description: "오늘 작업의 위험요인과 대책을 골라 TBM 브리핑과 기록을 준비합니다."
};

export default async function WorkspacePage({ searchParams }: { searchParams: Promise<WorkspaceEntryParams> }) {
  const params = await searchParams;
  // Evaluate the same runtime flag as the landing page, not the build environment.
  if (riskLedgerEnabled(process.env)) {
    const query = new URLSearchParams(params);
    redirect(query.size ? `/tools/risk-ledger?${query}` : "/tools/risk-ledger");
  }
  const selectedExample = fieldExamples.find((example) => example.id === params.scenario) || defaultFieldExample;
  const q = params.q || (params.scenario ? selectedExample.question : "");
  const workspaceTheme = params.theme === "night" || params.theme === "dark" ? "night" : "day";

  if (process.env.SAFECLAW_WORKSPACE_FULL_PACK !== "true") {
    return <DailyTbmWorkspace initialQuestion={q} />;
  }

  return (
    <SafeGuardCommandCenter
      examples={fieldExamples}
      initialScenarioId={selectedExample.id}
      initialQuestion={q}
      autoGenerate={shouldAutoGenerate(params)}
      workspaceTheme={workspaceTheme}
    />
  );
}
