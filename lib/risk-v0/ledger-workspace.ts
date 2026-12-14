import { createHmac } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import type { WorkspaceDatabase } from "@/lib/supabase-admin";
import type { Scope } from "./ledger-store";

export type WorkspaceWriter = {
  createOrganization(userId: string, name: string): Promise<void>;
  createSite(organizationId: string, name: string): Promise<void>;
  renameSite(scope: Scope, name: string): Promise<void>;
};

// Stable UUIDv8 keys make concurrent first-use inserts converge across instances.
// A conflict never authorizes access. The service re-reads the owner's context.
function initialId(secret: string, kind: "organization" | "site", parent: string) {
  const hex = createHmac("sha256", secret).update(["safeclaw", kind, parent].join(":")).digest("hex");
  return [hex.slice(0, 8), hex.slice(8, 12), "8" + hex.slice(13, 16), "a" + hex.slice(17, 20), hex.slice(20, 32)].join("-");
}

export function ledgerWorkspaceWriter(headers: Headers): WorkspaceWriter | undefined {
  const url = process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  const authorization = headers.get("authorization");
  const secret = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key || !authorization || !secret) return undefined;
  // Run these writes as the verified member so 002 owner policies apply at write time.
  const client = createClient<WorkspaceDatabase>(url, key, {
    global: { headers: { Authorization: authorization } },
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false }
  });
  return {
    async createOrganization(userId, name) {
      const { error } = await client.from("organizations").insert({ id: initialId(secret, "organization", userId), owner_id: userId, name });
      if (error && error.code !== "23505") throw error;
    },
    async createSite(organizationId, name) {
      const { error } = await client.from("sites").insert({ id: initialId(secret, "site", organizationId), organization_id: organizationId, name });
      if (error && error.code !== "23505") throw error;
    },
    async renameSite(scope, name) {
      const { error } = await client.from("sites").update({ name }).eq("organization_id", scope.organizationId)
        .eq("id", scope.siteId).select("id").single();
      if (error) throw error;
    }
  };
}
