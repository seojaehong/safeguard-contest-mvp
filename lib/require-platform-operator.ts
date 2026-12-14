import { headers } from "next/headers";
import { notFound } from "next/navigation";
import { createSupabaseAdminClient, getWorkspaceUser, isPlatformOperator } from "@/lib/supabase-admin";

export async function requirePlatformOperator() {
  const client = createSupabaseAdminClient();
  if (!client) notFound();
  const request = await headers();
  const cookie = request.get("cookie")?.match(/(?:^|;\s*)safeclaw-operator(?:-dryrun)?=([\w.-]+)(?:;|$)/)?.[1];
  const authorization = request.get("authorization") ?? (cookie ? "Bearer " + cookie : "");
  const user = await getWorkspaceUser(client, new Headers({ authorization }), true);
  if (!user || !isPlatformOperator(user)) notFound();
}
