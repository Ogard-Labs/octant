import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, vi } from "vitest";
import { cachedGradle, rehearse, target } from "./run";

const phone = { serial: "emulator-5554", avd: "OctantOffline" };
const apk = "/private/rehearsal.apk";
const packageId = "app.octant.mobile.rehearsal";
const receipt = "INSTRUMENTATION_RESULT: octant=passed\nINSTRUMENTATION_CODE: -1";

function bridge(result = receipt) {
  return vi.fn((...args: string[]) => {
    expect(args.slice(0, 2)).toEqual(["-s", phone.serial]);
    const command = args.slice(2).join(" ");
    switch (command) {
      case "shell getprop ro.boot.qemu":
        return "1";
      case "shell getprop ro.boot.qemu.avd_name":
        return phone.avd;
      case "shell pm list packages -u " + packageId:
        return "";
      case "install -R " + apk:
        return "Performing Streamed Install\nSuccess";
      case "shell am instrument -w -r " + packageId + "/.HostUpdatesTest":
        return result;
      case "uninstall " + packageId:
        return "Success";
      default:
        throw new Error("Unexpected adb operation " + command);
    }
  });
}

it("requires a complete wrapper cache entry for the exact Android distribution", () => {
  const home = mkdtempSync(join(tmpdir(), "octant-android-gradle-"));
  try {
    const properties =
      "distributionUrl=https\\://services.gradle.org/distributions/gradle-9.4.1-bin.zip\n";
    const cache = join(home, "wrapper/dists/gradle-9.4.1-bin/arn2x92ynaizyzdaamcbpbhtj");
    const bin = join(cache, "gradle-9.4.1/bin");
    const gradle = join(bin, "gradle");
    expect(() => cachedGradle(properties, home)).toThrow(/cached gradle-9.4.1-bin/);
    mkdirSync(bin, { recursive: true });
    writeFileSync(gradle, "");
    expect(() => cachedGradle(properties, home)).toThrow(/cached/);
    writeFileSync(join(cache, "gradle-9.4.1-bin.zip.ok"), "");
    expect(cachedGradle(properties, home)).toBe(gradle);
    expect(() => cachedGradle(properties.replace("-bin", "-all"), home)).toThrow(/cached/);
    expect(() => cachedGradle(properties.replace("9.4.1", "9.3.1"), home)).toThrow(/cached/);
    expect(() => cachedGradle(properties.replace("services", "other"), home)).toThrow(
      /Unrecognized/,
    );
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

it("requires an explicit emulator serial and AVD name for an installed run", () => {
  expect(target(["--bundle-only"])).toBeUndefined();
  expect(target([phone.serial, phone.avd])).toEqual(phone);
  for (const args of [
    [],
    [phone.serial],
    ["physical-device", phone.avd],
    ["--bundle-only", phone.avd],
  ])
    expect(() => target(args)).toThrow(/disposable/);
});

it("leaves a different target or an existing rehearsal installation alone", () => {
  const adb = bridge();
  expect(() => rehearse({ ...phone, avd: "Other" }, apk, adb)).toThrow(/match/);
  adb.mockReturnValueOnce("1").mockReturnValueOnce(phone.avd).mockReturnValueOnce(packageId);
  expect(() => rehearse(phone, apk, adb)).toThrow(/already exists/);
  expect(adb.mock.calls.every((call) => call[2] === "shell")).toBe(true);
});

it("runs the instrumented APK on the selected emulator and cleans up its own install", () => {
  const adb = bridge();
  expect(rehearse(phone, apk, adb)).toBe(receipt);
  expect(adb).toHaveBeenLastCalledWith("-s", phone.serial, "uninstall", packageId);
});

it.each([
  "INSTRUMENTATION_CODE: -1",
  "INSTRUMENTATION_RESULT: octant=passed\nINSTRUMENTATION_CODE: 0",
])("rejects incomplete or failed instrumentation receipts and cleans up (%s)", (result) => {
  const adb = bridge(result);
  expect(() => rehearse(phone, apk, adb)).toThrow(/rehearsal failed/);
  expect(adb).toHaveBeenLastCalledWith("-s", phone.serial, "uninstall", packageId);
});
