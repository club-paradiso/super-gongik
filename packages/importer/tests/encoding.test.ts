import { describe, expect, it } from "vitest";

import {
  buildImportPreview,
  createImportBatchDescriptor,
  decodeDelimitedBytes,
  parseDelimitedBytes,
  TextEncodingError,
} from "../src";
import {
  CP949_CSV_BYTES,
  CP949_CSV_TEXT,
  CP949_UHC_CSV_BYTES,
} from "./fixtures/cp949-csv";

// SG-IMP-03: CSV files saved by Korean Excel/Hangul are often CP949.

describe("SG-IMP-03 CSV text encodings", () => {
  it("has an euc-kr decoder in this runtime", () => {
    const decoder = new TextDecoder("euc-kr", { fatal: true });
    expect(decoder.encoding).toBe("euc-kr");
    expect(decoder.decode(CP949_CSV_BYTES)).toBe(CP949_CSV_TEXT);
  });

  it("decodes a CP949 CSV and finds its Korean headers", () => {
    const parsed = parseDelimitedBytes(CP949_CSV_BYTES);
    expect(parsed.encoding).toBe("CP949");
    expect(parsed.headers).toEqual(["날짜", "종류", "사용시간", "비고"]);
    expect(parsed.rows).toEqual([
      { 날짜: "2026-03-05", 종류: "연가", 사용시간: "1일", 비고: "가족 행사" },
      { 날짜: "2026. 3. 6.", 종류: "병가", 사용시간: "4시간", 비고: "병원" },
    ]);
    expect(parsed.sourceLabel).toContain("CP949");
    expect(JSON.stringify(parsed.rows)).not.toContain("\ufffd");
  });

  it("previews a CP949 CSV end to end without blocking on dates", async () => {
    const parsed = parseDelimitedBytes(CP949_CSV_BYTES);
    const preview = await buildImportPreview(
      parsed,
      createImportBatchDescriptor({
        id: "cp949",
        fileName: "복무.csv",
        sourceFormat: "CSV",
        createdAt: "2026-11-30T00:00:00.000Z",
      }),
    );
    expect(
      preview.events.map((event) => [event.date, event.eventType]),
    ).toEqual([
      ["2026-03-05", "ANNUAL_LEAVE"],
      ["2026-03-06", "SICK_LEAVE"],
    ]);
    expect(preview.unresolvedRowIndexes).toEqual([]);
  });

  it("reads UTF-8 with and without a BOM", () => {
    const utf8 = new TextEncoder().encode(CP949_CSV_TEXT);
    const withBom = new Uint8Array([0xef, 0xbb, 0xbf, ...utf8]);
    for (const bytes of [utf8, withBom]) {
      const parsed = parseDelimitedBytes(bytes);
      expect(parsed.encoding).toBe("UTF-8");
      expect(parsed.headers).toEqual(["날짜", "종류", "사용시간", "비고"]);
      expect(parsed.rows[0]?.비고).toBe("가족 행사");
    }
  });

  it("reads CP949 extension Hangul correctly or refuses the file, never corrupts it", () => {
    const runtimeHasFullCp949 =
      new TextDecoder("euc-kr").decode(new Uint8Array([0x8c, 0x63])) === "똠";
    if (runtimeHasFullCp949) {
      // Browsers (WHATWG Encoding Standard euc-kr = CP949/UHC).
      const parsed = parseDelimitedBytes(CP949_UHC_CSV_BYTES);
      expect(parsed.rows).toEqual([
        { 날짜: "2026-03-05", 종류: "연가", 비고: "똠양꿍" },
      ]);
    } else {
      // Node's ICU euc-kr lacks the UHC extension and does not fail on it.
      expect(() => parseDelimitedBytes(CP949_UHC_CSV_BYTES)).toThrow(
        TextEncodingError,
      );
    }
  });

  it("reads UTF-16LE text with a BOM (Excel 'Unicode text')", () => {
    const text = "날짜\t종류\r\n2026-03-05\t연가\r\n";
    const bytes = new Uint8Array(2 + text.length * 2);
    bytes[0] = 0xff;
    bytes[1] = 0xfe;
    for (let index = 0; index < text.length; index += 1) {
      const code = text.charCodeAt(index);
      bytes[2 + index * 2] = code & 0xff;
      bytes[3 + index * 2] = code >> 8;
    }
    const parsed = parseDelimitedBytes(bytes);
    expect(parsed.encoding).toBe("UTF-16LE");
    expect(parsed.rows).toEqual([{ 날짜: "2026-03-05", 종류: "연가" }]);
  });

  it("fails clearly instead of guessing when bytes fit no supported encoding", () => {
    // 0xFF is never valid in UTF-8, and 0xFF 0xFF is not a CP949 pair.
    const bytes = new Uint8Array([
      ...new TextEncoder().encode("날짜,종류\n"),
      0xff,
      0xff,
      0x2c,
      0x0a,
    ]);
    expect(() => decodeDelimitedBytes(bytes)).toThrow(TextEncodingError);
    expect(() => parseDelimitedBytes(bytes)).toThrow(/UTF-8|CP949/);
  });

  it("keeps the header error for a readable file without a record table", () => {
    const bytes = new TextEncoder().encode("문서명,안내\n시행일,2026-01-01\n");
    expect(() => parseDelimitedBytes(bytes)).toThrow(/머리글/);
  });
});
