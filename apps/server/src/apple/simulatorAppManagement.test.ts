import type { AppleSimulatorRequest } from "@octant/contracts";
import { describe, expect, it } from "vitest";
import {
  describedSimulatorApps,
  foldableSimulators,
  MAX_LISTED_SIMULATOR_APPS,
  parseSimulatorApps,
  simulatorManagementCommands,
} from "./simulatorAppManagement";

const udid = "7E29846E-F920-438E-8AB2-930C1A0F7FB7";
const app = "app.octant.fixture";
const commands = (
  request: Partial<AppleSimulatorRequest>,
  files?: Parameters<typeof simulatorManagementCommands>[1],
) => simulatorManagementCommands({ simulatorId: udid, ...request } as AppleSimulatorRequest, files);

describe("the simctl calls that manage an app or a Simulator's settings", () => {
  it.each([
    [
      "install",
      { kind: "install" },
      { appPath: "/checkout/build/App.app" },
      [["install", udid, "/checkout/build/App.app"]],
    ],
    ["uninstall", { kind: "uninstall", bundleIdentifier: app }, {}, [["uninstall", udid, app]]],
    ["launch", { kind: "launch", bundleIdentifier: app }, {}, [["launch", udid, app]]],
    [
      "push",
      { kind: "push", bundleIdentifier: app, payload: '{"aps":{}}' },
      { payloadPath: "/captures/one.apns" },
      [["push", udid, app, "/captures/one.apns"]],
    ],
    [
      "set-permission",
      {
        kind: "set-permission",
        bundleIdentifier: app,
        permission: "photos",
        permissionChange: "grant",
      },
      {},
      [["privacy", udid, "grant", "photos", app]],
    ],
    [
      "set-appearance with both settings",
      { kind: "set-appearance", appearance: "dark", textSize: "extra-large" },
      {},
      [
        ["ui", udid, "appearance", "dark"],
        ["ui", udid, "content_size", "extra-large"],
      ],
    ],
    [
      "set-location",
      { kind: "set-location", location: { latitude: 59.91, longitude: -10.75 } },
      {},
      [["location", udid, "set", "59.91,-10.75"]],
    ],
    [
      "set-location with no place",
      { kind: "set-location", location: "none" },
      {},
      [["location", udid, "clear"]],
    ],
  ] as const)("runs %s with every value as its own argument", (_name, request, files, expected) => {
    expect(commands(request as Partial<AppleSimulatorRequest>, files)).toEqual(
      expected.map((rest) => ["xcrun", "simctl", ...rest]),
    );
  });

  it("runs nothing for a request that is missing what it acts on", () => {
    expect(commands({ kind: "install" })).toBeUndefined();
    expect(commands({ kind: "push", bundleIdentifier: app as never })).toBeUndefined();
    expect(commands({ kind: "uninstall", bundleIdentifier: undefined })).toBeUndefined();
    expect(commands({ kind: "set-permission", bundleIdentifier: app as never })).toBeUndefined();
    expect(commands({ kind: "set-appearance" })).toBeUndefined();
    expect(commands({ kind: "set-location" })).toBeUndefined();
    expect(commands({ kind: "tap" })).toBeUndefined();
  });
});

describe("the apps on a Simulator", () => {
  const listing = `{
    "app.octant.fixture" =     {
        ApplicationType = User;
        Bundle = "file:///data/Fixture.app/";
        CFBundleDisplayName = "Sm\\U00f8rbr\\U00f8d \\"Pro\\"";
        CFBundleIdentifier = "app.octant.fixture";
        CFBundleName = Fixture;
        GroupContainers =         {
            CFBundleDisplayName = "not the app's name";
        };
    };
    "com.apple.Preferences" =     {
        ApplicationType = System;
        CFBundleIdentifier = "com.apple.Preferences";
        CFBundleName = Settings;
    };
    aaa =     {
        ApplicationType = System;
    };
}
`;

  it("reads each app's identifier, name and origin, with the installed ones first", () => {
    expect(parseSimulatorApps(listing)).toEqual([
      { bundleIdentifier: "app.octant.fixture", name: 'Smørbrød "Pro"', installed: true },
      { bundleIdentifier: "aaa", name: "aaa", installed: false },
      { bundleIdentifier: "com.apple.Preferences", name: "Settings", installed: false },
    ]);
  });

  it("reads anything else as no apps", () => {
    expect(parseSimulatorApps("")).toEqual([]);
    expect(parseSimulatorApps("No devices are booted.\n")).toEqual([]);
    expect(describedSimulatorApps([])).toEqual({ text: "No apps.", truncated: false });
  });

  it("lists one app per line, keeps a name on its own line, and says when it cut the list", () => {
    const named = { bundleIdentifier: app, name: "Two\nlines", installed: true };
    expect(describedSimulatorApps([named])).toEqual({
      text: `${app}  Two lines  (installed)`,
      truncated: false,
    });
    const many = Array.from({ length: MAX_LISTED_SIMULATOR_APPS + 1 }, () => named);
    const cut = describedSimulatorApps(many);
    expect(cut.truncated).toBe(true);
    expect(cut.text.split("\n")).toHaveLength(MAX_LISTED_SIMULATOR_APPS);
  });
});

describe("the Simulators that fold", () => {
  const type = (name: string) => `com.apple.CoreSimulator.SimDeviceType.${name}`;

  it("goes by the device type, never by a name anyone can give a Simulator", () => {
    expect(
      foldableSimulators(
        JSON.stringify({
          devices: {
            "iOS-27-1": [
              { udid: "A", name: "My phone", deviceTypeIdentifier: type("iPhone-Duo") },
              { udid: "B", name: "iPhone Duo", deviceTypeIdentifier: type("iPhone-17") },
              { udid: "C", name: "Duo 1 TB", deviceTypeIdentifier: type("iPhone-Duo-1TB") },
              { udid: "D", name: "Other", deviceTypeIdentifier: type("iPhone-Duology") },
              { name: "no identifier", deviceTypeIdentifier: type("iPhone-Duo") },
            ],
          },
        }),
      ),
    ).toEqual(["A", "C"]);
  });

  it("reads a listing it cannot use as none", () => {
    for (const listing of ["", "null", "[]", '{"devices":null}', '{"devices":{"x":null}}']) {
      expect(foldableSimulators(listing)).toEqual([]);
    }
  });
});
