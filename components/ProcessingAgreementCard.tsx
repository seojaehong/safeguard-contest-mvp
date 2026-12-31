"use client";

import { useEffect, useId, useState } from "react";
import { PROCESSING_AGREEMENT_VERSION, SIGNER_ROLES, type SignerRole } from "@/lib/processing-agreement";

async function requestAgreement(token: string, signerRole?: SignerRole, organizationId?: string) {
  const response = await fetch("/api/processing-agreement", {
    method: signerRole ? "POST" : "GET",
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    cache: "no-store",
    body: signerRole ? JSON.stringify({ signerRole, organizationId, version: PROCESSING_AGREEMENT_VERSION }) : undefined
  });
  const body: unknown = await response.json();
  if (!response.ok || !body || typeof body !== "object" || !("ok" in body) || body.ok !== true
    || !("version" in body) || body.version !== PROCESSING_AGREEMENT_VERSION
    || !("agreed" in body) || typeof body.agreed !== "boolean") {
    throw new Error(`Processing agreement request failed (HTTP ${response.status})`);
  }
  return body.agreed;
}

type AgreementStatus = "checking" | "required" | "agreed" | "error";

export function useProcessingAgreement(token?: string) {
  const [state, setState] = useState<{ token: string; status: AgreementStatus }>();
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!token) {
      setState(undefined);
      return;
    }
    let active = true;
    setState({ token, status: "checking" });
    void requestAgreement(token).then((agreed) => {
      if (active) setState({ token, status: agreed ? "agreed" : "required" });
    }).catch((error: unknown) => {
      console.error("processing agreement status failed", error);
      if (active) setState({ token, status: "error" });
    });
    return () => { active = false; };
  }, [token, attempt]);

  const status = state && state.token === token ? state.status : "checking";
  const blocked = Boolean(token && status !== "agreed");
  const card = !token || !blocked ? null : status === "required" ? (
    <ProcessingAgreementCard token={token} onAgreed={() => setState({ token, status: "agreed" })} />
  ) : status === "error" ? (
    <section className="processing-agreement">
      <p role="alert">동의 여부를 확인하지 못했어요. 로그인 상태를 확인해 주세요.</p>
      <button type="button" className="button secondary" onClick={() => setAttempt((value) => value + 1)}>다시 확인</button>
    </section>
  ) : <p role="status" className="muted small">사업장 동의 여부를 확인하고 있어요.</p>;

  return {
    card,
    blocked,
    requireAgreement() {
      if (token) setState({ token, status: "required" });
    }
  };
}

export function ProcessingAgreementCard({ token, organizationId, onAgreed, onFailed }: {
  token: string; organizationId?: string; onAgreed: () => void;
  /** 저장하지 못했을 때. 로그인이 만료됐으면 새 토큰을 다시 내려 준다 */
  onFailed?: () => Promise<void>;
}) {
  const group = useId();
  const [role, setRole] = useState<SignerRole>();
  const [checked, setChecked] = useState(false);
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);

  async function agree() {
    if (!role || !checked || saving) return;
    setSaving(true);
    setFailed(false);
    try {
      if (!await requestAgreement(token, role, organizationId)) throw new Error("Agreement was not recorded");
      onAgreed();
    } catch (error) {
      console.error("processing agreement save failed", error);
      await onFailed?.();
      setFailed(true);
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="processing-agreement" aria-labelledby={group}>
      <h2 id={group}>작업자 정보를 맡기기 전에 확인해 주세요</h2>
      <p>
        작업자 이름·연락처 등은 회사가 SafeClaw에 처리를 맡기는 개인정보입니다. 회사 대표자이거나 회사로부터 이 계약을 맺을 권한을 받은 분만 동의할 수 있어요.{" "}
        <a href="/terms#annex" target="_blank" rel="noopener noreferrer">이용약관 [별지]</a>
      </p>
      <div role="radiogroup" aria-label="회사를 대신해 동의하는 자격">
        {SIGNER_ROLES.map((value) => (
          <label className="consent-check" key={value}>
            <input type="radio" name={group} value={value} checked={role === value} disabled={saving} onChange={() => setRole(value)} />
            <span>{value === "대표자" ? "대표자입니다" : "회사로부터 권한을 받았습니다"}</span>
          </label>
        ))}
      </div>
      <label className="consent-check">
        <input type="checkbox" checked={checked} disabled={saving} onChange={(event) => setChecked(event.target.checked)} />
        <span>회사를 대신해 이용약관 [별지] 개인정보 처리위탁 조항에 동의합니다</span>
      </label>
      {failed ? <p role="alert" className="export-error">동의를 저장하지 못했어요. 사업장 소유자 계정인지 확인하고 다시 시도해 주세요.</p> : null}
      <button type="button" className="button full-button" disabled={!role || !checked || saving} onClick={agree}>
        {saving ? "저장하고 있어요" : "동의하고 계속"}
      </button>
    </section>
  );
}
