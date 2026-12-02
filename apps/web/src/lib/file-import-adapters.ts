import {
  assessTableHeaders,
  makeUniqueHeaders,
  parseDelimitedBytes,
  type ImportSourceFormat,
  type TabularAdapterResult,
  type TabularCell,
  type TabularRow,
} from "@super-gongik/importer";
import type { Cell, Worksheet } from "exceljs";

export interface ParsedImportFile {
  tabular: TabularAdapterResult;
  fileSha256: string;
}

export type { PositionedPdfText } from "@super-gongik/app-model/pdf-table";
export { tabularFromPositionedPdfText } from "@super-gongik/app-model/pdf-table";
import {
  tabularFromPositionedPdfText,
  type PositionedPdfText,
} from "@super-gongik/app-model/pdf-table";

export interface OcrProgress {
  page: number;
  totalPages: number;
  progress: number;
  status: string;
}

export interface ParseImportFileOptions {
  allowPdfOcr?: boolean;
  onOcrProgress?: (progress: OcrProgress) => void;
  xlsxWorksheetName?: string;
}

export interface XlsxWorksheetCandidate {
  worksheetName: string;
  headerRow: number;
  kind: "EVENTS" | "SNAPSHOT";
}

export class XlsxWorksheetSelectionRequiredError extends Error {
  readonly candidates: XlsxWorksheetCandidate[];

  constructor(candidates: XlsxWorksheetCandidate[]) {
    super(
      "휴가 내역으로 보이는 엑셀 시트가 여러 개예요. 사용할 시트를 골라 주세요.",
    );
    this.name = "XlsxWorksheetSelectionRequiredError";
    this.candidates = candidates;
  }
}

export class PdfOcrRequiredError extends Error {
  constructor() {
    super("사진으로 된 PDF예요. 글자 인식을 시작하려면 동의해 주세요.");
    this.name = "PdfOcrRequiredError";
  }
}

/** Same ceiling as the native picker (RecordImportView). */
export const MAX_IMPORT_FILE_BYTES = 10 * 1024 * 1024;
/** XLSX and HWPX are ZIP archives; bound what they may expand to. */
const MAX_ZIP_ENTRIES = 10_000;
const MAX_ZIP_EXPANDED_BYTES = 256 * 1024 * 1024;

const ZIP_TOO_LARGE =
  "압축을 풀면 너무 커지는 파일이라 열지 않았어요. 원본 파일을 확인해 주세요.";

/**
 * Reject a ZIP whose central directory declares too many entries or too many
 * uncompressed bytes, before any of it is inflated. Bytes without a ZIP end
 * record are left to the format parser, which reports them as unreadable.
 * The ZIP parser itself rejects an entry whose inflated size differs from
 * the declared one.
 */
export function assertZipExpansionWithinLimits(bytes: Uint8Array): void {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const lowest = Math.max(0, bytes.length - 22 - 0xffff);
  let end = -1;
  for (let offset = bytes.length - 22; offset >= lowest; offset -= 1) {
    if (view.getUint32(offset, true) === 0x06054b50) {
      end = offset;
      break;
    }
  }
  if (end < 0) return;

  const entries = view.getUint16(end + 10, true);
  const directoryOffset = view.getUint32(end + 16, true);
  // ZIP64 markers: sizes beyond what this importer needs.
  if (entries === 0xffff || directoryOffset === 0xffffffff) {
    throw new Error(ZIP_TOO_LARGE);
  }
  if (entries > MAX_ZIP_ENTRIES) throw new Error(ZIP_TOO_LARGE);

  let offset = directoryOffset;
  let expanded = 0;
  for (let index = 0; index < entries; index += 1) {
    if (
      offset + 46 > bytes.length ||
      view.getUint32(offset, true) !== 0x02014b50
    ) {
      return;
    }
    const size = view.getUint32(offset + 24, true);
    if (size === 0xffffffff) throw new Error(ZIP_TOO_LARGE);
    expanded += size;
    if (expanded > MAX_ZIP_EXPANDED_BYTES) throw new Error(ZIP_TOO_LARGE);
    offset +=
      46 +
      view.getUint16(offset + 28, true) +
      view.getUint16(offset + 30, true) +
      view.getUint16(offset + 32, true);
  }
}

function fileExtension(name: string) {
  const match = name.toLowerCase().match(/\.([a-z0-9]+)$/);
  return match?.[1] ?? "";
}

export function formatFromFile(
  file: Pick<File, "name" | "type">,
): ImportSourceFormat {
  const extension = fileExtension(file.name);
  if (extension === "csv" || extension === "tsv") return "CSV";
  if (extension === "xlsx") return "XLSX";
  if (extension === "hwp") return "HWP";
  if (extension === "hwpx") return "HWPX";
  if (extension === "pdf" || file.type === "application/pdf") return "PDF_TEXT";
  return "UNKNOWN";
}

async function sha256File(file: Blob) {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    await file.arrayBuffer(),
  );
  return Array.from(new Uint8Array(digest))
    .map((value) => value.toString(16).padStart(2, "0"))
    .join("");
}

function cellText(value: TabularCell) {
  if (value === null || value === undefined) return "";
  if (value instanceof Date) {
    // Spreadsheet dates are civil dates exposed at UTC midnight.
    const year = value.getUTCFullYear();
    const month = String(value.getUTCMonth() + 1).padStart(2, "0");
    const day = String(value.getUTCDate()).padStart(2, "0");
    return `${year}-${month}-${day}`;
  }
  return String(value).trim();
}

/**
 * The value a spreadsheet app cached for a formula cell when it last saved
 * the file. Formulas are never evaluated here: a formula without a cached
 * value reads as empty, and an error value reads as its code (`#REF!`).
 */
function cachedFormulaResult(result: unknown): TabularCell {
  if (result instanceof Date) return result;
  if (typeof result === "string") return result.trim();
  if (typeof result === "boolean") return result;
  if (typeof result === "number") {
    return Number.isFinite(result) ? String(result) : "";
  }
  if (result !== null && typeof result === "object" && "error" in result) {
    return String((result as { error: unknown }).error);
  }
  return "";
}

function excelCellValue(cell: Cell): TabularCell {
  const value = cell.value;
  if (value instanceof Date) return value;
  if (typeof value === "boolean") return value;
  if (
    value !== null &&
    typeof value === "object" &&
    ("formula" in value || "sharedFormula" in value)
  ) {
    // `cell.text` of a date result is Date#toString(), which depends on the
    // reader's time zone and is not a date the importer can read.
    return cachedFormulaResult((value as { result?: unknown }).result);
  }
  return cell.text.trim();
}

function worksheetRows(worksheet: Worksheet) {
  const rows: Array<{ rowNumber: number; values: TabularCell[] }> = [];
  worksheet.eachRow({ includeEmpty: false }, (row, rowNumber) => {
    const width = Math.max(row.cellCount, row.actualCellCount);
    const values = Array.from({ length: width }, (_, index) =>
      excelCellValue(row.getCell(index + 1)),
    );
    if (values.some((value) => cellText(value))) {
      rows.push({ rowNumber, values });
    }
  });
  return rows;
}

type ExcelTableCandidate = {
  worksheet: Worksheet;
  rows: ReturnType<typeof worksheetRows>;
  headerIndex: number;
  headerRow: number;
  headers: string[];
  kind: "EVENTS" | "SNAPSHOT";
  score: number;
};

function findExcelTableCandidates(
  worksheets: Worksheet[],
): ExcelTableCandidate[] {
  const candidates: ExcelTableCandidate[] = [];

  for (const worksheet of worksheets) {
    if (worksheet.state && worksheet.state !== "visible") continue;
    const rows = worksheetRows(worksheet);
    let best: ExcelTableCandidate | null = null;

    rows.slice(0, 30).forEach((row, headerIndex) => {
      const headers = makeUniqueHeaders(row.values.map(cellText));
      const assessment = assessTableHeaders(headers);
      if (assessment.kind === "UNRECOGNIZED") return;

      const candidate: ExcelTableCandidate = {
        worksheet,
        rows,
        headerIndex,
        headerRow: row.rowNumber,
        headers,
        kind: assessment.kind,
        score: assessment.score,
      };
      if (
        !best ||
        candidate.score > best.score ||
        (candidate.score === best.score && candidate.headerRow < best.headerRow)
      ) {
        best = candidate;
      }
    });

    if (best) candidates.push(best);
  }

  return candidates.sort(
    (a, b) =>
      b.score - a.score ||
      a.worksheet.name.localeCompare(b.worksheet.name, "ko"),
  );
}

function isRepeatedExcelHeader(
  values: TabularCell[],
  headerValues: TabularCell[],
): boolean {
  const width = Math.max(values.length, headerValues.length);
  let meaningful = 0;
  for (let index = 0; index < width; index += 1) {
    const value = cellText(values[index] ?? "");
    const header = cellText(headerValues[index] ?? "");
    if (value || header) meaningful += 1;
    if (value !== header) return false;
  }
  return meaningful >= 2;
}

export async function parseXlsxFile(
  file: File,
  worksheetName?: string,
): Promise<TabularAdapterResult> {
  const { Workbook } = await import("exceljs");
  const workbook = new Workbook();
  const arrayBuffer = await file.arrayBuffer();
  assertZipExpansionWithinLimits(new Uint8Array(arrayBuffer));
  try {
    await workbook.xlsx.load(
      arrayBuffer as unknown as Parameters<typeof workbook.xlsx.load>[0],
    );
  } catch {
    throw new Error(
      "엑셀 파일을 열지 못했어요. 손상됐거나 암호가 걸린 파일인지 확인해 주세요.",
    );
  }

  const candidates = findExcelTableCandidates(workbook.worksheets);
  if (candidates.length === 0) {
    throw new Error(
      "엑셀에서 휴가 내역 표를 찾지 못했어요. 날짜·종류·일수 같은 머리글이 있는 시트인지 확인해 주세요. 맞는 파일이 없으면 캘린더에서 직접 기록할 수 있어요.",
    );
  }

  let table: ExcelTableCandidate | undefined;
  if (worksheetName) {
    table = candidates.find(
      (candidate) => candidate.worksheet.name === worksheetName,
    );
    if (!table) {
      throw new Error(
        `'${worksheetName}' 시트에서 휴가 내역 표를 찾지 못했어요.`,
      );
    }
  } else if (candidates.length === 1) {
    table = candidates[0];
  } else {
    throw new XlsxWorksheetSelectionRequiredError(
      candidates.map((candidate) => ({
        worksheetName: candidate.worksheet.name,
        headerRow: candidate.headerRow,
        kind: candidate.kind,
      })),
    );
  }

  const headerValues = table.rows[table.headerIndex]?.values ?? [];
  const rows: TabularRow[] = [];
  const rowSourceIndexes: number[] = [];

  for (const source of table.rows.slice(table.headerIndex + 1)) {
    if (isRepeatedExcelHeader(source.values, headerValues)) continue;

    const row: TabularRow = {};
    let populated = false;
    table.headers.forEach((header, index) => {
      const value = source.values[index] ?? "";
      row[header] = value;
      if (cellText(value)) populated = true;
    });
    if (!populated) continue;
    rows.push(row);
    rowSourceIndexes.push(source.rowNumber);
  }

  return {
    format: "XLSX",
    headers: table.headers,
    rows,
    rowSourceIndexes,
    sourceLabel: `${table.worksheet.name} · 머리글 ${table.headerRow}행`,
  };
}

function markdownCells(line: string) {
  const source = line.trim();
  if (!source.includes("|")) return null;
  return source
    .replace(/^\|/, "")
    .replace(/\|$/, "")
    .split("|")
    .map((value) => value.replace(/\\\|/g, "|").trim());
}

function isMarkdownSeparator(cells: string[]) {
  return (
    cells.length > 0 &&
    cells.every((value) => /^:?-{3,}:?$/.test(value.replace(/\s+/g, "")))
  );
}

export function tabularFromMarkdownTables(
  markdown: string,
  format: "HWP" | "HWPX",
): TabularAdapterResult {
  const lines = markdown.split(/\r?\n/);
  let best:
    | {
        headers: string[];
        rows: TabularRow[];
        score: number;
      }
    | undefined;

  for (let index = 0; index < lines.length - 1; index += 1) {
    const headerCells = markdownCells(lines[index] ?? "");
    const separatorCells = markdownCells(lines[index + 1] ?? "");
    if (
      !headerCells ||
      !separatorCells ||
      !isMarkdownSeparator(separatorCells)
    ) {
      continue;
    }

    const headers = makeUniqueHeaders(headerCells);
    const assessment = assessTableHeaders(headers);
    if (assessment.kind === "UNRECOGNIZED") continue;
    const score = assessment.score;
    const rows: TabularRow[] = [];

    for (let rowIndex = index + 2; rowIndex < lines.length; rowIndex += 1) {
      const cells = markdownCells(lines[rowIndex] ?? "");
      if (!cells) break;
      if (isMarkdownSeparator(cells)) continue;
      const row: TabularRow = {};
      let populated = false;
      headers.forEach((header, cellIndex) => {
        const value = cells[cellIndex] ?? "";
        row[header] = value;
        if (value) populated = true;
      });
      if (populated) rows.push(row);
    }

    if (!best || score > best.score) {
      best = { headers, rows, score };
    }
  }

  if (!best) {
    throw new Error(
      "한글 파일에서 휴가 내역 표를 찾지 못했어요. 규정 안내문이 아니라 내 휴가 사용 내역이 담긴 파일인지 확인해 주세요. 맞는 파일이 없으면 캘린더에서 직접 기록할 수 있어요.",
    );
  }

  return {
    format,
    headers: best.headers,
    rows: best.rows,
    sourceLabel: `${format} 문서 표`,
  };
}

export async function parseHwpFile(file: File): Promise<TabularAdapterResult> {
  const hwpxModule = await import("@ssabrojs/hwpxjs");
  const buffer = await file.arrayBuffer();
  const bytes = new Uint8Array(buffer);
  const detected = hwpxModule.detectFormat(bytes);

  if (detected === "hwp") {
    const markdown = await hwpxModule.hwpToMarkdown(bytes);
    return tabularFromMarkdownTables(markdown, "HWP");
  }

  if (detected === "hwpx") {
    assertZipExpansionWithinLimits(bytes);
    const reader = new hwpxModule.HwpxReader();
    await reader.loadFromArrayBuffer(buffer);
    const markdown = await reader.extractMarkdown();
    return tabularFromMarkdownTables(markdown, "HWPX");
  }

  throw new Error(
    "이 한글 파일은 열 수 없어요. 암호가 걸렸거나 배포용으로 저장된 문서는 아직 읽지 못해요. 한글에서 일반 문서로 다시 저장해 주세요.",
  );
}

async function loadPdf(file: File) {
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");

  if (!pdfjs.GlobalWorkerOptions.workerPort && typeof Worker !== "undefined") {
    pdfjs.GlobalWorkerOptions.workerPort = new Worker(
      new URL("pdfjs-dist/legacy/build/pdf.worker.min.mjs", import.meta.url),
      { type: "module" },
    );
  }

  return pdfjs.getDocument({
    data: new Uint8Array(await file.arrayBuffer()),
  }).promise;
}

type PdfTextItemLike = {
  str?: string;
  transform?: ArrayLike<number>;
};

type PdfTextChunkLike = {
  items?: readonly PdfTextItemLike[];
};

type PdfTextReaderLike = {
  read(): Promise<{ done: boolean; value?: PdfTextChunkLike }>;
  releaseLock?: () => void;
};

type PdfTextStreamLike = {
  getReader(): PdfTextReaderLike;
};

type PdfTextPageLike = {
  streamTextContent(): PdfTextStreamLike;
};

/**
 * Safari 26.x does not expose ReadableStream's async iterator consistently.
 * pdf.js 6 implements getTextContent() with `for await...of`, which throws
 * "undefined is not a function (near '...t of e...')" on affected Safari
 * builds. Consume the exact same pdf.js stream through getReader(), which
 * Safari supports, and keep this browser quirk isolated from table parsing.
 */
export async function positionedFromPdfTextStream(
  page: PdfTextPageLike,
  pageNumber: number,
): Promise<PositionedPdfText[]> {
  const reader = page.streamTextContent().getReader();
  const positioned: PositionedPdfText[] = [];

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;

      for (const item of value?.items ?? []) {
        if (typeof item.str !== "string" || !item.transform) continue;
        const text = item.str.trim();
        if (!text) continue;
        positioned.push({
          page: pageNumber,
          x: Number(item.transform[4] ?? 0),
          y: Number(item.transform[5] ?? 0),
          text,
        });
      }
    }
  } finally {
    reader.releaseLock?.();
  }

  return positioned;
}

export async function parsePdfFile(file: File): Promise<TabularAdapterResult> {
  const document = await loadPdf(file);
  const items: PositionedPdfText[] = [];

  for (let pageNumber = 1; pageNumber <= document.numPages; pageNumber += 1) {
    const page = await document.getPage(pageNumber);
    items.push(...(await positionedFromPdfTextStream(page, pageNumber)));
  }

  if (items.length === 0) {
    throw new PdfOcrRequiredError();
  }

  return tabularFromPositionedPdfText(items);
}

type OcrBox = { x0: number; y0: number; x1: number; y1: number };
type OcrWord = { text?: string; bbox?: OcrBox };
type OcrLine = { words?: OcrWord[]; bbox?: OcrBox };
type OcrParagraph = { lines?: OcrLine[] };
type OcrBlock = { paragraphs?: OcrParagraph[] };

function positionedFromOcrBlocks(
  blocks: unknown,
  pageNumber: number,
  canvasHeight: number,
): PositionedPdfText[] {
  if (!Array.isArray(blocks)) return [];
  const positioned: PositionedPdfText[] = [];

  for (const block of blocks as OcrBlock[]) {
    for (const paragraph of block.paragraphs ?? []) {
      for (const line of paragraph.lines ?? []) {
        const lineBox = line.bbox;
        const lineY = lineBox
          ? canvasHeight - (lineBox.y0 + lineBox.y1) / 2
          : null;
        for (const word of line.words ?? []) {
          const text = word.text?.trim();
          const box = word.bbox;
          if (!text || !box) continue;
          positioned.push({
            page: pageNumber,
            x: box.x0,
            y: lineY ?? canvasHeight - (box.y0 + box.y1) / 2,
            text,
          });
        }
      }
    }
  }

  return positioned;
}

export async function parsePdfOcrFile(
  file: File,
  onProgress?: (progress: OcrProgress) => void,
): Promise<TabularAdapterResult> {
  if (typeof document === "undefined") {
    throw new Error("글자 인식은 브라우저에서만 할 수 있어요.");
  }

  const pdf = await loadPdf(file);
  const { createWorker } = await import("tesseract.js");
  let currentPage = 1;
  const worker = await createWorker(["kor", "eng"], 1, {
    logger: (message) => {
      onProgress?.({
        page: currentPage,
        totalPages: pdf.numPages,
        progress: message.progress ?? 0,
        status: message.status,
      });
    },
  });
  const positioned: PositionedPdfText[] = [];

  try {
    for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber += 1) {
      currentPage = pageNumber;
      onProgress?.({
        page: pageNumber,
        totalPages: pdf.numPages,
        progress: 0,
        status: "rendering page",
      });

      const page = await pdf.getPage(pageNumber);
      const viewport = page.getViewport({ scale: 2 });
      const canvas = document.createElement("canvas");
      canvas.width = Math.ceil(viewport.width);
      canvas.height = Math.ceil(viewport.height);
      const context = canvas.getContext("2d", { alpha: false });
      if (!context) throw new Error("PDF 페이지를 이미지로 바꾸지 못했어요.");

      await page.render({ canvas, viewport }).promise;
      const result = await worker.recognize(canvas, {}, { blocks: true });
      positioned.push(
        ...positionedFromOcrBlocks(
          result.data.blocks,
          pageNumber,
          canvas.height,
        ),
      );
    }
  } finally {
    await worker.terminate();
  }

  if (positioned.length === 0) {
    throw new Error(
      "사진 PDF에서 읽을 수 있는 글자를 찾지 못했어요. 더 선명한 파일로 다시 시도해 주세요.",
    );
  }

  const tabular = tabularFromPositionedPdfText(positioned);
  return {
    ...tabular,
    format: "PDF_OCR",
    sourceLabel: `OCR PDF ${pdf.numPages}페이지`,
  };
}

export async function parseImportFile(
  file: File,
  options: ParseImportFileOptions = {},
): Promise<ParsedImportFile> {
  const format = formatFromFile(file);
  let tabular: TabularAdapterResult;

  if (file.size > MAX_IMPORT_FILE_BYTES) {
    throw new Error("파일이 너무 커요. 10MB 이하의 파일만 가져올 수 있어요.");
  }

  if (format === "CSV") {
    // Decoded strictly as UTF-8 / UTF-16 (BOM) / CP949, never with
    // replacement characters.
    tabular = parseDelimitedBytes(new Uint8Array(await file.arrayBuffer()));
  } else if (format === "XLSX") {
    tabular = await parseXlsxFile(file, options.xlsxWorksheetName);
  } else if (format === "HWP" || format === "HWPX") {
    tabular = await parseHwpFile(file);
  } else if (format === "PDF_TEXT") {
    try {
      tabular = await parsePdfFile(file);
    } catch (reason) {
      if (reason instanceof PdfOcrRequiredError && options.allowPdfOcr) {
        tabular = await parsePdfOcrFile(file, options.onOcrProgress);
      } else {
        throw reason;
      }
    }
  } else {
    throw new Error("CSV, TSV, XLSX, HWP, HWPX 또는 PDF 파일을 선택해 주세요.");
  }

  return {
    tabular,
    fileSha256: await sha256File(file),
  };
}
