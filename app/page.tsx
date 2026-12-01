import { redirect } from "next/navigation";
import { SafeClawLanding } from "@/components/SafeClawLanding";
import { LAUNCH_HOME } from "@/lib/launch-home";
import { riskLedgerEnabled } from "@/lib/risk-v0/ledger-api";

export const dynamic = "force-dynamic";

export default async function HomePage({ searchParams }: { searchParams: Promise<{ q?: string; scenario?: string }> }) {
  const params = await searchParams;
  if (params.q || params.scenario) {
    const query = new URLSearchParams();
    if (params.q) query.set("q", params.q);
    if (params.scenario) query.set("scenario", params.scenario);
    redirect(`/workspace?${query.toString()}`);
  }

  // 런칭(261201) — 위험성평가표가 켜져 있으면 첫 화면이 곧 위험성평가표다. 꺼져 있으면 예전 첫 화면.
  if (riskLedgerEnabled(process.env)) redirect(LAUNCH_HOME);

  return <SafeClawLanding />;
}
