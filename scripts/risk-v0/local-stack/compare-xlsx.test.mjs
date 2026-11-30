// 비교기 자체 시험 — node --test scripts/risk-v0/local-stack/compare-xlsx.test.mjs
// 합성 부품만 쓴다. 접두(x:)·BOM·숫자 문자 참조를 모르면 시트를 0개로 보고 「차이 없음」으로 공허하게 통과한다.
import { test } from "node:test";
import assert from "node:assert/strict";
import AdmZip from "adm-zip";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { compareXlsx } from "./compare-xlsx.mjs";

const MAIN = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
const R = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const BOM = "﻿";

function book({ prefixed, sstText, a2 }) {
  const p = prefixed ? "x:" : "";
  const ns = prefixed ? `xmlns:x="${MAIN}"` : `xmlns="${MAIN}"`;
  const head = prefixed ? BOM : "";
  return {
    "[Content_Types].xml": `<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>`,
    "xl/workbook.xml": `${head}<${p}workbook ${ns} xmlns:r="${R}"><${p}sheets><${p}sheet name="평가표" sheetId="1" r:id="rId1"/></${p}sheets></${p}workbook>`,
    "xl/_rels/workbook.xml.rels": `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${R}/worksheet" Target="worksheets/sheet1.xml"/></Relationships>`,
    "xl/sharedStrings.xml": `${head}<${p}sst ${ns} count="1" uniqueCount="1"><${p}si><${p}t>${sstText}</${p}t></${p}si></${p}sst>`,
    "xl/styles.xml": `${head}<${p}styleSheet ${ns}><${p}cellXfs count="1"><${p}xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></${p}cellXfs></${p}styleSheet>`,
    "xl/worksheets/sheet1.xml": `${head}<${p}worksheet ${ns}><${p}sheetData><${p}row r="1"><${p}c r="A1" t="s"><${p}v>0</${p}v></${p}c></${p}row><${p}row r="2"><${p}c r="A2" t="inlineStr"><${p}is><${p}t>${a2}</${p}t></${p}is></${p}c></${p}row></${p}sheetData><${p}mergeCells count="1"><${p}mergeCell ref="B1:C1"/></${p}mergeCells></${p}worksheet>`
  };
}

function write(dir, name, files) {
  const zip = new AdmZip();
  for (const [k, v] of Object.entries(files)) zip.addFile(k, Buffer.from(v, "utf8"));
  const path = join(dir, name);
  writeFileSync(path, zip.toBuffer());
  return path;
}

test("x: 접두·BOM·숫자 문자 참조 — 같은 내용이면 차이 0, 시트·칸은 실제로 센다", () => {
  const dir = mkdtempSync(join(tmpdir(), "cmpx-"));
  const before = write(dir, "b.xlsx", book({ prefixed: true, sstText: "줄1&#10;줄2", a2: "가_x000D_나" }));
  const after = write(dir, "a.xlsx", book({ prefixed: false, sstText: "줄1\n줄2", a2: "가\r나" }));
  const out = compareXlsx(before, after);
  assert.equal(out.sheets.length, 1);
  assert.ok(out.sheets[0].cellsCompared >= 2, `cellsCompared=${out.sheets[0].cellsCompared}`);
  assert.equal(out.sheets[0].mergesBefore, 1);
  assert.deepEqual(out.sheets[0].valueChanged, []);
});

test("음성 대조 — 값이 다르면 잡는다", () => {
  const dir = mkdtempSync(join(tmpdir(), "cmpx-"));
  const before = write(dir, "b.xlsx", book({ prefixed: true, sstText: "줄1", a2: "가" }));
  const after = write(dir, "a.xlsx", book({ prefixed: false, sstText: "줄1", a2: "다" }));
  assert.deepEqual(compareXlsx(before, after).sheets[0].valueChanged, ["A2"]);
});
