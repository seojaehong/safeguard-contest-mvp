// 점검 답 → 위험성평가표 초안 수락 시험(270101, 구현과 분리된 QA). 명세만 보고 썼다.
import JSZip from "jszip";
import { Workbook, type Cell, type Worksheet } from "exceljs";
import { describe, expect, it, vi } from "vitest";
import { COLD_CHECK_AREAS } from "@/lib/cold-check/content";
import { FACTORY_CHECK_AREAS } from "@/lib/factory-check/content";
import { CHECK_HAZARDS } from "@/lib/factory-check/hazards";
import { buildLedgerDraftWorkbook, ledgerDraftRows } from "@/lib/factory-check/ledger-draft";
import type { ExtractXlsxRowsResult } from "@/lib/risk-v0/office-contract";
import { proposeFromExtract } from "@/lib/risk-v0/proposal";
import { buildRowDrafts, numberToCol } from "@/lib/risk-v0/sheet-binding";

type State = Parameters<typeof ledgerDraftRows>[0];
type Areas = Parameters<typeof ledgerDraftRows>[1];
type Row = ReturnType<typeof ledgerDraftRows>[number];
type Reply = "yes" | "no" | "unsure" | "skip";
type ItemInfo = { area: string; id: string; question: string; fix: string; articles: string[] };

const factory: Areas = FACTORY_CHECK_AREAS;
const cold: Areas = COLD_CHECK_AREAS;
const sets: readonly (readonly [string, Areas])[] = [["제조업 6+1", factory], ["한파", cold]];
const replies = ["yes", "no", "unsure"] as const;
const rowKeys = ["control", "harm", "hazard", "laws", "measure", "note", "task"];
const forbidden = /감독통과|면제|적법|이행됨|확률|적중률|노무사/u;

const norm = (value: string) => value.replace(/\s+/gu, "");

function itemsOf(areas: Areas): ItemInfo[] {
  const list: ItemInfo[] = [];
  for (const area of areas) {
    for (const item of area.items) {
      list.push({ area: area.id, id: item.id, question: item.question, fix: item.fix, articles: item.laws.map(law => law.article) });
    }
  }
  return list;
}

function areaIds(areas: Areas): string[] {
  const ids: string[] = [];
  for (const area of areas) ids.push(area.id);
  return ids;
}

function everyAnswer(areas: Areas, reply: Reply): State {
  return { areas: areaIds(areas), answers: Object.fromEntries(itemsOf(areas).map(item => [item.id, reply])) };
}

/** 명세 1: 고른 영역의 yes/no/unsure 문항만, 문항(목록) 순서대로 */
function expectedIds(state: State, areas: Areas): string[] {
  return itemsOf(areas)
    .filter(item => state.areas.includes(item.area))
    .filter(item => {
      const reply = state.answers[item.id];
      return reply === "yes" || reply === "no" || reply === "unsure";
    })
    .map(item => item.id);
}

function hazardOf(id: string): string {
  const entry = CHECK_HAZARDS[id];
  expect(entry, `${id} 위험요인`).toBeDefined();
  return entry?.hazard ?? "";
}

function itemOf(areas: Areas, id: string): ItemInfo {
  const found = itemsOf(areas).find(item => item.id === id);
  expect(found, id).toBeDefined();
  return found ?? { area: "", id, question: "", fix: "", articles: [] };
}

const cellText = (cell: Cell): string => (cell.text ?? "").trim();
const taskHeader = /^작업(?:명|내용)?(?:\(.*\))?$/u;

function rowTexts(sheet: Worksheet, row: number): string[] {
  const texts: string[] = [];
  for (let column = 1; column <= sheet.columnCount; column++) {
    const cell = sheet.getRow(row).findCell(column);
    texts.push(cell ? cellText(cell) : "");
  }
  return texts;
}

type Table = {
  sheet: Worksheet;
  header: number;
  notice: string;
  labels: string[];
  data: number[];
  column: (test: (label: string) => boolean) => number[];
  text: (row: number, column: number) => string;
};

function readTable(book: Workbook): Table {
  expect(book.worksheets.map(sheet => sheet.name)).toEqual(["위험성평가표"]);
  const sheet = book.worksheets[0];
  let header = 0;
  let taskColumn = 0;
  for (let row = 1; row <= sheet.rowCount && header === 0; row++) {
    const cells = rowTexts(sheet, row).map(norm);
    const task = cells.findIndex(cell => taskHeader.test(cell));
    if (task >= 0 && cells.some(cell => cell.includes("유해·위험요인"))) {
      header = row;
      taskColumn = task + 1;
    }
  }
  expect(header, "「작업」과 「유해·위험요인」이 있는 머리글 줄").toBeGreaterThan(0);
  // 세로로 합친 머리글(위험성 → 가능성·중대성 등)은 아래 줄까지 머리글로 본다
  let last = header;
  while (last < sheet.rowCount && taskHeader.test(norm(cellText(sheet.getRow(last + 1).getCell(taskColumn))))) last++;
  const labels: string[] = [];
  for (let column = 1; column <= sheet.columnCount; column++) {
    const parts: string[] = [];
    for (let row = header; row <= last; row++) {
      const part = norm(cellText(sheet.getRow(row).getCell(column)));
      if (part && !parts.includes(part)) parts.push(part);
    }
    labels.push(parts.join(""));
  }
  const hazardColumn = labels.findIndex(label => label.includes("유해·위험요인")) + 1;
  const data: number[] = [];
  for (let row = last + 1; row <= sheet.rowCount && cellText(sheet.getRow(row).getCell(hazardColumn)); row++) data.push(row);
  const notice = Array.from({ length: header - 1 }, (_, index) => rowTexts(sheet, index + 1).join(" ")).join("\n");
  return {
    sheet,
    header,
    notice,
    labels,
    data,
    column: test => labels.flatMap((label, index) => (test(label) ? [index + 1] : [])),
    text: (row, column) => cellText(sheet.getRow(row).getCell(column)),
  };
}

async function build(rows: Row[]) {
  const built = await buildLedgerDraftWorkbook(rows);
  const bytes = Buffer.from(await built.xlsx.writeBuffer());
  const book = new Workbook();
  await book.xlsx.load(Uint8Array.from(bytes).buffer);
  return { built, bytes, book, table: readTable(book) };
}

async function fileText(bytes: Buffer): Promise<string> {
  const zip = await JSZip.loadAsync(bytes);
  const parts = await Promise.all(
    Object.values(zip.files).filter(file => !file.dir && /\.(?:xml|rels)$/u.test(file.name)).map(file => file.async("string")),
  );
  return parts.join("\n");
}

const isBlank = (value: string) => value === "";
const riskColumns = (label: string) => /위험성|허용|담당|예정|완료/u.test(label);

describe("명세 1 — 어떤 문항이 줄이 되나", () => {
  it("고른 영역의 yes·no·unsure 문항만 목록 순서대로 나오고 skip·답 없음·고르지 않은 영역·모르는 문항은 없다", () => {
    const state: State = {
      areas: ["lockout", "crane"],
      answers: { C1: "yes", C2: "no", C3: "unsure", C4: "skip", L1: "no", L2: "skip", L3: "unsure", F1: "yes", I1: "no", Z9: "yes" },
    };
    const rows = ledgerDraftRows(state, factory);
    const ids = expectedIds(state, factory);
    expect(ids).toEqual(["C1", "C2", "C3", "L1", "L3"]);
    expect(rows.map(row => row.hazard)).toEqual(ids.map(hazardOf));
  });

  it("한파 영역에서도 같은 규칙이고, skip 이 없는 문항에 온 skip 도 줄이 되지 않는다", () => {
    const state: State = {
      areas: ["emergency", "clothes", "hours"],
      answers: { K1: "unsure", K2: "skip", K3: "yes", K7: "no", K8: "skip", K9: "yes", K10: "yes", K11: "no" },
    };
    const rows = ledgerDraftRows(state, cold);
    expect(expectedIds(state, cold)).toEqual(["K1", "K7", "K9", "K10", "K11"]);
    expect(rows.map(row => row.hazard)).toEqual(["K1", "K7", "K9", "K10", "K11"].map(hazardOf));
  });

  it("고른 영역이 없거나 답이 하나도 없으면 빈 목록이다", () => {
    for (const [name, areas] of sets) {
      expect(ledgerDraftRows({ areas: [], answers: everyAnswer(areas, "no").answers }, areas), name).toEqual([]);
      expect(ledgerDraftRows({ areas: areaIds(areas), answers: {} }, areas), name).toEqual([]);
      expect(ledgerDraftRows(everyAnswer(areas, "skip"), areas), name).toEqual([]);
    }
  });

  it("모든 문항에 답하면 문항 수만큼 줄이 나오고, 줄은 명세의 일곱 칸만 가지며 작업·근거가 문항과 맞는다", () => {
    for (const [name, areas] of sets) {
      for (const reply of replies) {
        const rows = ledgerDraftRows(everyAnswer(areas, reply), areas);
        const items = itemsOf(areas);
        expect(rows, `${name} ${reply}`).toHaveLength(items.length);
        rows.forEach((row, index) => {
          const item = items[index];
          expect(Object.keys(row).sort(), item.id).toEqual(rowKeys);
          expect(row.hazard, item.id).toBe(hazardOf(item.id));
          expect(row.task.trim(), `${item.id} 작업`).not.toBe("");
          const laws = JSON.stringify(row.laws);
          for (const article of item.articles) expect(laws, `${item.id} 근거 ${article}`).toContain(article);
        });
      }
    }
  });
});

describe("명세 2·3 — 답별 칸", () => {
  it("no 는 개선대책 = 문항의 fix, 현재 안전조치는 빈칸", () => {
    for (const [name, areas] of sets) {
      const rows = ledgerDraftRows(everyAnswer(areas, "no"), areas);
      rows.forEach((row, index) => {
        const item = itemsOf(areas)[index];
        expect(row.measure, `${name} ${item.id}`).toBe(item.fix);
        expect(row.control, `${name} ${item.id}`).toBe("");
      });
    }
  });

  it("yes 는 현재 안전조치가 채워지고 개선대책은 빈칸", () => {
    for (const [name, areas] of sets) {
      const rows = ledgerDraftRows(everyAnswer(areas, "yes"), areas);
      rows.forEach((row, index) => {
        const id = itemsOf(areas)[index].id;
        expect(row.control.trim(), `${name} ${id}`).not.toBe("");
        expect(row.measure, `${name} ${id}`).toBe("");
      });
    }
  });

  it("unsure 는 현재 안전조치·개선대책이 모두 빈칸이고 비고로 현장 확인이 필요함을 알린다", () => {
    for (const [name, areas] of sets) {
      const rows = ledgerDraftRows(everyAnswer(areas, "unsure"), areas);
      rows.forEach((row, index) => {
        const id = itemsOf(areas)[index].id;
        expect(row.control, `${name} ${id}`).toBe("");
        expect(row.measure, `${name} ${id}`).toBe("");
        expect(norm(row.note), `${name} ${id}`).toMatch(/현장/u);
        expect(norm(row.note), `${name} ${id}`).toMatch(/확인/u);
      });
    }
  });

  it.each(replies)("파일에서 %s 답의 줄: 위험요인·현재 안전조치·개선대책·비고가 줄 값대로이고 위험성·허용 가능 여부·개선 후 위험성·담당자·개선 예정일·개선 완료일은 비어 있다", async reply => {
    for (const [name, areas] of sets) {
      const rows = ledgerDraftRows(everyAnswer(areas, reply), areas);
      const { table } = await build(rows);
      expect(table.data, `${name} 내용 줄 수`).toHaveLength(rows.length);
      const [hazard] = table.column(label => label.includes("유해·위험요인"));
      const [task] = table.column(label => taskHeader.test(label));
      const control = table.column(label => label.includes("현재안전조치"));
      const measure = table.column(label => label === "개선대책");
      const empty = table.column(riskColumns);
      expect(control, "현재 안전조치 칸").toHaveLength(1);
      expect(measure, "개선대책 칸").toHaveLength(1);
      expect(table.column(label => label === "허용가능여부"), "허용 가능 여부 칸").toHaveLength(1);
      expect(empty.length, "위험성·허용 가능 여부·담당자 칸").toBeGreaterThanOrEqual(3);
      table.data.forEach((line, index) => {
        const row = rows[index];
        const where = `${name} ${reply} ${line}행`;
        expect(table.text(line, hazard), where).toBe(row.hazard);
        const shownTask = table.text(line, task);
        expect(shownTask === row.task || (shownTask === "" && index > 0 && rows[index - 1].task === row.task), `${where} 작업`).toBe(true);
        expect(table.text(line, control[0]), `${where} 현재 안전조치`).toBe(row.control);
        expect(table.text(line, measure[0]), `${where} 개선대책`).toBe(row.measure);
        if (row.note.trim()) expect(norm(rowTexts(table.sheet, line).join("")), `${where} 비고`).toContain(norm(row.note));
        for (const column of empty) expect(table.text(line, column), `${where} ${table.labels[column - 1]}`).toBe("");
      });
    }
  });
});

describe("명세 4·5 — 시트 모양", () => {
  it.each(sets)("%s 초안 머리글 위에 기록 항목이 한 번씩 있고 각각의 값 칸은 비어 있다", async (_, areas) => {
    const { table: { sheet, header } } = await build(ledgerDraftRows(everyAnswer(areas, "no"), areas));
    const fields = ["사업장", "위험성평가 실시일", "위험성평가 담당자", "참여 근로자", "참여 근로자대표"];
    const found: string[] = [];
    const values = new Set<string>();
    for (let row = 1; row < header; row++) {
      const line = sheet.getRow(row);
      line.eachCell((cell, column) => {
        if (cell.master !== cell || !fields.includes(cell.text)) return;
        found.push(cell.text);
        let next = column + 1;
        while (line.findCell(next)?.master === cell) next++;
        const value = line.findCell(next);
        if (!value || value.master !== value) throw new Error(`${cell.text} 오른쪽에 독립된 값 칸이 없습니다`);
        expect([null, ""], `${cell.text} 값 칸 ${value.address}`).toContain(value.value);
        values.add(value.address);
      });
    }
    expect(found.sort()).toEqual(fields.sort());
    expect(values.size, "서로 다른 값 칸").toBe(fields.length);
  });

  it("시트 하나 「위험성평가표」, 위에 초안 안내, 머리글 14개, 내용 줄 아래 빈 줄", async () => {
    const state: State = { areas: ["crane", "fire"], answers: { C1: "yes", C2: "no", C3: "unsure", I1: "no", I2: "yes" } };
    const rows = ledgerDraftRows(state, factory);
    const { built, table } = await build(rows);
    expect(built).toBeInstanceOf(Workbook);
    expect(built.worksheets.map(sheet => sheet.name)).toEqual(["위험성평가표"]);

    const notice = norm(table.notice);
    expect(notice, "초안").toMatch(/초안/u);
    expect(notice, "작업하는 사람과 함께 정하기").toMatch(/작업하는사람/u);
    expect(notice, "작업하는 사람과 함께 정하기").toMatch(/함께정/u);
    // 「점검하지 않은 기계와 작업의 위험도 … 더해」처럼 사이에 말이 끼어도 한 문장 안이면 된다
    expect(notice, "점검하지 않은 작업도 더하기").toMatch(/점검하지않은[^.]*작업[^.]*(?:더하|더해|추가|넣)/u);

    expect(rowTexts(table.sheet, table.header)).toEqual([
      "번호", "작업", "유해·위험요인", "재해형태", "관련 근거", "현재 안전조치", "위험성", "허용 가능 여부",
      "개선대책", "개선 후 위험성", "담당자", "개선 예정일", "개선 완료일", "비고",
    ]);

    expect(table.data).toHaveLength(rows.length);
    const last = table.data[table.data.length - 1];
    expect(table.sheet.rowCount, "내용 줄 아래에 줄이 있다").toBeGreaterThan(last);
    const blank = rowTexts(table.sheet, last + 1);
    expect(blank.every(isBlank), `빈 줄 ${last + 1}행: ${blank.join(" | ")}`).toBe(true);
    const [hazard] = table.column(label => label.includes("유해·위험요인"));
    const hasBorder = (cell: Cell) => Boolean(cell.border && (cell.border.top || cell.border.bottom || cell.border.left || cell.border.right));
    if (hasBorder(table.sheet.getRow(last).getCell(hazard))) {
      expect(hasBorder(table.sheet.getRow(last + 1).getCell(hazard)), "빈 줄도 표 선이 있어 적을 수 있다").toBe(true);
    }
  });
});

it("초안을 다시 올리면 문항별 개선대책·허용 가능 여부·개선 예정일·개선 완료일이 각각 그대로 읽힌다", async () => {
  const rows = ledgerDraftRows({ areas: ["crane"], answers: { C1: "yes", C2: "no", C3: "unsure" } }, factory);
  const { book, table } = await build(rows);
  const labels = rowTexts(table.sheet, table.header);
  const column = labels.indexOf("허용 가능 여부") + 1;
  const due = labels.indexOf("개선 예정일") + 1;
  const completed = labels.indexOf("개선 완료일") + 1;
  expect(column).toBeGreaterThan(0);
  expect(due).toBeGreaterThan(0);
  expect(completed).toBeGreaterThan(0);
  expect(table.data).toHaveLength(3);
  table.sheet.getCell(table.data[0], column).value = "허용";
  table.sheet.getCell(table.data[1], column).value = "불가";
  table.sheet.getCell(table.data[1], due).value = "2027-01-09";
  table.sheet.getCell(table.data[1], completed).value = "2027-01-08";

  // Preserve the physical first row and merges so the importer has to find the header itself.
  const saved = new Workbook();
  await saved.xlsx.load(await book.xlsx.writeBuffer());
  const sheet = saved.worksheets[0];
  const headers = Array.from({ length: sheet.columnCount }, (_, index) => {
    const cell = sheet.getCell(1, index + 1);
    return cell.master === cell && cell.text ? cell.text : numberToCol(index + 1);
  });
  const extract: ExtractXlsxRowsResult = {
    ok: true, sheet: sheet.name, headers, warnings: [],
    rows: Array.from({ length: sheet.rowCount - 1 }, (_, index) => {
      const rowNumber = index + 2;
      const cells = Object.fromEntries(headers.map((key, col) => {
        const cell = sheet.getCell(rowNumber, col + 1);
        const raw = typeof cell.value === "number" || typeof cell.value === "string" ? cell.value : null;
        return [key, cell.master === cell ? { cell: cell.address, raw }
          : { cell: cell.address, raw: null, mergedFrom: cell.master.address }];
      }));
      return { rowNumber, cells };
    }),
  };
  const info = { name: sheet.name, dims: `A1:${numberToCol(sheet.columnCount)}${sheet.rowCount}`, merges: sheet.model.merges };
  const proposal = proposeFromExtract(info, extract);
  expect(proposal.binding.columns).toEqual(expect.arrayContaining([
    expect.objectContaining({ header: "개선대책", target: "field:controlMeasure" }),
    expect.objectContaining({ header: "허용 가능 여부", target: "acceptable" }),
    expect.objectContaining({ header: "개선 예정일", target: "field:due" }),
    expect.objectContaining({ header: "개선 완료일", target: "field:completedDate" }),
  ]));
  const drafts = buildRowDrafts(extract, proposal.binding, { fileSha256: "0".repeat(64), adoptedRows: proposal.rows.adopted });
  expect(drafts.map(({ fields, acceptable }) => [fields.hazard, fields.controlMeasure, acceptable])).toEqual([
    [hazardOf("C1"), "", "acceptable"],
    [hazardOf("C2"), itemOf(factory, "C2").fix, "unacceptable"],
    [hazardOf("C3"), "", "unknown"],
  ]);
  expect(drafts.map(({ fields }) => [fields.due, fields.completedDate])).toEqual([
    ["", ""],
    ["2027-01-09", "2027-01-08"],
    ["", ""],
  ]);
});

describe("명세 6 — 위험요인 문장", () => {
  it("43문항 모두 위험요인 문장이 있고 서로 다르며 질문·지시문이 아니다", () => {
    const all = [...itemsOf(factory), ...itemsOf(cold)];
    expect(all).toHaveLength(43);
    expect(Object.keys(CHECK_HAZARDS).sort()).toEqual(all.map(item => item.id).sort());
    const hazards: string[] = [];
    for (const [, areas] of sets) hazards.push(...ledgerDraftRows(everyAnswer(areas, "no"), areas).map(row => row.hazard));
    expect(hazards).toHaveLength(43);
    expect(new Set(hazards).size).toBe(43);
    hazards.forEach((hazard, index) => {
      const item = all[index];
      const text = norm(hazard);
      expect(text, item.id).not.toBe("");
      expect(text, item.id).not.toBe(norm(item.question));
      expect(text, `${item.id} 질문`).not.toMatch(/[?？]/u);
      expect(text, `${item.id} 질문·지시`).not.toMatch(/(?:요|시오|하라|할것|나\?|까)[.!]?$/u);
    });
  });
});

describe("명세 7·8 — 금지어와 네트워크", () => {
  it("줄의 문장과 파일 전체에 금지어가 없고, 만드는 동안 fetch 를 부르지 않는다", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(() => Promise.reject(new Error("fetch 금지")));
    try {
      for (const [name, areas] of sets) {
        for (const reply of replies) {
          const rows = ledgerDraftRows(everyAnswer(areas, reply), areas);
          expect(norm(JSON.stringify(rows)), `${name} ${reply} 줄`).not.toMatch(forbidden);
          const { bytes } = await build(rows);
          const xml = await fileText(bytes);
          expect(norm(xml), `${name} ${reply} 파일`).not.toMatch(forbidden);
          const words = norm(xml.replace(/<[^>]*>/gu, ""));
          expect(words, `${name} ${reply} 파일 글자`).not.toMatch(forbidden);
          expect(words, `${name} ${reply} 옛 칸 이름`).not.toMatch(/감소대책|허용여부/u);
        }
      }
      expect(fetchSpy).not.toHaveBeenCalled();
    } finally {
      fetchSpy.mockRestore();
    }
  });
});
