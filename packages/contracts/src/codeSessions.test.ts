import { describe, expect, it } from "vitest";
import { Schema } from "effect";
import { CodeNativeSession, decodeImportCodeNativeSession } from "./codeSessions";
import { STRICT_DECODE_OPTIONS } from "./schemaPrimitives";

const decodeCodeNativeSession = Schema.decodeUnknownSync(CodeNativeSession, STRICT_DECODE_OPTIONS);

describe("code native session contracts", () => {
  it("accepts an optional worktreeBranch up to 256 characters and omits it when absent", () => {
    const main = decodeCodeNativeSession({
      nativeSessionId: "session-main",
      lastModified: 1_000,
    });
    expect(main.worktreeBranch).toBeUndefined();

    const linked = decodeCodeNativeSession({
      nativeSessionId: "session-linked",
      lastModified: 2_000,
      worktreeBranch: "feat/linked-worktree",
    });
    expect(linked.worktreeBranch).toBe("feat/linked-worktree");

    expect(() =>
      decodeCodeNativeSession({
        nativeSessionId: "session-too-long",
        lastModified: 3_000,
        worktreeBranch: "a".repeat(257),
      }),
    ).toThrow();
  });

  it("rejects any client-supplied path property on import commands", () => {
    expect(() =>
      decodeImportCodeNativeSession({
        kind: "import-code-native-session",
        threadId: "11111111-1111-4111-8111-111111111111",
        nativeSessionId: "session-linked",
        worktreePath: "/tmp/wt",
      }),
    ).toThrow();
  });
});
