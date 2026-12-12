import {
  assessTableHeaders,
  classifyEventType,
  makeUniqueHeaders,
  parseDateCell,
  parseDurationMinutes,
  type TabularAdapterResult,
  type TabularRow,
} from "@super-gongik/importer";

/**
 * Positioned PDF text → a records table. Pure (no pdf.js, no DOM) so the web
 * app and the native iOS core share it: the web feeds it pdf.js text items,
 * iOS feeds it PDFKit lines.
 */
export interface PositionedPdfText {
  page: number;
  x: number;
  y: number;
  text: string;
}

interface PdfRow {
  page: number;
  y: number;
  cells: PositionedPdfText[];
  /** Wrapped lines of this row's cells, folded in by `foldContinuationRows`. */
  continuation?: {
    above: PositionedPdfText[];
    below: PositionedPdfText[];
  };
}

/**
 * Cells of a row with its wrapped lines folded in: each wrapped cell joins the
 * nearest cell of the row's own line by x (the same table column), before it
 * when it was the line above and after it when below.
 */
function rowCellsWithContinuation(row: PdfRow): PositionedPdfText[] {
  const continuation = row.continuation;
  if (!continuation) return row.cells;
  const cells = row.cells.map((cell) => ({
    cell,
    before: [] as string[],
    after: [] as string[],
  }));
  const orphans: PositionedPdfText[] = [];
  const place = (line: PositionedPdfText, above: boolean) => {
    let best: (typeof cells)[number] | null = null;
    let gap = Infinity;
    for (const entry of cells) {
      const distance = Math.abs(entry.cell.x - line.x);
      if (distance < gap) {
        best = entry;
        gap = distance;
      }
    }
    // A wrapped line starts at its cell's left edge; one far from every cell
    // of the row is a cell of its own whose first line was empty.
    if (!best || gap > 24 || parseDateCell(best.cell.text) !== null) {
      orphans.push(line);
      return;
    }
    (above ? best.before : best.after).push(line.text.trim());
  };
  continuation.above.forEach((line) => place(line, true));
  continuation.below.forEach((line) => place(line, false));

  const joined = cells.map(({ cell, before, after }) => ({
    ...cell,
    text: [...before, cell.text.trim(), ...after].filter(Boolean).join(" "),
  }));
  return [...joined, ...orphans].sort((a, b) => a.x - b.x);
}

/** Items within this distance of a row's top or bottom join that row. */
const ROW_JOIN_TOLERANCE = 3;
/** A row never grows taller than this; taller is another line of text. */
const ROW_MAX_SPAN = 5;

/**
 * Items of one visual line. PDFKit and pdf.js report each run's own baseline,
 * so a "(월)" or a smaller font in the same row can sit 1–3pt off its
 * neighbours. A row is joined on its whole y extent (not a drifting average)
 * and capped in height so a wrapped second line stays a separate row; such
 * lines are folded back into their row by `foldContinuationRows`.
 */
function groupPdfRows(items: PositionedPdfText[]) {
  const rows: (PdfRow & { top: number; bottom: number })[] = [];
  const sorted = [...items].sort(
    (a, b) => a.page - b.page || b.y - a.y || a.x - b.x,
  );

  for (const item of sorted) {
    const current = rows.find(
      (row) =>
        row.page === item.page &&
        item.y >= row.bottom - ROW_JOIN_TOLERANCE &&
        item.y <= row.top + ROW_JOIN_TOLERANCE &&
        Math.max(row.top, item.y) - Math.min(row.bottom, item.y) <=
          ROW_MAX_SPAN,
    );
    if (current) {
      current.cells.push(item);
      current.top = Math.max(current.top, item.y);
      current.bottom = Math.min(current.bottom, item.y);
      current.y = (current.top + current.bottom) / 2;
    } else {
      rows.push({
        page: item.page,
        y: item.y,
        top: item.y,
        bottom: item.y,
        cells: [item],
      });
    }
  }

  return rows
    .map(({ page, y, cells }) => ({
      page,
      y,
      cells: cells.sort((a, b) => a.x - b.x),
    }))
    .sort((a, b) => a.page - b.page || b.y - a.y);
}

const TOTAL_ROW = /^(합계|총계|소계|계|누계|total)/i;

function rowHasDate(row: PdfRow) {
  return row.cells.some((cell) => parseDateCell(cell.text) !== null);
}

function median(values: number[]) {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)] ?? null;
}

/**
 * A table cell whose text wraps puts its second line on its own y, with no
 * date in it (or, when the row is vertically centred, a line above the date).
 * Read alone, that line either vanished (daily ledgers skip dateless rows) or
 * became an extra record with only a note (generic tables). Fold each dateless
 * line into the nearest dated row on the same page when it sits clearly
 * closer than the next row would: above it, its cells come first; below it,
 * after. Totals, repeated headers and lines far from any dated row (titles,
 * footers) are left alone.
 */
function foldContinuationRows(
  rows: PdfRow[],
  isHeader: (row: PdfRow) => boolean,
): PdfRow[] {
  const dated = rows.filter(rowHasDate);
  if (dated.length === 0) return rows;

  const pitches: number[] = [];
  for (let index = 1; index < dated.length; index += 1) {
    const previous = dated[index - 1];
    const current = dated[index];
    if (previous && current && previous.page === current.page) {
      pitches.push(previous.y - current.y);
    }
  }
  const pitch = median(pitches.filter((value) => value > 0));
  const reach = pitch === null ? 12 : Math.min(pitch * 0.6, 18);

  const merged = new Map<PdfRow, { above: PdfRow[]; below: PdfRow[] }>();
  const folded = new Set<PdfRow>();
  for (const row of rows) {
    if (rowHasDate(row) || isHeader(row)) continue;
    const text = row.cells.map((cell) => cell.text.trim()).join("");
    if (!text || TOTAL_ROW.test(text.normalize("NFKC"))) continue;

    let nearest: PdfRow | null = null;
    let distance = Infinity;
    for (const candidate of dated) {
      if (candidate.page !== row.page) continue;
      const gap = Math.abs(candidate.y - row.y);
      if (gap < distance) {
        nearest = candidate;
        distance = gap;
      }
    }
    if (!nearest || distance >= reach) continue;

    const entry = merged.get(nearest) ?? { above: [], below: [] };
    (row.y > nearest.y ? entry.above : entry.below).push(row);
    merged.set(nearest, entry);
    folded.add(row);
  }

  return rows
    .filter((row) => !folded.has(row))
    .map((row) => {
      const entry = merged.get(row);
      if (!entry) return row;
      return {
        ...row,
        cells: row.cells,
        continuation: {
          above: entry.above.flatMap((line) => line.cells),
          below: entry.below.flatMap((line) => line.cells),
        },
      };
    });
}

function headerScore(row: PdfRow) {
  const headers = makeUniqueHeaders(row.cells.map((item) => item.text.trim()));
  return assessTableHeaders(headers).score;
}

function normalizePdfHeaderText(value: string) {
  return value.normalize("NFKC").trim().toLowerCase().replace(/\s+/g, "");
}

function isRepeatedPdfHeader(row: PdfRow, headerCells: PositionedPdfText[]) {
  const headerLabels = new Set(
    headerCells.map((cell) => normalizePdfHeaderText(cell.text)),
  );
  const matches = row.cells.filter((cell) =>
    headerLabels.has(normalizePdfHeaderText(cell.text)),
  ).length;
  return matches >= Math.max(2, Math.ceil(headerCells.length * 0.6));
}

const PDF_WEEKDAY = /^\([월화수목금토일]\)$/;
const PDF_CONFIRMER = /^\[[^\]]+\]\.?$/;

/**
 * Daily service ledgers include calendar/status rows that are not personal
 * leave or attendance usage. They must not become unresolved import records
 * merely because they contain a date. Keep this deliberately conservative:
 * exact weekend/status labels and explicit public-holiday wording only.
 */
function isNonUsageDailyStatus(value: string) {
  const normalized = value.normalize("NFKC").replace(/\s+/g, "").trim();
  if (!normalized) return true;

  return (
    /^(토요일|일요일|주말|휴무|휴무일|비번|정상근무|정상출근|근무|근무편성)$/.test(
      normalized,
    ) ||
    /(공휴일|대체공휴일|임시공휴일|국경일)$/.test(normalized) ||
    /^(신정|설날|삼일절|어린이날|부처님오신날|현충일|광복절|개천절|한글날|추석|추석연휴|설날연휴|성탄절|크리스마스|노동절|근로자의날|지방선거|선거일|제헌절)$/.test(
      normalized,
    )
  );
}

function isDailyServiceStatusHeader(row: PdfRow) {
  const merged = normalizePdfHeaderText(
    row.cells.map((cell) => cell.text).join(""),
  );
  return (
    merged.includes("날짜") &&
    merged.includes("복무상황") &&
    merged.includes("비고")
  );
}

const TIME_RANGE =
  /^(\d{1,2})(?::(\d{2})|시(?:\s*(\d{1,2})분)?)\s*[~\-–—]\s*(\d{1,2})(?::(\d{2})|시(?:\s*(\d{1,2})분)?)$/;

/**
 * "14:00~18:00" or "14시~18시 30분": the clock range of a 지각·조퇴·외출, as
 * the minutes between its ends. Null for anything else, including a range that
 * ends before it starts (no guessing about midnight).
 */
export function minutesOfTimeRange(value: string): number | null {
  const match = value.normalize("NFKC").trim().match(TIME_RANGE);
  if (!match) return null;
  const [, h1, m1a, m1b, h2, m2a, m2b] = match;
  const start = Number(h1) * 60 + Number(m1a ?? m1b ?? 0);
  const end = Number(h2) * 60 + Number(m2a ?? m2b ?? 0);
  if (Number(h1) > 24 || Number(h2) > 24 || end <= start) return null;
  return end - start;
}

function durationText(minutes: number) {
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  if (hours && rest) return `${hours}시간 ${rest}분`;
  return hours ? `${hours}시간` : `${rest}분`;
}

/**
 * Where the 비고 column starts in a daily ledger: halfway between the last
 * heading before it (복무상황 or (확인자)) and its first glyph, since headings
 * are centred and cell contents start left of them. Null when the heading row
 * has no separate 비고 cell.
 */
function dailyNoteBoundary(header: PdfRow): number | null {
  const noteIndex = header.cells.findIndex((cell) =>
    /^비(고)?$/.test(normalizePdfHeaderText(cell.text)),
  );
  if (noteIndex <= 0) return null;
  const previous = header.cells[noteIndex - 1];
  const note = header.cells[noteIndex];
  if (!previous || !note) return null;
  return (previous.x + note.x) / 2;
}

function durationWindow(cells: PositionedPdfText[]) {
  for (let size = Math.min(3, cells.length); size >= 1; size -= 1) {
    for (let start = 0; start + size <= cells.length; start += 1) {
      const text = cells
        .slice(start, start + size)
        .map((cell) => cell.text)
        .join(" ")
        .trim();
      if (parseDurationMinutes(text) !== null) {
        return { start, end: start + size, text, range: null };
      }
      const ranged = minutesOfTimeRange(text);
      if (ranged !== null) {
        return {
          start,
          end: start + size,
          text: durationText(ranged),
          range: text,
        };
      }
    }
  }
  return null;
}

/**
 * Some official daily-service PDFs center their column headings while the row
 * contents are left-aligned. A midpoint-of-heading algorithm then puts the
 * event label into the date column (for example, "2026-04-27 (월) 연가") and
 * can also split a centered "비고" heading into separate glyph runs.
 *
 * For the recognizable 날짜 / 복무상황 / 비고 layout, reconstruct rows from
 * semantic tokens instead of guessing table borders. This path works for both
 * positioned PDF text and OCR output and deliberately keeps unknown labels for
 * preview rather than coercing them.
 */
function dailyServiceStatusTable(
  rows: PdfRow[],
  headerIndex: number,
): TabularAdapterResult | null {
  const header = rows[headerIndex];
  if (!header || !isDailyServiceStatusHeader(header)) return null;
  const noteBoundary = dailyNoteBoundary(header);

  const tableRows: TabularRow[] = [];
  for (const row of foldContinuationRows(
    rows.slice(headerIndex + 1),
    isDailyServiceStatusHeader,
  )) {
    if (isDailyServiceStatusHeader(row)) continue;
    const cells = rowCellsWithContinuation(row);

    const dateIndex = cells.findIndex(
      (cell) => parseDateCell(cell.text) !== null,
    );
    if (dateIndex < 0) continue;

    const date = parseDateCell(cells[dateIndex]?.text ?? "");
    if (!date) continue;

    const remainder = cells.slice(dateIndex + 1);
    while (remainder[0] && PDF_WEEKDAY.test(remainder[0].text.trim())) {
      remainder.shift();
    }

    const duration = durationWindow(remainder);
    const withoutDuration = remainder.filter(
      (_cell, index) =>
        !duration || index < duration.start || index >= duration.end,
    );
    const confirmerIndex = withoutDuration.findIndex((cell) =>
      PDF_CONFIRMER.test(cell.text.trim()),
    );
    // Without a confirmer stamp between them, the 복무상황 and 비고 cells are
    // told apart by where the 비고 column starts.
    const eventCells =
      confirmerIndex >= 0
        ? withoutDuration.slice(0, confirmerIndex)
        : withoutDuration.filter(
            (cell) => noteBoundary === null || cell.x < noteBoundary,
          );
    const noteCells =
      confirmerIndex >= 0
        ? withoutDuration.slice(confirmerIndex + 1)
        : withoutDuration.filter(
            (cell) => noteBoundary !== null && cell.x >= noteBoundary,
          );

    const eventText = eventCells
      .map((cell) => cell.text.trim())
      .filter(Boolean)
      .join(" ")
      .trim();
    let noteText = noteCells
      .map((cell) => cell.text.trim())
      .filter(Boolean)
      .join(" ")
      .trim();

    const classification = classifyEventType(eventText);
    if (!noteText && eventText && !classification.eventType) {
      noteText = eventText;
    }
    if (duration?.range) {
      noteText = [noteText, duration.range].filter(Boolean).join(" · ");
    }

    // Public holidays, weekends and plain work/status rows are calendar facts,
    // not leave usage. Do not force the user to classify them by hand.
    if (!classification.eventType && isNonUsageDailyStatus(eventText)) {
      continue;
    }

    tableRows.push({
      날짜: date,
      복무상황: eventText,
      사용시간: duration?.text ?? "",
      비고: noteText,
    });
  }

  if (tableRows.length === 0) return null;
  return {
    format: "PDF_TEXT",
    headers: ["날짜", "복무상황", "사용시간", "비고"],
    rows: tableRows,
    sourceLabel: `PDF ${Math.max(...rows.map((row) => row.page), 1)}페이지 · 날짜/복무상황 표`,
  };
}

export function tabularFromPositionedPdfText(
  items: PositionedPdfText[],
): TabularAdapterResult {
  const rows = groupPdfRows(items);
  const dailyHeaderIndex = rows.findIndex(isDailyServiceStatusHeader);
  if (dailyHeaderIndex >= 0) {
    const daily = dailyServiceStatusTable(rows, dailyHeaderIndex);
    if (daily) return daily;
  }

  const header = rows
    .map((row, index) => ({ row, index, score: headerScore(row) }))
    .sort((a, b) => b.score - a.score)[0];

  if (!header || header.score <= 0) {
    throw new Error(
      "PDF에서 휴가 내역 표를 찾지 못했어요. 엑셀이나 한글 원본 파일이 있으면 그 파일로 다시 시도해 주세요. 맞는 파일이 없으면 캘린더에서 직접 기록할 수 있어요.",
    );
  }

  const headerCells = header.row.cells;
  const headers = makeUniqueHeaders(headerCells.map((cell) => cell.text));
  const anchors = headerCells.map((cell) => cell.x);
  const boundaries = anchors.slice(0, -1).map((x, index) => {
    const next = anchors[index + 1] ?? x;
    return (x + next) / 2;
  });

  const tableRows: TabularRow[] = [];
  for (const row of foldContinuationRows(rows.slice(header.index + 1), (row) =>
    isRepeatedPdfHeader(row, headerCells),
  )) {
    if (isRepeatedPdfHeader(row, headerCells)) continue;
    const buckets = headers.map(() => [] as string[]);

    for (const item of rowCellsWithContinuation(row)) {
      let column = boundaries.findIndex((boundary) => item.x < boundary);
      if (column < 0) column = headers.length - 1;
      buckets[column]?.push(item.text.trim());
    }

    const result: TabularRow = {};
    let populated = false;
    headers.forEach((name, index) => {
      const value = (buckets[index] ?? []).filter(Boolean).join(" ").trim();
      result[name] = value;
      if (value) populated = true;
    });
    if (populated) tableRows.push(result);
  }

  return {
    format: "PDF_TEXT",
    headers,
    rows: tableRows,
    sourceLabel: `PDF ${Math.max(...items.map((item) => item.page), 1)}페이지`,
  };
}
