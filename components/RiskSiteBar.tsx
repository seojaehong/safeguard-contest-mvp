"use client";

import { useRef, useState } from "react";
import { call, type Org } from "@/lib/risk-v0/ledger-client";
import styles from "./RiskLedgerWorkspace.module.css";

type Scope = { organizationId: string; siteId: string };
type Selection = { organizations: Org[]; scope: Scope; notice?: string };
export type SiteSession = Selection & {
  userId: string; memberName: string; canAnalyzePhotos: boolean;
};

const storageKey = (userId: string) => `safeclaw:risk-site:${userId}`;

export function initialSite(userId: string, organizations: Org[]): Scope | null {
  let saved: string | null = null;
  try {
    saved = localStorage.getItem(storageKey(userId));
  } catch (error) {
    console.warn("Cannot read the last risk site", error);
  }
  const owner = organizations.find(org => org.sites.some(site => site.id === saved));
  if (owner && saved) return { organizationId: owner.id, siteId: saved };
  const first = organizations.find(org => org.sites.length);
  return first ? { organizationId: first.id, siteId: first.sites[0].id } : null;
}

type Props = {
  organizations: Org[];
  scope: Scope;
  userId: string;
  locked: boolean;
  chooseDestination?: boolean;
  onBusy: (busy: boolean) => void;
  onSelect: (selection: Selection) => void;
  /** 이름만 바뀐 회사·사업장 목록. 없으면 관리 단추를 보이지 않는다 */
  onRename?: (organizations: Org[]) => void;
};

export function RiskSiteBar({ organizations, scope, userId, locked, chooseDestination, onBusy, onSelect, onRename }: Props) {
  const [showReason, setShowReason] = useState(false);
  const [open, setOpen] = useState(false);
  const [organizationId, setOrganizationId] = useState("");
  const [companyName, setCompanyName] = useState("");
  const [siteName, setSiteName] = useState("본사");
  const [error, setError] = useState("");
  const [manage, setManage] = useState<{ companyName: string; siteName: string; start: { companyName: string; siteName: string } } | null>(null);
  const attempt = useRef<{ key: string; requestId: string } | null>(null);
  const submitting = useRef(false);
  const sites = organizations.flatMap(org => org.sites.map(site => ({
    id: site.id, organizationId: org.id, label: `${org.name} · ${site.name}`
  })));
  const prompt = chooseDestination ? "어느 사업장에 저장할까요?" : "지금 사업장";
  const label = sites.find(site => site.id === scope.siteId)?.label;

  function select(selection: Selection) {
    try {
      localStorage.setItem(storageKey(userId), selection.scope.siteId);
    } catch (error) {
      console.warn("Cannot remember the selected risk site", error);
    }
    onSelect(selection);
  }

  const manageButton = useRef<HTMLButtonElement>(null);
  function closeManage() {
    setManage(null);
    requestAnimationFrame(() => manageButton.current?.focus());
  }

  async function rename() {
    if (!manage || locked || submitting.current) return;
    submitting.current = true;
    onBusy(true);
    setError("");
    try {
      // 다른 창에서 바꾼 이름을 옛 이름으로 되돌리지 않게, 여기서 고친 이름만 보낸다
      const names = {
        ...(manage.companyName.trim() !== manage.start.companyName && { companyName: manage.companyName.trim() }),
        ...(manage.siteName.trim() !== manage.start.siteName && { siteName: manage.siteName.trim() })
      };
      if (!Object.keys(names).length) return closeManage();
      const target = { organizationId: scope.organizationId, siteId: scope.siteId };
      // 한 번에 하나씩 저장한다. 두 번째가 실패해도 먼저 바뀐 이름은 화면에 그대로 보인다
      let done = "";
      for (const [key, name] of [["siteName", names.siteName], ["companyName", names.companyName]] as const) {
        if (name === undefined) continue;
        const { organizations: updated } = await call<{ organizations: Org[] }>("PATCH", "workspaces", { ...target, [key]: name })
          .catch((error: unknown) => {
            throw done && error instanceof Error ? new Error(done + error.message) : error;
          });
        onRename?.(updated);
        setManage(now => now && { ...now, start: { ...now.start, [key]: name } });
        done = "사업장 이름은 바꿨고 회사 이름은 바꾸지 못했어요. ";
      }
      closeManage();
    } catch (error) {
      setError(error instanceof Error ? error.message : "바꾸지 못했어요. 다시 시도해 주세요.");
    } finally {
      submitting.current = false;
      onBusy(false);
    }
  }

  async function add() {
    if (locked || submitting.current) return;
    submitting.current = true;
    onBusy(true);
    setError("");
    try {
      const input = { ...(organizationId ? { organizationId } : { companyName: companyName.trim() }), siteName: siteName.trim() };
      const key = JSON.stringify(input);
      if (attempt.current?.key !== key) attempt.current = { key, requestId: crypto.randomUUID() };
      const { created, organizations: updated } = await call<{ created: Scope; organizations: Org[] }>(
        "POST", "workspaces", { ...input, requestId: attempt.current.requestId }
      );
      const org = updated.find(item => item.id === created.organizationId);
      const site = org?.sites.find(item => item.id === created.siteId);
      if (!org || !site) throw new Error("추가한 사업장을 찾을 수 없어요. 다시 시도해 주세요.");
      select({ organizations: updated, scope: created, notice: `${org.name} · ${site.name}을 추가했어요. 이제 이 사업장에 저장돼요.` });
    } catch (error) {
      setError(error instanceof Error ? error.message : "사업장을 추가하지 못했어요. 다시 시도해 주세요.");
    } finally {
      submitting.current = false;
      onBusy(false);
    }
  }

  return <div className={styles.siteBar}>
    <div className={styles.bar} onBlur={() => setShowReason(false)} onKeyDown={event => { if (event.key === "Escape") setShowReason(false); }}>
      {sites.length === 1 ? <strong>{label}</strong> : <label className={styles.field} tabIndex={locked ? 0 : undefined} aria-describedby={locked ? "site-locked" : undefined} onFocus={() => setShowReason(locked)}
        onClick={event => { if (locked) { event.currentTarget.focus(); setShowReason(true); } }}>
        {prompt}
        <select aria-label={prompt} value={chooseDestination ? "" : scope.siteId} disabled={locked || !!manage || (open && (!!organizationId || !!companyName || siteName !== "본사"))} aria-describedby={locked ? "site-locked" : undefined} style={locked ? { pointerEvents: "none" } : undefined} onChange={event => {
          const site = sites.find(item => item.id === event.target.value);
          if (site && !locked) select({ organizations, scope: { organizationId: site.organizationId, siteId: site.id } });
        }}>
          {chooseDestination && <option value="" disabled>사업장을 골라 주세요</option>}
          {sites.map(site => <option key={site.id} value={site.id}>{site.label}</option>)}
        </select>
      </label>}
      {sites.length > 1 && !chooseDestination && label && label.length > 20 && <span className={styles.fullSite} data-long={label.length > 40 || undefined}>{label}</span>}
      {onRename && !chooseDestination && !open && !manage && <button ref={manageButton} type="button" className={styles.quiet} aria-disabled={locked} aria-describedby={locked ? "site-locked" : undefined}
        onFocus={() => setShowReason(locked)} onClick={() => {
          if (locked) return setShowReason(true);
          const org = organizations.find(item => item.id === scope.organizationId);
          const start = { companyName: org?.name ?? "", siteName: org?.sites.find(item => item.id === scope.siteId)?.name ?? "" };
          setManage({ ...start, start });
        }}>관리</button>}
      {!open && !manage && <button type="button" className={styles.quiet} aria-disabled={locked} aria-describedby={locked ? "site-locked" : undefined}
        onFocus={() => setShowReason(locked)} onClick={() => locked ? setShowReason(true) : setOpen(true)}>사업장 추가</button>}
    </div>
    {locked && <p id="site-locked" hidden={!showReason} role="status" className={styles.notice + " " + styles.siteReason}>작성 중에는 사업장을 바꿀 수 없어요. 먼저 저장하거나 처음 화면으로 돌아가 주세요.</p>}
    {manage && <form className={styles.bar} onSubmit={event => { event.preventDefault(); void rename(); }}>
      <label className={styles.field}>회사 이름
        <input autoFocus required maxLength={100} value={manage.companyName} disabled={locked} onChange={event => setManage({ ...manage, companyName: event.target.value })} />
      </label>
      <label className={styles.field}>사업장 이름
        <input required maxLength={60} value={manage.siteName} disabled={locked} onChange={event => setManage({ ...manage, siteName: event.target.value })} />
      </label>
      <button type="submit" disabled={locked}>이름 저장</button>
      <button type="button" className={styles.quiet} disabled={locked} onClick={() => { closeManage(); setError(""); }}>취소</button>
      {error && <p role="alert">{error}</p>}
    </form>}
    {open && <form className={styles.bar} onSubmit={event => { event.preventDefault(); void add(); }}>
      <label className={styles.field}>어느 회사인가요?
        <select autoFocus value={organizationId} disabled={locked} onChange={event => setOrganizationId(event.target.value)}>
          <option value="">새 회사</option>
          {organizations.map(org => <option key={org.id} value={org.id}>{org.name}</option>)}
        </select>
      </label>
      {!organizationId && <label className={styles.field}>회사(고객사) 이름
        <input required maxLength={100} value={companyName} disabled={locked} onChange={event => setCompanyName(event.target.value)} />
      </label>}
      <label className={styles.field}>사업장 이름
        <input required maxLength={60} value={siteName} disabled={locked} onChange={event => setSiteName(event.target.value)} />
      </label>
      <button type="submit" disabled={locked}>추가하기</button>
      <button type="button" className={styles.quiet} disabled={submitting.current} onClick={() => {
        setOpen(false);
        setError("");
        setOrganizationId("");
        setCompanyName("");
        setSiteName("본사");
        attempt.current = null;
      }}>취소</button>
      {error && <p role="alert">{error}</p>}
    </form>}
  </div>;
}
