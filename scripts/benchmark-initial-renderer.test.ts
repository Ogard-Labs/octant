import { describe, expect, it } from "vitest";
import {
  compareWithBudget,
  KEPT_OFF_FIRST_LOAD,
  keptOffModulesInFirstLoad,
  readBudget,
} from "./benchmark-initial-renderer";

const BUDGET = { mainEntryBytes: 1_000, cssBytes: 500, gzipBytes: 800 };

describe("initial renderer budget", () => {
  it("accepts a renderer exactly at its budget", () => {
    expect(compareWithBudget(BUDGET, BUDGET)).toEqual([]);
  });

  it("refuses one byte of growth in any measure and names each overrun", () => {
    expect(
      compareWithBudget({ mainEntryBytes: 1_000, cssBytes: 501, gzipBytes: 801 }, BUDGET),
    ).toEqual([
      { measure: "cssBytes", measured: 501, budget: 500 },
      { measure: "gzipBytes", measured: 801, budget: 800 },
    ]);
  });

  it("refuses a budget file that leaves out a measure, so no limit goes unchecked", () => {
    expect(readBudget({ mainEntryBytes: 1_000, cssBytes: 500 })).toEqual({
      status: "refused",
      message: "scripts/initial-renderer-budget.json has no whole-byte gzipBytes.",
    });
    expect(readBudget(BUDGET)).toEqual({ status: "read", budget: BUDGET });
  });
});

describe("modules kept off the first load", () => {
  it("keeps the Canvas contract off the first load", () => {
    expect(KEPT_OFF_FIRST_LOAD).toContain("packages/contracts/src/canvas.ts");
  });

  it("allows routine schedules at startup and flags the full automation contract", () => {
    expect(
      keptOffModulesInFirstLoad([
        "/checkout/packages/contracts/src/automationSchedule.ts",
        "/checkout/packages/contracts/src/automation.ts",
      ]),
    ).toEqual(["packages/contracts/src/automation.ts"]);
  });

  it("allows subagent rows at startup and flags the observed child controls", () => {
    expect(
      keptOffModulesInFirstLoad([
        "/checkout/apps/web/src/agents/subagentRows.ts",
        "/checkout/apps/web/src/agents/ObservedChildActivity.tsx",
      ]),
    ).toEqual(["apps/web/src/agents/ObservedChildActivity.tsx"]);
  });

  it("allows Home's columns at startup and flags what keeps a background clear of its words", () => {
    expect(
      keptOffModulesInFirstLoad([
        "/checkout/apps/web/src/home/HomeColumns.tsx",
        "/checkout/apps/web/src/home/homeGround.ts",
      ]),
    ).toEqual(["apps/web/src/home/homeGround.ts"]);
  });

  it("allows finding a provider's program at startup and flags what Settings says about providers", () => {
    expect(
      keptOffModulesInFirstLoad([
        "/checkout/apps/web/src/providers/providerDetection.ts",
        "/checkout/apps/web/src/providers/providerSettingsPresentation.ts",
      ]),
    ).toEqual(["apps/web/src/providers/providerSettingsPresentation.ts"]);
  });

  it("names the Canvas contract when the first load renders it", () => {
    expect(
      keptOffModulesInFirstLoad([
        "/checkout/apps/web/src/main.tsx",
        "/checkout/packages/contracts/src/canvas.ts",
      ]),
    ).toEqual(["packages/contracts/src/canvas.ts"]);
    expect(
      keptOffModulesInFirstLoad(["C:\\checkout\\packages\\contracts\\src\\canvas.ts"]),
    ).toEqual(["packages/contracts/src/canvas.ts"]);
  });

  it("passes a first load that holds only the small Canvas contracts", () => {
    expect(
      keptOffModulesInFirstLoad([
        "/checkout/packages/contracts/src/canvasCards.ts",
        "/checkout/packages/contracts/src/canvasIdentity.ts",
        "/checkout/packages/contracts/src/canvas.tsx",
      ]),
    ).toEqual([]);
  });
});
