// LIB-PERF-01: findLeaveOverlaps compared every pair of leave records
// (O(n²)) and dominated the home projection at 1,000 records. The sweep that
// replaced it must return exactly what the all-pairs scan returned: the same
// pairs, the same orientation, the same order.
import { describe, expect, it } from "vitest";

import {
  compareLeaveRecords,
  createServiceEvent,
  findLeaveOverlaps,
  isAnnualLeaveAttendanceType,
  isLeaveEventType,
  isLive,
  serviceEventSchema,
  type ServiceEvent,
} from "../src";
import { allDay, context, userDataWithProfile } from "./helpers";

/** The original implementation, kept as the reference. */
function allPairs(events: readonly ServiceEvent[]) {
  const live = events.filter(
    (event) =>
      isLive(event) &&
      (isLeaveEventType(event.eventType) ||
        isAnnualLeaveAttendanceType(event.eventType)),
  );
  const conflicts: Array<[string, string]> = [];
  const unresolved: Array<[string, string]> = [];
  for (let i = 0; i < live.length; i += 1) {
    for (let j = i + 1; j < live.length; j += 1) {
      const verdict = compareLeaveRecords(live[i]!, live[j]!);
      if (verdict === "CONFLICT") conflicts.push([live[i]!.id, live[j]!.id]);
      if (verdict === "UNRESOLVED") unresolved.push([live[i]!.id, live[j]!.id]);
    }
  }
  return { conflicts, unresolved };
}

function template(): ServiceEvent {
  const result = createServiceEvent(
    userDataWithProfile(),
    allDay("ANNUAL_LEAVE", "2026-06-01"),
    context(),
  );
  if (!result.ok) throw new Error("template");
  return result.value;
}

function random(seed: number) {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 2 ** 32;
  };
}

const TYPES = [
  "ANNUAL_LEAVE",
  "SICK_LEAVE",
  "OUTING",
  "LATE_ARRIVAL",
  "EARLY_LEAVE",
  "SPECIAL_LEAVE",
  "SERVICE_ABSENCE",
] as const;

function day(offset: number) {
  const value = new Date(Date.UTC(2026, 5, 1 + offset));
  return value.toISOString().slice(0, 10);
}

function randomEvents(seed: number, count: number, spanDays: number) {
  const next = random(seed);
  const base = template();
  const pick = <T>(items: readonly T[]) =>
    items[Math.floor(next() * items.length)]!;
  return Array.from({ length: count }, (_, index) => {
    const start = Math.floor(next() * spanDays);
    const length = next() < 0.8 ? 0 : Math.floor(next() * 4);
    const eventType = pick(TYPES);
    const shape = next();
    const timing =
      eventType === "ANNUAL_LEAVE" && shape < 0.3
        ? { kind: "HALF_DAY" as const, half: pick(["AM", "PM", null] as const) }
        : shape < 0.6 && eventType !== "SERVICE_ABSENCE"
          ? {
              kind: "PARTIAL" as const,
              durationMinutes: 60,
              startTime: next() < 0.5 ? "09:00" : null,
              endTime: next() < 0.5 ? "10:00" : null,
            }
          : { kind: "ALL_DAY" as const, dayCount: length + 1 };
    const single = timing.kind !== "ALL_DAY";
    return serviceEventSchema.parse({
      ...base,
      id: `e-${seed}-${index}`,
      eventType,
      startDate: day(start),
      endDate: day(single ? start : start + length),
      timing,
      deletedAt: next() < 0.1 ? "2026-09-01T00:00:00.000Z" : null,
    });
  });
}

describe("findLeaveOverlaps (sweep) equals the all-pairs scan", () => {
  it.each([1, 2, 3, 4, 5, 6, 7, 8, 9, 10])("random record set #%i", (seed) => {
    const events = randomEvents(seed, 120, seed % 2 ? 20 : 200);
    const expected = allPairs(events);
    expect(findLeaveOverlaps(events)).toEqual(expected);
    // The generator must actually exercise both kinds of verdict.
    if (seed % 2) {
      expect(expected.conflicts.length).toBeGreaterThan(0);
      expect(expected.unresolved.length).toBeGreaterThan(0);
    }
  });

  it("keeps the input orientation when a later record starts first", () => {
    const base = template();
    const late = serviceEventSchema.parse({
      ...base,
      id: "listed-first",
      startDate: "2026-06-10",
      endDate: "2026-06-10",
    });
    const early = serviceEventSchema.parse({
      ...base,
      id: "listed-second",
      startDate: "2026-06-08",
      endDate: "2026-06-12",
      timing: { kind: "ALL_DAY", dayCount: 5 },
    });
    expect(findLeaveOverlaps([late, early]).conflicts).toEqual([
      ["listed-first", "listed-second"],
    ]);
  });

  it("handles a large, mostly disjoint history", () => {
    const events = randomEvents(42, 3000, 640);
    expect(findLeaveOverlaps(events)).toEqual(allPairs(events));
  });
});
