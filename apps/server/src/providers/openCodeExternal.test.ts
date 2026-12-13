import { afterEach, describe, expect, it, vi } from "vitest";
import { Schema, Effect } from "effect";
import { OpenCodeServerUrl } from "@octant/contracts/providers";
import { makeExternalOpenCodeProcess } from "./openCodeExternal";

afterEach(() => vi.unstubAllGlobals());

describe("external OpenCode", () => {
  it("accepts only a secure origin or an HTTP loopback origin, with no credentials or path", () => {
    const accepts = Schema.is(OpenCodeServerUrl);
    expect(accepts("https://agent.example.com")).toBe(true);
    expect(accepts("http://127.0.0.1:4096")).toBe(true);
    for (const bad of [
      "http://agent.example.com",
      "https://person:secret@example.org",
      "https://agent.example.com/token",
      "https://agent.example.com?token=value",
      "file:///tmp",
    ]) {
      expect(accepts(bad)).toBe(false);
    }
  });

  it("refuses a sandboxed, read-only or untrusted launch before resolving a server password", async () => {
    const password = vi.fn(async () => "temporary-test-password");
    const remote = makeExternalOpenCodeProcess("https://agent.example.com", password);
    const start = {
      binaryPath: "",
      cwd: "/project",
      mode: "work",
      executionPolicy: "approval-gated",
      projectConfig: true,
      strict: false,
    } as const;
    for (const input of [
      { ...start, strict: true },
      { ...start, mode: "chat" as const },
      { ...start, executionPolicy: "plan" as const },
      { ...start, fullAccessSandbox: true },
      {
        binaryPath: "",
        cwd: "/project",
        mode: "work" as const,
        executionPolicy: "approval-gated" as const,
        strict: false,
      },
    ]) {
      const exit = await Effect.runPromise(Effect.scoped(Effect.exit(remote.start(input))));
      expect(String(exit)).toContain("unauthorized");
    }
    expect(password).not.toHaveBeenCalled();
  });

  it("uses only its account credential and requires the server to challenge anonymous requests", async () => {
    const requests: Request[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init: RequestInit) => {
        const req = new Request(url, init);
        requests.push(req);
        return requests.length === 1
          ? new Response(null, { status: 401 })
          : Response.json({ version: "2.4.1", pid: 456 });
      }),
    );
    const remote = makeExternalOpenCodeProcess(
      "https://agent.example.com",
      async () => "temporary-test-password",
    );
    const input = { binaryPath: "", cwd: "/sensitive/path", purpose: "probe" } as const;
    const connection = await Effect.runPromise(Effect.scoped(remote.start(input)));
    expect(connection).toMatchObject({ version: "opencode v2.4.1", ownConfiguration: true });
    expect(requests.map((request) => request.url)).toEqual([
      "https://agent.example.com/api/info",
      "https://agent.example.com/api/info",
    ]);
    expect(requests[0]?.headers.has("authorization")).toBe(false);
    expect(requests[1]?.headers.get("authorization")).toBe(
      "Basic " + btoa("opencode:temporary-test-password"),
    );
    expect(requests[1]?.redirect).toBe("error");
    const exit = await Effect.runPromise(Effect.scoped(Effect.exit(remote.start(input))));
    expect(String(exit)).toContain("unauthenticated");
    expect(requests).toHaveLength(3);
  });
});
