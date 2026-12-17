import { Schema } from "effect";
import { describe, expect, it } from "vitest";
import { STRICT_DECODE_OPTIONS } from "./schemaPrimitives";
import {
  SHIELD_FORGE_CHANGE_EVENT_NAMES,
  ShieldForgeChangeObservedPayload,
  ShieldForgeChangeObservedPayloadV2,
} from "./shield";

const decodeV1 = Schema.decodeUnknownSync(ShieldForgeChangeObservedPayload, STRICT_DECODE_OPTIONS);
const decodeV2 = Schema.decodeUnknownSync(
  ShieldForgeChangeObservedPayloadV2,
  STRICT_DECODE_OPTIONS,
);

const observed = {
  threadId: "20000000-0000-4000-8000-000000000001",
  via: "provider-runtime",
  changes: ["merge"],
  unreadable: false,
  outcome: "seen-after-start",
  command: "glab mr merge 12",
  recordedAt: "2026-12-17T08:00:00.000Z",
} as const;

describe("the shell forge-change record", () => {
  it("names a second version beside the first", () => {
    expect(SHIELD_FORGE_CHANGE_EVENT_NAMES).toEqual({
      observed: "shield-forge-changes.observed@1",
      observedV2: "shield-forge-changes.observed@2",
    });
  });

  it("the first version still refuses a forge, an auto-merge and who allowed it", () => {
    expect(decodeV1(observed)).toEqual(observed);
    for (const extra of [
      { forge: "github" },
      { changes: ["auto-merge"] },
      { allowedBy: "full-access" },
      { toolCallId: "call-1" },
    ]) {
      expect(() => decodeV1({ ...observed, ...extra })).toThrow();
    }
  });

  it("the second version names the forge, an auto-merge and who allowed it", () => {
    const record = {
      ...observed,
      forge: "gitlab",
      changes: ["merge", "auto-merge"],
      allowedBy: "runtime-ask",
      toolCallId: "call-1",
    } as const;
    expect(decodeV2(record)).toEqual(record);
    expect(
      decodeV2({
        ...observed,
        forge: "github",
        changes: ["push", "force-push", "merge", "auto-merge", "pull-request"],
        allowedBy: "full-access",
      }),
    ).toMatchObject({ forge: "github", allowedBy: "full-access" });
    expect(
      decodeV2({ ...observed, forge: "github", outcome: "refused", hardLine: "merge-not-asked" }),
    ).not.toHaveProperty("allowedBy");
  });

  it("the second version refuses a runtime ask without its tool call, and who allowed a refused or line-crossing command", () => {
    const record = { ...observed, forge: "gitlab", allowedBy: "agents-may-merge" } as const;
    expect(decodeV2(record)).toEqual(record);
    for (const bad of [
      { allowedBy: "runtime-ask" },
      { outcome: "refused" },
      { hardLine: "merge-not-asked" },
      { forge: undefined },
      { forge: "linear" },
      { allowedBy: "person" },
      { changes: ["merge", "merge", "merge", "merge", "merge", "merge"] },
      { changes: [] },
      { toolCallId: "" },
    ]) {
      expect(() => decodeV2({ ...record, ...bad }), JSON.stringify(bad)).toThrow();
    }
  });
});
