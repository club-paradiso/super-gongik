import { bench, describe } from "vitest";

import {
  buildLeaveLedger,
  calculateServiceProgress,
} from "@super-gongik/domain";
import {
  deriveAnnualLeaveCredits,
  deriveServiceWorkdays,
} from "@super-gongik/rules";

import {
  buildLedgerForProfile,
  evaluateCompensation,
} from "@super-gongik/app-model/projections";

import { dataWithRecords, TODAY } from "./records";

for (const count of [1000]) {
  describe(`breakdown ${count}`, () => {
    const data = dataWithRecords(count);
    const profile = data.profile!;
    const ledger = buildLedgerForProfile(data, profile, TODAY);
    bench("progress", () => void calculateServiceProgress(profile, TODAY));
    bench(
      "credits",
      () =>
        void deriveAnnualLeaveCredits({
          callUpDate: profile.callUpDate,
          referenceDate: TODAY,
        }),
    );
    bench(
      "ledger",
      () =>
        void buildLeaveLedger({
          credits: deriveAnnualLeaveCredits({
            callUpDate: profile.callUpDate,
            referenceDate: TODAY,
          }),
          events: data.events,
          adjustments: data.leaveAdjustments,
          snapshots: data.leaveSnapshots,
          workdayMinutes: profile.workdayMinutes,
          today: TODAY,
        }),
    );
    bench(
      "compensation",
      () => void evaluateCompensation(data, profile, TODAY),
    );
    bench(
      "workdays",
      () =>
        void deriveServiceWorkdays({
          profile,
          events: data.events,
          attendanceMonths: data.attendanceMonths,
          annualLeave: ledger.balance,
          today: TODAY,
        }),
    );
  });
}
