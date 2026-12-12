import { afterEach, describe, expect, it } from "vitest";

import {
  minutesOfTimeRange,
  tabularFromPositionedPdfText,
  type PositionedPdfText,
} from "@super-gongik/app-model/pdf-table";
import type { NativeHost } from "../src/host";
import { createNativeRuntime } from "../src/runtime";

/**
 * 사회복무포털 복무상황부 PDFs as the iOS app reads them (PDFKit word runs →
 * `importPreviewPdf`). Each case is a layout real ledgers produce: a cell that
 * wraps onto a second line, runs of one row sitting a few points apart, clock
 * ranges for 지각·조퇴·외출, leave around public holidays, and rows that clash
 * with records already stored.
 */

const header = (page = 1, y = 700): PositionedPdfText[] => [
  { page, x: 92.5, y, text: "날짜" },
  { page, x: 249.5, y, text: "복무상황" },
  { page, x: 297.2, y, text: "(확인자)" },
  { page, x: 473.8, y, text: "비고" },
];
const at = (y: number, x: number, text: string, page = 1) => ({
  page,
  x,
  y,
  text,
});

describe("daily-service ledger PDF rows", () => {
  it("keeps a note that sits a few points off its row's baseline", () => {
    const tabular = tabularFromPositionedPdfText([
      ...header(),
      at(680, 63.9, "2026-04-27"),
      at(681.8, 125.6, "(월)"),
      at(678.6, 155, "연가"),
      at(683.4, 440, "가사"),
    ]);
    expect(tabular.rows).toEqual([
      { 날짜: "2026-04-27", 복무상황: "연가", 사용시간: "", 비고: "가사" },
    ]);
  });

  it("folds a wrapped note line back into its cell", () => {
    const tabular = tabularFromPositionedPdfText([
      ...header(),
      at(680, 63.9, "2026-04-27"),
      at(680, 155, "연가"),
      at(680, 198.3, "[담당자]."),
      at(680, 440, "개인"),
      at(670, 440, "용무"),
      at(650, 63.9, "2026-04-28"),
      at(650, 155, "병가"),
      at(650, 198.3, "[담당자]."),
    ]);
    expect(tabular.rows).toEqual([
      { 날짜: "2026-04-27", 복무상황: "연가", 사용시간: "", 비고: "개인 용무" },
      { 날짜: "2026-04-28", 복무상황: "병가", 사용시간: "", 비고: "" },
    ]);
  });

  it("joins a status split over two lines around a vertically centred date", () => {
    const tabular = tabularFromPositionedPdfText([
      ...header(),
      at(686, 155, "병가"),
      at(680, 63.9, "2026-04-27"),
      at(674, 155, "조퇴"),
      at(680, 440, "2시간"),
      at(656, 63.9, "2026-04-28"),
      at(656, 155, "연가"),
    ]);
    expect(tabular.rows).toEqual([
      {
        날짜: "2026-04-27",
        복무상황: "병가 조퇴",
        사용시간: "2시간",
        비고: "",
      },
      { 날짜: "2026-04-28", 복무상황: "연가", 사용시간: "", 비고: "" },
    ]);
  });

  it("splits 복무상황 from 비고 by column when no confirmer stamp is printed", () => {
    const tabular = tabularFromPositionedPdfText([
      ...header(),
      at(680, 63.9, "2026-04-27"),
      at(680, 155, "연가"),
      at(680, 440, "개인"),
    ]);
    expect(tabular.rows[0]).toMatchObject({ 복무상황: "연가", 비고: "개인" });
  });

  it("reads hour-unit 지각·외출·조퇴, including a clock range", () => {
    const tabular = tabularFromPositionedPdfText([
      ...header(),
      at(680, 63.9, "2026-04-27"),
      at(680, 155, "지각"),
      at(680, 440, "1시간"),
      at(680, 462, "30분"),
      at(660, 63.9, "2026-04-28"),
      at(660, 155, "외출"),
      at(660, 440, "02:00"),
      at(640, 63.9, "2026-04-29"),
      at(640, 155, "조퇴"),
      at(640, 440, "14:00~18:00"),
    ]);
    expect(tabular.rows).toEqual([
      {
        날짜: "2026-04-27",
        복무상황: "지각",
        사용시간: "1시간 30분",
        비고: "",
      },
      { 날짜: "2026-04-28", 복무상황: "외출", 사용시간: "02:00", 비고: "" },
      {
        날짜: "2026-04-29",
        복무상황: "조퇴",
        사용시간: "4시간",
        비고: "14:00~18:00",
      },
    ]);
  });

  it("keeps the leave days of a run that spans a public holiday and a weekend", () => {
    const tabular = tabularFromPositionedPdfText([
      ...header(),
      at(680, 63.9, "2026-09-24"),
      at(680, 155, "연가"),
      at(660, 63.9, "2026-09-25"),
      at(660, 155, "추석"),
      at(640, 63.9, "2026-09-26"),
      at(640, 155, "토요일"),
      at(620, 63.9, "2026-09-27"),
      at(620, 155, "일요일"),
      at(600, 63.9, "2026-09-28"),
      at(600, 155, "연가"),
      // Next page repeats the heading; it is not a wrapped line of 09-28.
      ...header(2),
      at(680, 63.9, "2026-09-29", 2),
      at(680, 155, "연가", 2),
    ]);
    expect(tabular.rows.map((row) => row.날짜)).toEqual([
      "2026-09-24",
      "2026-09-28",
      "2026-09-29",
    ]);
  });

  it("does not fold a total line or a far footer into the last record", () => {
    const tabular = tabularFromPositionedPdfText([
      ...header(),
      at(680, 63.9, "2026-04-27"),
      at(680, 155, "연가"),
      at(660, 63.9, "2026-04-28"),
      at(660, 155, "연가"),
      at(650, 63.9, "합계 2일"),
      at(80, 300, "1 / 1"),
    ]);
    expect(tabular.rows).toEqual([
      { 날짜: "2026-04-27", 복무상황: "연가", 사용시간: "", 비고: "" },
      { 날짜: "2026-04-28", 복무상황: "연가", 사용시간: "", 비고: "" },
    ]);
  });
});

describe("generic PDF tables", () => {
  it("folds a wrapped 비고 line instead of making a dateless record", () => {
    const tabular = tabularFromPositionedPdfText([
      at(700, 10, "사용일자"),
      at(700, 110, "복무상황"),
      at(700, 210, "사용시간"),
      at(700, 310, "비고"),
      at(680, 10, "2026-06-12"),
      at(680, 110, "연가"),
      at(680, 210, "4시간"),
      at(680, 310, "병원"),
      at(671, 310, "진료"),
      at(650, 10, "2026-06-13"),
      at(651.5, 110, "병가"),
      at(648.6, 210, "8시간"),
    ]);
    expect(tabular.rows).toEqual([
      {
        사용일자: "2026-06-12",
        복무상황: "연가",
        사용시간: "4시간",
        비고: "병원 진료",
      },
      { 사용일자: "2026-06-13", 복무상황: "병가", 사용시간: "8시간", 비고: "" },
    ]);
  });
});

describe("clock ranges", () => {
  it.each([
    ["14:00~18:00", 240],
    ["09:00 - 10:30", 90],
    ["14시~18시 30분", 270],
    ["18:00~09:00", null],
    ["연가", null],
  ])("%s → %s minutes", (text, minutes) => {
    expect(minutesOfTimeRange(text)).toBe(minutes);
  });
});

// ── Through the runtime the iOS app calls ──────────────────────────────────

function memoryHost(): NativeHost {
  const values = new Map<string, string>();
  return {
    kvGet: (key) => values.get(key) ?? null,
    kvSet: (key, value) => (values.set(key, value), null),
    kvRemove: (key) => (values.delete(key), null),
    kvKeys: () => [...values.keys()].sort(),
    kvCompareAndSet: (key, expected, value) => {
      if ((values.get(key) ?? null) !== expected) return false;
      values.set(key, value);
      return true;
    },
    randomBytes: (count) => Array.from({ length: count }, (_, i) => i % 256),
    log: () => undefined,
  };
}

afterEach(() => {
  globalThis.__sgHost = undefined;
});

type Preview = {
  preview: {
    events: {
      sourceRowIndex: number;
      date: string | null;
      eventType: string | null;
      durationMinutes: number | null;
      note: string | null;
    }[];
  };
  statuses: Record<string, { decision: string; message: string | null }>;
  acceptedRows: number[];
};

describe("importPreviewPdf (iOS path)", () => {
  it("classifies wrapped and hour-unit rows and marks rows that clash with stored records", async () => {
    globalThis.__sgHost = memoryHost();
    const runtime = createNativeRuntime();
    await runtime.open();
    await runtime.run(
      "createProfile",
      JSON.stringify([
        { callUpDate: "2026-03-02", expectedDischargeDate: "2027-12-01" },
      ]),
    );
    const items = [
      ...header(),
      at(686, 155, "병가"),
      at(680, 63.9, "2026-04-27"),
      at(674, 155, "조퇴"),
      at(680, 440, "2시간"),
      at(656, 63.9, "2026-04-28"),
      at(656, 155, "조퇴"),
      at(656, 440, "14:00~18:00"),
      at(632, 63.9, "2026-04-29"),
      at(632, 155, "연가"),
      at(632, 198.3, "[담당자]."),
      at(632, 440, "개인"),
      at(624, 440, "용무"),
    ];
    const sha = "a".repeat(64);
    const first = JSON.parse(
      await runtime.importPreviewPdf(
        JSON.stringify(items),
        "복무상황부.pdf",
        sha,
      ),
    ) as Preview;
    const events = first.preview.events;
    expect(events.map((event) => [event.date, event.eventType])).toEqual([
      ["2026-04-27", "SICK_LEAVE"],
      ["2026-04-28", "EARLY_LEAVE"],
      ["2026-04-29", "ANNUAL_LEAVE"],
    ]);
    expect(events[0]?.durationMinutes).toBe(120);
    expect(events[1]?.durationMinutes).toBe(240);
    expect(events[2]?.note).toBe("개인 용무");

    const committed = JSON.parse(
      await runtime.importCommit(
        JSON.stringify(first.preview),
        "{}",
        JSON.stringify(first.acceptedRows),
        "[]",
      ),
    ) as { ok: boolean };
    expect(committed.ok).toBe(true);

    // The same records from another export (different file) are already stored.
    const again = JSON.parse(
      await runtime.importPreviewPdf(
        JSON.stringify(items),
        "복무상황부-2.pdf",
        "b".repeat(64),
      ),
    ) as Preview;
    const decisions = Object.values(again.statuses).map(
      (status) => status.decision,
    );
    expect(decisions.every((decision) => decision !== "NEW")).toBe(true);
    expect(again.acceptedRows).toEqual([]);
  });
});
