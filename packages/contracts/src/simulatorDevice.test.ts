import { describe, expect, it } from "vitest";
import {
  decodeSimulatorDeviceInput,
  decodeSimulatorDeviceInputResult,
  decodeSimulatorDeviceWatch,
  decodeSimulatorUiDescription,
} from "./simulatorDevice";

const udid = "7E29846E-F920-438E-8AB2-930C1A0F7FB7";

describe("Simulator device input", () => {
  it("accepts a tap, typed text and a key for one Simulator", () => {
    expect(
      decodeSimulatorDeviceInput({
        kind: "tap",
        udid,
        budgetMs: 30_000,
        point: { x: 603, y: 1311 },
      }),
    ).toMatchObject({ kind: "tap" });
    expect(
      decodeSimulatorDeviceInput({ kind: "type-text", udid, budgetMs: 30_000, text: "Octant 42" }),
    ).toMatchObject({ kind: "type-text" });
    expect(
      decodeSimulatorDeviceInput({ kind: "key-press", udid, budgetMs: 30_000, key: "home" }),
    ).toMatchObject({ kind: "key-press" });
    expect(
      decodeSimulatorDeviceInput({
        kind: "swipe",
        udid,
        budgetMs: 30_000,
        from: { x: 600, y: 2_000 },
        to: { x: 600, y: 800 },
        durationMs: 250,
      }),
    ).toMatchObject({ kind: "swipe" });
    expect(
      decodeSimulatorDeviceInput({ kind: "describe-ui", udid, budgetMs: 30_000 }),
    ).toMatchObject({ kind: "describe-ui" });
    expect(
      decodeSimulatorDeviceInput({ kind: "describe-ui", udid, budgetMs: 4_000, feedback: true }),
    ).toMatchObject({ kind: "describe-ui", feedback: true });
    expect(() =>
      decodeSimulatorDeviceInput({
        kind: "key-press",
        udid,
        budgetMs: 4_000,
        key: "home",
        feedback: true,
      }),
    ).toThrow();
  });

  it("accepts a hold, a pinch and a fold within their limits, and nothing past them", () => {
    const base = { udid, budgetMs: 30_000 };
    const at = { x: 600, y: 900 };
    const hold = { ...base, kind: "long-press", point: at, holdMs: 800 };
    const pinch = { ...base, kind: "pinch", center: at, scale: 2, durationMs: 400 };
    const fold = { ...base, kind: "fold", degrees: 130 };
    for (const input of [hold, pinch, fold, { ...base, kind: "read-fold" }]) {
      expect(decodeSimulatorDeviceInput(input)).toEqual(input);
    }
    for (const input of [
      { ...hold, holdMs: 100 },
      { ...hold, holdMs: 60_000 },
      { ...pinch, scale: 0 },
      { ...pinch, scale: 11 },
      { ...fold, degrees: 181 },
      { ...fold, degrees: -1 },
    ]) {
      expect(() => decodeSimulatorDeviceInput(input)).toThrow();
    }
    expect(
      decodeSimulatorDeviceInputResult({ kind: "delivered", foldDegrees: 180, pasted: true }),
    ).toEqual({ kind: "delivered", foldDegrees: 180, pasted: true });
  });

  it("refuses a destination that is not a Simulator identifier", () => {
    expect(() =>
      decodeSimulatorDeviceInput({
        kind: "key-press",
        udid: "--set /tmp/devices",
        budgetMs: 30_000,
        key: "home",
      }),
    ).toThrow();
  });

  it("refuses a point off the screen's origin side, an empty text, and unknown fields", () => {
    expect(() =>
      decodeSimulatorDeviceInput({ kind: "tap", udid, budgetMs: 30_000, point: { x: -1, y: 4 } }),
    ).toThrow();
    expect(() =>
      decodeSimulatorDeviceInput({ kind: "type-text", udid, budgetMs: 30_000, text: "" }),
    ).toThrow();
    expect(() =>
      decodeSimulatorDeviceInput({
        kind: "key-press",
        udid,
        budgetMs: 30_000,
        key: "home",
        window: "Simulator",
      }),
    ).toThrow();
  });

  it("tells a helper's refusal from a helper that never answered", () => {
    expect(decodeSimulatorDeviceInputResult({ kind: "delivered" })).toEqual({ kind: "delivered" });
    expect(
      decodeSimulatorDeviceInputResult({
        kind: "refused",
        reason: "not-booted",
        message: "the Simulator is Shutdown",
      }).kind,
    ).toBe("refused");
    expect(
      decodeSimulatorDeviceInputResult({
        kind: "unavailable",
        reason: "helper-unavailable",
        message: "The device helper did not answer in time.",
      }).kind,
    ).toBe("unavailable");
    expect(
      decodeSimulatorDeviceInputResult({
        kind: "delivered",
        ui: {
          elements: [
            {
              role: "Button",
              identifier: "sign-in",
              label: "Sign in",
              title: "",
              value: "",
              enabled: true,
              frame: { x: 48, y: 880, width: 1110, height: 156 },
              center: { x: 603, y: 958 },
            },
          ],
          total: 1,
          truncated: false,
        },
      }),
    ).toMatchObject({ kind: "delivered", ui: { total: 1, truncated: false } });
    expect(() =>
      decodeSimulatorUiDescription({
        elements: Array.from({ length: 301 }, () => ({
          role: "Button",
          identifier: "",
          label: "Item",
          title: "",
          value: "",
          enabled: true,
          frame: { x: 0, y: 0, width: 10, height: 10 },
          center: { x: 5, y: 5 },
        })),
        total: 301,
        truncated: true,
      }),
    ).toThrow();
  });

  it("bounds what a viewer may ask of the screen stream", () => {
    const watch = { udid, maxHeight: 1_100, quality: 0.7, framesPerSecond: 30 };
    expect(decodeSimulatorDeviceWatch(watch)).toEqual(watch);
    expect(() => decodeSimulatorDeviceWatch({ ...watch, framesPerSecond: 240 })).toThrow();
    expect(() => decodeSimulatorDeviceWatch({ ...watch, maxHeight: 16 })).toThrow();
    expect(() => decodeSimulatorDeviceWatch({ ...watch, udid: "booted" })).toThrow();
  });
});
