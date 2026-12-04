import { describe, expect, it, vi } from "vitest";
import { appToolHostLines } from "../providers/appToolHostLines";
import type { ThreadSecretOperations } from "../threadSecrets/threadSecretTools";
import { createCredentialTool, type CredentialToolSource } from "./credentialTool";

const registered: CredentialToolSource<{
  readonly id: string;
  readonly label: string;
  readonly reason: string;
}> = {
  offered: true,
  list: () => [{ id: "check", label: "Check", reason: "Check the account." }],
  use: async () => ({ result: { status: "used" }, isError: false }),
  close: async () => undefined,
};
const secrets = () =>
  ({
    requestSecret: vi.fn(async () => ({ result: { status: "declined" }, isError: true })),
    runWithSecret: vi.fn(async () => ({ result: { status: "ran" }, isError: false })),
    close: vi.fn(),
  }) satisfies ThreadSecretOperations;
const call = (input: unknown, name = "octant_credential") => ({
  name,
  inputJson: typeof input === "string" ? input : JSON.stringify(input),
});

describe("the credential tools with thread secrets", () => {
  it("offers standalone octant_request_secret beside octant_credential for secrets alone", async () => {
    const own = secrets();
    const set = createCredentialTool({ secrets: own });
    expect(set.definitions.map(({ name }) => name)).toEqual([
      "octant_request_secret",
      "octant_credential",
    ]);
    expect(set.definitions[0]?.description).toContain("Never ask for a secret in chat");
    expect(set.definitions[0]?.description).toContain("Open it directly");
    expect(await set.execute(call({ operation: "list" }))).toEqual({
      result: { operations: [], savedCommands: [] },
      isError: false,
    });
    for (const operation of ["request", "run-saved"])
      expect(await set.execute(call({ operation, id: "check" }))).toMatchObject({ isError: true });
  });

  it("keeps every other operation beside them", async () => {
    const set = createCredentialTool({ registered, secrets: secrets() });
    // A session that keeps its tools would take a changed one for a new tool.
    expect(set.definitions).toEqual(createCredentialTool({ secrets: secrets() }).definitions);
    expect(await set.execute(call({ operation: "request", id: "check" }))).toEqual({
      result: { status: "used" },
      isError: false,
    });
    expect(await set.execute(call({ operation: "list" }))).toMatchObject({
      result: { operations: [{ id: "check" }] },
    });
  });

  it("hands each tool its own input and the call's signal", async () => {
    const own = secrets();
    const set = createCredentialTool({ secrets: own });
    const { signal } = new AbortController();
    const request = { name: "TOKEN", label: "Token", reason: "Test login." };
    await set.execute({ ...call(request, "octant_request_secret"), signal });
    expect(own.requestSecret).toHaveBeenCalledWith(request, signal);
    const run = { operation: "run-with-secret", command: "x".repeat(1_400), secrets: ["TOKEN"] };
    await set.execute({ ...call(run), signal });
    expect(own.runWithSecret).toHaveBeenCalledWith(run, signal);
  });

  it("refuses input too long to be a request, and text that is not one", async () => {
    const own = secrets();
    const set = createCredentialTool({ secrets: own });
    for (const input of [{ reason: "x".repeat(20_000) }, "{", "null", '"request-secret"'])
      expect(await set.execute(call(input, "octant_request_secret"))).toMatchObject({
        isError: true,
      });
    expect(own.requestSecret).not.toHaveBeenCalled();
  });

  it("explains them in its help and ends them when it closes", async () => {
    const own = secrets();
    const set = createCredentialTool({ registered, secrets: own });
    expect(await set.execute(call({ operation: "help" }))).toMatchObject({
      result: { help: expect.stringContaining("run-with-secret") },
    });
    await set.close?.();
    expect(own.close).toHaveBeenCalledOnce();
  });

  it("tells the agent to open octant_request_secret for logins and password manager values", async () => {
    const set = createCredentialTool({ registered, secrets: secrets() });
    const help = await set.execute(call({ operation: "help" }));
    const hostLines = appToolHostLines(set.definitions);
    const credentialLine = hostLines.find((line) => line.tool === "octant_credential")?.text ?? "";
    const secretLine = hostLines.find((line) => line.tool === "octant_request_secret")?.text ?? "";
    expect(secretLine).toContain("octant_request_secret");
    expect(secretLine).toMatch(/login/i);
    expect(secretLine).toMatch(/handing off/i);
    const told = [
      credentialLine,
      set.definitions[0]?.description ?? "",
      JSON.stringify(help.result),
    ];
    for (const text of told) {
      expect(text).toMatch(/password manager/);
      expect(text).toContain("op read");
      expect(text).toContain("octant_request_secret");
      expect(text).toContain("run-with-secret");
    }
    // Why, so the agent can say it: only this computer's screen shows that approval.
    expect(told[1]).toMatch(/only on this computer's screen/);
    // Guidance only: a command that runs the password manager is still run as asked.
    const own = secrets();
    const run = { operation: "run-with-secret", command: "op run -- ./deploy", secrets: ["TOKEN"] };
    await createCredentialTool({ secrets: own }).execute(call(run));
    expect(own.runWithSecret).toHaveBeenCalledWith(run, undefined);
    // A caller with nothing to ask with is told nothing of it.
    const without = createCredentialTool({ registered });
    expect(appToolHostLines(without.definitions)[0]?.text).not.toMatch(/password manager/);
  });

  it("does not mention them to a caller without them", async () => {
    const set = createCredentialTool({ registered });
    expect(set.definitions.map(({ name }) => name)).toEqual(["octant_credential"]);
    expect(JSON.stringify(set.definitions)).not.toMatch(/request-secret|run-with-secret/);
    expect(await set.execute(call({ operation: "request-secret" }))).toMatchObject({
      isError: true,
    });
    expect(createCredentialTool({}).definitions).toEqual([]);
  });
});
