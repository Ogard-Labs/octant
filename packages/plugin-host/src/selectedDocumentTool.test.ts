import type { ThreadRoute } from "@octant/contracts/thread-route";
import { describe, expect, it, vi } from "vitest";
import type { PlatformToolHostPort } from "./ports/platformTools";
import {
  composeBuiltinPlatformToolSet,
  builtinSelectedDocumentToolPlugin,
  isReservedBuiltinPlatformToolName,
  platformToolResultTaintsThread,
} from "./platformTools";

const name = "octant_document";
const plugins = [builtinSelectedDocumentToolPlugin];
const selection = {
  status: "read",
  opaqueRef: "one_item",
  revision: "revision-1",
  kind: "paragraph",
  text: "A paragraph",
} as const;
const change = { opaqueRef: selection.opaqueRef, revision: selection.revision, text: "New text" };

function fixture(mode: ThreadRoute, plan = false) {
  const read = vi.fn(async () => selection);
  const replace = vi.fn(async () => ({ status: "replaced", revision: "revision-2" }) as const);
  const turn = {
    mode,
    allowed: vi.fn(() => true),
    inPlan: vi.fn(() => plan),
    fullAccess: () => true,
  };
  const port: PlatformToolHostPort = { turn, selectedDocument: { read, replace } };
  const tools = composeBuiltinPlatformToolSet({ plugins, port });
  const invoke = (input: unknown) => tools.execute({ name, inputJson: JSON.stringify(input) });
  return { read, replace, port, tools, invoke, turn };
}

describe("the selected document platform tool", () => {
  it("reserves the name but offers no tool in Chat, without a selection or outside the profile", () => {
    expect(isReservedBuiltinPlatformToolName(name)).toBe(true);
    const { port, tools } = fixture("chat");
    expect(tools.definitions.map((item) => item.name)).not.toContain(name);
    const turn = { ...port.turn, mode: "work" as const };
    for (const set of [
      composeBuiltinPlatformToolSet({ port: { ...port, turn } }),
      composeBuiltinPlatformToolSet({ plugins, port: { turn } }),
      composeBuiltinPlatformToolSet({ plugins, port: { ...port, turn }, allowTool: () => false }),
    ])
      expect(set.definitions.map((item) => item.name)).not.toContain(name);
  });

  it.each(["work", "code"] as const)(
    "reads and replaces through only the %s port",
    async (mode) => {
      const { tools, invoke, read, replace } = fixture(mode);
      expect(tools.definitions.map((item) => item.name)).toContain(name);
      await expect(invoke({ operation: "read" })).resolves.toMatchObject({ result: selection });
      expect(read).toHaveBeenCalledOnce();
      await expect(invoke({ operation: "replace", ...change })).resolves.toMatchObject({
        result: { status: "replaced", revision: "revision-2" },
      });
      expect(replace).toHaveBeenCalledWith(change, undefined);
      expect(platformToolResultTaintsThread({ name, inputJson: '{"operation":"read"}' })).toBe(
        true,
      );
      expect(platformToolResultTaintsThread({ name, inputJson: '{"operation":"replace"}' })).toBe(
        false,
      );
    },
  );

  it("omits replacement in Plan and on a read-only selection and refuses a late change to Plan", async () => {
    const { tools, read, invoke, turn, replace } = fixture("work", true);
    const readOnly = composeBuiltinPlatformToolSet({
      plugins,
      port: { turn: { ...turn, inPlan: () => false }, selectedDocument: { read } },
    });
    for (const set of [tools, readOnly]) {
      const definition = set.definitions.find((item) => item.name === name);
      expect(definition).toBeDefined();
      expect(JSON.stringify(definition)).not.toContain("replace");
    }
    turn.inPlan.mockReturnValue(false);
    await expect(invoke({ operation: "replace", ...change })).resolves.toMatchObject({
      isError: true,
    });
    expect(replace).not.toHaveBeenCalled();
    const active = fixture("code");
    active.turn.inPlan.mockReturnValue(true);
    await expect(active.invoke({ operation: "replace", ...change })).resolves.toMatchObject({
      isError: true,
    });
    expect(active.replace).not.toHaveBeenCalled();
  });

  it("rejects arbitrary requests, unbounded text, invalid handles and late content", async () => {
    const { invoke, turn, read, replace } = fixture("work");
    for (const input of [
      {},
      { operation: "help" },
      { operation: "read", fileId: "other" },
      { operation: "read", url: "https://example.invalid/" },
      { operation: "copy" },
      { operation: "replace", ...change, anchor: "other" },
      { operation: "replace", ...change, opaqueRef: "../other" },
      { operation: "replace", ...change, revision: "x".repeat(257) },
      { operation: "replace", ...change, text: "📄".repeat(32_769) },
    ])
      await expect(invoke(input)).resolves.toMatchObject({ isError: true });
    expect(read).not.toHaveBeenCalled();
    expect(replace).not.toHaveBeenCalled();
    const pending = invoke({ operation: "read" });
    turn.allowed.mockReturnValue(false);
    expect(JSON.stringify(await pending)).not.toContain(selection.text);
  });
});
