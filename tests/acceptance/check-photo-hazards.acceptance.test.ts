// 점검 사진에서 다른 위험 찾기 수락 시험(270101, 구현과 분리된 QA). 명세와 공개 함수만 보고 썼다.
// 바뀐 약속: 회원이 「이 사진 보내고 위험 찾기」를 눌렀을 때만, 얼굴을 흐린 그 사진 한 장을 기존 분석 주소로 보낸다. 점검 답은 보내지 않는다.
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import ExcelJS from "exceljs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";

import { CheckPhotoHazards } from "@/components/CheckPhotoHazards";
import { CheckPhotoHazardSearch } from "@/components/CheckPhotoHazardSearch";
import { useRiskPhotoAnalysis } from "@/components/RiskPhotoHazardPanel";
import type { ShownPhoto } from "@/components/useCheckPhotos";
import { FACTORY_CHECK_AREAS } from "@/lib/factory-check/content";
import { buildLedgerDraftWorkbook, ledgerDraftRows, type LedgerDraftRow } from "@/lib/factory-check/ledger-draft";
import { addPhotoHazard, parsePhotoHazards, photoHazardRows, photoHazardsKey, type PhotoHazard } from "@/lib/factory-check/photo-hazards";
import type { FactoryCheckState } from "@/lib/factory-check/result";
import type { PreparedPhoto } from "@/lib/photo-client-resize";
import { faceTiles, mergeFaces } from "@/lib/photo-face-tiles";
import type { BlurRect } from "@/lib/video-face-blur";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));
const FORBIDDEN = /감독\s*통과|면제|적법|이행됨|확률|적중률/u;
const ANALYSIS_URL = "/api/input-photos/hazard-analysis";

const areas = FACTORY_CHECK_AREAS;
const allItems = areas.flatMap((area) => area.items);
const questionOf = (id: string): string => {
  const found = allItems.find((item) => item.id === id);
  expect(found, `${id} 문항`).toBeDefined();
  return found?.question ?? "";
};

// 크레인·지게차. 고쳐야 해요·괜찮아요·모르겠어요·해당 없음이 섞인 답
const state: FactoryCheckState = {
  areas: ["crane", "forklift"],
  answers: { C1: "no", C2: "yes", C3: "unsure", C4: "no", F1: "no", F2: "yes", F3: "skip" },
  answeredOn: "2027-01-04",
};

/** 사진에서 AI 가 찾았다고 가정한 후보 셋. 사람은 둘만 고른다 */
const FOUND: readonly PhotoHazard[] = [
  { hazard: "바닥 기름 · 통로에 기름이 번져 미끄러질 수 있습니다", measure: "흡착포로 닦고 누유 원인 확인" },
  { hazard: "적재물 붕괴 · 팔레트가 3단 이상 기울게 쌓여 있습니다", measure: "" },
  { hazard: "전선 노출 · 작업대 아래 피복이 벗겨진 전선이 보입니다", measure: "절연 테이프 말고 교체" },
];
const PICKED_INDEX = [0, 1] as const;

const stripTags = (html: string) =>
  html.replace(/<[^>]*>/gu, " ").replace(/&quot;/gu, '"').replace(/&#x27;/gu, "'").replace(/&lt;/gu, "<").replace(/&gt;/gu, ">").replace(/&amp;/gu, "&").replace(/\s+/gu, " ").trim();
const attrsOf = (tag: string) => {
  const map = new Map<string, string>();
  for (const match of tag.matchAll(/([\w:.-]+)(?:="([^"]*)")?/gu)) map.set(match[1], match[2] ?? "");
  return map;
};
type Button = { attrs: Map<string, string>; text: string; index: number };
function buttonsIn(html: string): Button[] {
  return [...html.matchAll(/<button\b[^>]*>([\s\S]*?)<\/button>/gu)].map((match) => ({
    attrs: attrsOf(match[0].slice(0, match[0].indexOf(">") + 1)),
    text: stripTags(match[1]),
    index: match.index,
  }));
}
const nameOf = (button: Button) => `${button.attrs.get("aria-label") ?? ""} ${button.text}`;

async function jpegBytes(seed: number): Promise<Uint8Array> {
  const sharp = (await import("sharp")).default;
  const buffer = await sharp({ create: { width: 64, height: 48, channels: 3, background: { r: seed % 256, g: (seed * 7) % 256, b: (seed * 13) % 256 } } }).jpeg().toBuffer();
  return Uint8Array.from(buffer);
}
async function shownPhoto(seed: number): Promise<ShownPhoto> {
  const bytes = await jpegBytes(seed);
  return { bytes: Uint8Array.from(bytes).buffer, width: 64, height: 48, url: `blob:qa/${seed}` };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

// ── 위험성평가표 초안 읽기 ─────────────────────────────────

type SheetRow = { values: Record<string, string>; fills: Record<string, string> };

/** 칸 칠이 눈에 띄는 단색인지(흰색·없음 제외) */
function fillOf(cell: ExcelJS.Cell): string {
  const fill = cell.fill;
  if (!fill || fill.type !== "pattern" || fill.pattern !== "solid") return "";
  const argb = fill.fgColor?.argb ?? "";
  return /^(?:FF)?FFFFFF$/iu.test(argb) ? "" : argb;
}

async function draftSheet(rows: readonly LedgerDraftRow[]): Promise<{ head: string[]; data: SheetRow[]; allText: string }> {
  const built = await buildLedgerDraftWorkbook(rows);
  const buffer = await built.xlsx.writeBuffer();
  const book = new ExcelJS.Workbook();
  await book.xlsx.load(buffer);
  const sheet = book.worksheets[0];
  expect(sheet, "초안 시트").toBeDefined();
  if (!sheet) return { head: [], data: [], allText: "" };
  let headRow = 0;
  for (let row = 1; row <= 20 && headRow === 0; row += 1) {
    const texts: string[] = [];
    sheet.getRow(row).eachCell({ includeEmpty: true }, (cell) => texts.push(cell.text));
    if (texts.includes("유해·위험요인")) headRow = row;
  }
  expect(headRow, "머리글 행").toBeGreaterThan(0);
  const head: string[] = [];
  sheet.getRow(headRow).eachCell({ includeEmpty: true }, (cell, col) => { head[col] = cell.text; });
  const data: SheetRow[] = [];
  const hazardCol = head.indexOf("유해·위험요인");
  const numberCol = head.indexOf("번호");
  expect(numberCol, "번호 칸").toBeGreaterThan(0);
  for (let row = headRow + 1; row <= sheet.rowCount; row += 1) {
    const line = sheet.getRow(row);
    // 위험이 적힌 줄만(빈 줄·아래 안내 한 줄처럼 여러 칸을 합친 줄은 뺀다)
    if (!line.getCell(hazardCol).text || line.getCell(hazardCol).isMerged || !/^\d+$/u.test(line.getCell(numberCol).text)) continue;
    const values: Record<string, string> = {};
    const fills: Record<string, string> = {};
    head.forEach((label, col) => {
      if (!label) return;
      values[label] = line.getCell(col).text;
      fills[label] = fillOf(line.getCell(col));
    });
    data.push({ values, fills });
  }
  const texts: string[] = [];
  sheet.eachRow({ includeEmpty: false }, (line) => line.eachCell((cell) => texts.push(cell.text)));
  return { head, data, allText: texts.join("\n") };
}

// ── 1. 사람이 고른 위험만 초안에 ─────────────────────────────

describe("1. 사람이 고른 위험만 초안에 한 줄씩 들어가고, 사업장이 정할 칸은 비워 칠해 둔다", () => {
  const picked = PICKED_INDEX.reduce<PhotoHazard[]>((list, index) => addPhotoHazard(list, FOUND[index]), []);
  const answerRows = ledgerDraftRows(state, areas);
  const photoRows = photoHazardRows(picked);

  it("고른 위험 수만큼 줄이 생기고, 고르지 않은 후보는 없다", async () => {
    expect(photoRows).toHaveLength(PICKED_INDEX.length);
    expect(answerRows.length, "답에서 온 줄").toBeGreaterThan(0);
    const { data } = await draftSheet([...answerRows, ...photoRows]);
    expect(data).toHaveLength(answerRows.length + PICKED_INDEX.length);
    for (const index of PICKED_INDEX) {
      expect(data.filter((row) => row.values["유해·위험요인"] === FOUND[index].hazard), FOUND[index].hazard).toHaveLength(1);
    }
    const unpicked = FOUND.filter((_, index) => !PICKED_INDEX.some((chosen) => chosen === index));
    for (const entry of unpicked) expect(data.some((row) => row.values["유해·위험요인"] === entry.hazard), entry.hazard).toBe(false);
  });

  it("사진에서 온 줄은 작업·현재 안전조치·위험성·허용 가능 여부가 비어 있고 눈에 띄게 칠해진다", async () => {
    const { head, data } = await draftSheet([...answerRows, ...photoRows]);
    for (const label of ["작업", "현재 안전조치", "위험성", "허용 가능 여부", "비고", "유해·위험요인"]) expect(head, label).toContain(label);
    const mine = data.slice(answerRows.length);
    expect(mine).toHaveLength(PICKED_INDEX.length);
    for (const row of mine) {
      const who = row.values["유해·위험요인"];
      for (const label of ["작업", "현재 안전조치", "위험성", "허용 가능 여부"]) {
        expect(row.values[label], `${who} — ${label} 비어 있음`).toBe("");
        expect(row.fills[label], `${who} — ${label} 칠함`).not.toBe("");
      }
      // 채워진 위험 칸은 칠하지 않는다 — 칠은 「채울 칸」 표시다
      expect(row.fills["유해·위험요인"], `${who} — 위험 칸은 칠하지 않음`).toBe("");
    }
  });

  it("사진에서 고른 위험마다 개선대책이 그대로 옮겨지고 초안에 옛 칸 이름이 없다", async () => {
    const { head, data, allText } = await draftSheet([...answerRows, ...photoRows]);
    expect(head.filter(label => label === "개선대책")).toHaveLength(1);
    expect(head.filter(label => label === "허용 가능 여부")).toHaveLength(1);
    expect(allText).not.toMatch(/감소\s*대책|허용\s*여부/u);
    for (const index of PICKED_INDEX) {
      const { hazard, measure } = FOUND[index];
      const row = data.find(entry => entry.values["유해·위험요인"] === hazard);
      expect(row?.values["개선대책"], hazard).toBe(measure);
    }
  });

  it("사진에서 온 줄의 비고에 사진에서 찾았다는 말과 현장 확인이 있다", async () => {
    const { data } = await draftSheet([...answerRows, ...photoRows]);
    for (const row of data.slice(answerRows.length)) {
      const note = row.values["비고"] ?? "";
      expect(note, row.values["유해·위험요인"]).toMatch(/사진/u);
      expect(note, row.values["유해·위험요인"]).toMatch(/현장[^\n]*확인/u);
    }
  });

  it("사진 위험을 더해도 답에서 온 줄은 글자·칠·순서가 그대로다", async () => {
    const alone = await draftSheet(answerRows);
    const joined = await draftSheet([...answerRows, ...photoRows]);
    expect(alone.data).toHaveLength(answerRows.length);
    expect(joined.data.slice(0, answerRows.length)).toEqual(alone.data);
    // 답 줄의 작업 칸은 답에서 채워 둔다
    for (const row of alone.data) expect(row.values["작업"], row.values["유해·위험요인"]).not.toBe("");
    // 사진 위험을 더해도 답에서 만든 줄 목록 자체는 바뀌지 않는다
    expect(ledgerDraftRows(state, areas)).toEqual(answerRows);
  });
});

// ── 2. 같은 위험 한 번, 망가진 저장 값, 금지어 ─────────────────────

describe("2. 같은 위험은 한 번만, 망가진 저장 값에도 죽지 않고, 금지어를 화면 글에 쓰지 않는다", () => {
  it("같은 위험을 두 번(앞뒤 빈칸만 다르게) 넣어도 한 줄이다", () => {
    const once = addPhotoHazard([], FOUND[0]);
    const twice = addPhotoHazard(once, FOUND[0]);
    const padded = addPhotoHazard(twice, { hazard: `  ${FOUND[0].hazard}  `, measure: "다른 대책" });
    expect(twice).toHaveLength(1);
    expect(padded).toHaveLength(1);
    expect(photoHazardRows(padded)).toHaveLength(1);
    // 넣은 목록을 고치지 않는다(새 목록을 준다)
    expect(once).toHaveLength(1);
  });

  it("저장했다 다시 읽어도 같고, 저장 값 안의 중복도 한 번만 읽는다", () => {
    const list = FOUND.reduce<PhotoHazard[]>((kept, entry) => addPhotoHazard(kept, entry), []);
    expect(parsePhotoHazards(JSON.stringify(list))).toEqual(list);
    expect(parsePhotoHazards(JSON.stringify([...list, ...list]))).toEqual(list);
    expect(photoHazardsKey("factory-check")).not.toBe("factory-check");
    expect(photoHazardsKey("a")).not.toBe(photoHazardsKey("b"));
  });

  it.each([
    ["null", null],
    ["빈 글", ""],
    ["끊긴 JSON", "[{\"hazard\":"],
    ["숫자", "42"],
    ["null JSON", "null"],
    ["객체", "{\"hazard\":\"a\"}"],
    ["글자", "\"끼임\""],
    ["엉뚱한 원소", "[null, 1, \"x\", true, [], {\"hazard\": 5}, {\"measure\": \"m\"}, {\"hazard\": \"\"}, {\"hazard\": \"   \"}, {\"hazard\": {\"a\": 1}}]"],
    ["섞인 것", "[{\"hazard\":\"추락\",\"measure\":7}, {\"hazard\":\"추락\"}, null, {\"hazard\":\"끼임\",\"measure\":\"덮개\"}]"],
    ["아주 긴 글", JSON.stringify([{ hazard: "가".repeat(200_000), measure: "나".repeat(200_000) }])],
    ["깊게 겹친 배열", `${"[".repeat(5000)}${"]".repeat(5000)}`],
  ] as const)("망가진 저장 값(%s)을 읽어도 던지지 않고 읽을 수 있는 것만 남긴다", (_name, raw) => {
    let parsed: PhotoHazard[] = [];
    expect(() => { parsed = parsePhotoHazards(raw); }).not.toThrow();
    expect(Array.isArray(parsed)).toBe(true);
    for (const entry of parsed) {
      expect(typeof entry.hazard).toBe("string");
      expect(typeof entry.measure).toBe("string");
      expect(entry.hazard.trim().length, "빈 위험은 남기지 않는다").toBeGreaterThan(0);
    }
    expect(new Set(parsed.map((entry) => entry.hazard)).size, "중복 없음").toBe(parsed.length);
    expect(() => photoHazardRows(parsed)).not.toThrow();
  });

  it("섞인 저장 값에서 읽을 수 있는 위험은 살린다", () => {
    const parsed = parsePhotoHazards("[{\"hazard\":\"추락\",\"measure\":7}, {\"hazard\":\"추락\"}, null, {\"hazard\":\"끼임\",\"measure\":\"덮개\"}]");
    expect(parsed.map((entry) => entry.hazard)).toEqual(["추락", "끼임"]);
    expect(parsed[1]?.measure).toBe("덮개");
  });

  it("화면 글(처음 단추·보내는 화면·초안의 사진 줄과 안내)과 새 파일의 글에 금지어가 없다", async () => {
    const photo = await shownPhoto(3);
    const props = { photo, question: questionOf("C1"), picked: [], onPick: () => undefined, onDrop: () => undefined };
    const screens = [
      renderToStaticMarkup(createElement(CheckPhotoHazards, props)),
      renderToStaticMarkup(createElement(CheckPhotoHazardSearch, props)),
    ].map(stripTags);
    const draft = await draftSheet(photoHazardRows(FOUND.reduce<PhotoHazard[]>((kept, entry) => addPhotoHazard(kept, entry), [])));
    const sources = ["components/CheckPhotoHazards.tsx", "components/CheckPhotoHazardSearch.tsx", "lib/factory-check/photo-hazards.ts"]
      .map((file) => [file, readFileSync(path.join(ROOT, file), "utf8")] as const);
    const hits = [
      ...screens.filter((text) => FORBIDDEN.test(text)).map((text) => `화면: ${text.match(FORBIDDEN)?.[0]}`),
      ...(FORBIDDEN.test(draft.allText) ? [`초안: ${draft.allText.match(FORBIDDEN)?.[0]}`] : []),
      ...sources.filter(([, source]) => FORBIDDEN.test(source)).map(([file, source]) => `${file}: ${source.match(FORBIDDEN)?.[0]}`),
    ];
    expect(hits).toEqual([]);
  });
});

// ── 3. 처음 화면과 보내는 단추 ─────────────────────────────

describe("3. 처음에는 안내를 여는 단추만, 사진이 나가는 단추에는 「보내고」, 보내기 전에 해외 AI 사업자 안내", () => {
  it("처음 화면에는 단추 하나뿐이고 사진이 나간다는 말(보내고)이 없으며 보내는 화면을 미리 그리지 않는다", async () => {
    const photo = await shownPhoto(5);
    const html = renderToStaticMarkup(createElement(CheckPhotoHazards, { photo, question: questionOf("C1"), picked: [], onPick: () => undefined, onDrop: () => undefined }));
    const buttons = buttonsIn(html);
    expect(buttons).toHaveLength(1);
    expect(buttons[0]?.attrs.get("type")).toBe("button");
    expect(nameOf(buttons[0] ?? { attrs: new Map(), text: "", index: 0 })).not.toMatch(/보내/u);
    expect(buttons[0]?.attrs.get("aria-label") ?? "", "어느 문항의 사진인지").toContain(questionOf("C1"));
    expect(html).not.toMatch(/<(?:input|img|form)\b/u);
    expect(stripTags(html)).not.toMatch(/해외|보내고/u);
  });

  it("보내는 화면: 사진이 나가는 단추 이름에 「보내고」가 있고, 그보다 앞에 해외 AI 사업자에게 보낸다는 안내가 있다", async () => {
    const photo = await shownPhoto(7);
    const html = renderToStaticMarkup(createElement(CheckPhotoHazardSearch, { photo, question: questionOf("C2"), picked: [], onPick: () => undefined, onDrop: () => undefined }));
    const send = buttonsIn(html).filter((button) => /보내고/u.test(nameOf(button)));
    expect(send, "보내는 단추").toHaveLength(1);
    const button = send[0];
    if (!button) return;
    expect(button.attrs.get("type")).toBe("button");
    expect(button.text, "보이는 글에도 「보내고」").toMatch(/보내고/u);
    const before = stripTags(html.slice(0, button.index));
    expect(before, "보내기 전 안내").toMatch(/해외\s*AI\s*사업자/u);
    // 얼굴을 흐린 사진이 준비되기 전에는 누를 수 없다
    expect(button.attrs.has("disabled"), "준비 전 비활성").toBe(true);
  });

  it("보내는 화면을 그리기만 해서는 아무것도 보내지 않는다", async () => {
    const fetchSpy = vi.fn();
    const beacon = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);
    vi.stubGlobal("navigator", { sendBeacon: beacon, userAgent: "qa" });
    const photo = await shownPhoto(9);
    renderToStaticMarkup(createElement(CheckPhotoHazardSearch, { photo, question: questionOf("C1"), picked: [], onPick: () => undefined, onDrop: () => undefined }));
    renderToStaticMarkup(createElement(CheckPhotoHazards, { photo, question: questionOf("C1"), picked: [], onPick: () => undefined, onDrop: () => undefined }));
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(beacon).not.toHaveBeenCalled();
  });

  it("(보강) 보내는 화면이 쓰는 분석 고리는 준비한 사진 한 장만 분석 주소로 한 번 보내고, 점검 문항·답 글은 싣지 않는다", async () => {
    const calls: { url: string; body: unknown }[] = [];
    vi.stubGlobal("fetch", vi.fn(async (input: unknown, init?: { body?: unknown }) => {
      calls.push({ url: String(input), body: init?.body });
      return new Response("{}", { status: 200, headers: { "content-type": "application/json" } });
    }));
    const bytes = await jpegBytes(11);
    const prepared: PreparedPhoto = { name: "photo.jpg", file: new File([Uint8Array.from(bytes)], "photo.jpg", { type: "image/jpeg" }), faceCount: 1, faceStatus: "blurred" };
    let hook: ReturnType<typeof useRiskPhotoAnalysis> | undefined;
    function Harness() {
      hook = useRiskPhotoAnalysis(undefined, () => undefined);
      return null;
    }
    renderToStaticMarkup(createElement(Harness));
    expect(hook, "분석 고리").toBeDefined();
    if (!hook) return;
    await hook.sendPrepared([prepared], async () => "synthetic-token");
    expect(calls.map((call) => call.url)).toEqual([ANALYSIS_URL]);
    const body = calls[0]?.body;
    expect(body).toBeInstanceOf(FormData);
    if (!(body instanceof FormData)) return;
    const files: File[] = [];
    const texts: string[] = [];
    for (const [, value] of body.entries()) {
      if (typeof value === "string") texts.push(value);
      else files.push(value);
    }
    expect(files, "사진은 한 장").toHaveLength(1);
    const sent = new Uint8Array(await (files[0] ?? new File([], "x")).arrayBuffer());
    expect(sent.length === bytes.length && sent.every((value, index) => value === bytes[index]), "준비한(흐린) 사진 그대로").toBe(true);
    const questions = allItems.map((item) => item.question);
    for (const text of texts) for (const question of questions) expect(text, "점검 문항·답을 싣지 않는다").not.toContain(question);
  });
});

// ── 4. 작은 얼굴 조각과 얼굴 합치기 ──────────────────────────

const SHAPES: readonly (readonly [number, number])[] = [
  [1600, 1200], [1200, 1600], [1600, 900], [900, 1600], [1600, 1600], [1600, 1067], [1067, 1600], [1600, 400], [400, 1600], [1600, 130], [130, 1600],
];
const FACES: readonly (readonly [number, number])[] = [[130, 130], [130, 90], [90, 130], [64, 64], [20, 20]];

/** 격자 자리와 조각 경계 바로 앞뒤 자리 */
function positions(length: number, face: number, edges: readonly number[]): number[] {
  const last = length - face;
  const set = new Set<number>([0, last]);
  for (let at = 0; at <= last; at += 7) set.add(at);
  for (const edge of edges) for (const at of [edge - face - 1, edge - face, edge - face + 1, edge - 1, edge, edge + 1, edge + 0.5 - face]) if (at >= 0 && at <= last) set.add(at);
  return [...set];
}

describe("4. 작은 얼굴도 어느 자리에 있든 온전히 담는 400px 이하 조각이 있고, 조각은 사진을 벗어나지 않는다", () => {
  it.each(SHAPES.map(([width, height]) => [`${width}x${height}`, width, height] as const))("%s 사진", (_name, width, height) => {
    const tiles = faceTiles(width, height);
    expect(tiles.length, "조각이 있다").toBeGreaterThan(0);
    for (const tile of tiles) {
      const label = `조각 x${tile.x} y${tile.y} ${tile.width}x${tile.height}`;
      expect([tile.x, tile.y, tile.width, tile.height].every(Number.isFinite), label).toBe(true);
      expect(tile.width > 0 && tile.height > 0, `${label} 빈 조각`).toBe(true);
      expect(tile.x >= 0 && tile.y >= 0 && tile.x + tile.width <= width && tile.y + tile.height <= height, `${label} 사진 밖`).toBe(true);
    }
    const small = tiles.filter((tile) => tile.width <= 400 && tile.height <= 400);
    expect(small.length, "400px 이하 조각").toBeGreaterThan(0);
    const xEdges = [...new Set(small.flatMap((tile) => [tile.x, tile.x + tile.width]))];
    const yEdges = [...new Set(small.flatMap((tile) => [tile.y, tile.y + tile.height]))];
    const missed: string[] = [];
    for (const [faceW, faceH] of FACES) {
      const fw = Math.min(faceW, width);
      const fh = Math.min(faceH, height);
      for (const x of positions(width, fw, xEdges)) {
        for (const y of positions(height, fh, yEdges)) {
          const whole = small.some((tile) => tile.x <= x && tile.y <= y && x + fw <= tile.x + tile.width && y + fh <= tile.y + tile.height);
          if (!whole && missed.length < 5) missed.push(`${fw}x${fh} @ ${x},${y}`);
        }
      }
    }
    expect(missed, "온전히 담는 400px 이하 조각이 없는 얼굴").toEqual([]);
  });
});

describe("4. 겹쳐 찾은 같은 얼굴은 하나로, 떨어진 두 얼굴은 둘로 센다", () => {
  const face = (x: number, y: number, width: number, height = width): BlurRect => ({ x, y, width, height });
  const shuffle = (list: readonly BlurRect[]) => [...list].reverse().map((_, index, all) => all[(index * 3) % all.length]).filter((rect): rect is BlurRect => rect !== undefined);

  it("여러 조각에서 조금씩 다르게 찾은 같은 얼굴은 하나다", () => {
    const same = [face(500, 300, 60), face(503, 298, 58, 62), face(497, 302, 64, 60), face(501, 301, 55)];
    expect(mergeFaces(same)).toHaveLength(1);
    expect(mergeFaces([...same].reverse())).toHaveLength(1);
  });

  it("떨어진 두 얼굴은 각각 여러 번 찾아도 둘이다", () => {
    const list = [face(100, 100, 40), face(102, 99, 42), face(900, 700, 40), face(898, 701, 41), face(101, 101, 39)];
    expect(mergeFaces(list)).toHaveLength(2);
    expect(mergeFaces(shuffle(list))).toHaveLength(2);
  });

  it("맞닿기만 한 두 얼굴도 둘이다", () => {
    expect(mergeFaces([face(100, 100, 50), face(150, 100, 50)])).toHaveLength(2);
    expect(mergeFaces([face(100, 100, 50), face(100, 150, 50)])).toHaveLength(2);
  });

  it("빈 목록은 빈 목록이고, 받은 목록을 고치지 않는다", () => {
    const list = [face(10, 10, 30), face(12, 11, 29), face(300, 300, 30)];
    expect(mergeFaces(list)).toHaveLength(2);
    expect(mergeFaces([])).toEqual([]);
    // 받은 목록을 고치지 않는다
    expect(list).toHaveLength(3);
  });
});
