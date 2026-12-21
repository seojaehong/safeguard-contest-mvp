import { vi } from "vitest";
import * as admin from "@/lib/supabase-admin";

export function stubWorkspaceClient() {
  vi.stubEnv("SAFECLAW_ADMIN_INVITED_EMAILS", "invited@example.test");
  vi.stubEnv("SAFECLAW_PLATFORM_OPERATOR_USER_IDS", "");
  const getUser = vi.fn(async (token: string) => ({
    data: { user: {
      id: token,
      email: token === "public" ? "public@example.test" : "invited@example.test",
      is_anonymous: token === "anonymous"
    } },
    error: token === "invalid" ? new Error("invalid token") : null
  }));
  vi.spyOn(admin, "createSupabaseAdminClient").mockReturnValue(
    { auth: { getUser } } as unknown as ReturnType<typeof admin.createSupabaseAdminClient>
  );
  return getUser;
}
