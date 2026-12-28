import { afterEach, describe, expect, it } from "vitest";
import { configureSandboxRestrictionsAuthority } from "./process/sandboxRuntimePolicy";

import { createStrictResolver } from "./strictResolution";
afterEach(() => configureSandboxRestrictionsAuthority(undefined));

describe("Strict resolution", () => {
  it("keeps both tightening and relaxation pending while an admitted turn owns its boundary", () => {
    let active: boolean | undefined = true;
    let requested = false;
    configureSandboxRestrictionsAuthority({
      strictForActiveTurn: () => active,
      active: () => undefined,
      validateSelection: () => false,
      storageDirectory: () => undefined,
      registerCleanup: () => () => undefined,
      deny: () => undefined,
      beginTurn: () => ({ status: "refused", message: "unused" }),
    });
    const resolve = createStrictResolver({
      checkoutThread: () => ({ projectId: "project", strict: requested }),
      folderThread: () => undefined,
      project: () => undefined,
      checkoutSettings: () => undefined,
      folderSettings: () => undefined,
    });
    expect(resolve("thread")).toBe(true);
    active = false;
    requested = true;
    expect(resolve("thread")).toBe(false);
    active = undefined;
    expect(resolve("thread")).toBe(true);
  });
  it("reads each thread's choice, its Project's and Settings' as they are at the moment it is asked", () => {
    const state = {
      checkoutThreadStrict: undefined as boolean | undefined,
      projectStrict: undefined as boolean | undefined,
      codeDefault: undefined as boolean | undefined,
      folderDefault: undefined as boolean | undefined,
    };
    const resolve = createStrictResolver({
      checkoutThread: (threadId) =>
        threadId === "thread.checkout"
          ? { projectId: "project", strict: state.checkoutThreadStrict }
          : undefined,
      folderThread: (threadId) =>
        threadId === "thread.folder" ? { projectId: "project" } : undefined,
      project: () => ({ type: "code", defaultStrict: state.projectStrict }),
      checkoutSettings: () => ({ defaultStrict: state.codeDefault }),
      folderSettings: () => ({ defaultStrict: state.folderDefault }),
    });

    expect(resolve("thread.checkout")).toBe(false);
    state.codeDefault = true;
    expect(resolve("thread.checkout")).toBe(true);
    expect(resolve("thread.folder")).toBe(false);
    state.projectStrict = false;
    expect(resolve("thread.checkout")).toBe(false);
    state.checkoutThreadStrict = true;
    expect(resolve("thread.checkout")).toBe(true);
    // A text thread has no switch of its own and follows either default.
    expect(resolve("thread.text")).toBe(true);
    state.codeDefault = false;
    expect(resolve("thread.text")).toBe(false);
    state.folderDefault = true;
    expect(resolve("thread.text")).toBe(true);
  });
});
