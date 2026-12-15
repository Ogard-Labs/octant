import { Schema } from "effect";
import { describe, expect, it } from "vitest";
import { MAX_SCRIPTED_WORKFLOW_KEY_BYTES, ScriptedWorkflowKey } from "./scriptedWorkflows";

const decode = Schema.decodeUnknownSync(ScriptedWorkflowKey);

describe("scripted workflow contracts", () => {
  it("accepts a command id of exactly 128 bytes and refuses a longer or empty one", () => {
    expect(MAX_SCRIPTED_WORKFLOW_KEY_BYTES).toBe(128);
    const exact = [
      "a".repeat(128),
      "\u00e9".repeat(64),
      `${"\u20ac".repeat(42)}ab`,
      "\u{1F600}".repeat(32),
    ];
    for (const id of exact) {
      expect(new TextEncoder().encode(id).byteLength).toBe(128);
      expect(decode(id)).toBe(id);
    }
    for (const id of [
      "a".repeat(129),
      "\u00e9".repeat(64) + "a",
      "\u{1F600}".repeat(32) + "a",
      "",
    ]) {
      expect(() => decode(id), JSON.stringify(id.slice(0, 8))).toThrow();
    }
  });
});
