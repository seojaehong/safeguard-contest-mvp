import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { POST } from "@/app/api/input-photos/hazard-analysis/route";

// 권한 함수(getWorkspaceUser)는 실물을 쓴다. 261221 — 화면은 전체 회원에게 열렸는데
// 이 API 는 초대 회원만 받아 401 이 났고, 권한 함수를 가짜로 둔 시험들은 잡지 못했다.
const getUser = vi.hoisted(() => vi.fn());
vi.mock("@/lib/supabase-admin", async (original) => ({
  ...await original<typeof import("@/lib/supabase-admin")>(),
  createSupabaseAdminClient: () => ({ auth: { getUser } })
}));

const member = { id: "member-1", email: undefined, is_anonymous: false };
let seq = 0;

// 사진이 없는 요청이라 권한을 통과하면 400, 막히면 401 이다. 외부 AI 는 부르지 않는다.
function post(token?: string) {
  const form = new FormData();
  form.set("question", "창고 작업");
  return POST(new NextRequest("http://localhost/api/input-photos/hazard-analysis", {
    method: "POST", body: form,
    headers: {
      "content-length": "512", "x-forwarded-for": `public-member-${seq++}`,
      ...(token ? { authorization: `Bearer ${token}` } : {})
    }
  }));
}

describe("photo analysis for ordinary members", () => {
  beforeEach(() => {
    getUser.mockResolvedValue({ data: { user: member }, error: null });
    vi.stubEnv("SAFECLAW_ADMIN_INVITED_EMAILS", "invited@example.test");
  });
  afterEach(() => vi.unstubAllEnvs());

  it("lets an uninvited member without an email in when the open switch is on", async () => {
    vi.stubEnv("SAFECLAW_PHOTO_ANALYSIS_OPEN", "true");
    expect((await post("member-token")).status).toBe(400);
  });

  it("keeps the route invitation-only when the switch is off", async () => {
    vi.stubEnv("SAFECLAW_PHOTO_ANALYSIS_OPEN", "");
    expect((await post("member-token")).status).toBe(401);
  });

  it("still rejects visitors and anonymous sessions when the switch is on", async () => {
    vi.stubEnv("SAFECLAW_PHOTO_ANALYSIS_OPEN", "true");
    expect((await post()).status).toBe(401);
    getUser.mockResolvedValue({ data: { user: { ...member, is_anonymous: true } }, error: null });
    expect((await post("anonymous-token")).status).toBe(401);
  });
});
