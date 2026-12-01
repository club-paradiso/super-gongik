// Performance baseline (DIRECTIVE 02-C §11). Not part of `pnpm test`:
//   cd apps/web && npx vitest bench --run tests/perf
// Synthetic data only. A real 21-month service produces a few hundred
// records; 1,000 is a heavy user and 5,000 a stress case.
import { bench, describe } from "vitest";

import { createServiceEvent, userDataSchema } from "@super-gongik/domain";

import { buildHomeModel } from "@super-gongik/app-model/home-model";
import { buildAppProjection } from "@super-gongik/app-model/projections";

import { dataWithRecords, TODAY } from "./records";

for (const count of [0, 100, 1000, 5000]) {
  describe(`${count} records`, () => {
    const data = dataWithRecords(count);
    const profile = data.profile!;
    const text = JSON.stringify(data);

    bench("app projection (home/calendar/money)", () => {
      buildAppProjection(data, profile, TODAY);
    });

    bench("projection + home model", () => {
      buildHomeModel(profile, buildAppProjection(data, profile, TODAY), TODAY);
    });

    bench("load: JSON.parse + schema validation", () => {
      userDataSchema.parse(JSON.parse(text));
    });

    bench("save: JSON.stringify", () => {
      JSON.stringify(data);
    });

    bench("add one record (validation against all records)", () => {
      createServiceEvent(
        data,
        {
          eventType: "OUTING",
          startDate: "2027-06-14",
          endDate: "2027-06-14",
          timing: {
            kind: "PARTIAL",
            durationMinutes: 30,
            startTime: null,
            endTime: null,
          },
          title: null,
          note: null,
        },
        { now: "2027-06-14T00:00:00.000Z", deviceId: "d", createId: () => "x" },
      );
    });
  });
}
