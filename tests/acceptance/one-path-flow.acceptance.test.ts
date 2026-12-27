import { CARRY_KEY } from "@/lib/risk-v0/first-time/carry";
import type { Page } from "playwright";
import { describe, expect, it } from "vitest";
import { button, card, decide, due, field, finish, heading, nav, origin, owner, receive, risk, sheet,
  steps, text, today, workspace } from "./one-path-fixture";

/** delta_21 116항: 사업장이 하나여도 「여기에 저장」을 눌러야 만든다. */
const question = (p: Page) => heading(p, "한식당에 저장할까요?");
async function agree(p: Page) {
  await question(p).waitFor();
  await button(p, "여기에 저장").click();
}
const packet = (p: Page) => p.evaluate(key => sessionStorage.getItem(key), CARRY_KEY);

describe("진입과 이어쓰기", { timeout: 30_000 }, () => {
  const setup = workspace();

  it("F01 선택 전 메뉴 없음, 고르기부터 질문까지 같은 세 단계", async () => {
    const { p, member } = await setup();
    await member();
    await button(p, /^처음 만들어요/).waitFor();
    expect(await nav(p).count()).toBe(0);
    await button(p, /^처음 만들어요/).click();
    await steps(p, "고르기");
    expect(await text(p)).not.toMatch(/준비\s*1\s*\/\s*2/);
    await p.getByRole("searchbox", { name: "업종 검색" }).fill("건물등의종합관리사업");
    await button(p, /건물등의종합관리사업/).first().click();
    await p.getByRole("heading", { name: "어떤 곳인가요?", exact: true }).waitFor();
    await p.getByRole("group", { name: "사업 유형" }).getByRole("button").first().click();
    await button(p, "일 더하거나 빼기").click();
    await steps(p, "고르기");
    await button(p, "다음").click();
    await button(p, "질문으로 하나씩 확인하기").waitFor();
    await steps(p, "고르기");
    await button(p, "질문으로 하나씩 확인하기").click();
    await button(p, /^모르겠어요/).waitFor();
    await steps(p, "고르기");
  });

  it("F02 만들기 연타에도 한 번, 한국 날짜와 14일 뒤 기한으로 정하기 직행", async () => {
    const { p, proposal, calls, patches } = await setup();
    await proposal();
    await button(p, "평가표 만들기").evaluate(el => {
      if (!(el instanceof HTMLButtonElement)) throw Error("Expected button");
      el.click();
      el.click();
    });
    await decide(p);
    await steps(p, "정하기");
    expect(calls("first-time")).toHaveLength(1);
    expect(calls("first-time")[0].body.defaults).toStrictEqual({ owner, due, personInCharge: owner, conductedFrom: today });
    expect(patches()).toHaveLength(0);
    expect(await text(p)).toContain("위험 2개를 다 채워 두었어요. 다른 것만 바꿔 주세요.");
    expect(await text(p)).not.toMatch(/평가표 초안이 생겼어요|평가 마무리하기|4개 중 1개 끝남|RQ-R|first_time|적법|문제 없음/);
    await button(p, "확인하고 받기").click();
    await finish(p);
    await steps(p, "받기");
  });

  it.each(["assessments", "quality"])("F03 생성 뒤 %s 실패 시 평가표만 다시 연다", async path => {
    const { p, proposal, calls, fail } = await setup();
    await proposal();
    fail(path, 503);
    await button(p, "평가표 만들기").click();
    await button(p, "평가표 열기").waitFor();
    expect(await text(p)).not.toMatch(/정할 것\s*0줄|다 채워 두었어요/);
    expect(await button(p, "평가표 만들기").isVisible()).toBe(false);
    await button(p, "평가표 열기").click();
    await decide(p);
    expect(calls("first-time")).toHaveLength(1);
    expect(calls(path, "GET")).toHaveLength(2);
  });

  it("F04 필수 누락만 줄별 집계하고 기한 누락과 유지 예외를 구분", async () => {
    const rows = [risk(1), risk(2), risk(3), risk(4, "하")];
    rows[0].fields.due = "";
    rows[1].fields.due = rows[1].fields.owner = rows[1].scale.riskLevel = "";
    rows[3].fields.controlMeasure = "현 수준 유지";
    rows[3].fields.owner = rows[3].fields.due = "";
    const { p, open } = await setup([sheet("a", rows)]);
    await open("a");
    await decide(p);
    expect(await text(p)).toMatch(/위험 4개 중 2개를 채워 두었어요[\s\S]*2개는 현장에서 보고 적어 주세요/);
    for (const [i, row] of rows.entries()) {
      expect((await card(p, row.fields.hazard).innerText()).includes("정할 것")).toBe(i < 2);
    }
    await button(p, "확인하고 받기").click();
    await finish(p);
  });

  it.each(["기록만 누락", "확정본"])("F05 %s은 받기로, 초안 편집 상태와 분리", async mode => {
    const s = sheet("done");
    if (mode === "확정본") {
      s.cycle.status = "confirmed";
      s.rows[0].fields.due = "";
    }
    const { p, open, patches } = await setup([s]);
    await open("done");
    await finish(p);
    await steps(p, "받기");
    if (mode === "확정본") {
      await button(p, "엑셀 받기").waitFor();
      expect(await button(p, "확정하고 엑셀 받기").count()).toBe(0);
      const edit = nav(p).getByRole("button", { name: /^정하기/ });
      if (await edit.isEnabled()) {
        await edit.click();
        const row = card(p, s.rows[0].fields.hazard);
        if (await row.isVisible() && await row.isEnabled()) await row.click();
        expect(await button(p, /^(저장|저장하고 다음 줄|한꺼번에 바꾸기)$/).and(p.getByRole("button", { disabled: false })).count()).toBe(0);
      }
      expect(patches()).toEqual([]);
    } else await button(p, "초안 엑셀 받기").waitFor();
  });

  it("B01 쓰던 서식은 시작하기부터 기존 다섯 단계", async () => {
    const { p, member } = await setup();
    await member();
    await button(p, /^쓰던 서식이 있어요/).click();
    await steps(p, "시작하기", true);
  });

  it.each(["이월", "사진만", "엑셀 연결"])("B02 %s은 평가표 확인과 기존 엑셀 받기 이름을 지킨다", async mode => {
    const s = sheet("other");
    s.rows[0].firstTime = mode === "엑셀 연결";
    if (mode === "이월") {
      s.cycle.previous_cycle_id = "prior";
      Object.assign(s.rows[0], { carriedFrom: "old-row" });
    } else if (mode === "사진만") Object.assign(s.rows[0].fields, { identificationMethod: "사진 분석 후보" });
    else s.bindings.push({ sheet: "평가표", columns: [{ col: "A", field: "hazard", header: "위험요인" }] });
    const { p, open, calls } = await setup([s]);
    await open("other");
    await nav(p).getByRole("button", { name: /^평가표 확인/ }).waitFor();
    await steps(p, "평가표 확인", true);
    await nav(p).getByRole("button", { name: /^확정·내려받기/ }).click();
    await steps(p, "확정·내려받기", true);
    await button(p, "엑셀 받기").waitFor();
    expect(await button(p, "초안 엑셀 받기").count()).toBe(0);
    if (mode === "이월") {
      await receive(p, "엑셀 받기");
      expect(calls("standard-exports")[0].body.cycleId).toBe("other");
    }
  });

  it("B03 빈 평가표는 시작 화면 유지", async () => {
    const { p, open, calls } = await setup([sheet("empty", [])]);
    await open("empty");
    await expect.poll(() => calls("assessments", "GET")[0]?.status).toBe(200);
    await button(p, /^처음 만들어요/).waitFor();
    expect(await heading(p, "정하기").count()).toBe(0);
    expect(await heading(p, "평가표가 준비됐어요").count()).toBe(0);
  });

  it("F06 제안 40줄은 일별로 접고 열 개씩 보여 주며 묶음 제외와 복원을 반영", async () => {
    const { p, proposal, state, calls } = await setup();
    await p.setViewportSize({ width: 390, height: 844 });
    state.catalog = Array.from({ length: 40 }, (_, i) => risk(i, "중", i < 12 ? "조리" : "운반"));
    await proposal();
    const group = button(p, /조리.*위험\s*12개/);
    await group.waitFor();
    const groupSummary = () => group.innerText().then(value => value.replace(/\s+/gu, " "));
    const total = p.locator('[aria-live="polite"]').filter({ hasText: /위험 \d+개를 담았어요/ });
    const totals = async () => [...await total.allTextContents(),
      ...await p.getByText(/^뺀 위험 \d+개$/).allTextContents()].map(value => value.trim());
    expect(await groupSummary()).toBe("조리 · 위험 12개");
    expect(await totals()).toEqual(["위험 40개를 담았어요"]);
    expect(await p.getByRole("article").count()).toBe(0);
    await group.click();
    expect(await p.getByRole("article").count()).toBe(10);
    await button(p, "나머지 2줄 보기").click();
    expect(await p.getByRole("article").count()).toBe(12);
    await button(p, "우리 사업장에 있어요").click();
    await button(p, "모두 빼기").click();
    expect(await groupSummary()).toBe("조리 · 위험 12개 0개 넣음 · 12개 뺌");
    expect(await totals()).toEqual(["위험 28개를 담았어요", "뺀 위험 12개"]);
    await button(p, "우리 사업장에 있어요").click();
    expect(await groupSummary()).toBe("조리 · 위험 12개");
    expect(await totals()).toEqual(["위험 40개를 담았어요"]);
    await button(p, "모두 빼기").click();
    await button(p, /운반.*위험\s*28개/).click();
    expect(await p.getByText("조리대 화상 00", { exact: true }).isVisible()).toBe(false);
    await button(p, "평가표 만들기").click();
    await decide(p);
    const sent = calls("first-time")[0].body.answers as { presence: Record<string, string> };
    expect(Object.entries(sent.presence).filter(([, v]) => v === "no").map(([k]) => k).sort())
      .toEqual(Array.from({ length: 12 }, (_, i) => "T00001:C-" + i).sort());
  });

  async function guest() {
    const f = await setup();
    const { p } = f;
    await f.proposal(true);
    await p.getByRole("article").filter({ hasText: "조리대 화상 01" }).getByRole("button", { name: "빼기", exact: true }).click();
    await button(p, "평가표 초안 보기").click();
    const draft = p.getByRole("table", { name: "평가표 초안" });
    await draft.waitFor();
    expect(await draft.innerText()).not.toContain("조리대 화상 01");
    expect(await draft.innerText()).toContain("조리대 화상 02");
    expect(await text(p)).toContain("이 창에서 로그인하면 고른 내용이 이어져요.");
    await Promise.all([p.waitForURL("**/login?next=/tools/risk-ledger"), button(p, "로그인하고 이어서 저장").click()]);
    return f;
  }

  it("F07 로그인 후 두 탭에서 같은 답을 실행하고 새로고침해도 평가표 하나", async () => {
    const { p, member, attach, calls, state } = await guest();
    // A new tab opened from the login document inherits the same session storage.
    const [tab] = await Promise.all([p.waitForEvent("popup"), p.evaluate(() => { window.open("about:blank"); })]);
    try {
      await attach(tab);
      await Promise.all([member(), member(tab)]);
      await Promise.all([agree(p), agree(tab)]);
      await decide(p);
      await Promise.all([button(tab, /^처음 만들어요/).or(heading(tab, "정하기")).first().waitFor(),
        card(p, "조리대 화상 02").waitFor()]);
      expect(await text(p)).not.toContain("조리대 화상 01");
      const writes = calls("first-time");
      expect(writes.length).toBeGreaterThanOrEqual(1);
      expect(writes.length).toBeLessThanOrEqual(2);
      for (const w of writes) {
        expect(w.body.requestId).toEqual(expect.stringMatching(/^[\da-f-]{36}$/i));
        expect(w.body.answers).toMatchObject({ presence: { "T00001:C-0": "no" } });
      }
      expect(new Set(writes.map(w => w.body.requestId)).size).toBe(1);
      expect(state.sheets).toHaveLength(1);
      const reads = calls("cycles", "GET").length;
      await p.reload();
      await button(p, /^처음 만들어요/).waitFor();
      await expect.poll(() => calls("cycles", "GET").length).toBeGreaterThan(reads);
      expect(calls("first-time")).toHaveLength(writes.length);
      expect(state.sheets).toHaveLength(1);
    } finally { await tab.close(); }
  });

  it("N04 같은 답을 이어 쓴 둘째 탭은 평가 종류를 묻지 않고 첫 평가표를 연다", async () => {
    const { p, member, attach, calls } = await setup([], true);
    await p.goto(origin + "/login?next=/tools/risk-ledger");
    const requestId = await p.evaluate(key => {
      const requestId = crypto.randomUUID();
      // delta_12 §2: the duplicate-tab test starts with a supported carry packet.
      sessionStorage.setItem(key, JSON.stringify({ v: 3, savedAt: Date.now(), requestId,
        answers: { business: "korean", jobs: ["cooking"], rowAnswers: {} } }));
      return requestId;
    }, CARRY_KEY);
    const [tab] = await Promise.all([p.waitForEvent("popup"), p.evaluate(() => { window.open("about:blank"); })]);
    try {
      await attach(tab);
      const ledger = "/api/risk-v0/ledger/";
      const firstRead = p.waitForRequest(request => new URL(request.url()).pathname === ledger + "assessments");
      await member();
      await agree(p);
      await decide(p);
      const cycleId = new URL((await firstRead).url()).searchParams.get("cycleId");
      expect(cycleId).toEqual(expect.any(String));
      expect(calls("first-time")).toHaveLength(1);
      const first = calls("first-time")[0];
      expect(first.body.requestId).toBe(requestId);
      expect(first.status).toBe(201);

      const opened: (string | null)[] = [];
      tab.on("request", request => {
        const url = new URL(request.url());
        if (request.method() === "GET" && url.pathname === ledger + "assessments") {
          opened.push(url.searchParams.get("cycleId"));
        }
      });
      await member(tab);
      await agree(tab);
      const kind = tab.getByText("이번에는 어떤 평가인가요?", { exact: true });
      await heading(tab, "정하기").or(kind).first().waitFor();
      const query = new URLSearchParams({
        organizationId: String(first.body.organizationId), siteId: String(first.body.siteId),
      });
      const saved = await tab.evaluate(async url => {
        const response = await fetch(url);
        if (!response.ok) throw new Error(`Could not read fixture cycles: ${response.status}`);
        return await response.json() as { cycles: { id: string }[] };
      }, ledger + "cycles?" + query.toString());
      expect(saved.cycles.map(cycle => cycle.id)).toEqual([cycleId]);
      for (const write of calls("first-time")) {
        expect(write.body.requestId).toBe(requestId);
        expect(write.body.answers).toStrictEqual(first.body.answers);
      }
      expect(await kind.isVisible()).toBe(false);
      await decide(tab);
      expect(opened).toContain(cycleId);
    } finally { await tab.close(); }
  });

  it("F08 로그인 직후 저장 실패는 선택을 남기고 같은 식별자로 다시 저장", async () => {
    const { p, member, calls, fail, state } = await guest();
    fail("first-time", 422);
    await member();
    await agree(p);
    await button(p, "다시 저장").waitFor();
    expect(await text(p)).toContain("합성 오류 first-time");
    const removed = p.getByRole("article").filter({ hasText: "조리대 화상 01" });
    expect(await removed.getByRole("button", { name: "빼기", pressed: true }).count()).toBe(1);
    await button(p, "다시 저장").click();
    await decide(p);
    const saves = calls("first-time");
    expect(saves).toHaveLength(2);
    expect(saves[1].body.requestId).toEqual(expect.any(String));
    expect(saves[1].body.requestId).toBe(saves[0].body.requestId);
    expect(saves[1].body.answers).toStrictEqual(saves[0].body.answers);
    expect(await text(p)).not.toContain("조리대 화상 01");
    expect(state.sheets).toHaveLength(1);
  });

  it.each(["만료", "다른 회원"])("F09 %s 경로에서는 비회원 선택이 전달되지 않는다", async mode => {
    const { p, member, calls, state } = await guest();
    if (mode === "만료") await p.clock.fastForward(600_000);
    else {
      await member();
      await agree(p);
      await decide(p);
      state.user = "other-user";
      state.name = "다른 회원";
      state.siteId = "other-site";
      state.sheets = [];
    }
    const offset = calls("first-time").length;
    if (mode === "만료") await member();
    else await p.reload();
    await button(p, /^처음 만들어요/).waitFor();
    expect(calls("first-time")).toHaveLength(offset);
    expect(calls("first-time-preview").filter(c => c.body.siteId === state.siteId)).toEqual([]);
    expect(await text(p)).not.toMatch(/조리대 화상|비회원으로 고른 내용/);
  });

  it.each([true, false])("F10 첫 사업장 이름 한 칸과 별도 회사 이름, 이어쓰기 %s", async carry => {
    const { p, member, state, calls } = carry ? await guest() : await setup();
    state.hasSite = false;
    await member();
    const site = field(p, "사업장(가게) 이름");
    expect(await site.inputValue()).toBe("");
    expect(await field(p, "회사 이름").count()).toBe(0);
    await site.fill("봄 식당");
    if (!carry) {
      await button(p, "본사와 사업장 이름이 달라요").click();
      await field(p, "회사 이름").fill("봄 푸드");
    }
    await button(p, carry ? "저장하고 계속" : "시작하기").click();
    if (carry) await decide(p);
    else await button(p, /^처음 만들어요/).waitFor();
    expect(calls("context").map(c => c.body)).toEqual([{ siteName: "봄 식당", companyName: carry ? "봄 식당" : "봄 푸드" }]);
    expect(calls("first-time")).toHaveLength(carry ? 1 : 0);
  });

  it("F11 이전 평가가 있으면 자동 생성 전에 평가 종류를 고른다", async () => {
    const { p, state, calls, member } = await guest();
    state.sheets.push(sheet("prior"));
    await member();
    await agree(p);
    await button(p, /^수시 평가/).waitFor();
    expect(calls("first-time")).toHaveLength(0);
    await button(p, /^수시 평가/).click();
    if (await button(p, "평가표 만들기").isVisible()) await button(p, "평가표 만들기").click();
    await decide(p);
    expect(calls("first-time").map(w => w.body.assessmentType)).toEqual(["ad_hoc"]);
  });

  it("F12 사진 일부 실패 후 열기 재시도는 이미 저장한 위험이나 생성 요청을 반복하지 않는다", async () => {
    const { p, proposal, state, calls, fail } = await setup();
    state.photos = true;
    await p.addInitScript(() => {
      Object.defineProperty(window, "FaceDetector", { configurable: true, value: class { async detect() { return [{ boundingBox: { x: 0, y: 0, width: 4, height: 4 } }]; } } });
    });
    const candidates = ["협착", "넘어짐"].map((label, i) => ({
      id: String(i), label, detail: "현장 확인",
      harness: { authority: "safeclaw-db-mcp", status: "confirmed", confirmedAt: today,
        evidence: [{ sourceId: "ref", sourceType: "safeclaw-db", title: "작업대 점검" }],
        confirmedControls: [{ text: "난간 점검", evidenceSourceIds: ["ref"] }] },
      userDecision: { status: "pending", allowed: ["accepted"], requiresHarnessConfirmation: true },
    }));
    await p.route("**/api/input-photos/hazard-analysis", r => r.fulfill({ json: { ok: true, analysis: { status: "analyzed", candidates } } }));
    await proposal();
    const png = await p.evaluate(() => document.createElement("canvas").toDataURL().split(",")[1]);
    const picker = p.getByRole("region", { name: "사진으로 위험 더하기" });
    await picker.locator('input[type="file"]').first().setInputFiles({ name: "scene.png", mimeType: "image/png", buffer: Buffer.from(png, "base64") });
    await p.getByRole("region", { name: "사진에서 찾은 위험" }).waitFor();
    fail("assessments", 422);
    fail("quality", 503);
    await button(p, "평가표 만들기").click();
    await button(p, "평가표 열기").click();
    await decide(p);
    expect(calls("first-time")).toHaveLength(1);
    expect(calls("assessments").map(w => w.status)).toEqual([422, 201]);
    expect(await text(p)).toMatch(/사진에서 찾은 위험 1개를 넣지 못했어요/);
    expect(await text(p)).toMatch(/위험 3개/);
  });

  it("F13 delta_12 §1 · 자동 저장 응답 전에 새로고침하면 직접 만들기로 같은 회차를 연다", async () => {
    const { p, state, calls, member } = await guest();
    state.holdCreation = true;
    await member();
    await agree(p);
    await expect.poll(() => state.sheets.length).toBe(1);
    const saved = state.sheets[0].cycle.id;
    state.holdCreation = false;
    await p.reload();
    const result = heading(p, "정하기").or(heading(p, "평가표가 준비됐어요"));
    const manual = button(p, "평가표 만들기");
    await result.or(manual).first().waitFor();
    expect(calls("first-time")).toHaveLength(1);
    await manual.click();
    await result.first().waitFor();
    expect(calls("first-time")).toHaveLength(2);
    expect(state.sheets).toHaveLength(1);
    expect(calls("first-time").map(w => w.body.requestId)).toEqual(
      Array(calls("first-time").length).fill(saved));
    expect(calls("first-time")[0].body.requestId).toBe(saved);
    expect(state.sheets[0].rows.map(r => r.fields.hazard)).toEqual(["조리대 화상 02"]);
  });

  /** 비회원 A가 고른 답이 남은 탭에서 사업장이 하나인 B가 로그인한다. */
  async function nextMember(width: number) {
    const f = await guest();
    await f.p.setViewportSize({ width, height: 844 });
    f.state.user = "member-b";
    f.state.name = "다른 회원";
    await f.member();
    await question(f.p).waitFor();
    /** 누르기 전에는 미리보기도 만들기도 요청하지 않는다. */
    const quiet = async () => {
      await f.p.waitForTimeout(500);
      expect(f.calls("first-time")).toEqual([]);
      expect(f.calls("first-time-preview")).toEqual([]);
      expect(f.state.sheets).toEqual([]);
    };
    return { ...f, quiet };
  }

  it.each([390, 1280])("delta 21 §116 · %s px 앞사람의 답은 누르기 전에 저장되지 않고, 「처음 화면으로」를 누르면 새로고침해도 돌아오지 않는다", async width => {
    const { p, quiet, calls } = await nextMember(width);
    await quiet();
    expect(await p.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    for (const name of ["여기에 저장", "처음 화면으로"]) {
      const box = (await button(p, name).boundingBox())!;
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width).toBeLessThanOrEqual(width);
      expect(box.y + box.height).toBeLessThanOrEqual(844);
    }
    await p.reload();
    await question(p).waitFor();
    await quiet();
    expect(await packet(p)).not.toBeNull();

    await button(p, "처음 화면으로").click();
    await button(p, /^처음 만들어요/).waitFor();
    expect(await packet(p)).toBeNull();
    const reads = calls("cycles", "GET").length;
    await p.reload();
    await button(p, /^처음 만들어요/).waitFor();
    await expect.poll(() => calls("cycles", "GET").length).toBeGreaterThan(reads);
    expect(await question(p).count()).toBe(0);
    expect(await text(p)).not.toMatch(/조리대 화상|비회원으로 고른 내용/);
    expect(await packet(p)).toBeNull();
    await quiet();
  });

  it.each([390, 1280])("delta 21 §116 · %s px 「여기에 저장」을 연달아 눌러도 한 번만 만들고, 새로고침해도 더 만들지 않는다", async width => {
    const { p, calls, state } = await nextMember(width);
    await button(p, "여기에 저장").evaluate(el => { (el as HTMLButtonElement).click(); (el as HTMLButtonElement).click(); });
    await decide(p);
    expect(calls("first-time")).toHaveLength(1);
    expect(calls("first-time")[0].body).toMatchObject({ siteId: state.siteId, answers: { presence: { "T00001:C-0": "no" } } });
    expect(await packet(p)).toBeNull();
    await p.reload();
    await button(p, /^처음 만들어요/).waitFor();
    expect(await question(p).count()).toBe(0);
    await p.waitForTimeout(500);
    expect(calls("first-time")).toHaveLength(1);
    expect(state.sheets).toHaveLength(1);
  });

  it.each(["둘 다 저장", "한쪽은 처음 화면으로"])("delta 21 §116 · 같은 답이 남은 두 탭은 저마다 묻고 평가표는 하나만 생긴다 — %s", async mode => {
    const { p, member, attach, calls, state } = await guest();
    const [tab] = await Promise.all([p.waitForEvent("popup"), p.evaluate(() => { window.open("about:blank"); })]);
    try {
      await attach(tab);
      await Promise.all([member(), member(tab)]);
      await Promise.all([question(p).waitFor(), question(tab).waitFor()]);
      await p.waitForTimeout(500);
      expect(calls("first-time")).toEqual([]);
      if (mode === "둘 다 저장") {
        await agree(p);
        await decide(p);
        await tab.reload();
        await question(tab).waitFor();
        expect(calls("first-time")).toHaveLength(1);
        await agree(tab);
        await decide(tab);
        expect(new Set(calls("first-time").map(w => w.body.requestId)).size).toBe(1);
      } else {
        await button(p, "처음 화면으로").click();
        await button(p, /^처음 만들어요/).waitFor();
        await tab.reload();
        await question(tab).waitFor();
        expect(calls("first-time")).toEqual([]);
        await agree(tab);
        await decide(tab);
        expect(calls("first-time")).toHaveLength(1);
        await p.reload();
        await button(p, /^처음 만들어요/).waitFor();
        expect(calls("first-time")).toHaveLength(1);
      }
      expect(state.sheets).toHaveLength(1);
    } finally { await tab.close(); }
  });

  it("delta 21 §116 · 앞사람이 누른 뒤 저장에 실패한 답이 남아도 다음 사람에게는 미리보기도 만들기도 없고 답도 보이지 않는다", async () => {
    const { p, member, calls, fail, state } = await guest();
    fail("first-time", 422);
    await member();
    await agree(p);
    await button(p, "다시 저장").waitFor();
    expect(calls("first-time")).toHaveLength(1);
    state.user = "member-b";
    state.name = "다른 회원";
    state.siteId = "site-b";
    const previews = calls("first-time-preview").length;
    await p.reload();
    // delta_21 117항: 다른 계정이 누른 답은 지운다.
    await button(p, /^처음 만들어요/).waitFor();
    await p.waitForTimeout(500);
    expect(calls("first-time-preview")).toHaveLength(previews);
    expect(calls("first-time")).toHaveLength(1);
    expect(await packet(p)).toBeNull();
    expect(await question(p).count()).toBe(0);
    expect(await text(p)).not.toMatch(/조리대 화상|건물등의종합관리사업|비회원으로 고른 내용/);
    expect(state.sheets).toEqual([]);
  });
});
