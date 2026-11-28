import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import appConfig from "../app.config";
import {
  NOTIFICATION_SERVICE_TARGET,
  STATUS_WIDGET_TARGET,
  extensionEntitlements,
  statusAppGroup,
} from "./withOctantPush";
import { androidShortcutStringsXml, androidShortcutsXml } from "./withOctantQuickActions";

const mobileRoot = join(dirname(fileURLToPath(import.meta.url)), "..");

describe("mobile native extension targets and quick actions", () => {
  it("keeps iOS extension target names distinct from every CocoaPods module name", () => {
    const podModuleNames = new Set([
      "OctantDeviceProtection",
      "OctantPinnedTls",
      "OctantPush",
      "OctantVideoSave",
    ]);
    expect(podModuleNames.has(NOTIFICATION_SERVICE_TARGET)).toBe(false);
    expect(podModuleNames.has(STATUS_WIDGET_TARGET)).toBe(false);
    expect(NOTIFICATION_SERVICE_TARGET).not.toBe(STATUS_WIDGET_TARGET);
  });

  it("keeps keyless iOS extensions free of Keychain sharing, credentials, and network calls", () => {
    const entitlements = extensionEntitlements("app.octant.mobile");
    expect(entitlements).toContain(statusAppGroup("app.octant.mobile"));
    expect(entitlements).not.toContain("keychain-access-groups");

    const widgetSource = readFileSync(
      join(mobileRoot, "modules", "octant-push", "status-widget", "OctantStatusWidget.swift"),
      "utf8",
    );
    const snapshotSource = readFileSync(
      join(mobileRoot, "modules", "octant-push", "ios", "WidgetSnapshot.swift"),
      "utf8",
    );
    const nseSource = readFileSync(
      join(
        mobileRoot,
        "modules",
        "octant-push",
        "notification-service",
        "NotificationService.swift",
      ),
      "utf8",
    );
    for (const source of [widgetSource, snapshotSource, nseSource]) {
      const codeOnly = source
        .split("\n")
        .filter((line) => !line.trimStart().startsWith("//"))
        .join("\n");
      expect(codeOnly).not.toContain("URLSession");
      expect(codeOnly).not.toContain("SecItem");
      expect(codeOnly).not.toContain("UserDefaults");
    }
    expect(snapshotSource).toContain("isExcludedFromBackup = true");
    expect(snapshotSource).toContain("Caches");
  });

  it("declares New chat and Inbox quick actions on iOS and Android with zero mutating actions", () => {
    const iosItems = appConfig.ios?.infoPlist?.UIApplicationShortcutItems as
      | ReadonlyArray<Record<string, unknown>>
      | undefined;
    expect(iosItems).toHaveLength(2);
    expect(iosItems?.map((item) => item.UIApplicationShortcutItemType)).toEqual([
      "octant.quick-action.new-chat",
      "octant.quick-action.inbox",
    ]);
    expect(iosItems?.map((item) => item.UIApplicationShortcutItemTitle)).toEqual([
      "New chat",
      "Inbox",
    ]);

    const xml = androidShortcutsXml("app.octant.mobile");
    expect(xml).toContain('android:data="octant://new-chat"');
    expect(xml).toContain('android:data="octant://inbox"');
    expect(xml).not.toContain("approve");
    expect(xml).not.toContain("send");

    const strings = androidShortcutStringsXml();
    expect(strings).toContain(">New chat<");
    expect(strings).toContain(">Inbox<");
  });

  it("schedules and cancels Android stale-deadline redraws with no exact-alarm permission", () => {
    const manifest = readFileSync(
      join(mobileRoot, "modules", "octant-push", "android", "src", "main", "AndroidManifest.xml"),
      "utf8",
    );
    expect(manifest).toContain('android:name="sh.octant.push.OctantLiveStatusRedrawReceiver"');
    expect(manifest).toContain('android:exported="false"');
    expect(manifest).not.toContain("SCHEDULE_EXACT_ALARM");
    expect(manifest).not.toContain("USE_EXACT_ALARM");

    const messaging = readFileSync(
      join(
        mobileRoot,
        "modules",
        "octant-push",
        "android",
        "src",
        "main",
        "java",
        "sh",
        "octant",
        "push",
        "OctantMessagingService.kt",
      ),
      "utf8",
    );
    const receiver = readFileSync(
      join(
        mobileRoot,
        "modules",
        "octant-push",
        "android",
        "src",
        "main",
        "java",
        "sh",
        "octant",
        "push",
        "OctantLiveStatusRedrawReceiver.kt",
      ),
      "utf8",
    );
    expect(messaging).toContain("OctantLiveStatusRedrawReceiver.scheduleOrCancel(");
    expect(messaging).toContain("OctantLiveStatusRedrawReceiver.cancelAlarmAndCache(");
    expect(receiver).toContain("context.cacheDir");
    expect(receiver).toContain("silentRedraw = true");
    expect(receiver).toContain("OctantForgottenHosts.read(context)");
  });
});
