import fs from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";

import { buildSampleWorkpack } from "@/lib/sample-workpack";

const clientPath = path.join(process.cwd(), "lib", "workflow-share-client.ts");
const policyPath = path.join(process.cwd(), "components", "WorkflowSharePolicy.ts");

async function loadClient() {
  expect(fs.existsSync(clientPath), "authenticated share client helper must exist").toBe(true);
  return await import("@/lib/workflow-share-client");
}

async function loadPolicy() {
  expect(fs.existsSync(policyPath), "share session policy helper must exist").toBe(true);
  return await import("@/components/WorkflowSharePolicy");
}

describe("authenticated workflow share client", () => {
  it("distinguishes capability checking and lookup failure from preview-only mode", async () => {
    const { buildProviderDispatchUiContract } = await loadClient();

    expect(buildProviderDispatchUiContract({ status: "checking" })).toEqual({
      status: "checking",
      canDispatch: false,
      statusLabel: "발송 상태 확인 중",
      reasonLabel: "발송 채널 상태를 확인하고 있습니다.",
      primaryLabel: "발송 상태 확인 중",
      primaryDisabled: true,
      showUnavailableActions: false
    });
    expect(buildProviderDispatchUiContract({ status: "error" })).toEqual({
      status: "error",
      canDispatch: false,
      statusLabel: "상태 확인 실패",
      reasonLabel: "발송 채널 상태를 확인하지 못했습니다.",
      primaryLabel: "상태 확인 실패",
      primaryDisabled: true,
      showUnavailableActions: true
    });
  });

  it("keeps provider controls preview-only when dispatch capability is unavailable", async () => {
    const {
      buildProviderDispatchUiContract,
      loadProviderDispatchCapability
    } = await loadClient();
    const fetcher = vi.fn(async () => new Response(JSON.stringify({
      ok: true,
      providerDispatch: {
        capability: false,
        mode: "preview_only",
        reason: "persistent_idempotency_unavailable",
        channels: {
          email: { capability: false, reason: "persistent_idempotency_unavailable" },
          sms: { capability: false, reason: "persistent_idempotency_unavailable" },
          kakao: { capability: false, reason: "persistent_idempotency_unavailable" }
        }
      }
    }), { status: 200, headers: { "content-type": "application/json" } }));

    const capability = await loadProviderDispatchCapability(fetcher);

    expect(fetcher).toHaveBeenCalledWith("/api/workflow/dispatch", {
      method: "GET",
      headers: { accept: "application/json" }
    });
    expect(capability).toEqual({
      capability: false,
      mode: "preview_only",
      reason: "persistent_idempotency_unavailable",
      channels: {
        email: { capability: false, reason: "persistent_idempotency_unavailable" },
        sms: { capability: false, reason: "persistent_idempotency_unavailable" },
        kakao: { capability: false, reason: "persistent_idempotency_unavailable" }
      }
    });
    expect(buildProviderDispatchUiContract({ status: "preview_only", capability })).toEqual({
      status: "preview_only",
      canDispatch: false,
      statusLabel: "미리보기 전용",
      reasonLabel: "안전한 중복 방지 저장 기능을 준비하고 있습니다.",
      primaryLabel: "미리보기 전용",
      primaryDisabled: true,
      showUnavailableActions: true
    });
  });

  it("enables sending only for live channels reported by the server", async () => {
    const {
      buildProviderDispatchChannelUiContract,
      buildProviderDispatchUiContract
    } = await loadClient();
    const state = {
      status: "live" as const,
      capability: {
        capability: true,
        mode: "live" as const,
        reason: null,
        channels: {
          email: { capability: true, reason: null },
          sms: { capability: false, reason: "provider_configuration_unavailable" as const },
          kakao: { capability: false, reason: "provider_configuration_unavailable" as const }
        }
      }
    };

    expect(buildProviderDispatchUiContract(state)).toMatchObject({
      canDispatch: true,
      showUnavailableActions: true
    });
    expect(buildProviderDispatchChannelUiContract({ state, channel: "email", selected: true })).toMatchObject({
      enabled: true,
      selected: true,
      badge: "사용 가능"
    });
    expect(buildProviderDispatchChannelUiContract({ state, channel: "sms", selected: true })).toEqual({
      enabled: false,
      selected: false,
      badge: "사용 불가",
      reasonLabel: "발송 채널 설정이 필요합니다."
    });
  });

  it("resolves selected local worker keys to the real saved worker UUIDs", async () => {
    const { resolveSavedWorkerIds } = await loadClient();
    const workerMap = {
      "worker-local-a": "11111111-1111-4111-8111-111111111111",
      "worker-local-b": "22222222-2222-4222-8222-222222222222"
    };

    expect(resolveSavedWorkerIds(workerMap, ["worker-local-b", "worker-local-a"])).toEqual([
      "22222222-2222-4222-8222-222222222222",
      "11111111-1111-4111-8111-111111111111"
    ]);
    expect(() => resolveSavedWorkerIds(workerMap, ["worker-missing"])).toThrow(
      "선택한 작업자의 서버 저장 ID를 찾지 못했습니다: worker-missing"
    );
  });

  it("distinguishes the agreement prompt from other share conflicts", async () => {
    const { createAuthenticatedShareSession } = await loadClient();
    const { ProcessingAgreementRequiredError } = await import("@/lib/processing-agreement");
    const create = (code: string) => createAuthenticatedShareSession(
      async () => Response.json({ code }, { status: 409 }),
      { authToken: "access-token", workpackId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", workerIds: ["11111111-1111-4111-8111-111111111111"] }
    );
    await expect(create("processing_agreement_required")).rejects.toBeInstanceOf(ProcessingAgreementRequiredError);
    await expect(create("unrelated")).rejects.not.toBeInstanceOf(ProcessingAgreementRequiredError);
  });

  it("creates a share session with real worker UUIDs and Bearer auth", async () => {
    const { createAuthenticatedShareSession } = await loadClient();
    const fetcher = vi.fn(async (_input: string, _init: RequestInit) => new Response(JSON.stringify({
      ok: true,
      configured: true,
      shareSessionId: "33333333-3333-4333-8333-333333333333",
      expiresAt: "2099-01-01T00:00:00.000Z",
      message: "공유 세션 생성 완료"
    }), { status: 200, headers: { "content-type": "application/json" } }));

    const result = await createAuthenticatedShareSession(fetcher, {
      authToken: "access-token",
      workpackId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
      workerIds: ["11111111-1111-4111-8111-111111111111"]
    });

    expect(result.shareSessionId).toBe("33333333-3333-4333-8333-333333333333");
    expect(result.expiresAt).toBe("2099-01-01T00:00:00.000Z");
    expect(fetcher).toHaveBeenCalledWith(
      "/api/workpacks/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/share-sessions",
      {
        method: "POST",
        headers: {
          authorization: "Bearer access-token",
          "content-type": "application/json"
        },
        body: JSON.stringify({ recipients: ["11111111-1111-4111-8111-111111111111"] })
      }
    );
  });

  it("revokes only the requested authenticated share session", async () => {
    const { revokeAuthenticatedShareSession } = await loadClient();
    const fetcher = vi.fn(async (_input: string, _init: RequestInit) => new Response(JSON.stringify({
      ok: true,
      configured: true,
      revokedSessionId: "33333333-3333-4333-8333-333333333333",
      revokedAt: "2026-08-14T01:00:00.000Z",
      message: "공유 세션 중지 완료"
    }), { status: 200, headers: { "content-type": "application/json" } }));

    const result = await revokeAuthenticatedShareSession(fetcher, {
      authToken: "access-token",
      workpackId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
      shareSessionId: "33333333-3333-4333-8333-333333333333"
    });

    expect(result.revokedSessionId).toBe("33333333-3333-4333-8333-333333333333");
    expect(fetcher).toHaveBeenCalledWith(
      "/api/workpacks/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/share-sessions?sessionId=33333333-3333-4333-8333-333333333333",
      {
        method: "DELETE",
        headers: { authorization: "Bearer access-token" }
      }
    );
  });

  it("rejects malformed share session IDs before a revoke request", async () => {
    const { revokeAuthenticatedShareSession } = await loadClient();
    const fetcher = vi.fn();

    await expect(revokeAuthenticatedShareSession(fetcher, {
      authToken: "access-token",
      workpackId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
      shareSessionId: "not-a-session"
    })).rejects.toThrow("취소할 shareSessionId가 올바른 UUID가 아닙니다.");
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("dispatches exact canonical message variants with server authority identifiers", async () => {
    const { dispatchAuthenticatedShareSession } = await loadClient();
    const fetcher = vi.fn(async (_input: string, _init: RequestInit) => new Response(JSON.stringify({
      ok: true,
      configured: true,
      workflowRunId: "run-1",
      idempotencyKey: "provider-dispatch-v1-44444444-4444-4444-8444-444444444444-deadbeef",
      message: "전파 접수 완료"
    }), { status: 200, headers: { "content-type": "application/json" } }));

    const result = await dispatchAuthenticatedShareSession(fetcher, {
      authToken: "access-token",
      workpackId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
      shareSessionId: "33333333-3333-4333-8333-333333333333",
      idempotencyKey: "provider-dispatch-v1-44444444-4444-4444-8444-444444444444-deadbeef",
      channels: ["email", "sms"],
      operatorNote: "TBM 후 확인",
      messageVariants: {
        ko: "[SafeClaw]\n작업 전 안전수칙을 확인해 주세요.",
        vi: "[SafeClaw]\nTiếng Việt\n\n- Dừng công việc khi gió mạnh."
      }
    });

    expect(result.ok).toBe(true);
    expect(result.idempotencyKey).toBe("provider-dispatch-v1-44444444-4444-4444-8444-444444444444-deadbeef");
    const request = fetcher.mock.calls[0];
    expect(request?.[0]).toBe("/api/workflow/dispatch");
    expect(request?.[1]?.headers).toEqual({
      authorization: "Bearer access-token",
      "content-type": "application/json"
    });
    expect(JSON.parse(String(request?.[1]?.body))).toEqual({
      workpackId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
      shareSessionId: "33333333-3333-4333-8333-333333333333",
      idempotencyKey: "provider-dispatch-v1-44444444-4444-4444-8444-444444444444-deadbeef",
      channels: ["email", "sms"],
      operatorNote: "TBM 후 확인",
      messageVariants: {
        ko: "[SafeClaw]\n작업 전 안전수칙을 확인해 주세요.",
        vi: "[SafeClaw]\nTiếng Việt\n\n- Dừng công việc khi gió mạnh."
      }
    });
  });

  it("adds the invited worker portal URL only at the provider delivery boundary", async () => {
    const { buildLocalizedDispatchWebhookPayload } = await loadClient();

    const result = buildLocalizedDispatchWebhookPayload({
      idempotencyKey: "provider-dispatch-v1-44444444-4444-4444-8444-444444444444-deadbeef",
      channels: ["sms"],
      recipients: [{
        workerId: "11111111-1111-4111-8111-111111111111",
        phone: "010-1111-2222",
        languageCode: "vi"
      }],
      messageVariants: {
        vi: "[SafeClaw]\nTiếng Việt\n\n- Dừng công việc khi gió mạnh."
      },
      operatorNote: "",
      workpack: { companyName: "Safe Site" },
      shareSessionId: "33333333-3333-4333-8333-333333333333",
      recipientPortalBaseUrl: "https://www.safeclaw.kr"
    });

    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error("Expected localized dispatch payload");
    expect(result.payload.messageVariants.vi).toBe("[SafeClaw]\nTiếng Việt\n\n- Dừng công việc khi gió mạnh.");
    expect(result.payload.recipients).toEqual([{
      workerId: "11111111-1111-4111-8111-111111111111",
      phone: "010-1111-2222",
      dispatchLanguageCode: "vi",
      messageTarget: "foreign:vi",
      message: "[SafeClaw]\nTiếng Việt\n\n- Dừng công việc khi gió mạnh.",
      portalUrl: "https://www.safeclaw.kr/share/33333333-3333-4333-8333-333333333333?workerId=11111111-1111-4111-8111-111111111111",
      deliveryText: "[SafeClaw]\nTiếng Việt\n\n- Dừng công việc khi gió mạnh.\n\nhttps://www.safeclaw.kr/share/33333333-3333-4333-8333-333333333333?workerId=11111111-1111-4111-8111-111111111111"
    }]);
    expect(result.payload.recipients[0]?.message).not.toContain("/share/");
    expect(result.payload.recipients[0]?.deliveryText).toContain("/share/");
  });

  it("rejects oversized or internal diagnostic dispatch messages before the request", async () => {
    const { dispatchAuthenticatedShareSession } = await loadClient();
    const fetcher = vi.fn();
    const baseRequest = {
      authToken: "access-token",
      workpackId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
      shareSessionId: "33333333-3333-4333-8333-333333333333",
      idempotencyKey: "provider-dispatch-v1-44444444-4444-4444-8444-444444444444-deadbeef",
      channels: ["sms"] as const,
      operatorNote: ""
    };

    await expect(dispatchAuthenticatedShareSession(fetcher, {
      ...baseRequest,
      channels: [...baseRequest.channels],
      messageVariants: { vi: "x".repeat(4_001) }
    })).rejects.toThrow("4,000자");
    await expect(dispatchAuthenticatedShareSession(fetcher, {
      ...baseRequest,
      channels: [...baseRequest.channels],
      messageVariants: { vi: "qualityContract 내부 진단" }
    })).rejects.toThrow("내부 검수 정보");
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("returns a fail-closed provider idempotency response without treating it as delivery", async () => {
    const { dispatchAuthenticatedShareSession, isProviderDispatchConfirmed } = await loadClient();
    const fetcher = vi.fn(async () => new Response(JSON.stringify({
      ok: false,
      configured: false,
      providerStatus: "idempotency-unsupported",
      idempotencyKey: "provider-dispatch-v1-44444444-4444-4444-8444-444444444444-deadbeef",
      idempotencySupported: false,
      duplicateRisk: true,
      providerCalled: false,
      providerDispatch: {
        capability: false,
        mode: "preview_only",
        reason: "persistent_idempotency_unavailable",
        channels: {
          email: { capability: false, reason: "persistent_idempotency_unavailable" },
          sms: { capability: false, reason: "persistent_idempotency_unavailable" },
          kakao: { capability: false, reason: "persistent_idempotency_unavailable" }
        }
      },
      message: "영속 중복방지를 보장할 수 없어 provider 호출을 차단했습니다."
    }), { status: 409, headers: { "content-type": "application/json" } }));

    const result = await dispatchAuthenticatedShareSession(fetcher, {
      authToken: "access-token",
      workpackId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
      shareSessionId: "33333333-3333-4333-8333-333333333333",
      idempotencyKey: "provider-dispatch-v1-44444444-4444-4444-8444-444444444444-deadbeef",
      channels: ["sms"],
      operatorNote: "",
      messageVariants: { ko: "작업 전 안전수칙을 확인해 주세요." }
    });

    expect(result).toMatchObject({
      ok: false,
      providerStatus: "idempotency-unsupported",
      idempotencySupported: false,
      duplicateRisk: true,
      providerCalled: false,
      providerDispatch: {
        capability: false,
        mode: "preview_only",
        reason: "persistent_idempotency_unavailable",
        channels: {
          email: { capability: false, reason: "persistent_idempotency_unavailable" },
          sms: { capability: false, reason: "persistent_idempotency_unavailable" },
          kakao: { capability: false, reason: "persistent_idempotency_unavailable" }
        }
      }
    });
    expect(isProviderDispatchConfirmed(result)).toBe(false);
  });

  it("preserves an uncertain provider response with its idempotency key and duplicate risk", async () => {
    const { dispatchAuthenticatedShareSession, isProviderDispatchConfirmed } = await loadClient();
    const idempotencyKey = "provider-dispatch-v1-44444444-4444-4444-8444-444444444444-deadbeef";
    const fetcher = vi.fn(async () => new Response(JSON.stringify({
      ok: false,
      configured: true,
      providerStatus: "provider-response-uncertain",
      idempotencyKey,
      idempotencySupported: true,
      duplicateRisk: true,
      providerCalled: true,
      message: "provider 호출 후 응답을 확정하지 못했습니다."
    }), { status: 502, headers: { "content-type": "application/json" } }));

    const result = await dispatchAuthenticatedShareSession(fetcher, {
      authToken: "access-token",
      workpackId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
      shareSessionId: "33333333-3333-4333-8333-333333333333",
      idempotencyKey,
      channels: ["sms"],
      operatorNote: "",
      messageVariants: { ko: "작업 전 안전수칙을 확인해 주세요." }
    });

    expect(result).toMatchObject({
      ok: false,
      idempotencyKey,
      idempotencySupported: true,
      duplicateRisk: true,
      providerCalled: true
    });
    expect(isProviderDispatchConfirmed(result)).toBe(false);
  });

  it("surfaces server errors and malformed success responses explicitly", async () => {
    const { createAuthenticatedShareSession, dispatchAuthenticatedShareSession } = await loadClient();
    const rejectedFetcher = vi.fn(async () => new Response(JSON.stringify({
      ok: false,
      configured: true,
      message: "서버 검수에서 공유 준비가 확인되지 않았습니다."
    }), { status: 409, headers: { "content-type": "application/json" } }));

    await expect(createAuthenticatedShareSession(rejectedFetcher, {
      authToken: "access-token",
      workpackId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
      workerIds: ["11111111-1111-4111-8111-111111111111"]
    })).rejects.toThrow("서버 검수에서 공유 준비가 확인되지 않았습니다. (HTTP 409)");

    const malformedFetcher = vi.fn(async () => new Response(JSON.stringify({
      ok: true,
      configured: true,
      message: "세션 생성됨"
    }), { status: 200, headers: { "content-type": "application/json" } }));
    await expect(createAuthenticatedShareSession(malformedFetcher, {
      authToken: "access-token",
      workpackId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
      workerIds: ["11111111-1111-4111-8111-111111111111"]
    })).rejects.toThrow("공유 세션 응답에 shareSessionId가 없습니다.");

    const invalidSessionFetcher = vi.fn(async () => new Response(JSON.stringify({
      ok: true,
      configured: true,
      shareSessionId: "fixture-session",
      message: "세션 생성됨"
    }), { status: 200, headers: { "content-type": "application/json" } }));
    await expect(createAuthenticatedShareSession(invalidSessionFetcher, {
      authToken: "access-token",
      workpackId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
      workerIds: ["11111111-1111-4111-8111-111111111111"]
    })).rejects.toThrow("공유 세션 응답의 shareSessionId가 올바른 UUID가 아닙니다.");

    const dispatchFetcher = vi.fn(async () => new Response("gateway unavailable", { status: 502 }));
    await expect(dispatchAuthenticatedShareSession(dispatchFetcher, {
      authToken: "access-token",
      workpackId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
      shareSessionId: "33333333-3333-4333-8333-333333333333",
      idempotencyKey: "provider-dispatch-v1-44444444-4444-4444-8444-444444444444-deadbeef",
      channels: ["email"],
      operatorNote: "",
      messageVariants: { ko: "작업 전 안전수칙을 확인해 주세요." }
    })).rejects.toThrow("전파 요청에 실패했습니다. (HTTP 502)");
  });

  it("does not treat fixture or validation-only dispatch as real provider confirmation", async () => {
    const client = await loadClient();
    expect(client.isProviderDispatchConfirmed).toBeTypeOf("function");
    if (!client.isProviderDispatchConfirmed) return;

    expect(client.isProviderDispatchConfirmed({
      ok: true,
      configured: true,
      providerStatus: "fixture",
      message: "fixture accepted",
      channelResults: [{ channel: "sms", provider: "safe-fixture", status: "sent" }]
    })).toBe(false);
    expect(client.isProviderDispatchConfirmed({
      ok: true,
      configured: true,
      providerStatus: "validation-only",
      message: "validation complete",
      channelResults: [{ channel: "email", provider: "n8n", status: "sent" }]
    })).toBe(false);
    expect(client.isProviderDispatchConfirmed({
      ok: true,
      configured: true,
      providerStatus: "accepted",
      message: "provider accepted",
      channelResults: [{ channel: "sms", provider: "twilio", status: "sent" }]
    })).toBe(true);
    expect(client.isProviderDispatchConfirmed({
      ok: true,
      configured: true,
      providerStatus: "accepted",
      message: "provider accepted",
      channelResults: [{ channel: "sms", provider: "latest-sms", status: "sent" }]
    })).toBe(true);
  });

  it("keeps foreign recipient previews language-only and blocks Korean text leaks", async () => {
    const {
      buildCanonicalRecipientMessageVariants,
      resolveWorkflowMessagePreview
    } = await loadClient();
    const sample = buildSampleWorkpack();
    const data = {
      ...sample,
      deliverables: {
        ...sample.deliverables,
        kakaoMessage: "[SafeClaw]\n작업 전 안전수칙을 확인해 주세요.",
        foreignWorkerLanguages: [{
          code: "vi",
          label: "베트남어",
          nativeLabel: "Tiếng Việt",
          rationale: "베트남어 수신자용 화면 계약 검증",
          lines: [
            "Stop work immediately when scaffold wheels, guardrails, or anchor points are unsafe.",
            "Ask the supervisor or interpreter again if any instruction is unclear."
          ]
        }]
      }
    };

    const preview = resolveWorkflowMessagePreview(data, "foreign:vi");
    expect(preview).toContain("Tiếng Việt");
    expect(preview).toContain("Stop work immediately");
    expect(preview).not.toMatch(/[가-힣]/u);

    expect(buildCanonicalRecipientMessageVariants({
      data,
      recipientLanguageCodes: ["vi"]
    })).toEqual({
      ok: true,
      messageVariants: { vi: preview }
    });

    expect(buildCanonicalRecipientMessageVariants({
      data: {
        ...sample,
        deliverables: {
          ...sample.deliverables,
          kakaoMessage: data.deliverables.kakaoMessage,
          foreignWorkerLanguages: [{
            ...data.deliverables.foreignWorkerLanguages[0],
            lines: ["현장 위험을 확인하세요."]
          }]
        }
      },
      recipientLanguageCodes: ["vi"]
    })).toEqual({
      ok: false,
      invalidLanguageCodes: [],
      koreanLeakLanguageCodes: ["vi"],
      malformedFields: []
    });
  });

  it("builds every selected foreign recipient variant from the canonical language bundle", async () => {
    const { buildCanonicalRecipientMessageVariants } = await loadClient();
    const sample = buildSampleWorkpack();
    const foreignWorkerLanguages = [
      {
        code: "en",
        label: "영어",
        nativeLabel: "English",
        rationale: "English recipient delivery contract",
        lines: [
          "Check the scaffold wheels, guardrails, access route, and fall-arrest anchor before work.",
          "Stop work and call the supervisor if strong wind or shaking is observed."
        ]
      },
      {
        code: "vi",
        label: "베트남어",
        nativeLabel: "Tiếng Việt",
        rationale: "Vietnamese recipient delivery contract",
        lines: [
          "Kiểm tra bánh xe giàn giáo, lan can, lối đi và điểm neo dây an toàn trước khi làm việc.",
          "Dừng công việc và gọi quản lý nếu có gió mạnh hoặc giàn giáo rung."
        ]
      },
      {
        code: "zh",
        label: "중국어",
        nativeLabel: "中文",
        rationale: "Chinese recipient delivery contract",
        lines: [
          "作业前检查脚手架轮子、护栏、通道和安全带锚点。",
          "如果出现强风或脚手架晃动，请立即停止作业并联系负责人。"
        ]
      },
      {
        code: "th",
        label: "태국어",
        nativeLabel: "ไทย",
        rationale: "Thai recipient delivery contract",
        lines: [
          "ตรวจสอบล้อ นั่งร้าน ราวกันตก ทางเดิน และจุดยึดเข็มขัดนิรภัยก่อนเริ่มงาน",
          "หยุดงานและแจ้งหัวหน้างานทันทีเมื่อมีลมแรงหรือนั่งร้านสั่น"
        ]
      }
    ];
    const data = {
      ...sample,
      deliverables: {
        ...sample.deliverables,
        kakaoMessage: "[SafeClaw]\n작업 전 안전수칙을 확인해 주세요.",
        foreignWorkerLanguages
      }
    };

    const result = buildCanonicalRecipientMessageVariants({
      data,
      recipientLanguageCodes: ["ko", "vi", "en", "zh", "th", "vi"]
    });

    expect(result).toEqual({
      ok: true,
      messageVariants: expect.objectContaining({
        ko: "[SafeClaw]\n작업 전 안전수칙을 확인해 주세요.",
        en: expect.stringContaining("English"),
        vi: expect.stringContaining("Tiếng Việt"),
        zh: expect.stringContaining("中文"),
        th: expect.stringContaining("ไทย")
      })
    });
    if (!result.ok) throw new Error("Expected canonical recipient messages to build");
    expect(Object.keys(result.messageVariants).sort()).toEqual(["en", "ko", "th", "vi", "zh"]);
    for (const [languageCode, message] of Object.entries(result.messageVariants)) {
      expect(message).toMatch(/^\[SafeClaw\]/u);
      if (languageCode !== "ko") {
        expect(message, `${languageCode} should not leak Korean text`).not.toMatch(/[가-힣]/u);
      }
    }

    const leaked = buildCanonicalRecipientMessageVariants({
      data: {
        ...data,
        deliverables: {
          ...data.deliverables,
          foreignWorkerLanguages: foreignWorkerLanguages.map((language) =>
            language.code === "zh"
              ? { ...language, lines: [...language.lines, "현장 관리자에게 다시 확인하세요."] }
              : language
          )
        }
      },
      recipientLanguageCodes: ["en", "zh", "th"]
    });

    expect(leaked).toEqual({
      ok: false,
      invalidLanguageCodes: [],
      koreanLeakLanguageCodes: ["zh"],
      malformedFields: []
    });
  });
});

describe("workflow share component wiring", () => {
  it("retains the saved worker map and passes server worker IDs into the share panel", () => {
    const source = fs.readFileSync(path.join(process.cwd(), "components", "FieldOperationsWorkspace.tsx"), "utf8");

    expect(source).toContain("setSavedWorkerMap");
    expect(source).toContain("resolveSavedWorkerIds");
    expect(source).toContain("workerIds={savedWorkerIds}");
  });

  it("adapts dense share controls to the panel width instead of only the viewport", () => {
    const source = fs.readFileSync(path.join(process.cwd(), "components", "WorkflowSharePanel.tsx"), "utf8");
    const cssPath = path.join(process.cwd(), "components", "WorkflowSharePanel.module.css");

    expect(fs.existsSync(cssPath)).toBe(true);
    const css = fs.existsSync(cssPath) ? fs.readFileSync(cssPath, "utf8") : "";
    expect(source).toContain('import styles from "@/components/WorkflowSharePanel.module.css"');
    expect(source).toContain('className={`share-panel workflow-panel ${mobileConfigExpanded ? "share-config-expanded" : "share-config-collapsed"} ${styles.panel}`}');
    expect(source).toContain("useReducer(");
    expect(source).toContain('type: "scope_changed"');
    expect(source).toContain("buildProviderDispatchIdempotencyKey");
    expect(source).not.toContain("buildShareEvidenceSummary");
    expect(source).not.toContain("4개 기록 분리");
    expect(source).not.toContain("전달 메모 추가");
    expect(source).toContain('id="workflow-language-select"');
    expect(source).toContain("language.nativeLabel");
    expect(source).toContain("data-share-preview");
    expect(source).toContain("data-share-primary");
    expect(source).not.toContain('`현장: ${data.scenario.siteName}`');
    expect(source).not.toContain('`작업: ${data.scenario.workSummary}`');
    expect(source).not.toContain('`핵심 위험: ${data.riskSummary.topRisk}`');
    expect(css).toContain("container-type: inline-size");
    expect(css).toContain("@container (max-width: 560px)");
    expect(css).toContain(":global(.channel-grid)");
    expect(css).toContain("grid-template-columns: 1fr");
    expect(css).toContain("min-height: 48px");
  });

});

describe("workflow share session policy", () => {
  const authority = {
    workpackId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
    workerIds: ["11111111-1111-4111-8111-111111111111"]
  };
  const reusableSession = {
    id: "33333333-3333-4333-8333-333333333333",
    status: "active",
    shareScope: "invited",
    anonymousAllowed: false,
    expiresAt: "2030-01-01T00:00:00.000Z",
    recipients: [{
      workerId: authority.workerIds[0],
      displayName: "Server Nguyen",
      languageCode: "ko",
      role: "viewer",
      workerSnapshot: {
        workerId: authority.workerIds[0],
        displayName: "Server Nguyen",
        languageCode: "vi",
        languageLabel: "베트남어"
      }
    }]
  };

  it("classifies admin-bearer confirmation rows as admin_marked and excludes them from worker totals", async () => {
    const { buildReadConfirmationStatus, parseAdminConfirmationRows, summarizeReadConfirmations } = await loadPolicy();
    const confirmations = parseAdminConfirmationRows([{
      id: "confirmation-1",
      share_session_id: reusableSession.id,
      worker_display_name: "Server Nguyen",
      language_code: "vi",
      confirmation_method: "button",
      read_at: "2026-07-11T01:00:00.000Z"
    }]);

    expect(confirmations).toEqual([expect.objectContaining({ confirmationKind: "admin_marked" })]);
    const summary = summarizeReadConfirmations(confirmations, reusableSession.id);
    expect(summary).toEqual({
      workerConfirmedCount: 0,
      adminMarkedCount: 1
    });
    expect(buildReadConfirmationStatus({
      hasSession: true,
      recipientCount: 1,
      historyError: false,
      ...summary
    })).toEqual({
      label: "0/1명 작업자 확인",
      detail: "전송 완료와 별도 · 관리자 표시 1건은 작업자 확인 집계에서 제외",
      nextAction: "invitee-scoped 인증 경로 연결 후 확인 수집"
    });
  });

  it("parses expires_at and the persisted workerSnapshot without substituting target data", async () => {
    const { parseShareSessionRows } = await loadPolicy();
    const sessions = parseShareSessionRows([{
      id: reusableSession.id,
      status: "active",
      share_scope: "invited",
      access_policy: { anonymousAllowed: false },
      expires_at: reusableSession.expiresAt,
      recipients_snapshot: reusableSession.recipients.map((recipient) => ({
        ...recipient,
        languageCode: "ko"
      })),
      created_at: "2026-07-11T00:00:00.000Z"
    }]);

    expect(sessions).toEqual([expect.objectContaining({
      expiresAt: reusableSession.expiresAt,
      recipients: [expect.objectContaining({
        languageCode: "ko",
        workerSnapshot: expect.objectContaining({ languageCode: "vi", languageLabel: "베트남어" })
      })]
    })]);
  });

  it("does not select any historical session without valid authority and a current target", async () => {
    const { selectAuthorityShareSession, selectReusableShareSession } = await loadPolicy();

    expect(selectReusableShareSession([reusableSession], null, 0, Date.parse("2026-07-11T00:00:00.000Z"))).toBeNull();
    expect(selectReusableShareSession([reusableSession], authority, 0, Date.parse("2026-07-11T00:00:00.000Z"))).toBeNull();
    expect(selectAuthorityShareSession([reusableSession], null, 0)).toBeNull();
  });

  it("shows an exact authority session as history but marks missing expiry as non-reusable", async () => {
    const { evaluateShareSessionReuse, selectAuthorityShareSession, selectReusableShareSession } = await loadPolicy();
    const sessionWithoutExpiry = { ...reusableSession, expiresAt: null };

    expect(selectAuthorityShareSession([sessionWithoutExpiry], authority, 1)).toEqual(sessionWithoutExpiry);
    expect(evaluateShareSessionReuse(
      sessionWithoutExpiry,
      authority,
      1,
      Date.parse("2026-07-11T00:00:00.000Z")
    )).toEqual({ reusable: false, reason: "expiry_missing" });
    expect(selectReusableShareSession(
      [sessionWithoutExpiry],
      authority,
      1,
      Date.parse("2026-07-11T00:00:00.000Z")
    )).toBeNull();
  });

  it.each([
    ["public scope", { shareScope: "public" }],
    ["anonymous access", { anonymousAllowed: true }],
    ["editor recipient", { recipients: [{ ...reusableSession.recipients[0], role: "editor" }] }],
    ["expired session", { expiresAt: "2026-07-10T23:59:59.000Z" }],
    ["missing expiry", { expiresAt: null }],
    ["missing worker snapshot", { recipients: [{ ...reusableSession.recipients[0], workerSnapshot: null }] }],
    ["different recipient snapshot", {
      recipients: [{
        ...reusableSession.recipients[0],
        workerId: "22222222-2222-4222-8222-222222222222",
        workerSnapshot: {
          ...reusableSession.recipients[0].workerSnapshot,
          workerId: "22222222-2222-4222-8222-222222222222"
        }
      }]
    }]
  ])("rejects reuse for %s", async (_label, override) => {
    const { selectReusableShareSession } = await loadPolicy();
    const session = { ...reusableSession, ...override };

    expect(selectReusableShareSession([session], authority, 1, Date.parse("2026-07-11T00:00:00.000Z"))).toBeNull();
  });

  it("reuses only a permission-ready, unexpired, exact-recipient viewer session", async () => {
    const { isShareSessionPermissionReady, selectReusableShareSession } = await loadPolicy();

    expect(isShareSessionPermissionReady(reusableSession)).toBe(true);
    expect(selectReusableShareSession(
      [reusableSession],
      authority,
      1,
      Date.parse("2026-07-11T00:00:00.000Z")
    )).toEqual(reusableSession);
  });

  it("uses the persisted workerSnapshot language instead of the current target language", async () => {
    const { getSessionLanguageLabels } = await loadPolicy();

    expect(getSessionLanguageLabels(reusableSession)).toEqual(["베트남어"]);
  });

  it("rejects a non-UUID authority workpack ID", async () => {
    const { validateShareAuthority } = await loadPolicy();

    expect(validateShareAuthority({ ...authority, workpackId: "workpack-fixture" }, 1)).toEqual({
      ok: false,
      reason: "workpack_id_invalid"
    });
    expect(validateShareAuthority(authority, 1)).toEqual({ ok: true });
  });

  it("builds a stable dispatch-log idempotency key but blocks retry while the server lacks support", async () => {
    const { buildDispatchLogIdempotencyKey, getDispatchLogRetryPolicy } = await loadPolicy();
    const input = {
      workpackId: authority.workpackId,
      shareSessionId: reusableSession.id,
      dispatchAttemptId: "44444444-4444-4444-8444-444444444444",
      workflowRunId: "run-1",
      logs: [
        { channel: "sms", provider: "twilio", providerStatus: "sent" },
        { channel: "email", provider: "sendgrid", providerStatus: "sent" }
      ]
    };

    const first = buildDispatchLogIdempotencyKey(input);
    const reordered = buildDispatchLogIdempotencyKey({ ...input, logs: [...input.logs].reverse() });
    const nextAttempt = buildDispatchLogIdempotencyKey({
      ...input,
      dispatchAttemptId: "55555555-5555-4555-8555-555555555555"
    });
    expect(first).toMatch(/^dispatch-v1-44444444-4444-4444-8444-444444444444-[0-9a-f]{8}$/);
    expect(reordered).toBe(first);
    expect(nextAttempt).not.toBe(first);
    expect(getDispatchLogRetryPolicy(false)).toEqual(expect.objectContaining({
      retryAllowed: false,
      duplicateRisk: true
    }));
  });
});
