import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { StableHostId, UtcTimestamp } from "@octant/contracts";
import { buildPushAlert, type PushAlertBuildInput } from "@octant/domain/push-notification-policy";
import { afterEach, describe, expect, it } from "vitest";
import { catalogueFor } from "./catalogues";
import { APP_LANGUAGES } from "./languages";
import { outsideWords } from "./outsideWords";
import { speak } from "./translate";

interface Written {
  readonly v: number;
  readonly locale?: string;
  readonly words: Readonly<Record<string, string>>;
  readonly alerts: Readonly<Record<string, string>>;
}

const written = () => JSON.parse(outsideWords()) as Written;
const modules = join(import.meta.dirname, "../../modules");
const native = ["octant-push", "octant-share"]
  .flatMap((module) => readdirSync(join(modules, module), { recursive: true, withFileTypes: true }))
  .filter((entry) => /\.(swift|kt)$/.test(entry.name) && !entry.parentPath.includes("/test"))
  .map((entry) => readFileSync(join(entry.parentPath, entry.name), "utf8"));

afterEach(() => speak("en", undefined));

describe("the words outside the app", () => {
  it("covers every phrase the widgets, notifications and share sheet ask for", () => {
    const asked = native.flatMap((source) => [
      ...[...source.matchAll(/OutsideWords\.text\(\s*"([^"]+)"/g)].map((match) => match[1] ?? ""),
      // Android picks some of its phrases before it asks for them.
      ...[
        ...source.matchAll(/(?:MSG_\w+ =\s*|if \([^)]+\) |-> |else )"([A-Z][^"$]* [^"$]*)"/g),
      ].map((match) => match[1] ?? ""),
    ]);
    expect(asked.length).toBeGreaterThan(80);
    const { words } = written();
    expect([...new Set(asked)].filter((phrase) => !(phrase in words))).toEqual([]);
  });

  it("covers the wording of every alert a computer sends", () => {
    const common = {
      hostId: "11111111-1111-4111-8111-111111111111" as StableHostId,
      collapseId: "one",
      sequence: 1,
      occurredAt: "2026-12-27T12:00:00.000Z" as UtcTimestamp,
      heldSecrets: { status: "ready", values: [] },
      computerLabel: "Studio Mac",
      threadTitles: true,
    } as const;
    const thread = {
      ...common,
      source: "thread",
      threadId: "22222222-2222-4222-8222-222222222222",
      mode: "code",
      threadTitle: "Ship release",
    } as const;
    const kinds = ["completion", "waiting", "failure", "approval-needed"] as const;
    const updates = ["tests-failed", "checks-failed", "merge-ready", "elapsed"] as const;
    const inputs: ReadonlyArray<PushAlertBuildInput> = [
      ...kinds.map((kind) => ({ ...thread, kind })),
      ...updates.map((taskUpdate) => ({ ...thread, kind: "waiting" as const, taskUpdate })),
      ...kinds.map((kind) => ({ ...common, source: "automation" as const, kind })),
      { ...common, source: "move-waiting", destinationName: "Studio Mac" },
      { ...common, source: "move-waiting", destinationName: "" },
      { ...common, source: "device-joined", deviceName: "Phone", joined: "hub" },
      { ...common, source: "device-joined", deviceName: "", joined: "host" },
      { ...common, source: "test", computerLabel: "" },
      { ...common, source: "held-summary", count: 3 },
      { ...common, source: "held-summary", count: 3, includesTaskUpdate: true },
    ];
    const { alerts } = written();
    const names = new Set(["Studio Mac", "Ship release", "Phone", "3"]);
    const known = (part: string): boolean =>
      part in alerts ||
      Object.keys(alerts).some((phrase) => {
        const [before = "", after] = phrase.split("{0}");
        if (after === undefined || !part.startsWith(before) || !part.endsWith(after)) return false;
        const value = part.slice(before.length, part.length - after.length);
        return names.has(value) || value in alerts;
      });
    const parts = inputs.flatMap((input) => {
      const message = buildPushAlert(input);
      if (message.type !== "alert") throw new Error("expected an alert");
      const [kind = ""] = message.alert.title.split(": ");
      return [kind, ...message.alert.body.split(" · ")];
    });
    expect(new Set(parts).size).toBeGreaterThan(20);
    expect([...new Set(parts)].filter((part) => !known(part))).toEqual([]);
  });

  it("is English word for word until the app speaks another language", () => {
    const { v, locale, words, alerts } = written();
    expect(v).toBe(1);
    expect(locale).toBeUndefined();
    for (const [english, spoken] of [...Object.entries(words), ...Object.entries(alerts)])
      expect(spoken).toBe(english);
  });

  it.each(APP_LANGUAGES.filter(({ code }) => code !== "en"))(
    "says them in $name with one wording for every count",
    ({ code }) => {
      const catalogue = catalogueFor(code);
      speak(code, catalogue, code);
      const { locale, words, alerts } = written();
      expect(locale).toBe(code);
      expect(words["No open threads"]).toBe(catalogue?.["No open threads"]);
      expect(alerts["Thread completed"]).toBe(catalogue?.["Thread completed"]);
      // The outside code has no plural rules, so a phrase the app inflects
      // needs a wording of its own here.
      const plural = Object.entries({ ...words, ...alerts }).filter(([english, spoken]) => {
        const inflected = catalogue?.[english];
        return typeof inflected === "object" && inflected.other === spoken;
      });
      expect(plural).toEqual([]);
    },
  );
});
