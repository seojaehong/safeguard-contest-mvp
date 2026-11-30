#!/usr/bin/env node
// 원본 xlsx 와 내려받은 xlsx 를 zip 부품·칸 단위로 비교한다(로컬 E2E 증거용, 파일 내용은 출력하지 않는다).
//   · 부품: 잃은 부품·더한 부품
//   · 시트마다: 칸 값이 바뀐 주소 · 칸 서식(글꼴·채우기·테두리·표시형식·맞춤)이 바뀐 주소 · 병합 · 열 너비·숨김 · 행 높이 ·
//     인쇄 설정(pageSetup·pageMargins·printOptions) · 인쇄영역(이름정의)
// ExcelJS 는 부품을 다시 직렬화하므로 바이트가 아니라 뜻(값·해석한 서식)으로 비교한다.
// 사용: node compare-xlsx.mjs <원본.xlsx> <결과.xlsx> [--intended A1,B2,...] [--json out.json]
import AdmZip from "adm-zip";
import { writeFileSync } from "node:fs";

const MAIN_NS = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
const escRe = (s) => s.replace(/[.]/g, "\\.");

/**
 * 판독용 사본: BOM 을 떼고, 주 네임스페이스가 접두(x: 등)로 묶인 부품은 접두를 걷어 낸다(.NET 생성기 서식).
 * 바이트 비교(sameBytes)는 원본으로 한다.
 */
export function normalizePart(name, buf) {
  if (!/[.](xml|rels)$/i.test(name)) return buf;
  let xml = buf.toString("utf8");
  if (xml.charCodeAt(0) === 0xfeff) xml = xml.slice(1);
  const root = /<([^?!][^>]*)>/.exec(xml)?.[0] ?? "";
  const px = new RegExp(`xmlns:([\\w.-]+)="${escRe(MAIN_NS)}"`).exec(root)?.[1];
  if (px) {
    xml = xml.replace(new RegExp(`<(/?)${escRe(px)}:`, "g"), "<$1").replace(`xmlns:${px}="${MAIN_NS}"`, `xmlns="${MAIN_NS}"`);
  }
  return Buffer.from(xml, "utf8");
}

function parts(path) {
  const zip = new AdmZip(path);
  const raw = new Map();
  const out = new Map();
  for (const entry of zip.getEntries()) {
    if (entry.isDirectory) continue;
    raw.set(entry.entryName, entry.getData());
    out.set(entry.entryName, normalizePart(entry.entryName, entry.getData()));
  }
  out.raw = raw;
  return out;
}

// 숫자 문자 참조(&#10; &#x0A;)까지 푼다 — 안 풀면 같은 줄바꿈을 「값 바뀜」으로 본다(S11·S12)
const decode = (s) =>
  s
    .replace(/&#x([0-9a-fA-F]+);/g, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#([0-9]+);/g, (_, d) => String.fromCodePoint(Number(d)))
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, "&");
// 글 칸의 _xHHHH_ 이스케이프(엑셀 규칙 — _x005F_ 는 밑줄 자체라 한 번만 푼다)
const unescapeX = (s) => s.replace(/_x([0-9A-Fa-f]{4})_/g, (_, h) => String.fromCharCode(parseInt(h, 16)));
const attrs = (tag) => Object.fromEntries([...tag.matchAll(/([\w:]+)="([^"]*)"/g)].map((m) => [m[1], decode(m[2])]));

/** 작은 XML 나무(글자 마디는 버린다 — 서식 요소에는 글자가 없다) */
function parseXml(xml) {
  const root = { name: "#root", attrs: {}, children: [] };
  const stack = [root];
  for (const m of xml.matchAll(/<(\/?)([\w:]+)((?:\s+[\w:]+="[^"]*")*)\s*(\/?)>/g)) {
    const [, closing, name, attrText, selfClose] = m;
    if (closing) {
      stack.pop();
      continue;
    }
    const node = { name, attrs: attrs(attrText), children: [] };
    stack[stack.length - 1].children.push(node);
    if (!selfClose) stack.push(node);
  }
  return root.children;
}

/** 속성 정렬·자식 정렬(순서 무관), 속성·자식이 없는 빈 요소(<left/> 등 = 기본값)는 버린다 */
function canonNode(node) {
  const children = node.children.map(canonNode).filter(Boolean).sort();
  const attrText = Object.entries(node.attrs)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([k, v]) => `${k}="${v}"`)
    .join(" ");
  if (!attrText && children.length === 0 && node.name !== "b" && node.name !== "i" && node.name !== "strike" && node.name !== "u") return "";
  return `<${node.name}${attrText ? " " + attrText : ""}>${children.join("")}`;
}

function canon(xml) {
  return parseXml(xml).map(canonNode).join("");
}

function blocks(xml, tag) {
  return [...xml.matchAll(new RegExp(`<${tag}\\b[^>]*?(?:/>|>[\\s\\S]*?</${tag}>)`, "g"))].map((m) => m[0]);
}

function styles(buf) {
  const xml = buf ? buf.toString("utf8") : "";
  const section = (name) => (new RegExp(`<${name}\\b[^>]*>([\\s\\S]*?)</${name}>`).exec(xml)?.[1] ?? "");
  const numFmts = Object.fromEntries(blocks(section("numFmts"), "numFmt").map((b) => [attrs(b).numFmtId, attrs(b).formatCode]));
  const fonts = blocks(section("fonts"), "font").map(canon);
  const fills = blocks(section("fills"), "fill").map(canon);
  const borders = blocks(section("borders"), "border").map(canon);
  const xfs = blocks(section("cellXfs"), "xf").map((b) => {
    const a = attrs(b.slice(0, b.indexOf(">") + 1));
    const align = /<alignment\b[^>]*\/?>/.exec(b)?.[0];
    return JSON.stringify({
      numFmt: numFmts[a.numFmtId] ?? `builtin:${a.numFmtId ?? 0}`,
      font: fonts[Number(a.fontId ?? 0)] ?? "",
      fill: fills[Number(a.fillId ?? 0)] ?? "",
      border: borders[Number(a.borderId ?? 0)] ?? "",
      align: align ? canon(align) : ""
    });
  });
  return xfs;
}

function sharedStrings(buf) {
  if (!buf) return [];
  return blocks(buf.toString("utf8"), "si").map((si) => unescapeX(decode([...si.matchAll(/<t\b[^>]*>([\s\S]*?)<\/t>/g)].map((m) => m[1]).join(""))));
}

function sheetTargets(p) {
  const wb = p.get("xl/workbook.xml").toString("utf8");
  const rels = p.get("xl/_rels/workbook.xml.rels").toString("utf8");
  const relMap = Object.fromEntries(blocks(rels, "Relationship").map((b) => [attrs(b).Id, attrs(b).Target]));
  const sheets = blocks(wb, "sheet").map((b) => {
    const a = attrs(b);
    const target = relMap[a["r:id"]];
    return { name: a.name, part: target.startsWith("/") ? target.slice(1) : `xl/${target}` };
  });
  const definedNames = blocks(wb, "definedName").map((b) => `${attrs(b).name}|${attrs(b).localSheetId ?? ""}|${decode(b.replace(/<[^>]+>/g, ""))}`).sort();
  return { sheets, definedNames };
}

export function colRange(col) {
  let n = 0;
  for (const ch of col) n = n * 26 + ch.charCodeAt(0) - 64;
  return n;
}

function sheetModel(xml, sst, xfs) {
  const cells = new Map();
  for (const m of xml.matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
    const a = attrs(m[1]);
    const inner = m[2] ?? "";
    const v = /<v>([\s\S]*?)<\/v>/.exec(inner)?.[1];
    const f = /<f\b[^>]*>([\s\S]*?)<\/f>/.exec(inner)?.[1] ?? (/<f\b[^>]*\/>/.test(inner) ? "(shared)" : undefined);
    let value = v === undefined ? null : decode(v);
    if (a.t === "s" && value !== null) value = sst[Number(value)] ?? null;
    if (a.t === "inlineStr") value = unescapeX(decode([...inner.matchAll(/<t\b[^>]*>([\s\S]*?)<\/t>/g)].map((x) => x[1]).join("")));
    if (a.t === "b" && value !== null) value = value === "1" ? "TRUE" : "FALSE";
    // XML 파서는 글자 속 CRLF 를 LF 로 읽는다(엑셀도 같다) — 그래서 LF 로 맞춰 비교한다
    const shown = f !== undefined ? `=${decode(f)}` : value;
    cells.set(a.r, { value: typeof shown === "string" ? shown.replace(/\r\n?/g, "\n") : shown, style: xfs[Number(a.s ?? 0)] ?? xfs[0] ?? "" });
  }
  const merges = blocks(xml, "mergeCell").map((b) => attrs(b).ref).sort();
  const cols = {};
  for (const b of blocks(xml, "col")) {
    const a = attrs(b);
    for (let c = Number(a.min); c <= Number(a.max); c++) cols[c] = `${Number(a.width ?? 0).toFixed(2)}|${a.hidden === "1" || a.hidden === "true" ? "hidden" : ""}`;
  }
  const rows = {};
  for (const b of xml.matchAll(/<row\b([^>]*)>/g)) {
    const a = attrs(b[1]);
    if (a.ht) rows[a.r] = `${Number(a.ht).toFixed(2)}|${a.hidden === "1" ? "hidden" : ""}`;
  }
  // 인쇄 설정: 값이 기본값인 속성과 printerSettings 관계(r:id)는 빼고, 여백은 수로 비교한다
  const DEFAULTS = { copies: "1", firstPageNumber: "1", useFirstPageNumber: "1", fitToWidth: "1", fitToHeight: "1", horizontalDpi: "4294967295", verticalDpi: "4294967295" };
  const print = ["pageSetup", "pageMargins", "printOptions"].map((t) => {
    const tag = xml.match(new RegExp(`<${t}\\b[^>]*\\/?>`))?.[0];
    if (!tag) return "";
    const a = attrs(tag);
    delete a["r:id"];
    for (const [k, v] of Object.entries(DEFAULTS)) if (a[k] === v) delete a[k];
    for (const k of Object.keys(a)) if (/^-?\d+\.\d+$/.test(a[k])) a[k] = Number(a[k]).toFixed(6);
    return `${t} ${JSON.stringify(Object.fromEntries(Object.entries(a).sort()))}`;
  });
  return { cells, merges, cols, rows, print };
}

const sortAddr = (a, b) => {
  const [, ca, ra] = /^([A-Z]+)(\d+)$/.exec(a);
  const [, cb, rb] = /^([A-Z]+)(\d+)$/.exec(b);
  return Number(ra) - Number(rb) || colRange(ca) - colRange(cb);
};

export function compareXlsx(beforePath, afterPath, intended = []) {
  const before = parts(beforePath);
  const after = parts(afterPath);
  const lostParts = [...before.keys()].filter((k) => !after.has(k)).sort();
  const addedParts = [...after.keys()].filter((k) => !before.has(k)).sort();
  const sameBytesParts = [...before.raw.keys()].filter((k) => after.raw.has(k) && before.raw.get(k).equals(after.raw.get(k))).length;
  const xfsB = styles(before.get("xl/styles.xml"));
  const xfsA = styles(after.get("xl/styles.xml"));
  const sstB = sharedStrings(before.get("xl/sharedStrings.xml"));
  const sstA = sharedStrings(after.get("xl/sharedStrings.xml"));
  const wbB = sheetTargets(before);
  const wbA = sheetTargets(after);
  const intendedSet = new Set(intended);
  const sheets = [];
  for (const s of wbB.sheets) {
    const t = wbA.sheets.find((x) => x.name === s.name);
    if (!t) {
      sheets.push({ name: s.name, missing: true });
      continue;
    }
    const mb = sheetModel(before.get(s.part).toString("utf8"), sstB, xfsB);
    const ma = sheetModel(after.get(t.part).toString("utf8"), sstA, xfsA);
    const addrs = [...new Set([...mb.cells.keys(), ...ma.cells.keys()])].sort(sortAddr);
    const valueChanged = [];
    const styleChanged = [];
    for (const addr of addrs) {
      const b = mb.cells.get(addr) ?? { value: null, style: xfsB[0] ?? "" };
      const a = ma.cells.get(addr) ?? { value: null, style: xfsA[0] ?? "" };
      if ((b.value ?? "") !== (a.value ?? "")) valueChanged.push(addr);
      if (b.style !== a.style) styleChanged.push(addr);
    }
    const colKeys = [...new Set([...Object.keys(mb.cols), ...Object.keys(ma.cols)])];
    const colsChanged = colKeys.filter((k) => mb.cols[k] !== ma.cols[k]).map(Number).sort((x, y) => x - y);
    const rowKeys = [...new Set([...Object.keys(mb.rows), ...Object.keys(ma.rows)])];
    const rowsChanged = rowKeys.filter((k) => mb.rows[k] !== ma.rows[k]).map(Number).sort((x, y) => x - y);
    sheets.push({
      name: s.name,
      cellsCompared: addrs.length,
      valueChanged,
      unexpectedValueChanged: intended.length ? valueChanged.filter((a) => !intendedSet.has(a)) : null,
      styleChanged,
      mergesBefore: mb.merges.length,
      mergesAfter: ma.merges.length,
      mergesSame: JSON.stringify(mb.merges) === JSON.stringify(ma.merges),
      colsChanged,
      cols: { before: mb.cols, after: ma.cols },
      rowHeightsChanged: rowsChanged,
      printSame: JSON.stringify(mb.print) === JSON.stringify(ma.print),
      print: { before: mb.print, after: ma.print }
    });
  }
  return {
    parts: { before: before.size, after: after.size, lost: lostParts, added: addedParts, sameBytes: sameBytesParts },
    definedNames: { before: wbB.definedNames, after: wbA.definedNames, same: JSON.stringify(wbB.definedNames) === JSON.stringify(wbA.definedNames) },
    sheets
  };
}

if (process.argv[1] && process.argv[1].endsWith("compare-xlsx.mjs")) {
  const [beforePath, afterPath, ...rest] = process.argv.slice(2);
  const intended = rest.includes("--intended") ? rest[rest.indexOf("--intended") + 1].split(",") : [];
  const out = compareXlsx(beforePath, afterPath, intended);
  if (rest.includes("--json")) writeFileSync(rest[rest.indexOf("--json") + 1], JSON.stringify(out, null, 1));
  console.log(JSON.stringify({ parts: out.parts, definedNamesSame: out.definedNames.same, sheets: out.sheets.map((s) => ({ ...s, print: undefined })) }, null, 1));
}
