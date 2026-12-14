import { headers } from "next/headers";
import { notFound } from "next/navigation";
import { createSupabaseAdminClient, getWorkspaceUser, isPlatformOperator } from "@/lib/supabase-admin";

export async function requirePlatformOperator() {
  const client = createSupabaseAdminClient();
  if (!client) notFound();
  const user = await getWorkspaceUser(client, await headers(), true);
  if (!user || !isPlatformOperator(user)) notFound();
}
