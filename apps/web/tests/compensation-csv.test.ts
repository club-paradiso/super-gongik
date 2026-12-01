/**
 * 월별 급여 내역 CSV. The export must equal what the 급여 screen shows per
 * month, and keep the engine's fail-closed rules: no amount for a
 * component that is not CALCULATED, no total unless the month is COMPLETE,
 * never 0 for an unknown value. Documents are built with the real commands.
 */
import { describe, expect, it } from "vitest";

import {
  createEmptyUserData,
  createProfile,
  saveAttendanceMonth,
  type AttendanceMonthInput,
  type CommandContext,
  type CommandResult,
  type DateOnly,
  type ServiceProfileInput,
  type UserData,
  type YearMonth,
} from "@super-gongik/domain";

import {
  COMPENSATION_CSV_HEADER,
  compensationExportMonths,
  compensationHistoryToCsv,
} from "../src/lib/compensation-csv";
import { evaluateMoneyMonth } from "@super-gongik/app-model/money-model";

function context(): CommandContext {
  let counter = 0;
  return {
    now: "2026-01-01T00:00:00.000Z",
    deviceId: "device-csv",
    createId: () => `csv-${String(++counter).padStart(3, "0")}`,
  };
}

function unwrap<T>(result: CommandResult<T>): UserData {
  if (!result.ok) throw new Error(result.errors.map((e) => e.message).join());
  return result.data;
}

const PROFILE = {
  callUpDate: "2026-01-05" as DateOnly,
  expectedDischargeDate: "2027-10-04" as DateOnly,
  serviceCategory: null,
  workplaceType: null,
  defaultCommuteCost: 3_000,
  defaultMealAllowanceOverride: null,
  timezone: "Asia/Seoul",
  priorServiceCredit: "NONE",
  workPattern: "WEEKDAY_DAYTIME",
  workWeekdays: [1, 2, 3, 4, 5],
} as ServiceProfileInput;

function document(months: string[]): UserData {
  const ctx = context();
  let data = createEmptyUserData(ctx.deviceId);
  data = unwrap(createProfile(data, PROFILE, ctx));
  for (const month of months) {
    const input: AttendanceMonthInput = {
      month: month as YearMonth,
      nonWorkingDates: [],
      dayOverrides: [],
      hadNonPayableAbsence: false,
      nonPayableDates: [],
      nonPayableDatesConfirmed: false,
      roundingPolicy: "NATIONAL_TREASURY_ARTICLE_47",
    };
    data = unwrap(saveAttendanceMonth(data, input, ctx));
  }
  return data;
}

/** Minimal RFC 4180 reader for the cells this export can contain. */
function parse(csv: string): string[][] {
  expect(csv.startsWith("﻿")).toBe(true);
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  const text = csv.slice(1);
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') {
        cell += '"';
        i += 1;
      } else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ",") {
      row.push(cell);
      cell = "";
    } else if (ch === "\r" && text[i + 1] === "\n") {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
      i += 1;
    } else cell += ch;
  }
  expect(cell).toBe("");
  expect(row).toEqual([]);
  return rows;
}

function column(name: (typeof COMPENSATION_CSV_HEADER)[number]) {
  return COMPENSATION_CSV_HEADER.indexOf(name);
}

describe("compensationExportMonths", () => {
  it("runs from the call-up month to the current month", () => {
    expect(
      compensationExportMonths(
        "2026-01-05" as DateOnly,
        "2027-10-04" as DateOnly,
        "2026-04-30" as DateOnly,
      ),
    ).toEqual(["2026-01", "2026-02", "2026-03", "2026-04"]);
  });

  it("stops at the discharge month and crosses the year boundary", () => {
    expect(
      compensationExportMonths(
        "2026-11-05" as DateOnly,
        "2027-02-04" as DateOnly,
        "2028-06-01" as DateOnly,
      ),
    ).toEqual(["2026-11", "2026-12", "2027-01", "2027-02"]);
  });

  it("is empty before call-up", () => {
    expect(
      compensationExportMonths(
        "2026-03-05" as DateOnly,
        "2027-12-04" as DateOnly,
        "2026-02-28" as DateOnly,
      ),
    ).toEqual([]);
  });
});

describe("compensationHistoryToCsv", () => {
  it("returns null without a profile", () => {
    expect(
      compensationHistoryToCsv(
        createEmptyUserData("device-empty"),
        "2026-11-30" as DateOnly,
      ),
    ).toBeNull();
  });

  it("has one row per month, equal to the money screen, and never prints an unknown amount", () => {
    const today = "2026-11-30" as DateOnly;
    const data = document(["2026-11"]);
    const rows = parse(compensationHistoryToCsv(data, today)!);
    expect(rows[0]).toEqual([...COMPENSATION_CSV_HEADER]);
    const body = rows.slice(1);
    expect(body.map((row) => row[0])).toEqual(
      compensationExportMonths(
        data.profile!.callUpDate,
        data.profile!.expectedDischargeDate,
        today,
      ),
    );

    let complete = 0;
    let incomplete = 0;
    for (const row of body) {
      expect(row).toHaveLength(COMPENSATION_CSV_HEADER.length);
      const month = row[0] as YearMonth;
      const money = evaluateMoneyMonth(
        data,
        data.profile!,
        month,
        today,
      ).compensation;
      const total = row[column("합계(원)")];
      if (money.status === "COMPLETE") {
        complete += 1;
        expect(total).toBe(String(money.total));
        expect(row[column("상태")]).toBe("계산 완료");
        expect(row[column("계산하지 못한 이유")]).toBe("");
      } else {
        incomplete += 1;
        // No total for an incomplete month, and a stated reason.
        expect(total).toBe("");
        expect(row[column("계산하지 못한 이유")]).not.toBe("");
      }
      for (const [key, amountCol] of [
        ["BASE_PAY", "기본급(원)"],
        ["MEAL", "식비(원)"],
        ["TRANSPORT", "교통비(원)"],
      ] as const) {
        const component = money.components.find((item) => item.key === key);
        const cell = row[column(amountCol)];
        if (component?.status === "CALCULATED") {
          expect(cell).toBe(String(component.monthlyAmount));
        } else {
          expect(cell).toBe("");
        }
      }
    }
    // The fixture covers both kinds of month: November is confirmed,
    // the earlier months are not.
    expect(complete).toBeGreaterThan(0);
    expect(incomplete).toBeGreaterThan(0);
    expect(body.at(-1)![column("상태")]).toBe("계산 완료");
  });

  it("does not export months after today", () => {
    const rows = parse(
      compensationHistoryToCsv(document([]), "2026-02-10" as DateOnly)!,
    );
    expect(rows.slice(1).map((row) => row[0])).toEqual(["2026-01", "2026-02"]);
  });
});
