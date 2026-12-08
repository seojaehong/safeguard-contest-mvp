// 사본 — 원본 labor-law-guide tests/unit/workplace-lookup.test.ts @ 0b6e9055
import { describe, expect, it } from 'vitest';
import {
  fetchWorkplaces,
  normalizeBizNo,
  parseWorkplaceXml,
  headcountBand,
  restaurantHint,
  UPSTREAM_TIMEOUT_MS,
} from '@/lib/risk-v0/first-time/workplace-lookup';

// 2026-10-28 실측 응답 모양에서 두 줄만 남기고 사업장 식별정보는 합성 값으로 바꾼 것
const XML = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><response><header><resultCode>00</resultCode><resultMsg>NORMAL SERVICE.</resultMsg></header><body><items><item><addr>가상시 가상구 합성로 1</addr><opaBoheomFg>1</opaBoheomFg><post>16677</post><saeopFg>3</saeopFg><saeopjaDrno>1018100001</saeopjaDrno><saeopjangNm>합성전자(주)연구소</saeopjangNm><sangsiInwonCnt>4806</sangsiInwonCnt><seongripDt>20151121</seongripDt><sjEopjongCd>90703</sjEopjongCd><sjEopjongNm>연구 및 개발사업</sjEopjongNm></item><item><addr>가상시 가상구 합성로 2</addr><gyEopjongCd>29199</gyEopjongCd><gyEopjongNm>그 외 기타 일반목적용 기계 제조업</gyEopjongNm><opaBoheomFg>2</opaBoheomFg><saeopjaDrno>1018100001</saeopjaDrno><saeopjangNm>(주)합성테크</saeopjangNm><sangsiInwonCnt>9</sangsiInwonCnt><seongripDt>20110831</seongripDt></item></items><numOfRows>50</numOfRows><pageNo>1</pageNo><totalCount>2</totalCount></body></response>`;

const okFetch = (body: string) => async () => new Response(body, { status: 200 });

describe('normalizeBizNo', () => {
  it('하이픈·공백을 지우고 체크섬이 맞는 10자리만 받는다', () => {
    expect(normalizeBizNo('101-81-00001')).toBe('1018100001');
    expect(normalizeBizNo(' 101 81 00001 ')).toBe('1018100001');
    expect(normalizeBizNo('1018100000')).toBeNull(); // 끝자리 틀림
    expect(normalizeBizNo('12481009')).toBeNull();
    expect(normalizeBizNo('abc')).toBeNull();
  });
});

describe('parseWorkplaceXml', () => {
  it('사업장마다 이름·주소·상시인원·성립일·업종을 꺼낸다', () => {
    const r = parseWorkplaceXml(XML);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.rows).toHaveLength(2);
    expect(r.rows[0]).toMatchObject({
      bizNo: '1018100001',
      name: '합성전자(주)연구소',
      address: '가상시 가상구 합성로 1',
      headcount: 4806,
      since: '2015-11-21',
      industry: '연구 및 개발사업',
    });
    expect(r.rows[1].industry).toBe('그 외 기타 일반목적용 기계 제조업');
  });

  it('공단 오류 코드는 실패로 돌려준다', () => {
    const r = parseWorkplaceXml('<response><header><resultCode>30</resultCode><resultMsg>SERVICE KEY IS NOT REGISTERED ERROR.</resultMsg></header></response>');
    expect(r).toEqual({ ok: false, reason: 'upstream' });
  });
});

describe('fetchWorkplaces', () => {
  it('조회 칸은 v_saeopjaDrno 다', async () => {
    let seen = '';
    await fetchWorkplaces('1018100001', 'KEY+/=', async (url) => {
      seen = String(url);
      return new Response(XML);
    });
    expect(seen).toContain('v_saeopjaDrno=1018100001');
    expect(seen).toContain('serviceKey=KEY%2B%2F%3D');
  });

  it('다른 사업자번호가 섞여 오면(칸 이름이 틀려 전체 목록이 온 경우) 실패로 본다', async () => {
    const r = await fetchWorkplaces('2028200000', 'K', okFetch(XML));
    expect(r).toEqual({ ok: false, reason: 'mismatch' });
  });

  const item = (fields: string) => `<item><addr>가상시</addr><saeopjaDrno>2028200000</saeopjaDrno><saeopjangNm>합성테크</saeopjangNm>${fields}</item>`;
  const lookup = async (...fields: string[]) => fetchWorkplaces('2028200000', 'K', okFetch(
    `<response><header><resultCode>00</resultCode></header><body><items>${fields.map(item).join('')}</items></body></response>`
  ));
  const machinery = '<sangsiInwonCnt>9</sangsiInwonCnt><seongripDt>20110831</seongripDt><gyEopjongNm>그 외 기타 일반목적용 기계 제조업</gyEopjongNm><gyEopjongCd>29199</gyEopjongCd>';
  const accident = '<sangsiInwonCnt>7</sangsiInwonCnt><seongripDt>20120201</seongripDt><sjEopjongNm>일반산업용 기계장치제조업</sjEopjongNm><sjEopjongCd>21831</sjEopjongCd>';
  it('같은 사업장의 고용·산재 두 줄에서 고용 이름과 양쪽 코드를 보존한다', async () => {
    const result = await lookup(accident, machinery, accident);
    expect(result.ok && result.rows).toEqual([{
      bizNo: '2028200000', name: '합성테크', address: '가상시', headcount: 9, since: '2011-08-31',
      industry: '그 외 기타 일반목적용 기계 제조업', industryCode: '21831', ksicCode: '29199'
    }]);
  });

  it('산재 코드가 충돌하면 어느 줄이 먼저 와도 null이고 고용 이름·코드는 같은 줄에서 온다', async () => {
    const otherAccident = '<sjEopjongCd>90703</sjEopjongCd>';
    for (const pair of [[accident, otherAccident], [otherAccident, accident]]) {
      const result = await lookup(...pair, '<gyEopjongCd>56112</gyEopjongCd>', machinery);
      expect(result.ok && result.rows).toEqual([expect.objectContaining({
        industry: '그 외 기타 일반목적용 기계 제조업', industryCode: null, ksicCode: '29199'
      })]);
    }
  });

  it('결과가 없으면 none', async () => {
    const empty = XML.replace(/<items>[\s\S]*<\/items>/, '<items></items>').replace('<totalCount>2', '<totalCount>0');
    expect(await fetchWorkplaces('1018100001', 'K', okFetch(empty))).toEqual({ ok: false, reason: 'none' });
  });

  it('키가 없으면 부르지 않는다', async () => {
    let called = false;
    const r = await fetchWorkplaces('1018100001', '', async () => { called = true; return new Response(XML); });
    expect(r).toEqual({ ok: false, reason: 'no-key' });
    expect(called).toBe(false);
  });

  it('네트워크·HTTP 오류는 upstream', async () => {
    expect(await fetchWorkplaces('1018100001', 'K', async () => new Response('', { status: 500 }))).toEqual({ ok: false, reason: 'upstream' });
    expect(await fetchWorkplaces('1018100001', 'K', async () => { throw new Error('x'); })).toEqual({ ok: false, reason: 'upstream' });
  });

  // 261128 — 공단 쪽이 응답 없이 붙잡고 있으면(504 SERVICETIMEOUT) 운영 화면이 31초를 기다린 뒤 실패했다
  it('공단이 답하지 않으면 시간 제한에서 끊고 upstream, 요청도 취소한다', async () => {
    let aborted = false;
    const hang = (_url: string, signal?: AbortSignal) => new Promise<Response>(() => {
      signal?.addEventListener('abort', () => { aborted = true; });
    });
    const t0 = Date.now();
    expect(await fetchWorkplaces('1018100001', 'K', hang, 50)).toEqual({ ok: false, reason: 'upstream' });
    expect(Date.now() - t0).toBeLessThan(1000);
    expect(aborted).toBe(true);
  });

  it('본문을 받다가 멈춰도 시간 제한에서 끊는다', async () => {
    const slowBody = async () => ({ ok: true, text: () => new Promise<string>(() => {}) }) as unknown as Response;
    expect(await fetchWorkplaces('1018100001', 'K', slowBody, 50)).toEqual({ ok: false, reason: 'upstream' });
  });

  it('기본 시간 제한은 화면이 기다릴 만한 길이다(10초 이하)', () => {
    expect(UPSTREAM_TIMEOUT_MS).toBeGreaterThan(0);
    expect(UPSTREAM_TIMEOUT_MS).toBeLessThanOrEqual(10_000);
  });
});

describe('headcountBand — 처음 만들어요 Q4 구간', () => {
  it('5명 미만 / 5~49명 / 50명 이상 — 경계는 이상(≥)', () => {
    expect([0, 4, 5, 49, 50, 4806].map(headcountBand)).toEqual(['under5', 'under5', '5to49', '5to49', '50plus', '50plus']);
    expect(headcountBand(-3)).toBe('under5');
    expect(headcountBand(4.9)).toBe('under5');
  });
});

describe('restaurantHint — 공단 업종 이름으로 음식점 여부만 미리 고른다', () => {
  it('음식점·음료점 고용 코드를 읽고 음식물류 폐기물은 제외한다', () => {
    expect(restaurantHint('한식 면 요리 전문점', '56112')).toBe(true);
    expect(restaurantHint('커피 전문점', '56221')).toBe(true);
    expect(restaurantHint('음식물류 폐기물 처리업', '38210')).toBe(false);
    expect(restaurantHint('음식물류 폐기물 처리업')).toBe(false);
  });

  it('음식점 업종이면 true, 아니면 false(한식·중식은 사람이 고른다)', () => {
    expect(restaurantHint('한식 일반 음식점업')).toBe(true);
    expect(restaurantHint('음식 및 숙박업')).toBe(true);
    expect(restaurantHint('연구 및 개발사업')).toBe(false);
    expect(restaurantHint(null)).toBe(false);
  });
});

describe('검수 반영(261130) — 모름은 모름으로, 음식료품 제조는 음식점 아님, 잘림 표시', () => {
  const item = (inner: string) => `<item><saeopjaDrno>1018100001</saeopjaDrno><saeopjangNm>합성식당</saeopjangNm><addr>가상시</addr>${inner}</item>`;
  const wrap = (items: string, total = '') => `<response><header><resultCode>00</resultCode></header><body><items>${items}</items>${total}</body></response>`;

  it('인원 칸이 없거나 숫자가 아니면 null 이고 구간은 unknown', () => {
    const parsed = parseWorkplaceXml(wrap(item('<sangsiInwonCnt>-</sangsiInwonCnt>') + item('')));
    expect(parsed.ok && parsed.rows.map((r) => r.headcount)).toEqual([null, null]);
    expect(headcountBand(null)).toBe('unknown');
  });

  it('고용 업종 칸이 비면 산재 업종을 쓴다', () => {
    const parsed = parseWorkplaceXml(wrap(item('<gyEopjongNm></gyEopjongNm><sjEopjongNm>음식 및 숙박업</sjEopjongNm>')));
    expect(parsed.ok && parsed.rows[0].industry).toBe('음식 및 숙박업');
  });

  it('음식료품 제조·도소매는 음식점이 아니고, 제과점·김밥 등 간이 음식점은 음식점이다', () => {
    expect(restaurantHint('음식료품 및 담배 제조업')).toBe(false);
    expect(restaurantHint('도소매·음식·숙박업')).toBe(false);
    expect(restaurantHint('제과점업')).toBe(true);
    expect(restaurantHint('김밥 및 기타 간이 음식점업')).toBe(true);
  });

  it('공단 전체 건수가 받은 줄보다 많으면 truncated', async () => {
    const xml = wrap(item('<sangsiInwonCnt>3</sangsiInwonCnt>'), '<totalCount>250</totalCount>');
    const out = await fetchWorkplaces('1018100001', 'k', async () => new Response(xml));
    expect(out).toMatchObject({ ok: true, truncated: true });
  });
});

// 261202 운영 실측 — 공공데이터포털은 키를 원문(Decoding)·인코딩(Encoding) 두 모양으로 준다.
// 운영 env 에 인코딩 키가 들어가 있으면 encodeURIComponent 가 한 번 더 감싸 「%2B」→「%252B」가 되고 공단이 거절했다(전부 upstream).
describe("서비스 키 — 원문·인코딩 어느 모양이든 같은 주소", () => {
  const raw = "abc+def/ghi==";
  const seen: string[] = [];
  const fake = async (url: string) => { seen.push(url); return new Response("<response><header><resultCode>00</resultCode></header><body><items></items><totalCount>0</totalCount></body></response>"); };
  it("인코딩된 키를 넣어도 두 번 인코딩하지 않는다", async () => {
    await fetchWorkplaces("7951601016", raw, fake);
    await fetchWorkplaces("7951601016", encodeURIComponent(raw), fake);
    expect(seen[0]).toContain("serviceKey=abc%2Bdef%2Fghi%3D%3D");
    expect(seen[1]).toBe(seen[0]);
    expect(seen[1]).not.toContain("%25");
  });
});
