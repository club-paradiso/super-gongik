import { describe, expect, it } from "vitest";

import { createNativeRuntime } from "../src/runtime";
import { CALC_03_TODAY, calc03Document } from "./fixture-cases";

/**
 * The native 홈 draws the setup checklist from `buildNativeProjection`'s
 * `homeSetup`, the same `homeSetupSteps` the web home calls. These checks
 * pin the wiring (inputs taken from the stored document), not the copy.
 */
const runtime = createNativeRuntime();

type Step = { key: string; done: boolean; target: string };
type Envelope = { value: { homeSetup?: Step[] } };

function project(document: unknown, today: string): Step[] {
  const envelope = JSON.parse(
    runtime.call("buildNativeProjection", JSON.stringify([document, today])),
  ) as Envelope;
  if (!envelope.value.homeSetup) throw new Error("homeSetup missing");
  return envelope.value.homeSetup;
}

describe("native home setup checklist", () => {
  it("lists the four web items in the web order and targets", () => {
    const steps = project(calc03Document, CALC_03_TODAY);
    expect(steps.map((step) => [step.key, step.target])).toEqual([
      ["PRIOR_SERVICE", "SETTINGS"],
      ["COMMUTE", "SETTINGS"],
      ["LEAVE_GRANT", "LEDGER"],
      ["ATTENDANCE", "MONEY"],
    ]);
  });

  it("follows the stored profile: a 0 won fare counts as answered", () => {
    const base = calc03Document as { profile: Record<string, unknown> };
    const unanswered = project(
      {
        ...base,
        profile: {
          ...base.profile,
          priorServiceCredit: null,
          defaultCommuteCost: null,
        },
      },
      CALC_03_TODAY,
    );
    expect(unanswered.slice(0, 2).map((step) => step.done)).toEqual([
      false,
      false,
    ]);
    const walking = project(
      { ...base, profile: { ...base.profile, defaultCommuteCost: 0 } },
      CALC_03_TODAY,
    );
    expect(walking[1]).toMatchObject({ key: "COMMUTE", done: true });
  });

  it("counts this month's attendance only when it is saved", () => {
    const base = calc03Document as { attendanceMonths?: unknown[] };
    const none = project({ ...base, attendanceMonths: [] }, CALC_03_TODAY);
    expect(none[3]).toMatchObject({ key: "ATTENDANCE", done: false });
  });

  it("carries 남은 병가 from the shared sick-leave summary", () => {
    const envelope = JSON.parse(
      runtime.call(
        "buildNativeProjection",
        JSON.stringify([calc03Document, CALC_03_TODAY]),
      ),
    ) as {
      value: { sickLeave?: { remainingLabel: string; threshold: number } };
    };
    expect(envelope.value.sickLeave?.threshold).toBe(30);
    expect(envelope.value.sickLeave?.remainingLabel).toMatch(/^\d+(~\d+)?일$/);
  });
});
