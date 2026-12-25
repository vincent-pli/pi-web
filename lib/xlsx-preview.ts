// An .xlsx file as sheets of display text (components/XlsxViewer.tsx). The
// workbook is parsed in the browser (exceljs, imported on first use) so the
// server never pays for a preview. Cells are read as they display in Excel:
// the number format applied, a formula's cached result (never re-evaluated).

export const XLSX_PREVIEW_MAX_ROWS = 2000;
export const XLSX_PREVIEW_MAX_COLS = 50;

export interface XlsxSheetData {
  name: string;
  rows: string[][];
  truncated: boolean;
}

export interface XlsxPreviewData {
  sheets: XlsxSheetData[];
}

type ExcelJSModule = typeof import("exceljs");

// What a cell gives the preview: its value, the number format Excel shows it
// with, and its displayed text as the fallback.
type PreviewCell = {
  value: unknown;
  numFmt: string | undefined;
  text: string;
};

async function loadExcelJS(): Promise<ExcelJSModule> {
  const mod = (await import("exceljs")) as ExcelJSModule & { default?: ExcelJSModule };
  return mod.default ?? mod;
}

/**
 * The sheets of a workbook as rows of display text, each capped at
 * XLSX_PREVIEW_MAX_ROWS rows and XLSX_PREVIEW_MAX_COLS columns. Rejects on
 * bytes that are not a workbook.
 */
export async function parseXlsxPreview(buffer: ArrayBuffer): Promise<XlsxPreviewData> {
  const ExcelJS = await loadExcelJS();
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(buffer);
  const sheets = workbook.worksheets.map((sheet) => {
    const rows: string[][] = [];
    const truncated = sheet.rowCount > XLSX_PREVIEW_MAX_ROWS || sheet.columnCount > XLSX_PREVIEW_MAX_COLS;
    const columns = Math.min(sheet.columnCount, XLSX_PREVIEW_MAX_COLS);
    sheet.eachRow({ includeEmpty: false }, (row, rowNumber) => {
      if (rowNumber > XLSX_PREVIEW_MAX_ROWS) return;
      const cells: string[] = [];
      for (let column = 1; column <= columns; column += 1) {
        cells.push(formatCellValue(row.getCell(column)));
      }
      rows.push(cells);
    });
    return { name: sheet.name, rows, truncated };
  });
  return { sheets };
}

function formatCellValue(cell: PreviewCell): string {
  const value = cell.value;
  if (value === null || value === undefined) return "";
  if (typeof value === "string") return value;
  if (typeof value === "number") return formatNumber(value, cell.numFmt);
  if (typeof value === "boolean") return value ? "TRUE" : "FALSE";
  if (value instanceof Date) return formatDateTime(value, cell.numFmt);
  const objectValue = value as { richText?: Array<{ text?: string }>; formula?: unknown; result?: unknown };
  if (Array.isArray(objectValue.richText)) {
    return objectValue.richText.map((part) => part.text ?? "").join("");
  }
  if (objectValue.formula !== undefined) {
    const result = objectValue.result;
    return result === null || result === undefined ? "" : formatScalar(result, cell.numFmt);
  }
  return cell.text ?? "";
}

function formatScalar(value: unknown, numFmt: string | undefined): string {
  if (typeof value === "number") return formatNumber(value, numFmt);
  if (value instanceof Date) return formatDateTime(value, numFmt);
  if (typeof value === "boolean") return value ? "TRUE" : "FALSE";
  return String(value);
}

function formatNumber(value: number, numFmt: string | undefined): string {
  const format = (numFmt ?? "").replace(/"[^"]*"|\[[^\]]*\]/g, "").trim();
  if (format === "" || /^general$/i.test(format)) return String(value);
  const percent = format.match(/^(0*(?:\.0+)?)\s*%$/);
  if (percent) {
    const digits = (percent[1].split(".")[1] ?? "").length;
    return `${(value * 100).toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits })}%`;
  }
  const grouped = format.match(/^#?\s*,\s*##0(?:\.0+)?$/);
  if (grouped) {
    const digits = (format.split(".")[1] ?? "").length;
    return value.toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits });
  }
  return String(value);
}

const DATE_TOKENS = /[ymdhs]/i;

function formatDateTime(date: Date, numFmt: string | undefined): string {
  const format = (numFmt ?? "").replace(/"([^"]*)"/g, " ").replace(/\\./g, " ").replace(/\[[^\]]*\]/g, " ").trim();
  if (format === "" || !DATE_TOKENS.test(format)) return fixedDateTime(date);
  const hours24 = date.getHours();
  const hours12v = hours24 % 12 === 0 ? 12 : hours24 % 12;
  // Excel reads m/mm as minutes only where an hour token came before (h:mm);
  // the same letters elsewhere are the month.
  const dayPart = hours24 < 12 ? "AM" : "PM";
  let lastLetter = "";
  let out = "";
  for (const token of format.replace(/AM\/PM/i, "\u0000").match(/[a-zA-Z]+|[^a-zA-Z]+/g) ?? []) {
    const letter = token[0].toLowerCase();
    if (!/^[a-zA-Z]+$/.test(token)) {
      // The AM/PM placeholder may share its token with the space before it.
      out += token.includes("\u0000") ? token.replace(/\u0000/g, dayPart) : token;
      continue;
    }
    if (/^[ymdhsn]$/.test(letter)) {
      const value = letter === "y" ? date.getFullYear()
        : letter === "d" ? date.getDate()
          : letter === "h" ? (token[0] === "h" ? hours12v : hours24)
            : letter === "m" ? (lastLetter === "h" ? date.getMinutes() : date.getMonth() + 1)
              : letter === "n" ? date.getMinutes()
                : date.getSeconds();
      out += String(value).padStart(token.length >= 2 ? 2 : 1, "0");
    } else {
      out += token;
    }
    lastLetter = letter;
  }
  return out.replace(/\s+/g, " ").trim();
}

function pad(value: number): string {
  return String(value).padStart(2, "0");
}

function fixedDateTime(date: Date): string {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}
