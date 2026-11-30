import {
  buildImportPreview,
  createImportBatchDescriptor,
  type TabularAdapterResult,
} from "@super-gongik/importer";
import { Workbook } from "exceljs";
import { describe, expect, it } from "vitest";

import {
  parseImportFile,
  parseXlsxFile,
} from "../src/lib/file-import-adapters";
import { CP949_CSV_BYTES } from "../../../packages/importer/tests/fixtures/cp949-csv";

// SG-IMP-03 (CP949 CSV), SG-IMP-04 (spreadsheet dates) and input limits,
// through the same file entry point the import panel uses.

async function workbookFile(
  name: string,
  configure: (workbook: Workbook) => void,
): Promise<File> {
  const workbook = new Workbook();
  configure(workbook);
  const buffer = await workbook.xlsx.writeBuffer();
  return new File([new Uint8Array(buffer)], name);
}

async function previewDates(tabular: TabularAdapterResult) {
  const preview = await buildImportPreview(
    tabular,
    createImportBatchDescriptor({
      id: "x",
      fileName: "x.xlsx",
      sourceFormat: "XLSX",
      createdAt: "2026-11-30T00:00:00.000Z",
    }),
  );
  return preview.events.map((event) => event.date);
}

async function withTimeZone<T>(zone: string, run: () => Promise<T>) {
  const previous = process.env.TZ;
  process.env.TZ = zone;
  try {
    return await run();
  } finally {
    if (previous === undefined) delete process.env.TZ;
    else process.env.TZ = previous;
  }
}

/** A minimal ZIP whose central directory declares `declaredSize` bytes. */
function zipDeclaring(declaredSize: number): Uint8Array<ArrayBuffer> {
  const name = new TextEncoder().encode("xl/workbook.xml");
  const data = new TextEncoder().encode("<x/>");
  const local = new DataView(new ArrayBuffer(30));
  local.setUint32(0, 0x04034b50, true);
  local.setUint16(4, 20, true);
  local.setUint32(18, data.length, true);
  local.setUint32(22, data.length, true);
  local.setUint16(26, name.length, true);
  const central = new DataView(new ArrayBuffer(46));
  central.setUint32(0, 0x02014b50, true);
  central.setUint16(4, 20, true);
  central.setUint16(6, 20, true);
  central.setUint32(20, data.length, true);
  central.setUint32(24, declaredSize, true);
  central.setUint16(28, name.length, true);
  const localSize = 30 + name.length + data.length;
  const centralSize = 46 + name.length;
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(8, 1, true);
  end.setUint16(10, 1, true);
  end.setUint32(12, centralSize, true);
  end.setUint32(16, localSize, true);
  return new Uint8Array([
    ...new Uint8Array(local.buffer),
    ...name,
    ...data,
    ...new Uint8Array(central.buffer),
    ...name,
    ...new Uint8Array(end.buffer),
  ]);
}

describe("SG-IMP-03 CP949 CSV through parseImportFile", () => {
  it("decodes a CP949 CSV and finds 날짜,종류 headers", async () => {
    const parsed = await parseImportFile(
      new File([CP949_CSV_BYTES], "복무기록.csv", { type: "text/csv" }),
    );
    expect(parsed.tabular.headers).toEqual([
      "날짜",
      "종류",
      "사용시간",
      "비고",
    ]);
    expect(JSON.stringify(parsed.tabular.rows)).not.toContain("\ufffd");
    expect(parsed.tabular.rows[0]).toMatchObject({
      날짜: "2026-03-05",
      종류: "연가",
      비고: "가족 행사",
    });
    expect(parsed.tabular.sourceLabel).toContain("CP949");
  });

  it("still reads UTF-8 CSV files", async () => {
    const parsed = await parseImportFile(
      new File(["\ufeff날짜,종류\n2026-03-05,연가\n"], "a.csv"),
    );
    expect(parsed.tabular.rows).toEqual([{ 날짜: "2026-03-05", 종류: "연가" }]);
  });
});

describe("SG-IMP-04 XLSX dates", () => {
  it("uses the cached result of a =DATE() cell and never evaluates formulas", async () => {
    const file = await workbookFile("dates.xlsx", (workbook) => {
      const sheet = workbook.addWorksheet("기록");
      sheet.addRow(["날짜", "종류", "비고"]);
      sheet.addRow([
        {
          formula: "DATE(2026,3,9)",
          result: new Date(Date.UTC(2026, 2, 9)),
        },
        "연가",
        { formula: 'HYPERLINK("http://example.invalid","x")', result: "x" },
      ]);
      // No cached value: must stay unresolved rather than be computed.
      sheet.addRow([{ formula: "DATE(2026,3,10)" }, "연가", ""]);
      sheet.getCell("A2").numFmt = "yyyy-mm-dd";
      sheet.getCell("A3").numFmt = "yyyy-mm-dd";
    });
    for (const zone of ["Asia/Seoul", "America/Los_Angeles", "UTC"]) {
      const tabular = await withTimeZone(zone, () => parseXlsxFile(file));
      expect(tabular.rows[0]?.비고).toBe("x");
      expect(await previewDates(tabular)).toEqual(["2026-03-09", null]);
    }
  });

  it("reads date-formatted cells as civil dates in any time zone", async () => {
    const file = await workbookFile("civil.xlsx", (workbook) => {
      const sheet = workbook.addWorksheet("기록");
      sheet.addRow(["날짜", "종류"]);
      sheet.addRow([new Date(Date.UTC(2026, 2, 5, 23, 30)), "연가"]);
      sheet.addRow([new Date(Date.UTC(2024, 1, 29)), "연가"]);
      sheet.getCell("A2").numFmt = "yyyy-mm-dd hh:mm";
      sheet.getCell("A3").numFmt = 'yyyy"년" m"월" d"일"';
    });
    for (const zone of ["Pacific/Kiritimati", "America/Los_Angeles"]) {
      const tabular = await withTimeZone(zone, () => parseXlsxFile(file));
      expect(await previewDates(tabular)).toEqual(["2026-03-05", "2024-02-29"]);
    }
  });

  it("handles 1904-based workbooks", async () => {
    const file = await workbookFile("mac.xlsx", (workbook) => {
      workbook.properties.date1904 = true;
      const sheet = workbook.addWorksheet("기록");
      sheet.addRow(["날짜", "종류"]);
      sheet.addRow([new Date(Date.UTC(2026, 2, 5)), "연가"]);
    });
    expect(await previewDates(await parseXlsxFile(file))).toEqual([
      "2026-03-05",
    ]);
  });

  it("does not guess a bare serial number in a General-format cell", async () => {
    const file = await workbookFile("serial.xlsx", (workbook) => {
      const sheet = workbook.addWorksheet("기록");
      sheet.addRow(["날짜", "종류"]);
      sheet.addRow([46086, "연가"]);
    });
    expect(await previewDates(await parseXlsxFile(file))).toEqual([null]);
  });
});

describe("input limits", () => {
  it("refuses files over 10MB before parsing", async () => {
    const big = new File([new Uint8Array(10 * 1024 * 1024 + 1)], "big.csv");
    await expect(parseImportFile(big)).rejects.toThrow(/10MB/);
  });

  it("refuses an XLSX whose archive would expand past the limit", async () => {
    const bomb = new File([zipDeclaring(0xfffffff0)], "bomb.xlsx");
    await expect(parseImportFile(bomb)).rejects.toThrow(/압축/);
  });

  it("explains a malformed XLSX in Korean", async () => {
    const broken = new File([new Uint8Array([1, 2, 3, 4, 5])], "broken.xlsx");
    await expect(parseImportFile(broken)).rejects.toThrow(
      /엑셀 파일을 열지 못했어요/,
    );
  });
});
