// 사본 — 원본 labor-law-guide src/lib/workplace-lookup.ts @ 0b6e9055 (엔진 HTTP 경로는 IP당 하루 60회 상한이라 서버 대 서버 호출에 맞지 않아 옮겼다, 261130)
// 사업자등록번호 → 근로복지공단 고용·산재보험 현황정보 → 규모별 의무
// API: 공공데이터포털 B490001/gySjbPstateInfoService/getGySjBoheomBsshItem (인증서 불필요, 사업장 단위 공개정보)
// ★ 조회 칸은 v_saeopjaDrno 다. 칸 이름이 틀리면 오류 없이 전국 목록이 오므로 돌아온 번호를 전부 대조한다.
// 상시인원(sangsiInwonCnt)은 공단 보험 기준 값이다 — 근로기준법 시행령 제7조의2 산정과 같지 않다.

import { normalizeAccidentCode } from "./industry-search";

export const API_URL = 'https://apis.data.go.kr/B490001/gySjbPstateInfoService/getGySjBoheomBsshItem';

export interface Workplace {
  bizNo: string;
  name: string;
  address: string;
  /** 공단 상시인원. 칸이 없거나 숫자가 아니면 null(모름) — 0명과 구분한다 */
  headcount: number | null;
  since: string | null; // YYYY-MM-DD
  industry: string | null;
  /** 산재 업종코드 5자리(우리 업종 선택지 번호와 같다). 산재 줄이 없으면 null */
  industryCode?: string | null;
  /** 고용보험 업종코드 = 한국표준산업분류 번호(예: 56111 한식 일반 음식점업) */
  ksicCode?: string | null;
}

export type LookupFail = 'no-key' | 'upstream' | 'none' | 'mismatch';
/** truncated = 공단 전체 건수가 받은 줄보다 많다(한 번에 받는 상한을 넘는 사업자) */
export type LookupResult = { ok: true; rows: Workplace[]; truncated?: boolean } | { ok: false; reason: LookupFail };

const WEIGHTS = [1, 3, 7, 1, 3, 7, 1, 3, 5];

/** 하이픈·공백을 지운 10자리. 국세청 검증 숫자가 틀리면 null */
export function normalizeBizNo(input: string): string | null {
  const s = input.replace(/[\s-]/g, '');
  if (!/^\d{10}$/.test(s)) return null;
  const d = s.split('').map(Number);
  let sum = WEIGHTS.reduce((acc, w, i) => acc + d[i] * w, 0);
  sum += Math.floor((d[8] * 5) / 10);
  return (10 - (sum % 10)) % 10 === d[9] ? s : null;
}

const ENTITIES: Record<string, string> = { '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&apos;': "'" };
const decode = (s: string) => s.replace(/&(amp|lt|gt|quot|apos);/g, m => ENTITIES[m]);

function tag(xml: string, name: string): string | null {
  const m = xml.match(new RegExp(`<${name}>([\\s\\S]*?)</${name}>`));
  return m ? decode(m[1].trim()) : null;
}

function isoDate(ymd: string | null): string | null {
  return ymd && /^\d{8}$/.test(ymd) ? `${ymd.slice(0, 4)}-${ymd.slice(4, 6)}-${ymd.slice(6)}` : null;
}

/** 응답 한 줄 = 보험 하나. 같은 사업장이 고용(gyEopjong)·산재(sjEopjong) 두 줄로 온다 */
export interface InsuranceRow extends Workplace {
  employmentIndustry: string | null;
}

function countOf(raw: string | null): number | null {
  if (raw === null || !/^\d+$/.test(raw)) return null;
  return Number(raw);
}

export function parseWorkplaceXml(xml: string): { ok: true; rows: InsuranceRow[]; totalCount: number | null } | { ok: false; reason: 'upstream' } {
  if (tag(xml, 'resultCode') !== '00') return { ok: false, reason: 'upstream' };
  const items = xml.match(/<item>[\s\S]*?<\/item>/g) ?? [];
  const rows = items.map(it => ({
    bizNo: tag(it, 'saeopjaDrno') ?? '',
    name: tag(it, 'saeopjangNm') ?? '',
    address: tag(it, 'addr') ?? '',
    headcount: countOf(tag(it, 'sangsiInwonCnt')),
    since: isoDate(tag(it, 'seongripDt')),
    // 빈 칸(<gyEopjongNm></gyEopjongNm>)이면 산재 업종으로 넘어간다
    industry: tag(it, 'gyEopjongNm') || tag(it, 'sjEopjongNm') || null,
    employmentIndustry: tag(it, 'gyEopjongNm') || null,
    industryCode: tag(it, 'sjEopjongCd') || null,
    ksicCode: tag(it, 'gyEopjongCd') || null,
  }));
  return { ok: true, rows, totalCount: countOf(tag(xml, 'totalCount')) };
}

/** 이름·주소가 같은 줄을 한 사업장으로 — 인원은 큰 쪽, 성립일은 이른 쪽, 업종은 고용 쪽 */
function mergeRows(rows: InsuranceRow[]): Workplace[] {
  const byPlace = new Map<string, InsuranceRow[]>();
  for (const r of rows) {
    const k = `${r.name}|${r.address}`;
    byPlace.set(k, [...(byPlace.get(k) ?? []), r]);
  }
  return [...byPlace.values()].map(rs => {
    const employment = rs.find(r => r.employmentIndustry && r.ksicCode)
      ?? rs.find(r => r.employmentIndustry) ?? rs.find(r => r.ksicCode);
    const codes = new Set(rs.map(r => normalizeAccidentCode(r.industryCode)).filter((code): code is string => code !== null));
    return {
      bizNo: rs[0].bizNo,
      name: rs[0].name,
      address: rs[0].address,
      headcount: rs.some(r => r.headcount !== null) ? Math.max(...rs.map(r => r.headcount ?? 0)) : null,
      since: rs.map(r => r.since).filter((d): d is string => !!d).sort()[0] ?? null,
      industry: employment ? employment.employmentIndustry : rs.find(r => r.industry)?.industry ?? null,
      industryCode: codes.size === 1 ? [...codes][0] : null,
      ksicCode: employment?.ksicCode ?? null,
    };
  });
}

// 공단 쪽이 응답 없이 붙잡고 있으면(261128 504 SERVICETIMEOUT) 화면이 31초를 기다렸다.
// 이 시간에서 끊고 upstream 으로 돌려 화면이 바로 「직접 적어 주세요」로 넘어가게 한다.
export const UPSTREAM_TIMEOUT_MS = 8_000;
/** 한 번에 받는 줄 수. 사업장 하나가 보험 두 줄이라 50곳까지 */
export const PAGE_ROWS = 100;

export async function fetchWorkplaces(
  bizNo: string,
  key: string,
  fetchImpl: (url: string, signal?: AbortSignal) => Promise<Response> = (url, signal) => fetch(url, { cache: 'no-store', signal }),
  timeoutMs: number = UPSTREAM_TIMEOUT_MS,
): Promise<LookupResult> {
  if (!key) return { ok: false, reason: 'no-key' };
  const url = `${API_URL}?serviceKey=${encodeURIComponent(rawServiceKey(key))}&pageNo=1&numOfRows=${PAGE_ROWS}&v_saeopjaDrno=${bizNo}`;
  const ctrl = new AbortController();
  const timedOut = new Promise<never>((_, reject) => {
    ctrl.signal.addEventListener('abort', () => reject(new Error('timeout')));
  });
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  let xml: string | null;
  try {
    // 본문 받기까지 한 시간 제한 안에 둔다
    xml = await Promise.race([
      (async () => {
        const res = await fetchImpl(url, ctrl.signal);
        return res.ok ? await res.text() : null;
      })(),
      timedOut,
    ]);
  } catch {
    return { ok: false, reason: 'upstream' };
  } finally {
    clearTimeout(timer);
  }
  if (xml === null) return { ok: false, reason: 'upstream' };
  const parsed = parseWorkplaceXml(xml);
  if (!parsed.ok) return parsed;
  if (parsed.rows.length === 0) return { ok: false, reason: 'none' };
  if (parsed.rows.some(r => r.bizNo !== bizNo)) return { ok: false, reason: 'mismatch' };
  const truncated = parsed.totalCount !== null && parsed.totalCount > parsed.rows.length;
  return { ok: true, rows: mergeRows(parsed.rows), ...(truncated ? { truncated: true } : {}) };
}

// ── 여기부터 SafeClaw 전용(원본의 tierFor·/duties 구간 대신) ──

export type HeadcountBand = 'under5' | '5to49' | '50plus' | 'unknown';

/** 처음 만들어요 Q4 구간. 공단 보험 기준 인원이라 근로기준법 상시근로자 수 산정과 다를 수 있다(화면에 밝힌다) */
export function headcountBand(headcount: number | null): HeadcountBand {
  if (headcount === null || !Number.isFinite(headcount)) return 'unknown';
  const n = Math.max(0, Math.floor(headcount));
  return n >= 50 ? '50plus' : n >= 5 ? '5to49' : 'under5';
}

/** KSIC revision 10 identifies food and beverage services. Use the name only when the code is missing. */
export function restaurantHint(industry: string | null, ksicCode?: string | null): boolean {
  const ksic = ksicCode?.trim();
  if (ksic) return /^56[12]\d{2}$/u.test(ksic);
  if (!industry) return false;
  if (/제조|음식료품|도매|소매/.test(industry)) return false;
  return /음식점|음식\s*및\s*숙박|구내식당|제과점|분식|김밥|치킨|피자|햄버거/.test(industry);
}

/** 공공데이터포털 키는 원문(Decoding)·인코딩(Encoding) 두 모양으로 발급된다. 인코딩 모양이면 원문으로 되돌려
 *  주소에 한 번만 인코딩되게 한다(261202 운영 — 인코딩 키가 두 번 감싸져 공단이 전부 거절). */
export function rawServiceKey(key: string): string {
  const trimmed = key.trim();
  if (!/%[0-9A-Fa-f]{2}/u.test(trimmed)) return trimmed;
  try {
    return decodeURIComponent(trimmed);
  } catch {
    return trimmed;
  }
}
