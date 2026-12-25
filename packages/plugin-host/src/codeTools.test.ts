import { describe, expect, it, vi } from "vitest";
import { createCredentialCodeTool } from "./codeTools";
import type { CodeToolHostPort } from "@octant/plugin-api/code-tools";

describe("createCredentialCodeTool", () => {
  it("lists admitted host operations and routes request calls without exposing secrets", async () => {
    let open = true;
    const request = vi.fn(async () => ({ result: { status: "used" } }));
    const port: CodeToolHostPort = {
      operations: () =>
        open ? [{ id: "check", label: "Check", reason: "Read status" }] : undefined,
      savedCommands: () => (open ? [] : undefined),
      request,
      runSaved: vi.fn(async () => ({ result: { status: "ran" } })),
      close: async () => {
        open = false;
      },
    };
    const set = createCredentialCodeTool({
      name: "octant_credential",
      description: "Host credential tool",
      port,
    });
    expect(set.definitions).toHaveLength(1);
    expect(
      await set.execute({ name: "octant_credential", inputJson: '{"operation":"list"}' }),
    ).toEqual({
      result: {
        operations: [{ id: "check", label: "Check", reason: "Read status" }],
        savedCommands: [],
      },
      isError: false,
    });
    expect(
      await set.execute({
        name: "octant_credential",
        inputJson: '{"operation":"request","id":"check"}',
      }),
    ).toEqual({ result: { status: "used" } });
    expect(request).toHaveBeenCalledWith("check", undefined);
    await set.close();
    expect(
      await set.execute({ name: "octant_credential", inputJson: '{"operation":"list"}' }),
    ).toEqual({
      result: { status: "refused" },
      isError: true,
    });
  });
});
