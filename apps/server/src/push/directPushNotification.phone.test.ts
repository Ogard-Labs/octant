// Exercises the phone's real Swift (macOS) and Kotlin (JVM) DirectNotification
// parsers against v2 payloads produced by the host's branded builder, proving
// both platforms validate v2 metadata, strip control/bidi characters, build
// deep links, and hide/reject alerts from forgotten computers or old versions.

import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, describe, expect, it } from "vitest";
import { decodeStableHostId, type UtcTimestamp } from "@octant/contracts";
import {
  buildLiveStatusPushMessage,
  buildPushAlert,
  genericPushAlert,
} from "@octant/domain/push-notification-policy";
import { liveActivityApsOf } from "@octant/push-sender";

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "..");
const pushModuleRoot = join(repoRoot, "apps", "mobile", "modules", "octant-push");

const hostId = decodeStableHostId("11111111-1111-4111-8111-111111111111");
const threadId = "00000000-0000-4000-8000-000000000001";
const collapseId = "q2HnS1wZcV0k3fA8uYt7Rg";
const occurredAt = "2026-11-28T12:00:00.000Z" as UtcTimestamp;

function genericThread(pilot: boolean, canCheck = true) {
  const checked = buildPushAlert({
    source: "thread",
    kind: "approval-needed",
    hostId,
    threadId,
    mode: "code",
    computerLabel: "Private computer",
    threadTitle: "Private thread",
    threadTitles: pilot,
    collapseId,
    sequence: 1,
    occurredAt,
    heldSecrets: canCheck ? { status: "ready", values: [] } : { status: "unavailable" },
  });
  const redacted = genericPushAlert(checked, pilot);
  if (redacted.type !== "alert") throw new Error("expected an alert");
  const { version, kind, hostId: computer, threadId: thread, mode, title, body } = redacted.alert;
  return {
    octant: {
      v: version,
      kind,
      hostId: computer,
      ...(thread === undefined ? {} : { threadId: thread }),
      ...(mode === undefined ? {} : { mode }),
    },
    title,
    body,
  };
}

const scratch = mkdtempSync(join(tmpdir(), "octant-direct-push-phone-"));
afterAll(() => {
  rmSync(scratch, { recursive: true, force: true });
});

function hasTool(name: string): boolean {
  try {
    execFileSync("which", [name], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
}

const canRunSwift = process.platform === "darwin" && hasTool("swiftc");
const canRunKotlin = hasTool("kotlinc") && hasTool("java");
const requireKotlin = process.env.OCTANT_REQUIRE_KOTLINC === "1";
/**
 * Each Kotlin case compiles its sources with `kotlinc` first. A cold compiler on
 * a CI runner took longer than the default 30 seconds on 2026-12-14.
 */
const KOTLIN_COMPILE_TIMEOUT_MS = 120_000;

describe("phone native direct v2 push parsers", () => {
  it.skipIf(!canRunSwift)("opens only the destinations offered on checked iOS alerts", () => {
    const binary = join(scratch, "notification-actions-swift");
    execFileSync(
      "swiftc",
      [
        join(pushModuleRoot, "ios", "DirectNotification.swift"),
        join(pushModuleRoot, "ios", "OutsideWords.swift"),
        join(pushModuleRoot, "test", "ios", "notification_actions_main.swift"),
        "-o",
        binary,
      ],
      { stdio: "pipe" },
    );
    expect(execFileSync(binary, [], { encoding: "utf8" }).trim()).toBe(
      "Notification actions passed",
    );
  });

  it.skipIf(!canRunSwift)("says what the app wrote down in the app's own language", () => {
    const binary = join(scratch, "outside-words-swift");
    execFileSync(
      "swiftc",
      [
        join(pushModuleRoot, "ios", "DirectNotification.swift"),
        join(pushModuleRoot, "ios", "OutsideWords.swift"),
        join(pushModuleRoot, "test", "ios", "outside_words_main.swift"),
        "-o",
        binary,
      ],
      { stdio: "pipe" },
    );
    expect(execFileSync(binary, [], { encoding: "utf8" }).trim()).toBe("Outside words passed");
  });

  it.skipIf(!canRunSwift)(
    "parses host v2 alerts and hides forgotten hosts in the iOS Swift parser",
    () => {
      const binary = join(scratch, "direct-push-swift");
      execFileSync(
        "swiftc",
        [
          join(pushModuleRoot, "ios", "DirectNotification.swift"),
          join(pushModuleRoot, "ios", "OutsideWords.swift"),
          join(pushModuleRoot, "test", "ios", "main.swift"),
          "-o",
          binary,
        ],
        { stdio: "pipe" },
      );
      const run = (input: unknown) =>
        JSON.parse(
          execFileSync(binary, [], {
            input: JSON.stringify(input),
            encoding: "utf8",
          }).trim(),
        ) as Record<string, unknown>;

      const message = buildPushAlert({
        source: "thread",
        kind: "approval-needed",
        hostId,
        threadId,
        mode: "code",
        computerLabel: "Studio Mac",
        threadTitle: "Ship release",
        threadTitles: true,
        collapseId,
        sequence: 1,
        occurredAt,
        heldSecrets: { status: "ready", values: [] },
      });
      if (message.type !== "alert") throw new Error("expected alert");
      const { alert } = message;

      expect(
        run({
          octant: {
            v: 2,
            kind: alert.kind,
            hostId: alert.hostId,
            threadId: alert.threadId,
            mode: alert.mode,
          },
          title: alert.title,
          body: alert.body,
        }),
      ).toEqual({
        status: "parsed",
        hostId,
        kind: "approval-needed",
        title: "Approval needed: Ship release",
        body: "On Studio Mac",
        deepLink: `octant://hosts/${hostId}/threads/code/${threadId}`,
        category: "review",
      });

      // Intentional generic text preserves a default tap. The reserved safety
      // placeholder is not actionable, even when it carries valid routing IDs.
      const pilot = genericThread(true);
      expect(run({ ...pilot, defaultTap: true })).toEqual({
        tap: `octant://hosts/${hostId}`,
        category: "",
      });
      expect(run({ ...genericThread(false), defaultTap: true })).toEqual({
        tap: `octant://hosts/${hostId}/threads/code/${threadId}`,
        category: "review",
      });
      expect(run({ ...pilot, forgottenHosts: [hostId] })).toEqual({ status: "placeholder" });
      expect(run({ ...pilot, octant: { ...pilot.octant, mode: "code" } })).toEqual({
        status: "placeholder",
      });
      for (const hidden of [true, false])
        expect(run(genericThread(hidden, false))).toEqual({ status: "placeholder" });

      // Forgotten host is hidden behind generic placeholder.
      expect(
        run({
          octant: {
            v: 2,
            kind: alert.kind,
            hostId: alert.hostId,
            threadId: alert.threadId,
            mode: alert.mode,
          },
          title: alert.title,
          body: alert.body,
          forgottenHosts: [hostId],
        }),
      ).toEqual({ status: "placeholder" });

      // Legacy v1 payload falls back to placeholder.
      expect(
        run({
          octant: { v: 1, ek: "x", ct: "y" },
          title: "Octant",
          body: "A paired computer has an update",
        }),
      ).toEqual({ status: "placeholder" });

      // Automation alert without a threadId omits mode and links to the host.
      const preThreadAutomation = buildPushAlert({
        source: "automation",
        kind: "failure",
        hostId,
        mode: "code",
        computerLabel: "Studio Mac",
        displayName: "Nightly check",
        threadTitles: true,
        collapseId,
        sequence: 2,
        occurredAt,
        heldSecrets: { status: "ready", values: [] },
      });
      if (preThreadAutomation.type !== "alert") throw new Error("expected alert");
      expect(
        run({
          octant: {
            v: 2,
            kind: preThreadAutomation.alert.kind,
            hostId: preThreadAutomation.alert.hostId,
            ...(preThreadAutomation.alert.threadId === undefined
              ? {}
              : { threadId: preThreadAutomation.alert.threadId }),
            ...(preThreadAutomation.alert.mode === undefined
              ? {}
              : { mode: preThreadAutomation.alert.mode }),
          },
          title: preThreadAutomation.alert.title,
          body: preThreadAutomation.alert.body,
        }),
      ).toEqual({
        status: "parsed",
        hostId,
        kind: "failure",
        title: "Automation failed: Nightly check",
        body: "On Studio Mac",
        deepLink: `octant://hosts/${hostId}`,
        category: "",
      });

      // Device-joined and move-waiting deep links.
      expect(
        run({
          octant: { v: 2, kind: "device-joined", hostId },
          title: "New device: Phone",
          body: "Paired with Studio Mac",
        }),
      ).toMatchObject({ status: "parsed", deepLink: `octant://hosts/${hostId}/new-devices` });
      expect(
        run({
          octant: { v: 2, kind: "move-waiting", hostId },
          title: "A move is waiting for your phone",
          body: "To Studio Mac",
        }),
      ).toMatchObject({ status: "parsed", deepLink: `octant://hosts/${hostId}/moves` });

      // A test notification opens the computer's page and names no thread.
      const testMessage = buildPushAlert({
        source: "test",
        hostId,
        computerLabel: "Studio Mac",
        collapseId,
        sequence: 3,
        occurredAt,
        heldSecrets: { status: "ready", values: [] },
      });
      if (testMessage.type !== "alert") throw new Error("expected alert");
      expect(
        run({
          octant: { v: 2, kind: "test", hostId },
          title: testMessage.alert.title,
          body: testMessage.alert.body,
        }),
      ).toEqual({
        status: "parsed",
        hostId,
        kind: "test",
        title: "Test notification",
        body: "On Studio Mac",
        deepLink: `octant://hosts/${hostId}`,
        category: "",
      });
      expect(
        run({
          octant: { v: 2, kind: "test", hostId, threadId },
          title: "Test notification",
          body: "On Studio Mac",
        }),
      ).toEqual({ status: "placeholder" });

      // The held-completions summary opens the Inbox and names no thread.
      const summary = buildPushAlert({
        source: "held-summary",
        hostId,
        computerLabel: "Studio Mac",
        count: 7,
        collapseId,
        sequence: 5,
        occurredAt,
        heldSecrets: { status: "ready", values: [] },
      });
      if (summary.type !== "alert") throw new Error("expected alert");
      expect(
        run({
          octant: { v: 2, kind: "held-summary", hostId },
          title: summary.alert.title,
          body: summary.alert.body,
        }),
      ).toEqual({
        status: "parsed",
        hostId,
        kind: "held-summary",
        title: "More threads finished",
        body: "7 more · On Studio Mac",
        deepLink: "octant://inbox",
        category: "activity",
      });
      expect(
        run({
          octant: { v: 2, kind: "held-summary", hostId, threadId },
          title: "More threads finished",
          body: "7 more · On Studio Mac",
        }),
      ).toEqual({ status: "placeholder" });

      // Only completed and failed turns can offer Snooze. The checked kind
      // chooses the actions independently of the sender's category.
      const categoryOf = (kind: string) =>
        run({
          octant: { v: 2, kind, hostId, threadId, mode: "work" },
          title: "Thread",
          body: "On Studio Mac",
        })["category"];
      expect(categoryOf("waiting")).toBe("reply");
      expect(categoryOf("completion")).toBe("reply-snooze");
      expect(categoryOf("failure")).toBe("follow-up-snooze");
      const about = (deepLink: string, thread: string) =>
        run({
          octant: {},
          title: "x",
          body: "x",
          isAbout: { deepLink, hostId, threadId: thread },
        })["about"];
      expect(about(`octant://hosts/${hostId}/threads/work/${threadId}`, threadId)).toBe(true);
      expect(about(`octant://hosts/${hostId}/threads/${threadId}`, threadId)).toBe(true);
      expect(about(`octant://hosts/${hostId}/threads/work/${threadId}`, "other")).toBe(false);
      expect(about(`octant://hosts/other/threads/work/${threadId}`, threadId)).toBe(false);
    },
  );

  it.skipIf(!canRunKotlin && !requireKotlin)(
    "parses host v2 alerts and drops forgotten hosts in the Android Kotlin parser",
    () => {
      const jar = join(scratch, "direct-push-kotlin.jar");
      execFileSync(
        "kotlinc",
        [
          join(
            pushModuleRoot,
            "android",
            "src",
            "main",
            "java",
            "sh",
            "octant",
            "push",
            "DirectNotification.kt",
          ),
          join(
            pushModuleRoot,
            "android",
            "src",
            "main",
            "java",
            "sh",
            "octant",
            "push",
            "LiveStatusNotification.kt",
          ),
          join(
            pushModuleRoot,
            "android",
            "src",
            "main",
            "java",
            "sh",
            "octant",
            "push",
            "OutsideWords.kt",
          ),
          join(pushModuleRoot, "test", "android", "Main.kt"),
          "-include-runtime",
          "-d",
          jar,
        ],
        { stdio: "pipe" },
      );
      const run = (args: ReadonlyArray<string>) =>
        JSON.parse(
          execFileSync("java", ["-jar", jar, ...args], { encoding: "utf8" }).trim(),
        ) as Record<string, string>;

      const args = (pilot: boolean, canCheck = true) => {
        const { octant, title, body } = genericThread(pilot, canCheck);
        return Object.entries({ ...octant, title, body }).map(([key, value]) => `${key}=${value}`);
      };
      expect(run(args(true))).toMatchObject({
        status: "parsed",
        deepLink: `octant://hosts/${hostId}`,
        category: "",
      });
      expect(run(args(false))).toMatchObject({
        status: "parsed",
        deepLink: `octant://hosts/${hostId}/threads/code/${threadId}`,
        category: "review",
      });
      expect(run([...args(true), `__forgotten=${hostId}`])).toEqual({ status: "placeholder" });
      expect(run([...args(true), "mode=code"])).toEqual({ status: "placeholder" });
      // The Android parser suppresses named actions on the reserved placeholder.
      expect(run(args(false, false))).toMatchObject({
        category: "",
        body: "A paired computer has an update",
      });
      expect(
        run([
          "v=2",
          "kind=waiting",
          `hostId=${hostId}`,
          `threadId=${threadId}`,
          "mode=work",
          "title=Waiting for you",
          "body=On Studio Mac",
        ]),
      ).toEqual({
        status: "parsed",
        hostId,
        kind: "waiting",
        title: "Waiting for you",
        body: "On Studio Mac",
        deepLink: `octant://hosts/${hostId}/threads/work/${threadId}`,
        category: "reply",
      });

      expect(
        run([
          "v=2",
          "kind=waiting",
          `hostId=${hostId}`,
          `threadId=${threadId}`,
          "mode=work",
          "title=Waiting for you",
          "body=On Studio Mac",
          `__forgotten=${hostId}`,
        ]),
      ).toEqual({ status: "placeholder" });

      expect(run(["v=1", "ek=abc", "ct=def"])).toEqual({ status: "placeholder" });
    },
    KOTLIN_COMPILE_TIMEOUT_MS,
  );

  it.skipIf(!canRunSwift)(
    "stores iOS widget snapshots in Library/Caches with isExcludedFromBackup on every write, transitions unfinished rows to Out of date at 10 minutes, and removes hosts",
    () => {
      const binary = join(scratch, "widget-snapshot-swift");
      execFileSync(
        "swiftc",
        [
          join(pushModuleRoot, "ios", "WidgetSnapshot.swift"),
          join(pushModuleRoot, "ios", "ShortcutEntry.swift"),
          join(pushModuleRoot, "ios", "AgentActivityAttributes.swift"),
          join(pushModuleRoot, "ios", "OutsideWords.swift"),
          join(pushModuleRoot, "test", "ios", "widget_main.swift"),
          "-o",
          binary,
        ],
        { stdio: "pipe" },
      );
      const output = JSON.parse(execFileSync(binary, [], { encoding: "utf8" }).trim()) as Record<
        string,
        unknown
      >;
      expect(output).toEqual({
        relativePath: "/Library/Caches/octant-widget-snapshot.json",
        savedFirst: true,
        excludedAfterSave: true,
        applied: true,
        excludedAfterAlert: true,
        labelBeforeStale: "Working",
        labelAtStale: "Out of date",
        doneLabelAtStale: "Done",
        removed: true,
        excludedAfterRemove: true,
        remainingHosts: 0,
      });
    },
  );

  it("starts a Live Activity by the name and the one stored property the Swift activity type declares", () => {
    const state = {
      hostId,
      computerLabel: "Studio Mac",
      sequence: 1,
      occurredAt,
      staleAt: "2026-11-28T12:10:00.000Z" as UtcTimestamp,
      counts: { needsYou: 0, failed: 0, working: 1, done: 0 },
      rows: [{ threadId, mode: "code", status: "working", updatedAt: occurredAt }],
      threadTitles: false,
      heldSecrets: { status: "ready", values: [] },
    } as const;
    const aps = liveActivityApsOf(buildLiveStatusPushMessage({ ...state, event: "start" }));
    const source = readFileSync(
      join(pushModuleRoot, "ios", "AgentActivityAttributes.swift"),
      "utf8",
    );
    // ActivityKit makes the activity from the type the push names and decodes
    // `attributes` into its stored properties, so both are read from the source.
    const declared = /^ {2}public struct (\w+): ActivityAttributes \{$/m.exec(source);
    expect(declared?.[1]).toBe("AgentActivityAttributes");
    expect(aps?.["attributes-type"]).toBe(declared?.[1]);
    const stored = source.slice(declared?.index ?? 0).matchAll(/^ {4}public let (\w+): (\w+)$/gm);
    expect([...stored].map((match) => `${match[1]}: ${match[2]}`)).toEqual(["hostId: String"]);
    expect(aps?.["attributes"]).toEqual({ hostId });
    // An update or an end makes no activity and names none.
    for (const event of ["update", "end"] as const) {
      const later = liveActivityApsOf(buildLiveStatusPushMessage({ ...state, event }));
      expect(later?.["event"]).toBe(event);
      expect(later?.["attributes-type"]).toBeUndefined();
      expect(later?.["attributes"]).toBeUndefined();
      expect(later?.["alert"]).toBeUndefined();
    }
  });

  it.skipIf(!canRunSwift)(
    "decodes the start a computer sends by push with the iOS activity's own types, shows one state in the compact Island, and keeps the followed computers",
    () => {
      const binary = join(scratch, "live-status-swift");
      execFileSync(
        "swiftc",
        [
          join(pushModuleRoot, "ios", "WidgetSnapshot.swift"),
          join(pushModuleRoot, "ios", "ShortcutEntry.swift"),
          join(pushModuleRoot, "ios", "AgentActivityAttributes.swift"),
          join(pushModuleRoot, "ios", "LiveStatusHosts.swift"),
          join(pushModuleRoot, "ios", "OutsideWords.swift"),
          join(pushModuleRoot, "test", "ios", "live_status_main.swift"),
          "-o",
          binary,
        ],
        { stdio: "pipe" },
      );
      const start = buildLiveStatusPushMessage({
        event: "start",
        hostId,
        computerLabel: "Studio Mac",
        sequence: 9,
        occurredAt,
        staleAt: "2026-11-28T12:10:00.000Z" as UtcTimestamp,
        counts: { needsYou: 1, failed: 0, working: 2, done: 1 },
        rows: [
          {
            threadId: "t-work",
            mode: "work",
            status: "working",
            title: "Ship release",
            projectName: "Octant",
            turnStartedAt: "2026-11-28T11:40:00.000Z" as UtcTimestamp,
            turnProgress: { completed: 2, total: 5 },
            updatedAt: occurredAt,
          },
          { threadId: "t-ask", mode: "code", status: "approval-needed", updatedAt: occurredAt },
          { threadId: "t-done", mode: "chat", status: "done", updatedAt: occurredAt },
        ],
        threadTitles: true,
        heldSecrets: { status: "ready", values: [] },
      });
      const aps = liveActivityApsOf(start, {
        id: "Y2hhbm5lbA==",
        environment: "production",
        bundleId: "app.octant.mobile",
      });
      const output = JSON.parse(
        execFileSync(binary, [], { input: JSON.stringify(aps), encoding: "utf8" }).trim(),
      ) as Record<string, unknown>;
      expect(output).toEqual({
        name: "AgentActivity",
        hostId,
        computerName: "Studio Mac",
        summary: "1 waiting · 2 working",
        rows: ["approval-needed t-ask", "working t-work", "done t-done"],
        titles: ["", "Ship release", ""],
        progress: ["", "2/5 tasks", ""],
        timed: [false, true, false],
        primary: `octant://hosts/${hostId}/threads/code/t-ask?focus=card`,
        compact: "approval",
        summaryWhenExpired: "Out of date",
        compactWhenExpired: "stale",
        compactStates: {
          "one working": "working",
          "three working": "working 3",
          "approval before work": "approval",
          "two questions": "input 2",
          "approval and a failure": "approval 2",
          "one failed": "failed",
          "waiting with no row sent": "input",
          "failed with no row sent": "failed 2",
          "two done": "done 2",
          nothing: "idle",
        },
        followsBeforeFirstWrite: false,
        followsLegacyHost: false,
        followsMalformedList: false,
        followed: ["home", "work"],
        followsWork: true,
        followsOther: false,
        followsNoneAfterEmpty: true,
        bounded: 256,
      });
      // The alert that announces a start carries the computer's name and counts only.
      expect(aps?.["alert"]).toEqual({ title: "Studio Mac", body: "1 waiting · 2 working" });
      expect(JSON.stringify(aps?.["alert"])).not.toContain("Ship release");
    },
  );

  it.skipIf(!canRunSwift)(
    "stores the iOS usage widget snapshot in Library/Caches with isExcludedFromBackup on every write, never writes an email-like account label, and deletes it when turned off",
    () => {
      const binary = join(scratch, "usage-widget-snapshot-swift");
      execFileSync(
        "swiftc",
        [
          join(pushModuleRoot, "ios", "WidgetSnapshot.swift"),
          join(pushModuleRoot, "ios", "UsageWidgetSnapshot.swift"),
          join(pushModuleRoot, "ios", "OutsideWords.swift"),
          join(pushModuleRoot, "test", "ios", "usage_widget_main.swift"),
          "-o",
          binary,
        ],
        { stdio: "pipe" },
      );
      const output = JSON.parse(execFileSync(binary, [], { encoding: "utf8" }).trim()) as Record<
        string,
        unknown
      >;
      expect(output).toEqual({
        relativePath: "/Library/Caches/octant-usage-widget-snapshot.json",
        savedFirst: true,
        excludedAfterFirst: true,
        savedSecond: true,
        excludedAfterSecond: true,
        emailOnDisk: false,
        labels: ["Work", "(none)", "(none)", "@handle"],
        otherVersionSaved: false,
        garbageSaved: false,
        currentWindows: ["5-hour"],
        removed: true,
        existsAfterRemove: false,
        removedAgain: true,
        loadedAfterRemove: false,
      });
    },
  );

  it.skipIf(!canRunKotlin && !requireKotlin)(
    "parses host LiveStatusV1 payloads in Android Kotlin, marks unfinished rows Out of date at 10 minutes, and drops forgotten hosts",
    () => {
      const jar = join(scratch, "live-status-kotlin.jar");
      execFileSync(
        "kotlinc",
        [
          join(
            pushModuleRoot,
            "android",
            "src",
            "main",
            "java",
            "sh",
            "octant",
            "push",
            "DirectNotification.kt",
          ),
          join(
            pushModuleRoot,
            "android",
            "src",
            "main",
            "java",
            "sh",
            "octant",
            "push",
            "LiveStatusNotification.kt",
          ),
          join(
            pushModuleRoot,
            "android",
            "src",
            "main",
            "java",
            "sh",
            "octant",
            "push",
            "OutsideWords.kt",
          ),
          join(pushModuleRoot, "test", "android", "LiveStatusMain.kt"),
          "-include-runtime",
          "-d",
          jar,
        ],
        { stdio: "pipe" },
      );

      const built = buildLiveStatusPushMessage({
        hostId,
        computerLabel: "Studio Mac",
        event: "update",
        counts: { needsYou: 1, failed: 0, working: 1, done: 0 },
        rows: [
          {
            threadId,
            mode: "code",
            status: "working",
            title: "Build release",
            projectName: "Octant",
            updatedAt: occurredAt,
          },
          {
            threadId: "00000000-0000-4000-8000-000000000002",
            mode: "work",
            status: "approval-needed",
            title: "Approve deploy",
            updatedAt: occurredAt,
          },
        ],
        threadTitles: false,
        sequence: 1,
        occurredAt,
        staleAt: "2026-11-28T12:10:00.000Z" as UtcTimestamp,
        heldSecrets: { status: "ready", values: [] },
      });
      if (built.type !== "live-status") throw new Error("expected live-status");
      const payloadJson = JSON.stringify(built.liveStatus);

      const fresh = JSON.parse(
        execFileSync("java", ["-jar", jar, payloadJson, hostId, "2026-11-28T12:05:00.000Z"], {
          encoding: "utf8",
        }).trim(),
      ) as Record<string, unknown>;
      expect(fresh).toEqual({
        status: "parsed",
        event: "update",
        deepLink: `octant://hosts/${hostId}/threads/work/00000000-0000-4000-8000-000000000002`,
        summary: "Studio Mac · 1 needs you · 1 working",
        nextRedrawMs: Date.parse("2026-11-28T12:10:00.000Z"),
        lines: ["Waiting for approval", "Working"],
      });

      const stale = JSON.parse(
        execFileSync("java", ["-jar", jar, payloadJson, hostId, "2026-11-28T12:10:00.000Z"], {
          encoding: "utf8",
        }).trim(),
      ) as Record<string, unknown>;
      expect(stale.lines).toEqual(["Out of date", "Out of date"]);
      expect(stale.nextRedrawMs).toBeNull();

      const forgotten = JSON.parse(
        execFileSync(
          "java",
          ["-jar", jar, payloadJson, hostId, "2026-11-28T12:05:00.000Z", hostId],
          { encoding: "utf8" },
        ).trim(),
      ) as Record<string, unknown>;
      expect(forgotten).toEqual({ status: "dropped" });
    },
    KOTLIN_COMPILE_TIMEOUT_MS,
  );
});
