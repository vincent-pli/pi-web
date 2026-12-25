import assert from "node:assert/strict";
import test from "node:test";
import { XLSX_PREVIEW_MAX_COLS, XLSX_PREVIEW_MAX_ROWS, parseXlsxPreview } from "./xlsx-preview.ts";

const mod = await import("exceljs");
const ExcelJS = mod.default ?? mod;

/** Builds a workbook the test describes and hands back its bytes. */
async function workbookBytes(build) {
  const workbook = new ExcelJS.Workbook();
  build(workbook);
  const buffer = Buffer.from(await workbook.xlsx.writeBuffer());
  return buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength);
}

test("a sheet's rows arrive as display text, a formula with its cached result", async () => {
  const bytes = await workbookBytes((workbook) => {
    const sheet = workbook.addWorksheet("数据");
    sheet.getCell("A1").value = "姓名";
    sheet.getCell("B1").value = "数量";
    sheet.getCell("A2").value = "张三";
    sheet.getCell("B2").value = 1234.567;
    sheet.getCell("B2").numFmt = "#,##0.00";
    sheet.getCell("C2").value = { formula: "1+2", result: 3 };
    sheet.getCell("D2").value = new Date(2026, 0, 5);
    sheet.getCell("D2").numFmt = "yyyy-mm-dd";
  });
  const { sheets } = await parseXlsxPreview(bytes);
  assert.equal(sheets.length, 1);
  assert.equal(sheets[0].name, "数据");
  assert.deepEqual(sheets[0].rows, [
    ["姓名", "数量", "", ""],
    ["张三", "1,234.57", "3", "2026-01-05"],
  ]);
  assert.equal(sheets[0].truncated, false);
});

test("dates and percentages follow the number format's tokens", async () => {
  const bytes = await workbookBytes((workbook) => {
    const sheet = workbook.addWorksheet("s");
    const time = sheet.getCell("A1");
    time.value = new Date(2026, 0, 5, 14, 30, 9);
    time.numFmt = "yyyy-mm-dd HH:nn:ss";
    const percent = sheet.getCell("A2");
    percent.value = 0.25;
    percent.numFmt = "0%";
    const twelve = sheet.getCell("A3");
    twelve.value = new Date(2026, 0, 5, 9, 5);
    twelve.numFmt = "h:mm AM/PM";
  });
  const { sheets } = await parseXlsxPreview(bytes);
  assert.deepEqual(sheets[0].rows.map((row) => row[0]), ["2026-01-05 14:30:09", "25%", "9:05 AM"]);
});

test("general numbers and booleans keep their plain form", async () => {
  const bytes = await workbookBytes((workbook) => {
    const sheet = workbook.addWorksheet("s");
    sheet.getCell("A1").value = 1234.567;
    sheet.getCell("A2").value = true;
    sheet.getCell("A3").value = 0;
  });
  const { sheets } = await parseXlsxPreview(bytes);
  assert.deepEqual(sheets[0].rows.map((row) => row[0]), ["1234.567", "TRUE", "0"]);
});

test("rich text is read as its plain text", async () => {
  const bytes = await workbookBytes((workbook) => {
    const sheet = workbook.addWorksheet("s");
    sheet.getCell("A1").value = { richText: [{ text: "a " }, { text: "b" }] };
  });
  const { sheets } = await parseXlsxPreview(bytes);
  assert.equal(sheets[0].rows[0][0], "a b");
});

test("rows and columns are capped per sheet, the cap noted", async () => {
  const bytes = await workbookBytes((workbook) => {
    const tall = workbook.addWorksheet("tall");
    for (let row = 1; row <= XLSX_PREVIEW_MAX_ROWS + 1; row += 1) {
      tall.getCell(`A${row}`).value = row;
    }
    const wide = workbook.addWorksheet("wide");
    for (let column = 1; column <= XLSX_PREVIEW_MAX_COLS + 1; column += 1) {
      wide.getCell(1, column).value = column;
    }
  });
  const { sheets } = await parseXlsxPreview(bytes);
  assert.equal(sheets[0].rows.length, XLSX_PREVIEW_MAX_ROWS);
  assert.equal(sheets[0].truncated, true);
  assert.equal(sheets[1].rows[0].length, XLSX_PREVIEW_MAX_COLS);
  assert.equal(sheets[1].truncated, true);
});

test("an empty sheet has no rows and is not truncated", async () => {
  const bytes = await workbookBytes((workbook) => {
    workbook.addWorksheet("空表");
  });
  const { sheets } = await parseXlsxPreview(bytes);
  assert.deepEqual(sheets, [{ name: "空表", rows: [], truncated: false }]);
});

test("bytes that are not a workbook reject", async () => {
  const bytes = new Uint8Array([0x50, 0x4b, 0x03, 0x04]).buffer;
  await assert.rejects(parseXlsxPreview(bytes));
});
