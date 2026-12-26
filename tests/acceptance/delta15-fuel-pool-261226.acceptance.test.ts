import type { Page } from "playwright";
import { describe, expect, it } from "vitest";
import reviewed from "@/lib/risk-v0/first-time/type-review.json";
import hazards from "@/lib/risk-v0/first-time/type-hazards.json";
import { browserTests, button, columns, confirm, download, expand, field, nav, pick, proposal, start, title, type Preview } from "./helpers/delta11";
import { codesOf, ledger, nameOf } from "./helpers/delta18-marks";

// 261226 — 주유소(91001/fuel)와 수영장(90716/pool). 문장은 내용 검수로 바뀔 수 있어 모두 자료 파일에서 읽는다.
type Hazard = { hazard: string; measure: string; level: string };
type Source = { industry: string; id: string; label: string; jobs: { name: string; hazards: Hazard[] }[] };
const kinds = [["주유소", "91001", "fuel"], ["수영장", "90716", "pool"]] as const;
const off = "사무 업무", LEVELS = ["상", "중", "하"];
const browser = browserTests();
const lines = (text: string) => text.split(/\n+/u).map(line => line.trim()).filter(Boolean);
const flat = (text: string) => text.normalize("NFC").replace(/[\s.,·]/gu, "");
const twice = (texts: string[]) => texts.filter((text, index) => texts.map(flat).indexOf(flat(text)) !== index);

describe.each(kinds)("%s", (label, business, typeId) => {
  const source = (hazards as Source[]).find(item => item.industry === business && item.id === typeId)!;
  const menu = reviewed.find(item => item.industry === business && item.typeId === typeId)!.menu;
  /** 처음 켜진 일의 위험. 자료 파일이 정한 일·문장·대책·수준이다. */
  const expected = (all = false) => source.jobs.filter(job => all || job.name !== off)
    .flatMap(job => job.hazards.map(row => ({ job: job.name, hazard: row.hazard, measure: row.measure, level: row.level })));
  const sorted = <T>(rows: T[]) => rows.map(row => JSON.stringify(row)).sort();
  const wide = async (p: Page, where: string) => {
    const [page, body, screen] = await p.evaluate(() => [document.documentElement.scrollWidth, document.body.scrollWidth, innerWidth]);
    expect.soft(Math.max(page, body), where + " 가로 넘침").toBeLessThanOrEqual(screen);
    // 가로로 미는 표 안의 칸은 빼고, 화면 오른쪽을 넘는 단추와 글자 칸을 찾는다.
    expect.soft(await p.locator("button:visible, input:visible, select:visible, textarea:visible, h2:visible, h3:visible, article p:visible").evaluateAll(items => items
      .filter(item => { const box = item.getBoundingClientRect(); return box.right > innerWidth + 0.5 || box.left < -0.5; })
      .map(item => item.textContent!.trim().slice(0, 20))), where + " 밖으로 나간 칸").toEqual([]);
  };

  it("자료의 모든 줄에 대책과 수준이 있고 문구 규칙을 지킨다", () => {
    const rows = expected(true);
    expect(rows.length).toBeGreaterThan(0);
    expect(source.jobs.map(job => job.name).sort()).toEqual(menu.map(job => job.label).sort());
    expect(source.jobs.filter(job => !job.hazards.length).map(job => job.name)).toEqual([]);
    expect(rows.filter(row => !row.hazard.trim() || !row.measure.trim() || !LEVELS.includes(row.level))).toEqual([]);
    expect(rows.filter(row => /https?:|www\.|\.(?:kr|com|net|org)\b/iu.test(row.hazard + row.measure)), "웹 주소").toEqual([]);
    expect(rows.filter(row => /현장에서\s*확인해\s*적어\s*주세요/u.test(row.hazard + row.measure)), "빈칸을 떠넘기는 안내말").toEqual([]);
    expect(twice(rows.map(row => row.hazard)), "같은 위험 문장").toEqual([]);
    expect(rows.filter(row => twice(lines(row.measure)).length), "한 대책 안의 같은 줄").toEqual([]);
  });

  it("고르기 메뉴는 「사무 업무」만 꺼져 있고, 회원·비회원 응답이 같다", async () => {
    const f = ledger();
    const jobs = (await f.menu({ business, typeId }))!;
    const guest = await f.guest("jobs", { business, typeId });
    expect(guest.status).toBe(200);
    expect(guest.body.jobs).toEqual(jobs);
    expect(jobs.map(nameOf).sort()).toEqual(source.jobs.map(job => job.name).sort());
    expect(jobs.filter(job => !job.initial).map(nameOf)).toEqual([off]);
    const rows = await f.preview({ business, typeId }, jobs.filter(job => job.initial));
    expect(sorted(rows.map(row => ({ job: row.job, hazard: row.hazard })))).toEqual(sorted(expected().map(({ job, hazard }) => ({ job, hazard }))));
  });

  it("일을 모두 켜서 만들어도 자료의 줄이 한 번씩, 대책과 수준까지 그대로 담긴다", async () => {
    const f = ledger();
    const jobs = (await f.menu({ business, typeId }))!;
    const id = await f.make({ business, typeId, jobs: jobs.flatMap(codesOf), presence: {} });
    expect(sorted((await f.rows(id)).map(row => ({ job: row.fields.process, hazard: row.fields.hazard, measure: row.fields.controlMeasure, level: String(row.scale.riskLevel) }))))
      .toEqual(sorted(expected(true)));
  });

  it("회원은 휴대폰 폭 360에서 평가표를 만들어 확정하고 엑셀까지 받는다", async () => {
    const f = await browser(), p = f.p;
    await p.setViewportSize({ width: 360, height: 780 });
    await start(p);
    await button(p, /^처음 만들어요/u).click();
    await p.getByRole("searchbox", { name: "업종 검색" }).fill(label);
    await button(p, new RegExp("^" + label + "(?:\\s|$)", "u")).first().waitFor();
    await wide(p, "검색 결과");
    await pick(p, label);
    expect(Number(/\d+/u.exec(await proposal(p).innerText())![0])).toBe(expected().length);
    const open = button(p, "모두 펼치기");
    if (await open.count()) await open.click();
    await wide(p, "제안");
    await button(p, "일 더하거나 빼기").click();
    const boxes = p.getByRole("group", { name: "하는 일", exact: true }).getByRole("checkbox");
    await boxes.first().waitFor();
    const shown = await boxes.evaluateAll(items => items.map(item => [item.closest("label")!.querySelector("span")!.firstChild!.textContent!, (item as HTMLInputElement).checked] as const));
    expect(shown.map(([name]) => name).sort()).toEqual(source.jobs.map(job => job.name).sort());
    expect(shown.filter(([, on]) => !on).map(([name]) => name)).toEqual([off]);
    await wide(p, "일 고르기");
    await button(p, "다음").click();
    await proposal(p).waitFor();
    await button(p, "평가표 만들기").click();
    await expect.poll(() => f.calls("first-time").at(-1)?.status).toBe(201);
    await title(p, "정하기").waitFor();
    const id = String(f.calls("first-time").at(-1)!.reply.cycleId);
    const rows = await f.rows(id);
    expect(sorted(rows.map(row => ({ job: row.fields.process, hazard: row.fields.hazard, measure: row.fields.controlMeasure, level: String(row.scale.riskLevel) })))).toEqual(sorted(expected()));
    await (await expand(p, rows[0].fields.hazard, rows[0].fields.process)).click();
    await field(p, "맡을 사람").waitFor();
    await wide(p, "정하기");
    await nav(p).getByRole("button", { name: "받기", exact: true }).click();
    await title(p, "평가표가 준비됐어요").waitFor();
    await field(p, "함께 본 직원 수").fill("3");
    await wide(p, "받기");
    const next = button(p, "이대로 확정하고 받기");
    const waiting = p.waitForEvent("download", { timeout: 15_000 });
    await button(p, confirm).click();
    // 채울 것이 없는 표라 이유를 묻지 않고 바로 확정돼야 한다.
    await waiting;
    expect(await next.count()).toBe(0);
    expect(f.db.tables.cycles.find(cycle => cycle.id === id)?.status).toBe("confirmed");
    const table = columns(await download(p, "엑셀 받기")).rows;
    expect(table.map(row => row["위험한 상황과 결과"]).sort()).toEqual(expected().map(row => row.hazard).sort());
    const level = Object.keys(table[0]).filter(name => /^(위험성|등급)/u.test(name));
    expect(level.length).toBeGreaterThan(0);
    for (const row of expected()) {
      const found = table.find(item => item["위험한 상황과 결과"] === row.hazard)!;
      expect.soft(level.map(name => found[name]), row.hazard).toContain(row.level);
      const text = flat(Object.values(found).join("\n"));
      expect.soft(lines(row.measure).filter(line => !text.includes(flat(line))), row.hazard + " 엑셀에 없는 대책").toEqual([]);
    }
  }, 90_000);

  it("비회원은 휴대폰 폭 360에서 평가표 초안까지 가고 모든 줄에 대책이 있다", async () => {
    const f = await browser(), p = f.p;
    await p.setViewportSize({ width: 360, height: 780 });
    await start(p, true);
    await pick(p, label);
    const offered = f.calls("preview").at(-1)!.reply.rows as Preview[];
    expect(offered.map(row => row.hazard).sort()).toEqual(expected().map(row => row.hazard).sort());
    await button(p, "평가표 초안 보기").click();
    const table = p.getByRole("table", { name: "평가표 초안" });
    await table.waitFor();
    await wide(p, "초안");
    const cells = await table.locator("tbody tr").evaluateAll(items => items.map(item => [...item.children].map(cell => cell.textContent!.trim())));
    expect(cells).toHaveLength(expected().length);
    for (const row of expected()) {
      const found = cells.find(item => item.some(cell => flat(cell).includes(flat(row.hazard))));
      expect.soft(found, row.hazard).toBeDefined();
      const text = flat((found ?? []).join("\n"));
      expect.soft(lines(row.measure).filter(line => !text.includes(flat(line))), row.hazard + " 초안에 없는 대책").toEqual([]);
    }
    expect(f.db.tables.cycles).toEqual([]);
  }, 60_000);
});
