import { assessTableHeaders, makeUniqueHeaders } from "./mapping";
import type { TabularAdapterResult, TabularRow } from "./types";

type ParsedRow = { sourceRowIndex: number; cells: string[] };

function detectDelimiter(text: string): string {
  const lines = text.split(/\r?\n/).slice(0, 30);
  const candidates = [",", "\t", ";"];

  return (
    candidates
      .map((delimiter) => {
        const counts = lines.map((line) => line.split(delimiter).length - 1);
        return {
          delimiter,
          max: Math.max(...counts, 0),
          lines: counts.filter((count) => count > 0).length,
          total: counts.reduce((sum, count) => sum + count, 0),
        };
      })
      .sort(
        (a, b) => b.max - a.max || b.lines - a.lines || b.total - a.total,
      )[0]?.delimiter ?? ","
  );
}

function parseRows(text: string, delimiter: string): ParsedRow[] {
  const rows: ParsedRow[] = [];
  let row: string[] = [];
  let value = "";
  let quoted = false;
  let lineNumber = 1;
  let rowStartLine = 1;

  const finishRow = () => {
    row.push(value.trim());
    if (row.some((cell) => cell.length > 0)) {
      rows.push({ sourceRowIndex: rowStartLine, cells: row });
    }
    row = [];
    value = "";
  };

  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    const next = text[index + 1];

    if (char === '"') {
      if (quoted && next === '"') {
        value += '"';
        index += 1;
      } else {
        quoted = !quoted;
      }
      continue;
    }

    if (!quoted && char === delimiter) {
      row.push(value.trim());
      value = "";
      continue;
    }

    if (char === "\n" || char === "\r") {
      const crlf = char === "\r" && next === "\n";
      if (quoted) {
        value += "\n";
      } else {
        finishRow();
      }
      if (crlf) index += 1;
      lineNumber += 1;
      if (!quoted) rowStartLine = lineNumber;
      continue;
    }

    value += char;
  }

  finishRow();
  return rows;
}

export function parseDelimitedText(text: string): TabularAdapterResult {
  const normalized = text.replace(/^\uFEFF/, "");
  const delimiter = detectDelimiter(normalized);
  const matrix = parseRows(normalized, delimiter);

  const candidates = matrix.slice(0, 30).flatMap((row, index) => {
    const headers = makeUniqueHeaders(row.cells);
    const assessment = assessTableHeaders(headers);
    return assessment.kind === "UNRECOGNIZED"
      ? []
      : [{ row, index, headers, assessment }];
  });

  const header = candidates.sort(
    (a, b) =>
      b.assessment.score - a.assessment.score ||
      a.row.sourceRowIndex - b.row.sourceRowIndex,
  )[0];

  if (!header) {
    throw new Error(
      "CSV 파일에서 휴가 내역 표를 찾지 못했어요. 날짜·종류·일수 같은 머리글이 있는지 확인해 주세요.",
    );
  }

  const rows: TabularRow[] = [];
  const rowSourceIndexes: number[] = [];
  for (const source of matrix.slice(header.index + 1)) {
    const record: TabularRow = {};
    let populated = false;
    header.headers.forEach((name, index) => {
      const value = source.cells[index] ?? "";
      record[name] = value;
      if (value.trim()) populated = true;
    });
    if (!populated) continue;
    rows.push(record);
    rowSourceIndexes.push(source.sourceRowIndex);
  }

  return {
    format: "CSV",
    headers: header.headers,
    rows,
    rowSourceIndexes,
    sourceLabel: `CSV/TSV · 머리글 ${header.row.sourceRowIndex}행`,
  };
}

export type DelimitedTextEncoding = "UTF-8" | "UTF-16LE" | "UTF-16BE" | "CP949";

/** The bytes fit none of the supported encodings; nothing was guessed. */
export class TextEncodingError extends Error {
  constructor() {
    super(
      "파일의 글자 인코딩을 알아보지 못했어요. 엑셀에서 'CSV UTF-8' 형식으로 다시 저장하거나 CP949(EUC-KR) CSV인지 확인해 주세요.",
    );
    this.name = "TextEncodingError";
  }
}

function strictDecode(bytes: Uint8Array, label: string): string | null {
  try {
    return new TextDecoder(label, { fatal: true }).decode(bytes);
  } catch {
    // Invalid in this encoding, or the runtime has no such decoder.
    return null;
  }
}

/**
 * Every strict reading of the bytes, most likely first. A BOM decides
 * (UTF-8 / UTF-16). Otherwise UTF-8, then CP949 through the WHATWG `euc-kr`
 * decoder, which covers the full CP949 (UHC) range that Korean Excel and
 * Hangul write. Bytes invalid in an encoding are never decoded in it with
 * replacement characters.
 */
function decodingCandidates(
  bytes: Uint8Array,
): Array<{ text: string; encoding: DelimitedTextEncoding }> {
  const startsWith = (...values: number[]) =>
    values.every((value, index) => bytes[index] === value);
  const decoded = (label: string, encoding: DelimitedTextEncoding) => {
    const text = strictDecode(bytes, label);
    return text === null ? [] : [{ text, encoding }];
  };

  if (startsWith(0xef, 0xbb, 0xbf)) return decoded("utf-8", "UTF-8");
  if (startsWith(0xff, 0xfe)) return decoded("utf-16le", "UTF-16LE");
  if (startsWith(0xfe, 0xff)) return decoded("utf-16be", "UTF-16BE");
  return [
    ...decoded("utf-8", "UTF-8"),
    // Some runtimes (Node's ICU) implement euc-kr without the CP949 (UHC)
    // extension and pass unknown lead bytes through as C1 controls instead
    // of failing. CP949 text never decodes to C1 controls, so such a
    // reading is a silent corruption and is refused.
    ...decoded("euc-kr", "CP949").filter(
      (candidate) => !/[\u0080-\u009f]/.test(candidate.text),
    ),
  ];
}

/** Decode a CSV/TSV file strictly; see `parseDelimitedBytes`. */
export function decodeDelimitedBytes(bytes: Uint8Array): {
  text: string;
  encoding: DelimitedTextEncoding;
} {
  const [first] = decodingCandidates(bytes);
  if (!first) throw new TextEncodingError();
  return first;
}

/**
 * `parseDelimitedText` for raw file bytes: UTF-8 (with or without BOM),
 * UTF-16 with BOM, or CP949/EUC-KR. When the bytes are valid in both UTF-8
 * and CP949 (possible for short files), the first reading in which a record
 * table header is found wins. Bytes valid in neither are refused.
 */
export function parseDelimitedBytes(
  bytes: Uint8Array,
): TabularAdapterResult & { encoding: DelimitedTextEncoding } {
  const candidates = decodingCandidates(bytes);
  if (candidates.length === 0) throw new TextEncodingError();

  let firstError: unknown = null;
  for (const candidate of candidates) {
    try {
      const parsed = parseDelimitedText(candidate.text);
      return {
        ...parsed,
        encoding: candidate.encoding,
        sourceLabel:
          candidate.encoding === "UTF-8"
            ? parsed.sourceLabel
            : `${parsed.sourceLabel} · ${candidate.encoding}`,
      };
    } catch (reason) {
      firstError ??= reason;
    }
  }
  throw firstError;
}
