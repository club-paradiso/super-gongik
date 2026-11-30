// Synthetic records for the performance benches (tests/perf/*.bench.ts).
import {
  buildServiceProfile,
  createEmptyUserData,
  createServiceEvent,
  serviceEventSchema,
  type ServiceEvent,
  type UserData,
} from "@super-gongik/domain";

export const TODAY = "2027-06-15" as const;
const TYPES = [
  "ANNUAL_LEAVE",
  "SICK_LEAVE",
  "LATE_ARRIVAL",
  "EARLY_LEAVE",
  "OUTING",
];

function addDays(date: string, days: number) {
  const value = new Date(`${date}T00:00:00Z`);
  value.setUTCDate(value.getUTCDate() + days);
  return value.toISOString().slice(0, 10);
}

function baseData(): UserData {
  const profile = buildServiceProfile(
    {
      callUpDate: "2026-03-16",
      expectedDischargeDate: "2027-12-15",
      serviceCategory: null,
      workplaceType: null,
      institutionName: null,
      defaultCommuteCost: null,
      defaultMealAllowanceOverride: null,
      timezone: "Asia/Seoul",
    },
    {
      id: "profile-1",
      localProfileId: "profile-1",
      timestamp: "2026-03-16T00:00:00.000Z",
    },
  );
  return { ...createEmptyUserData("device-bench"), profile };
}

/** `count` schema-valid records spread over the service period. */
export function dataWithRecords(count: number): UserData {
  let data = baseData();
  let counter = 0;
  const context = {
    now: "2026-09-01T00:00:00.000Z",
    deviceId: "device-bench",
    createId: () => `bench-${++counter}`,
  };
  const template: ServiceEvent[] = [];
  // Real commands for the first records (distinct weekdays, mixed types)...
  for (
    let day = 0;
    template.length < Math.min(count, 300) && day < 600;
    day += 1
  ) {
    const date = addDays("2026-03-16", day);
    const weekday = new Date(`${date}T00:00:00Z`).getUTCDay();
    if (weekday === 0 || weekday === 6) continue;
    const type = TYPES[template.length % TYPES.length];
    const partial = type !== "ANNUAL_LEAVE" && type !== "SICK_LEAVE";
    const result = createServiceEvent(
      data,
      {
        eventType: type,
        startDate: date,
        endDate: date,
        timing: partial
          ? {
              kind: "PARTIAL",
              durationMinutes: 60,
              startTime: null,
              endTime: null,
            }
          : { kind: "ALL_DAY", dayCount: 1 },
        title: null,
        note: null,
      },
      context,
    );
    if (result.ok) {
      data = result.data;
      template.push(result.value);
    }
  }
  // ...then schema-valid copies for the stress sizes (same shapes, new ids).
  const events = [...template];
  while (events.length < count) {
    const source = template[events.length % template.length]!;
    events.push(
      serviceEventSchema.parse({
        ...source,
        id: `bench-copy-${events.length}`,
      }),
    );
  }
  return { ...data, events: events.slice(0, count) };
}
