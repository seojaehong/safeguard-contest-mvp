import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// lib/risk-v0 는 xlsx·pptx 를 직접 열거나 만들지 않는다. 문서 생성·읽기는 k-labor 원격 도구에 맡긴다.
const ROOT = join(process.cwd(), "lib", "risk-v0");
const FORBIDDEN = /(?:\bfrom\s*|\bimport\s*\(\s*|\brequire\s*\(\s*|\bimport\s+)["'][^"']*(?:exceljs|pptxgenjs|xlsx-builder)[^"']*["']/;

function listTs(dir: string): string[] {
  if (!existsSync(dir)) return [];
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) out.push(...listTs(full));
    else if (/\.tsx?$/.test(name)) out.push(full);
  }
  return out;
}

describe("lib/risk-v0 로컬 문서엔진 금지", () => {
  it("금지 패턴이 실제 import 문을 잡는다(자기시험)", () => {
    expect(FORBIDDEN.test('import ExcelJS from "exceljs";')).toBe(true);
    expect(FORBIDDEN.test("const P = require('pptxgenjs');")).toBe(true);
    expect(FORBIDDEN.test('import { buildXlsx } from "@/lib/xlsx-builder";')).toBe(true);
    expect(FORBIDDEN.test('await import("exceljs")')).toBe(true);
    expect(FORBIDDEN.test('import "pptxgenjs";')).toBe(true);
    expect(FORBIDDEN.test("// exceljs 는 쓰지 않는다")).toBe(false);
  });

  it("lib/risk-v0 아래 어떤 파일도 exceljs·pptxgenjs·xlsx-builder 를 import 하지 않는다", () => {
    const offenders = listTs(ROOT).filter((file) => FORBIDDEN.test(readFileSync(file, "utf8")));
    expect(offenders).toEqual([]);
  });
});
