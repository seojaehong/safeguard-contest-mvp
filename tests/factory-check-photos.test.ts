import { expect, it } from "vitest";

import { FACTORY_CHECK_AREAS } from "@/lib/factory-check/content";
import { photoKey, type PhotoMap } from "@/lib/factory-check/photos";
import { buildRecord } from "@/lib/factory-check/record";
import { buildRecordWorkbook } from "@/lib/factory-check/record-xlsx";

const record = buildRecord({ areas: ["crane"], answers: { C1: "no", C2: "no", C3: "unsure" } }, FACTORY_CHECK_AREAS, { title: "t", fileName: "f", source: "s", lawNote: "l" });
const photo = (width: number, height: number, mark: number) => ({ bytes: new Uint8Array([0xff, 0xd8, mark, 0xff, 0xd9]).buffer, width, height });

async function placed(photos: PhotoMap) {
  const ExcelJS = (await import("exceljs")).default;
  const book = new ExcelJS.Workbook();
  await book.xlsx.load(await (await buildRecordWorkbook(record, photos)).xlsx.writeBuffer());
  const sheet = book.getWorksheet("개선 계획");
  if (!sheet) throw new Error("개선 계획 시트가 없다");
  return sheet.getImages().map(({ imageId, range }) => {
    const row = Math.floor(range.tl.row) + 1;
    let top = row;
    while (!/^\d+번$/u.test(String(sheet.getCell(top, 1).value))) top -= 1;
    return {
      mark: new Uint8Array(book.getImage(Number(imageId)).buffer as unknown as ArrayBuffer)[2],
      plan: sheet.getCell(top, 1).value,
      head: sheet.getCell(row - 1, range.tl.nativeCol < 2 ? 1 : 3).value,
      size: (range as unknown as { ext: { width: number; height: number } }).ext,
      rowHeight: (sheet.getRow(row).height * 4) / 3,
    };
  });
}

it("사진은 그 문항의 고치기 전·고친 뒤 칸에 비율대로 들어간다", async () => {
  const images = await placed({ [photoKey("C1", "before")]: photo(1280, 960, 1), [photoKey("C1", "after")]: photo(960, 1280, 2), [photoKey("C2", "after")]: photo(1280, 200, 3) });
  expect(images.map(({ mark, plan, head }) => [mark, plan, head])).toEqual([
    [1, "1번", "고치기 전 사진"],
    [2, "1번", "고친 뒤 사진"],
    [3, "2번", "고친 뒤 사진"],
  ]);
  for (const [index, ratio] of [1280 / 960, 960 / 1280, 1280 / 200].entries()) {
    const { size, rowHeight } = images[index];
    expect(Math.abs(size.width / size.height / ratio - 1)).toBeLessThan(0.03);
    expect(size.height).toBeLessThanOrEqual(rowHeight);
    expect(size.width).toBeLessThanOrEqual(301);
  }
});

it("사진이 없거나 개선 계획에 없는 문항의 사진이면 넣지 않는다", async () => {
  expect(await placed({})).toEqual([]);
  expect(await placed({ [photoKey("C4", "before")]: photo(10, 10, 9) })).toEqual([]);
});
