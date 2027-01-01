// 점검 결과 「고쳐야 해요」 문항의 고치기 전·고친 뒤 사진 수락 시험(270101, 구현과 분리된 QA). 명세만 보고 썼다.
// 엑셀 칸의 폭·높이는 구현의 어림이 아니라 OOXML 규칙(ECMA-376 18.3.1.13 col 의 width → 픽셀)과 pt → px(4/3)로 잰다.
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import ExcelJS from "exceljs";
import JSZip from "jszip";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import sharp from "sharp";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import { CheckPhotos } from "@/components/CheckPhotos";
import { CheckRecordPrint } from "@/components/CheckRecordPrint";
import type { ShownPhoto } from "@/components/useCheckPhotos";
import { FACTORY_CHECK_AREAS } from "@/lib/factory-check/content";
import { photoKey, type PhotoMap } from "@/lib/factory-check/photos";
import { buildRecord, type CheckRecord, type RecordPlan, type RecordText } from "@/lib/factory-check/record";
import { buildRecordWorkbook } from "@/lib/factory-check/record-xlsx";
import type { FactoryCheckState } from "@/lib/factory-check/result";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));
const PLAN_SHEET = "개선 계획";
const CHECK_SHEET = "점검 기록";
const EMU = 9525;
/** 엑셀 기본 글꼴(Calibri 11)의 숫자 폭. styles.xml 에서 확인한다 */
const MDW = 7;
const TOLERANCE = 0.5;

type Side = "before" | "after";
type Photo = { bytes: ArrayBuffer; width: number; height: number };
type Shape = { name: string; width: number; height: number };
type Slot = { itemId: string; side: Side; shape: Shape; key: string; photo: Photo; bytes: Uint8Array };
type Rect = { left: number; top: number; right: number; bottom: number };
type Cell = { col: number; colOff: number; row: number; rowOff: number };
type Anchor = { kind: string; from: Cell; to?: Cell; ext?: { cx: number; cy: number }; media: Uint8Array };

const SIDE_WORD: Record<Side, string> = { before: "고치기 전", after: "고친 뒤" };
const PHOTO_HEADING: Record<Side, string> = { before: "개선 전 사진", after: "개선 후 사진" };
const INFO_LABELS = ["점검자", "점검일"];
const PLAN_LABELS = ["즉시 조치사항", "개선대책", "증빙자료", "개선 예정일", PHOTO_HEADING.before, PHOTO_HEADING.after, "개선 완료일"];
const OLD_LABELS = [
  "점검한 사람", "마지막으로 답한 날", "오늘 할 일", "개선 대책", "남길 기록", "끝낼 날", "끝낸 날",
  "고치기 전 사진", "고친 뒤 사진",
];
const SHAPES: readonly Shape[] = [
  { name: "가로 4:3", width: 1280, height: 960 },
  { name: "세로 3:4", width: 960, height: 1280 },
  { name: "가로 16:9", width: 1280, height: 720 },
  { name: "세로 9:16", width: 720, height: 1280 },
  { name: "아주 긴 가로 8:1", width: 1280, height: 160 },
  { name: "아주 긴 세로 1:10", width: 128, height: 1280 },
  { name: "작은 가로 4:3", width: 200, height: 150 },
  { name: "정사각", width: 1000, height: 1000 },
];

const text: RecordText = { title: "제조업 6+1 자체 점검 기록", fileName: "제조업6+1_자체점검기록", source: "출처 한 줄", lawNote: "구분 한 줄" };
const areas = FACTORY_CHECK_AREAS;
const allItems = areas.flatMap((area) => area.items);
const questionOf = (id: string): string => {
  const found = allItems.find((item) => item.id === id);
  expect(found, `${id} 문항`).toBeDefined();
  return found?.question ?? "";
};

// 크레인·지게차를 골랐다. 고쳐야 해요 6건(C1 C2 C4 C5 F1 F5), 모르겠어요 1건(C3), 괜찮아요·해당 없음·미응답 각 1건, 고르지 않은 화물차의 옛 답 1건
const state: FactoryCheckState = {
  areas: ["crane", "forklift"],
  answers: { C1: "no", C2: "no", C3: "unsure", C4: "no", C5: "no", F1: "no", F2: "yes", F3: "skip", F5: "no", T1: "no" },
  answeredOn: "2027-01-04",
};
const record: CheckRecord = buildRecord(state, areas, text);
/** 사진을 줄 자리. C4 는 고친 뒤만, F5 는 고치기 전만 준다 */
const WANTED: readonly (readonly [string, Side])[] = [
  ["C1", "before"], ["C1", "after"], ["C2", "before"], ["C2", "after"], ["C4", "after"],
  ["C5", "before"], ["C5", "after"], ["F1", "before"], ["F1", "after"], ["F5", "before"],
];
/** 개선 계획에 없는 문항(괜찮아요·해당 없음·미응답·고르지 않은 위험·없는 문항)과 없는 자리 */
const OUTSIDE_KEYS: readonly string[] = [
  photoKey("F2", "before"), photoKey("F2", "after"), photoKey("F3", "before"), photoKey("F4", "after"),
  photoKey("T1", "before"), photoKey("T1", "after"), photoKey("ZZ9", "before"), "C1/middle",
];

async function jpeg(width: number, height: number, seed: number): Promise<Uint8Array> {
  const background = { r: (seed * 53 + 17) % 256, g: (seed * 97 + 41) % 256, b: (seed * 29 + 83) % 256 };
  const buffer = await sharp({ create: { width, height, channels: 3, background } }).jpeg({ quality: 80 }).toBuffer();
  return Uint8Array.from(buffer);
}
const toPhoto = (bytes: Uint8Array, width: number, height: number): Photo => ({ bytes: Uint8Array.from(bytes).buffer, width, height });
const sameBytes = (left: Uint8Array, right: Uint8Array) => left.length === right.length && left.every((value, index) => value === right[index]);

let slots: Slot[] = [];
let outside: { key: string; photo: Photo; bytes: Uint8Array }[] = [];
let photos: PhotoMap = {};
let outsideOnly: PhotoMap = {};

beforeAll(async () => {
  slots = await Promise.all(
    WANTED.map(async ([itemId, side], index) => {
      const shape = SHAPES[index % SHAPES.length];
      const bytes = await jpeg(shape.width, shape.height, index + 1);
      return { itemId, side, shape, key: photoKey(itemId, side), photo: toPhoto(bytes, shape.width, shape.height), bytes };
    }),
  );
  outside = await Promise.all(
    OUTSIDE_KEYS.map(async (key, index) => {
      const bytes = await jpeg(640, 480, 100 + index);
      return { key, photo: toPhoto(bytes, 640, 480), bytes };
    }),
  );
  const every = [...slots.map((slot) => slot.bytes), ...outside.map((entry) => entry.bytes)];
  every.forEach((bytes, index) => expect(every.findIndex((other) => sameBytes(other, bytes)), "시험 사진은 서로 달라야 한다").toBe(index));
  outsideOnly = Object.fromEntries(outside.map((entry) => [entry.key, entry.photo]));
  photos = { ...Object.fromEntries(slots.map((slot) => [slot.key, slot.photo])), ...outsideOnly };
});

afterEach(() => {
  vi.unstubAllGlobals();
});

// ── 엑셀 읽기 ─────────────────────────────────────────────

async function write(target: CheckRecord, map?: PhotoMap) {
  const book = map === undefined ? await buildRecordWorkbook(target) : await buildRecordWorkbook(target, map);
  return book.xlsx.writeBuffer();
}
async function reopen(buffer: ExcelJS.Buffer) {
  const book = new ExcelJS.Workbook();
  await book.xlsx.load(buffer);
  return book;
}
function sheetOf(book: ExcelJS.Workbook, name: string): ExcelJS.Worksheet {
  const sheet = book.getWorksheet(name);
  expect(sheet, `${name} 시트`).toBeDefined();
  if (!sheet) throw new Error(`missing sheet ${name}`);
  return sheet;
}
function cells(sheet: ExcelJS.Worksheet) {
  const rows: string[][] = [];
  sheet.eachRow({ includeEmpty: true }, (row) => {
    const values: string[] = [];
    row.eachCell({ includeEmpty: true }, (cell) => values.push(cell.master === cell ? cell.text : ""));
    rows.push(values);
  });
  return rows;
}
function heights(sheet: ExcelJS.Worksheet) {
  const list: (number | undefined)[] = [];
  for (let row = 1; row <= sheet.rowCount; row += 1) list.push(sheet.getRow(row).height);
  return list;
}

const decode = (value: string) =>
  value.replace(/&quot;/gu, '"').replace(/&#x27;/gu, "'").replace(/&#39;/gu, "'").replace(/&lt;/gu, "<").replace(/&gt;/gu, ">").replace(/&amp;/gu, "&");
function attrsOf(tag: string) {
  const map = new Map<string, string>();
  for (const match of tag.matchAll(/([\w:.-]+)(?:="([^"]*)")?/gu)) map.set(match[1], decode(match[2] ?? ""));
  return map;
}
async function partText(zip: JSZip, part: string) {
  const file = zip.file(part);
  expect(file, part).not.toBeNull();
  return file ? file.async("string") : "";
}
function resolvePart(base: string, target: string) {
  return target.startsWith("/") ? target.slice(1) : path.posix.normalize(path.posix.join(path.posix.dirname(base), target));
}
async function relsOf(zip: JSZip, part: string) {
  const relsPart = path.posix.join(path.posix.dirname(part), "_rels", `${path.posix.basename(part)}.rels`);
  const map = new Map<string, string>();
  const file = zip.file(relsPart);
  if (!file) return map;
  for (const match of (await file.async("string")).matchAll(/<Relationship\b[^>]*>/gu)) {
    const attrs = attrsOf(match[0]);
    map.set(attrs.get("Id") ?? "", resolvePart(part, attrs.get("Target") ?? ""));
  }
  return map;
}
async function sheetPart(zip: JSZip, name: string) {
  const rels = await relsOf(zip, "xl/workbook.xml");
  for (const match of (await partText(zip, "xl/workbook.xml")).matchAll(/<sheet\b[^>]*>/gu)) {
    const attrs = attrsOf(match[0]);
    if (attrs.get("name") === name) return rels.get(attrs.get("r:id") ?? "") ?? "";
  }
  throw new Error(`sheet ${name} not in workbook.xml`);
}
const num = (block: string, tag: string) => Number(block.match(new RegExp(`<xdr:${tag}>(-?\\d+)</xdr:${tag}>`, "u"))?.[1] ?? Number.NaN);
const cellOf = (block: string): Cell => ({ col: num(block, "col"), colOff: num(block, "colOff"), row: num(block, "row"), rowOff: num(block, "rowOff") });

/** 시트에 붙은 그림을 파일 그대로 읽는다 */
async function anchorsOf(zip: JSZip, sheetName: string): Promise<Anchor[]> {
  const part = await sheetPart(zip, sheetName);
  const drawingTag = (await partText(zip, part)).match(/<drawing\b[^>]*>/u);
  if (!drawingTag) return [];
  const drawingPart = (await relsOf(zip, part)).get(attrsOf(drawingTag[0]).get("r:id") ?? "") ?? "";
  const drawing = await partText(zip, drawingPart);
  const media = await relsOf(zip, drawingPart);
  const anchors: Anchor[] = [];
  for (const match of drawing.matchAll(/<xdr:(oneCellAnchor|twoCellAnchor|absoluteAnchor)\b[\s\S]*?<\/xdr:\1>/gu)) {
    const body = match[0];
    const from = body.match(/<xdr:from>([\s\S]*?)<\/xdr:from>/u)?.[1];
    const to = body.match(/<xdr:to>([\s\S]*?)<\/xdr:to>/u)?.[1];
    const extTag = body.match(/<xdr:ext\b[^>]*>/u)?.[0];
    const embed = attrsOf(body.match(/<a:blip\b[^>]*>/u)?.[0] ?? "").get("r:embed") ?? "";
    const mediaFile = zip.file(media.get(embed) ?? "");
    expect(mediaFile, `그림 ${embed} 의 파일`).not.toBeNull();
    expect(from, `${match[1]} 의 시작 칸`).toBeDefined();
    const ext = extTag ? attrsOf(extTag) : undefined;
    anchors.push({
      kind: match[1],
      from: cellOf(from ?? ""),
      to: to === undefined ? undefined : cellOf(to),
      ext: ext ? { cx: Number(ext.get("cx")), cy: Number(ext.get("cy")) } : undefined,
      media: mediaFile ? await mediaFile.async("uint8array") : new Uint8Array(),
    });
  }
  return anchors;
}

/** OOXML 규칙으로 칸의 픽셀 위치를 잰다 */
function geometry(sheet: ExcelJS.Worksheet) {
  const colPx = (col: number) => {
    const width = sheet.getColumn(col).width;
    return width === undefined ? 64 : Math.trunc(((256 * width + Math.trunc(128 / MDW)) / 256) * MDW);
  };
  const rowPx = (row: number) => Math.round((sheet.getRow(row).height ?? sheet.properties.defaultRowHeight ?? 15) * (4 / 3));
  /** 0부터 센 칸 index 의 왼쪽 끝 */
  const colStart = (index: number) => Array.from({ length: index }, (_, offset) => colPx(offset + 1)).reduce((sum, value) => sum + value, 0);
  const rowStart = (index: number) => Array.from({ length: index }, (_, offset) => rowPx(offset + 1)).reduce((sum, value) => sum + value, 0);
  const rectOf = (anchor: Anchor): Rect => {
    const left = colStart(anchor.from.col) + anchor.from.colOff / EMU;
    const top = rowStart(anchor.from.row) + anchor.from.rowOff / EMU;
    if (anchor.ext && anchor.kind === "oneCellAnchor") return { left, top, right: left + anchor.ext.cx / EMU, bottom: top + anchor.ext.cy / EMU };
    const to = anchor.to;
    if (to) return { left, top, right: colStart(to.col) + to.colOff / EMU, bottom: rowStart(to.row) + to.rowOff / EMU };
    throw new Error(`anchor without size: ${anchor.kind}`);
  };
  /** 1부터 센 칸들(columns)과 행(row)을 합친 자리 */
  const boxOf = (columns: readonly number[], row: number): Rect => ({
    left: colStart(Math.min(...columns) - 1),
    right: colStart(Math.max(...columns)),
    top: rowStart(row - 1),
    bottom: rowStart(row),
  });
  return { rectOf, boxOf };
}

type Card = { plan: RecordPlan; photoRow: number; columns: Record<Side, number[]> };

/** 병합 칸은 주인 칸의 글자를 읽는다(빈 주인 칸이면 exceljs 의 text 가 던지므로 값부터 본다) */
function cellText(sheet: ExcelJS.Worksheet, row: number, col: number) {
  const master = sheet.getRow(row).getCell(col).master;
  return master.value === null || master.value === undefined ? "" : master.text;
}

/** Locate each photo row immediately below its two document headings. */
function cardsOf(sheet: ExcelJS.Worksheet, target: CheckRecord): Card[] {
  const textAt = (row: number, col: number) => cellText(sheet, row, col);
  return target.plans.map((plan) => {
    let questionRow = 0;
    for (let row = 1; row <= sheet.rowCount && questionRow === 0; row += 1) {
      for (let col = 1; col <= 4; col += 1) if (textAt(row, col) === plan.question) questionRow = row;
    }
    expect(questionRow, `${plan.id} 점검 내용 행`).toBeGreaterThan(0);
    let labelRow = 0;
    for (let row = questionRow + 1; row <= sheet.rowCount && labelRow === 0; row += 1) {
      const texts = [1, 2, 3, 4].map((col) => textAt(row, col));
      if (texts.includes(PHOTO_HEADING.before) && texts.includes(PHOTO_HEADING.after)) labelRow = row;
    }
    expect(labelRow, `${plan.id} 사진 제목 행`).toBeGreaterThan(0);
    const columnsFor = (side: Side) => [1, 2, 3, 4].filter((col) => textAt(labelRow, col) === PHOTO_HEADING[side]);
    const columns = { before: columnsFor("before"), after: columnsFor("after") };
    expect(columns.before.length, `${plan.id} 개선 전 사진 칸`).toBeGreaterThan(0);
    expect(columns.after.length, `${plan.id} 개선 후 사진 칸`).toBeGreaterThan(0);
    expect(Math.max(...columns.before), `${plan.id} 개선 전 사진은 왼쪽`).toBeLessThan(Math.min(...columns.after));
    return { plan, photoRow: labelRow + 1, columns };
  });
}

type Placed = { slot: Slot; rect: Rect; box: Rect };

async function placed(map: PhotoMap) {
  const buffer = await write(record, map);
  const zip = await JSZip.loadAsync(buffer);
  const book = await reopen(buffer);
  const sheet = sheetOf(book, PLAN_SHEET);
  const { rectOf, boxOf } = geometry(sheet);
  const cards = cardsOf(sheet, record);
  const anchors = await anchorsOf(zip, PLAN_SHEET);
  const boxFor = (slot: Slot) => {
    const card = cards.find((entry) => entry.plan.id === slot.itemId);
    expect(card, `${slot.itemId} 묶음`).toBeDefined();
    return card ? boxOf(card.columns[slot.side], card.photoRow) : { left: 0, right: 0, top: 0, bottom: 0 };
  };
  return { zip, book, anchors, rectOf, boxFor, cards };
}

const inside = (rect: Rect, box: Rect) =>
  rect.left >= box.left - TOLERANCE && rect.right <= box.right + TOLERANCE && rect.top >= box.top - TOLERANCE && rect.bottom <= box.bottom + TOLERANCE;
const show = (rect: Rect) => `x ${rect.left.toFixed(1)}~${rect.right.toFixed(1)}, y ${rect.top.toFixed(1)}~${rect.bottom.toFixed(1)}`;

// ── 1. 엑셀 개선 계획 시트 ───────────────────────────────────

describe("1. 사진은 「개선 계획」 시트의 그 문항 묶음, 맞는 칸에 들어간다", () => {
  let result: Placed[] = [];
  let anchorCount = 0;
  let unmatched = 0;

  beforeAll(async () => {
    const found = await placed(photos);
    anchorCount = found.anchors.length;
    result = [];
    for (const anchor of found.anchors) {
      const slot = slots.find((candidate) => sameBytes(candidate.bytes, anchor.media));
      if (!slot) {
        unmatched += 1;
        continue;
      }
      result.push({ slot, rect: found.rectOf(anchor), box: found.boxFor(slot) });
    }
  });

  it("엑셀 기본 글꼴이 Calibri 11 이라 칸 폭 환산(숫자 폭 7px)이 맞다", async () => {
    const zip = await JSZip.loadAsync(await write(record, {}));
    const styles = await partText(zip, "xl/styles.xml");
    const font = styles.match(/<fonts\b[^>]*>\s*<font>([\s\S]*?)<\/font>/u)?.[1] ?? "";
    expect(font).toMatch(/<sz val="11"\s*\/>/u);
    expect(font).toMatch(/<name val="Calibri"\s*\/>/u);
  });

  it("준 자리마다 사진이 꼭 한 장씩 들어가고, 다른 사진은 없다", () => {
    expect(unmatched, "준 적 없는 사진").toBe(0);
    expect(anchorCount).toBe(slots.length);
    for (const slot of slots) expect(result.filter((entry) => entry.slot === slot), slot.key).toHaveLength(1);
  });

  it("여러 문항이어도 섞이지 않는다 — 사진 가운데가 그 문항 묶음의 왼쪽(개선 전)·오른쪽(개선 후) 칸 안에 있다", () => {
    for (const { slot, rect, box } of result) {
      const center = { x: (rect.left + rect.right) / 2, y: (rect.top + rect.bottom) / 2 };
      expect(
        center.x >= box.left && center.x <= box.right && center.y >= box.top && center.y <= box.bottom,
        `${slot.key}: 사진 ${show(rect)} / 칸 ${show(box)}`,
      ).toBe(true);
    }
  });

  it("한쪽만 준 문항은 다른 쪽 칸이 비어 있다", async () => {
    const found = await placed(photos);
    const byRect = found.anchors.map((anchor) => found.rectOf(anchor));
    for (const [itemId, side] of [["C4", "before"], ["F5", "after"]] as const) {
      const card = found.cards.find((entry) => entry.plan.id === itemId);
      expect(card, itemId).toBeDefined();
      if (!card) continue;
      const box = found.boxFor({ itemId, side, shape: SHAPES[0], key: photoKey(itemId, side), photo: toPhoto(new Uint8Array(), 1, 1), bytes: new Uint8Array() });
      const overlapping = byRect.filter((rect) => rect.left < box.right && rect.right > box.left && rect.top < box.bottom && rect.bottom > box.top);
      expect(overlapping.map(show), `${itemId} ${SIDE_WORD[side]} 칸`).toEqual([]);
    }
  });

  it.each(SHAPES.map((shape) => [shape.name, shape] as const))("%s 사진은 칸을 넘지 않고 비율이 유지된다", (_name, shape) => {
    const mine = result.filter((entry) => entry.slot.shape === shape);
    expect(mine.length, `${shape.name} 사진이 시험에 있어야 한다`).toBeGreaterThan(0);
    for (const { slot, rect, box } of mine) {
      const label = `${slot.key} ${shape.width}x${shape.height}: 사진 ${show(rect)} / 칸 ${show(box)}`;
      expect(inside(rect, box), `칸을 넘는다 — ${label}`).toBe(true);
      const width = rect.right - rect.left;
      const height = rect.bottom - rect.top;
      expect(width, label).toBeGreaterThanOrEqual(1);
      expect(height, label).toBeGreaterThanOrEqual(1);
      // 짧은 변이 긴 변에서 비율대로 잰 길이와 1px 안에서 같다(반올림 허용)
      const off = shape.width >= shape.height ? Math.abs(height - (width * shape.height) / shape.width) : Math.abs(width - (height * shape.width) / shape.height);
      expect(off, `비율이 어긋난다 — ${label}`).toBeLessThanOrEqual(1);
      // 칸을 알아볼 만큼 채운다
      const fill = Math.max(width / (box.right - box.left), height / (box.bottom - box.top));
      expect(fill, `사진이 너무 작다 — ${label}`).toBeGreaterThanOrEqual(0.75);
    }
  });

  it("점검 기록 시트에는 사진이 들어가지 않는다", async () => {
    const zip = await JSZip.loadAsync(await write(record, photos));
    expect(await anchorsOf(zip, CHECK_SHEET)).toEqual([]);
  });
});

// ── 2. 사진이 없거나 계획 밖의 문항 ──────────────────────────

describe("2. 사진을 안 주면 빈칸, 개선 계획에 없는 문항의 사진은 넣지 않는다", () => {
  it("사진을 주지 않으면(인자 없음·빈 묶음) 그림이 하나도 없고 칸은 사진을 줬을 때와 글자·높이가 같다", async () => {
    const [none, empty, full] = await Promise.all([write(record), write(record, {}), write(record, photos)]);
    for (const buffer of [none, empty]) {
      const zip = await JSZip.loadAsync(buffer);
      expect(await anchorsOf(zip, PLAN_SHEET)).toEqual([]);
      expect(await anchorsOf(zip, CHECK_SHEET)).toEqual([]);
      expect(zip.file(/^xl\/media\//u)).toHaveLength(0);
    }
    const [bookNone, bookEmpty, bookFull] = await Promise.all([reopen(none), reopen(empty), reopen(full)]);
    for (const name of [CHECK_SHEET, PLAN_SHEET]) {
      expect(cells(sheetOf(bookEmpty, name)), name).toEqual(cells(sheetOf(bookNone, name)));
      expect(cells(sheetOf(bookFull, name)), name).toEqual(cells(sheetOf(bookNone, name)));
      expect(heights(sheetOf(bookFull, name)), name).toEqual(heights(sheetOf(bookNone, name)));
    }
    // 사진 칸은 빈칸이다
    const sheet = sheetOf(bookNone, PLAN_SHEET);
    for (const card of cardsOf(sheet, record)) {
      expect([1, 2, 3, 4].map((col) => cellText(sheet, card.photoRow, col)), card.plan.id).toEqual(["", "", "", ""]);
    }
  });

  it("개선 계획에 없는 문항(괜찮아요·해당 없음·미응답·고르지 않은 위험·없는 문항·없는 자리)의 사진만 주면 그림이 없다", async () => {
    const planIds = record.plans.map((plan) => plan.id);
    for (const id of ["F2", "F3", "F4", "T1", "ZZ9"]) expect(planIds, id).not.toContain(id);
    const zip = await JSZip.loadAsync(await write(record, outsideOnly));
    expect(await anchorsOf(zip, PLAN_SHEET)).toEqual([]);
    expect(zip.file(/^xl\/media\//u)).toHaveLength(0);
  });

  it("함께 주어도 계획 밖 사진은 파일 어디에도 없다", async () => {
    const zip = await JSZip.loadAsync(await write(record, photos));
    const media = await Promise.all(zip.file(/^xl\/media\//u).map((file) => file.async("uint8array")));
    for (const entry of outside) expect(media.some((bytes) => sameBytes(bytes, entry.bytes)), entry.key).toBe(false);
  });

  it("개선 계획이 없는 점검은 사진을 줘도 그림이 없다", async () => {
    const calm = buildRecord({ areas: ["crane"], answers: { C1: "yes", C2: "yes" }, answeredOn: "2027-01-04" }, areas, text);
    expect(calm.plans).toEqual([]);
    const zip = await JSZip.loadAsync(await write(calm, photos));
    expect(await anchorsOf(zip, PLAN_SHEET)).toEqual([]);
  });
});

// ── 3. 서버로 보내지 않는다 ─────────────────────────────────
// 270101 바뀐 약속(제품 책임자 승인): 회원이 「이 사진 보내고 위험 찾기」를 누른 때에만, 얼굴을 흐린 그 사진 한 장을
// 기존 분석 주소로 보낸다. 그 화면(SEND_SCREEN)으로 가는 길은 지연해서 받는 import() 하나만 예외로 두고 따라가지 않는다.
// 나머지 파일은 예전처럼 전송 금지를 엄격하게 본다. 점검 답은 여전히 보내지 않는다.

const ENTRY_FILES = [
  "components/useCheckPhotos.ts",
  "components/CheckPhotos.tsx",
  "components/CheckRunner.tsx",
  "components/CheckRecordPrint.tsx",
  "components/CheckPhotoHazards.tsx",
  "lib/factory-check/photos.ts",
  "lib/factory-check/photo-hazards.ts",
  "lib/factory-check/ledger-draft.ts",
  "lib/factory-check/record-xlsx.ts",
  "lib/factory-check/record.ts",
];

/** 사진을 보내는 화면. 여기로 가는 길은 지연 import() 하나뿐이어야 한다 */
const SEND_SCREEN = path.normalize(path.join(ROOT, "components", "CheckPhotoHazardSearch.tsx"));
/** 저장소 안 파일을 부르는 모든 형태(정적 import·export from·지연 import()·require) */
const IMPORT_PATTERN = /(?:\bfrom\s+|\bimport\s*\(\s*|\bimport\s+|\brequire\s*\(\s*)["']([^"']+)["']/gu;

type SendEdge = { from: string; statement: string; lazy: boolean; insideDynamic: boolean };

function resolveImport(from: string, spec: string): string | undefined {
  let base: string;
  if (spec.startsWith("@/")) base = path.join(ROOT, spec.slice(2));
  else if (spec.startsWith(".")) base = path.resolve(path.dirname(from), spec);
  else return undefined;
  const candidates = [base, `${base}.ts`, `${base}.tsx`, path.join(base, "index.ts"), path.join(base, "index.tsx")];
  return candidates.find((candidate) => /\.tsx?$/u.test(candidate) && existsSync(candidate));
}

/** 진입 파일에서 저장소 안 import 를 끝까지 따라간다. 보내는 화면으로 가는 길만 기록하고 따라가지 않는다 */
function walk(): { files: Map<string, string>; toSend: SendEdge[]; opaque: string[] } {
  const seen = new Map<string, string>();
  const toSend: SendEdge[] = [];
  /** 글자로 적지 않아 따라갈 수 없는 import()·require() */
  const opaque: string[] = [];
  const queue = ENTRY_FILES.map((file) => path.normalize(path.join(ROOT, file)));
  while (queue.length > 0) {
    const file = queue.shift();
    if (file === undefined || seen.has(file)) continue;
    const source = readFileSync(file, "utf8");
    seen.set(file, source);
    for (const match of source.matchAll(/\b(?:import|require)\s*\(\s*(?!["'\s])/gu)) {
      opaque.push(`${path.relative(ROOT, file)}: ${source.slice(match.index, match.index + 40)}`);
    }
    for (const match of source.matchAll(IMPORT_PATTERN)) {
      const found = resolveImport(file, match[1]);
      const next = found === undefined ? undefined : path.normalize(found);
      if (next === SEND_SCREEN) {
        const before = source.slice(0, match.index).trimEnd();
        toSend.push({
          from: path.relative(ROOT, file),
          statement: match[0],
          lazy: /^import\s*\(/u.test(match[0]),
          insideDynamic: /\bdynamic\s*\(\s*(?:async\s*)?\(\s*\)\s*=>$/u.test(before),
        });
        continue;
      }
      if (next && !seen.has(next)) queue.push(next);
    }
  }
  return { files: seen, toSend, opaque };
}

const NETWORK: readonly (readonly [string, RegExp])[] = [
  ["fetch", /\bfetch\s*\(/u],
  ["sendBeacon", /sendBeacon/u],
  ["XMLHttpRequest", /XMLHttpRequest/u],
  ["WebSocket·EventSource", /\bnew\s+(?:WebSocket|EventSource)\b/u],
  ["서버 주소(/api/)", /["'`]\/api\//u],
  ["서버 내보내기 주소", /["'`][^"'`\s]*\/(?:export|upload|download)(?:[/?"'`]|$)/u],
  ["form 전송", /<form\b[^>]*\baction=/u],
];

describe("3. 사진과 답은 서버로 보내지 않는다 — 누른 사진 한 장을 보내는 화면으로 가는 지연 import() 하나만 예외", () => {
  it("관련 파일과 그 파일이 부르는 저장소 안 파일(보내는 화면 제외)에 네트워크 전송·서버 내보내기 주소가 없다", () => {
    const { files } = walk();
    for (const entry of ENTRY_FILES) expect([...files.keys()], entry).toContain(path.normalize(path.join(ROOT, entry)));
    // 보내는 화면은 예외 길 말고는 닿지 않으므로 검사 묶음에 들어오지 않는다
    expect([...files.keys()], "보내는 화면이 다른 길로 들어왔다").not.toContain(SEND_SCREEN);
    const hits: string[] = [];
    for (const [file, source] of files) {
      for (const [label, pattern] of NETWORK) if (pattern.test(source)) hits.push(`${path.relative(ROOT, file)}: ${label}`);
    }
    expect(hits).toEqual([]);
  });

  it("보내는 화면으로 가는 길은 꼭 하나이고, next/dynamic 안에서 지연해서 받는 import() 다(정적 import·export from·require 아님)", () => {
    expect(existsSync(SEND_SCREEN), "보내는 화면 파일").toBe(true);
    const { toSend } = walk();
    expect(toSend.map((edge) => `${edge.from}: ${edge.statement}`), "보내는 화면으로 가는 길").toHaveLength(1);
    const [edge] = toSend;
    expect(edge?.lazy, `정적으로 부른다 — ${edge?.statement}`).toBe(true);
    expect(edge?.insideDynamic, `누르기 전부터 받는다(dynamic(() => import()) 밖) — ${edge?.from}`).toBe(true);
    // 예외 길을 가진 파일 자신도 전송 금지 검사 묶음 안에 있다
    expect(edge?.from).toBe(path.join("components", "CheckPhotoHazards.tsx"));
  });

  it("따라갈 수 없는 import()·require()(글자로 적지 않은 경로)로 검사를 비켜 가지 않는다", () => {
    expect(walk().opaque).toEqual([]);
  });

  it("엑셀을 만들고 인쇄물·사진 칸을 그려도 fetch·sendBeacon·XMLHttpRequest 를 부르지 않는다", async () => {
    const fetchSpy = vi.fn();
    const beacon = vi.fn();
    const xhr = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);
    vi.stubGlobal("navigator", { sendBeacon: beacon, userAgent: "qa" });
    vi.stubGlobal(
      "XMLHttpRequest",
      class {
        constructor() {
          xhr();
        }
      },
    );
    await write(record, photos);
    renderToStaticMarkup(createElement(CheckRecordPrint, { record, photos: shownOf(photos) }));
    renderToStaticMarkup(createElement(CheckPhotos, { itemId: "C1", question: questionOf("C1"), photos: shownOf(photos), busy: "", onAdd: () => undefined, onRemove: () => undefined }));
    // 누르기 전의 「다른 위험 찾기」 단추도 아무것도 보내지 않는다
    const { CheckPhotoHazards } = await import("@/components/CheckPhotoHazards");
    const shown = shownOf(photos)[photoKey("C1", "before")];
    expect(shown, "C1 고치기 전 사진").toBeDefined();
    if (shown) renderToStaticMarkup(createElement(CheckPhotoHazards, { photo: shown, question: questionOf("C1"), picked: [], onPick: () => undefined, onDrop: () => undefined }));
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(beacon).not.toHaveBeenCalled();
    expect(xhr).not.toHaveBeenCalled();
  });
});

// ── 4. 인쇄물 ──────────────────────────────────────────────

const urlOf = (key: string) => `blob:qa/${encodeURIComponent(key)}`;
function shownOf(map: PhotoMap): Record<string, ShownPhoto | undefined> {
  const shown: Record<string, ShownPhoto | undefined> = {};
  for (const [key, photo] of Object.entries(map)) if (photo) shown[key] = { ...photo, url: urlOf(key) };
  return shown;
}
const stripTags = (html: string) => decode(html.replace(/<[^>]*>/gu, ""));
const imgsIn = (html: string) => [...html.matchAll(/<img\b[^>]*>/gu)].map((match) => attrsOf(match[0]));

describe("점검 기록 문서의 칸 이름", () => {
  it("엑셀의 점검 기록과 개선 계획에 새 이름 9개가 쓰이고 어느 시트에도 옛 이름이 없다", async () => {
    const book = await reopen(await write(record, photos));
    const info = cells(sheetOf(book, CHECK_SHEET)).flat();
    const plan = cells(sheetOf(book, PLAN_SHEET)).flat();
    for (const label of INFO_LABELS) expect(info.filter(value => value === label), label).toHaveLength(1);
    expect(plan.filter(value => PLAN_LABELS.includes(value))).toEqual(record.plans.flatMap(() => PLAN_LABELS));
    for (const sheet of book.worksheets) {
      const words = cells(sheet).flat().join("\n").replace(/\s+/gu, " ");
      for (const label of OLD_LABELS) expect(words, `${sheet.name} 옛 이름 ${label}`).not.toContain(label);
    }
  });

  it("인쇄물에 같은 새 이름 9개가 쓰이고 대체 글을 제외한 본문에는 옛 이름이 없다", () => {
    for (const map of [photos, {}]) {
      const html = renderToStaticMarkup(createElement(CheckRecordPrint, { record, photos: shownOf(map) }));
      const headings = [...html.matchAll(/<th\b[^>]*>([\s\S]*?)<\/th>/gu)].map(match => stripTags(match[1]));
      for (const label of INFO_LABELS) expect(headings.filter(value => value === label), label).toHaveLength(1);
      expect(headings.filter(value => PLAN_LABELS.includes(value))).toEqual(record.plans.flatMap(() => PLAN_LABELS));
      const words = stripTags(html).replace(/\s+/gu, " ");
      for (const label of OLD_LABELS) expect(words, `인쇄 본문 옛 이름 ${label}`).not.toContain(label);
    }
  });
});

function printTables(html: string, target: CheckRecord) {
  const tables = html.split(/<table\b/u).slice(1);
  return target.plans.map((plan) => {
    const table = tables.find((candidate) => stripTags(candidate).includes(plan.question) && stripTags(candidate).includes(PHOTO_HEADING.before));
    expect(table, `${plan.id} 인쇄 묶음`).toBeDefined();
    const rows = (table ?? "").split(/<tr\b/u).slice(1);
    const head = rows.findIndex((row) => stripTags(row).includes(PHOTO_HEADING.before) && stripTags(row).includes(PHOTO_HEADING.after));
    expect(head, `${plan.id} 사진 제목 행`).toBeGreaterThanOrEqual(0);
    const headText = stripTags(rows[head] ?? "");
    expect(headText.indexOf(PHOTO_HEADING.before), `${plan.id} 개선 전 사진이 왼쪽`).toBeLessThan(headText.indexOf(PHOTO_HEADING.after));
    const cellsHtml = [...(rows[head + 1] ?? "").matchAll(/<td\b[^>]*>([\s\S]*?)<\/td>/gu)].map((match) => match[1]);
    expect(cellsHtml, `${plan.id} 사진 행의 칸`).toHaveLength(2);
    return { plan, before: cellsHtml[0] ?? "", after: cellsHtml[1] ?? "" };
  });
}

describe("4. 인쇄물에도 같은 사진이 맞는 칸에, 대체 글과 함께 나온다", () => {
  it("사진마다 왼쪽(개선 전)·오른쪽(개선 후) 칸에 같은 사진이 나오고 대체 글은 화면 표현을 유지한다", () => {
    const html = renderToStaticMarkup(createElement(CheckRecordPrint, { record, photos: shownOf(photos) }));
    for (const table of printTables(html, record)) {
      for (const side of ["before", "after"] as const) {
        const key = photoKey(table.plan.id, side);
        const imgs = imgsIn(table[side]);
        const given = slots.some((slot) => slot.key === key);
        expect(imgs.map((img) => img.get("src")), `${key} 칸`).toEqual(given ? [urlOf(key)] : []);
        for (const img of imgs) {
          const alt = img.get("alt") ?? "";
          expect(alt.trim().length, `${key} 대체 글`).toBeGreaterThan(0);
          expect(alt, `${key} 대체 글이 앞/뒤를 말한다`).toContain(`${SIDE_WORD[side]} 사진`);
          expect(alt, `${key} 대체 글`).not.toContain(PHOTO_HEADING[side]);
        }
      }
    }
  });

  it("계획 밖 문항의 사진은 인쇄물에 없고, 사진을 안 주면 그림이 없다", () => {
    const html = renderToStaticMarkup(createElement(CheckRecordPrint, { record, photos: shownOf(photos) }));
    for (const entry of outside) expect(html, entry.key).not.toContain(urlOf(entry.key));
    expect(imgsIn(html)).toHaveLength(slots.length);
    const bare = renderToStaticMarkup(createElement(CheckRecordPrint, { record }));
    expect(imgsIn(bare)).toEqual([]);
    const emptyMap = renderToStaticMarkup(createElement(CheckRecordPrint, { record, photos: {} }));
    expect(emptyMap).toBe(bare);
  });

  it("인쇄 사진은 칸 안에서 비율대로 줄어든다(폭·높이 상한만 두고 고정 크기로 늘리지 않는다)", () => {
    const html = renderToStaticMarkup(createElement(CheckRecordPrint, { record, photos: shownOf(photos) }));
    for (const img of imgsIn(html)) expect(img.has("width") && img.has("height") ? "고정 크기" : "", img.get("src")).toBe("");
    const css = readFileSync(path.join(ROOT, "components/CheckRecordPrint.module.css"), "utf8");
    const rules = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/gu)].filter((match) => /\bimg\b/u.test(match[1]));
    expect(rules.length, "인쇄 사진 규칙").toBeGreaterThan(0);
    const body = rules.map((match) => match[2]).join(";");
    expect(body).toMatch(/max-width\s*:/u);
    expect(body).toMatch(/max-height\s*:/u);
    expect(body).not.toMatch(/object-fit\s*:\s*fill/u);
    expect(body).not.toMatch(/(?:^|[;\s])width\s*:[^;]*;[\s\S]*(?:^|[;\s])height\s*:/u);
  });
});

// ── 5. 사진 넣기 칸 ─────────────────────────────────────────

type Control = { attrs: Map<string, string>; name: string };

function controls(html: string, tag: "input" | "button"): Control[] {
  const list: Control[] = [];
  for (const match of html.matchAll(new RegExp(`<${tag}\\b[^>]*>`, "gu"))) {
    const attrs = attrsOf(match[0]);
    let name = attrs.get("aria-label") ?? "";
    if (!name && attrs.has("id")) {
      const label = html.match(new RegExp(`<label\\b[^>]*for="${attrs.get("id")}"[^>]*>([\\s\\S]*?)</label>`, "u"));
      name = label ? stripTags(label[1]) : "";
    }
    if (!name && tag === "input") {
      const start = html.lastIndexOf("<label", match.index);
      const close = html.lastIndexOf("</label>", match.index);
      const end = html.indexOf("</label>", match.index);
      if (start > close && end > 0) name = stripTags(html.slice(start, end));
    }
    if (!name && tag === "button") {
      const end = html.indexOf("</button>", match.index);
      name = stripTags(html.slice((match.index ?? 0) + match[0].length, end));
    }
    list.push({ attrs, name: name.trim() });
  }
  return list;
}

describe("5. 사진 넣기 칸은 키보드로 닿고, 문항과 앞/뒤를 구분하는 이름이 있고, 카메라·앨범을 고를 수 있다", () => {
  const items = ["C1", "C2"] as const;
  const render = (map: Record<string, ShownPhoto | undefined>) =>
    renderToStaticMarkup(
      createElement(
        "div",
        null,
        ...items.map((itemId) => createElement(CheckPhotos, { key: itemId, itemId, question: questionOf(itemId), photos: map, busy: "", onAdd: () => undefined, onRemove: () => undefined })),
      ),
    );
  const withPhoto = (): Record<string, ShownPhoto | undefined> => {
    const slot = slots.find((entry) => entry.key === photoKey("C2", "before"));
    expect(slot).toBeDefined();
    return slot ? { [slot.key]: { ...slot.photo, url: urlOf(slot.key) } } : {};
  };

  it("문항마다 고치기 전·고친 뒤 파일 칸이 있고, 카메라를 강제하지 않는 사진 고르기다", () => {
    for (const html of [render({}), render(withPhoto())]) {
      const inputs = controls(html, "input");
      expect(inputs).toHaveLength(items.length * 2);
      for (const { attrs } of inputs) {
        expect(attrs.get("type")).toBe("file");
        expect(attrs.get("accept") ?? "", "사진 형식").toMatch(/image\//u);
        expect(attrs.has("capture"), "capture 강제 없음").toBe(false);
      }
    }
  });

  it("파일 칸은 키보드로 닿는다(숨김·비활성·tabindex=-1 없음, 눈에만 숨기는 CSS, 초점 표시)", () => {
    for (const html of [render({}), render(withPhoto())]) {
      expect(html, "hidden·aria-hidden").not.toMatch(/\s(?:hidden(?:=""|\s|>)|aria-hidden="true")/u);
      for (const { attrs } of [...controls(html, "input"), ...controls(html, "button")]) {
        expect(attrs.has("disabled"), "disabled").toBe(false);
        expect(Number(attrs.get("tabindex") ?? "0"), "tabindex").toBeGreaterThanOrEqual(0);
        expect(attrs.get("style") ?? "", "인라인 숨김").not.toMatch(/display\s*:\s*none|visibility\s*:\s*hidden/u);
      }
    }
    const css = readFileSync(path.join(ROOT, "components/CheckPhotos.module.css"), "utf8");
    const rules = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/gu)].map((match) => ({ selector: match[1].trim(), body: match[2] }));
    for (const rule of rules.filter((entry) => /\binput\b/u.test(entry.selector))) {
      expect(rule.body, rule.selector).not.toMatch(/display\s*:\s*none|visibility\s*:\s*hidden|pointer-events\s*:\s*none/u);
    }
    const focus = rules.filter((entry) => /:focus(?:-within|-visible)?\b/u.test(entry.selector) && /outline\s*:\s*(?!none|0\b)/u.test(entry.body));
    expect(focus.length, "키보드 초점이 보인다").toBeGreaterThan(0);
  });

  it("이름이 문항과 앞/뒤를 구분한다(네 칸 모두 다른 이름)", () => {
    for (const html of [render({}), render(withPhoto())]) {
      const inputs = controls(html, "input");
      const labels = [...html.matchAll(/<label\b[^>]*>([\s\S]*?)<\/label>/gu)].map(match => stripTags(match[1]));
      const expected = items.flatMap((itemId) => (["before", "after"] as const).map((side) => ({ question: questionOf(itemId), side })));
      expect(labels).toHaveLength(expected.length);
      expected.forEach(({ question, side }, index) => {
        const name = inputs[index]?.name ?? "";
        expect(labels[index], `${index}번째 화면 문구`).toContain(`${SIDE_WORD[side]} 사진`);
        expect(labels[index], `${index}번째 화면 문구`).not.toContain(PHOTO_HEADING[side]);
        expect(name, `${index}번째 칸`).toContain(question);
        expect(name, `${index}번째 칸`).toContain(`${SIDE_WORD[side]} 사진`);
        expect(name, `${index}번째 칸`).not.toContain(PHOTO_HEADING[side]);
        expect(name, `${index}번째 칸`).not.toContain(SIDE_WORD[side === "before" ? "after" : "before"]);
      });
      expect(new Set(inputs.map((input) => input.name)).size).toBe(inputs.length);
    }
  });

  it("넣은 사진에는 대체 글이 있고, 빼기 단추도 문항과 앞/뒤를 구분하는 이름이 있는 button 이다", () => {
    const html = render(withPhoto());
    const imgs = imgsIn(html);
    expect(imgs.map((img) => img.get("src"))).toEqual([urlOf(photoKey("C2", "before"))]);
    expect(imgs[0]?.get("alt") ?? "").toContain(SIDE_WORD.before);
    const buttons = controls(html, "button");
    expect(buttons).toHaveLength(1);
    expect(buttons[0]?.attrs.get("type")).toBe("button");
    expect(buttons[0]?.name ?? "").toContain(questionOf("C2"));
    expect(buttons[0]?.name ?? "").toContain(SIDE_WORD.before);
    // 사진이 없으면 빼기 단추도 없다
    expect(controls(render({}), "button")).toEqual([]);
  });
});
