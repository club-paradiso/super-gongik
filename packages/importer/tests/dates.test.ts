import { describe, expect, it } from "vitest";

import { mapColumns, normalizeEventRow, parseDateCell } from "../src";

// SG-IMP-04: Korean date notations and spreadsheet dates are civil dates.

describe("SG-IMP-04 Korean and spreadsheet date notations", () => {
  it.each([
    ["2026. 3. 5.", "2026-03-05"],
    ["2026.03.05.", "2026-03-05"],
    ["2026.3.5", "2026-03-05"],
    ["2026-03-05 09:00", "2026-03-05"],
    ["2026-03-05 09:00:30", "2026-03-05"],
    ["2026-03-05T09:00", "2026-03-05"],
    ["2026/03/05", "2026-03-05"],
    ["2026/03/05(목)", "2026-03-05"],
    ["2026. 3. 5.(목)", "2026-03-05"],
    ["2026-03-05 (목) 09:00", "2026-03-05"],
    ["2026년 3월 5일", "2026-03-05"],
    ["２０２６．３．５．", "2026-03-05"],
    ["20260305", "2026-03-05"],
    ["2024-02-29", "2024-02-29"],
  ])("'%s' → %s", (input, expected) => {
    expect(parseDateCell(input)).toBe(expected);
  });

  it.each([
    "2026-02-29",
    "2026-02-30",
    "2026-13-01",
    "2026. 4. 31.",
    "2026-03-05 25:00",
    "2026-03-05T09:00:00Z",
    "2026-03-05T09:00:00+09:00",
    "26-03-05",
    "３月５日",
    "45000",
    "2026..03.05",
  ])("'%s' is rejected", (input) => {
    expect(parseDateCell(input)).toBeNull();
  });

  it("does not read a bare spreadsheet serial number as a date", () => {
    expect(parseDateCell(45000)).toBeNull();
  });

  it("reads spreadsheet date values as civil dates regardless of time of day", () => {
    expect(parseDateCell(new Date(Date.UTC(2026, 2, 5)))).toBe("2026-03-05");
    expect(parseDateCell(new Date(Date.UTC(2026, 2, 5, 23, 59)))).toBe(
      "2026-03-05",
    );
    expect(parseDateCell(new Date(Date.UTC(2024, 1, 29, 9)))).toBe(
      "2024-02-29",
    );
  });

  it("explains an impossible calendar date", () => {
    const row = { 날짜: "2026-02-30", 구분: "연가" };
    const candidate = normalizeEventRow(row, 2, mapColumns(Object.keys(row)));
    expect(candidate.date).toBeNull();
    const warning = candidate.warnings.find(
      (item) => item.code === "INVALID_DATE",
    );
    expect(warning?.message).toContain("2026-02-30");
    expect(warning?.message).toContain("달력에 없는 날짜");
  });

  it("explains a number that looks like a spreadsheet serial", () => {
    const row = { 날짜: "45000", 구분: "연가" };
    const candidate = normalizeEventRow(row, 2, mapColumns(Object.keys(row)));
    expect(candidate.date).toBeNull();
    expect(
      candidate.warnings.find((item) => item.code === "UNRECOGNIZED_DATE")
        ?.message,
    ).toMatch(/일련번호/);
  });
});
