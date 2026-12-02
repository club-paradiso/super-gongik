import { describe, expect, it } from "vitest";

import { createNativeRuntime } from "../src/runtime";
import { CALC_03_TODAY, calc03Document } from "./fixture-cases";

/**
 * The 홈 quick records open the shared editor with a patch. 공가 and 특별휴가
 * are leave types of the vocabulary; 출장 has no record type in the rules, so
 * it is a memo (USER_NOTE titled "출장") that changes no calculation.
 */
const runtime = createNativeRuntime();
const call = (name: string, args: unknown[]) =>
  (JSON.parse(runtime.call(name, JSON.stringify(args))) as { value: unknown })
    .value;

type Form = { eventType: string; title: string; mode: string };
type Evaluation = {
  validation: { valid?: boolean; ok?: boolean; issues?: unknown[] };
  draft: { eventType: string; title: string | null } | null;
};

function evaluate(patch: Record<string, unknown>) {
  const initial = call("eventFormInitial", [null, CALC_03_TODAY]) as Form;
  const form = call("eventFormPatch", [initial, patch]) as Form;
  const doc = calc03Document as { profile: unknown; events: unknown[] };
  const result = call("eventFormEvaluate", [
    form,
    doc.profile,
    doc.events,
    null,
  ]) as Evaluation;
  return { form, result };
}

describe("홈 quick records", () => {
  it.each([["OFFICIAL_LEAVE"], ["SPECIAL_LEAVE"]])(
    "%s opens as an all-day leave draft",
    (eventType) => {
      const { form, result } = evaluate({ eventType });
      expect(form.eventType).toBe(eventType);
      expect(form.mode).toBe("ALL_DAY");
      expect(result.draft?.eventType).toBe(eventType);
    },
  );

  it("출장 becomes a memo titled 출장", () => {
    const { form, result } = evaluate({
      eventType: "USER_NOTE",
      title: "출장",
    });
    expect(form.eventType).toBe("USER_NOTE");
    expect(result.draft).toMatchObject({
      eventType: "USER_NOTE",
      title: "출장",
    });
    expect(result.validation.issues ?? []).toEqual([]);
  });
});
