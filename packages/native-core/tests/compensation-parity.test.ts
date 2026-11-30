import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import { createNativeRuntime } from "../src/runtime";
import { CALC_03_TODAY, calc03Document } from "./fixture-cases";

/**
 * SG-CALC-03 on the native path: the 오늘 tab reads `project()` and the 급여
 * tab reads `moneyMonth()`. For the same records and month both must carry
 * one compensation evaluation, live and in the stored contract fixtures the
 * Swift suite replays through JavaScriptCore.
 */
const here = dirname(fileURLToPath(import.meta.url));
const fixtureDir = resolve(here, "../../../contracts/fixtures");
const runtime = createNativeRuntime();
const month = CALC_03_TODAY.slice(0, 7);

type Envelope = { value: { compensation: unknown } };

function storedCase(suite: string, id: string): Envelope {
  const file = JSON.parse(
    readFileSync(resolve(fixtureDir, `${suite}.json`), "utf8"),
  ) as { cases: Array<{ id: string; expected: Envelope }> };
  const found = file.cases.find((item) => item.id === id);
  if (!found) throw new Error(`${suite}: missing case ${id}`);
  return found.expected;
}

describe("native home and money agree (SG-CALC-03)", () => {
  it("projection and money month return the same evaluation", () => {
    const home = JSON.parse(
      runtime.call(
        "buildNativeProjection",
        JSON.stringify([calc03Document, CALC_03_TODAY]),
      ),
    ) as Envelope;
    const money = JSON.parse(
      runtime.call(
        "evaluateMoneyMonth",
        JSON.stringify([
          calc03Document,
          calc03Document.profile,
          month,
          CALC_03_TODAY,
        ]),
      ),
    ) as Envelope;
    expect(home.value.compensation).toEqual(money.value.compensation);
    expect(money.value.compensation).toMatchObject({
      status: "COMPLETE",
      total: 1_280_000,
    });
  });

  it("the stored contract fixtures carry the same evaluation", () => {
    const home = storedCase(
      "projection",
      `sick streak across confirmed months (SG-CALC-03) @ ${CALC_03_TODAY}`,
    );
    const money = storedCase(
      "event-form",
      "money month sick streak across confirmed months (SG-CALC-03)",
    );
    expect(home.value.compensation).toEqual(money.value.compensation);
  });
});
