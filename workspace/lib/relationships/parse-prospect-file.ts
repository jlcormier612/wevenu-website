import ExcelJS from "exceljs";

import {
  PROSPECT_IMPORT_MAX_BYTES,
  PROSPECT_IMPORT_MAX_CELL,
  PROSPECT_IMPORT_MAX_ROWS,
  ProspectImportError,
  parseProspectCsv,
} from "@shared/relationships/prospect-import";

export type ProspectTable = { headers: string[]; rows: Record<string, string>[] };

function cellToString(cell: ExcelJS.Cell): string {
  if (cell.value == null) return "";
  if (cell.value instanceof Date) {
    const date = cell.value;
    const yyyy = date.getUTCFullYear();
    const mm = String(date.getUTCMonth() + 1).padStart(2, "0");
    const dd = String(date.getUTCDate()).padStart(2, "0");
    return `${yyyy}-${mm}-${dd}`;
  }
  if (typeof cell.value === "object" && cell.value && "text" in cell.value) {
    return String(cell.value.text ?? "").trim();
  }
  return String(cell.text ?? cell.value).trim();
}

async function parseXlsx(bytes: Buffer): Promise<ProspectTable> {
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(bytes as unknown as ArrayBuffer);
  const sheet = workbook.worksheets[0];
  if (!sheet) return { headers: [], rows: [] };
  const headerRow = sheet.getRow(1);
  const headers: string[] = [];
  headerRow.eachCell({ includeEmpty: true }, (cell, colNumber) => {
    headers[colNumber - 1] = cellToString(cell).slice(0, 200);
  });
  const named = headers.filter(Boolean);
  const rows: Record<string, string>[] = [];
  sheet.eachRow({ includeEmpty: true }, (row, rowNumber) => {
    if (rowNumber === 1) return;
    const record: Record<string, string> = {};
    let hasValue = false;
    headers.forEach((header, index) => {
      if (!header) return;
      const value = cellToString(row.getCell(index + 1)).slice(0, PROSPECT_IMPORT_MAX_CELL);
      record[header] = value;
      if (value) hasValue = true;
    });
    if (hasValue) rows.push(record);
  });
  if (rows.length > PROSPECT_IMPORT_MAX_ROWS) {
    throw new ProspectImportError(
      `This file has ${rows.length} rows. The maximum is ${PROSPECT_IMPORT_MAX_ROWS}.`,
    );
  }
  return { headers: named, rows };
}

export async function parseProspectTable(
  filename: string,
  bytes: Buffer,
): Promise<ProspectTable> {
  if (bytes.length > PROSPECT_IMPORT_MAX_BYTES) {
    throw new ProspectImportError("File is too large.", 413);
  }
  const lower = filename.trim().toLowerCase();
  if (lower.endsWith(".csv") || lower.endsWith(".txt")) {
    return parseProspectCsv(bytes.toString("utf8"));
  }
  if (lower.endsWith(".xlsx")) {
    const table = await parseXlsx(bytes);
    if (table.headers.length === 0) {
      throw new ProspectImportError("The file has no column headings.");
    }
    return table;
  }
  throw new ProspectImportError("Upload a .csv or .xlsx file.");
}
