import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { createWarmOnePasswordHelperBackend } from "./managedOnePasswordHelperClient";
import {
  createBoundedOnePasswordFetch,
  ManagedOnePasswordDestinationRefusedError,
  ManagedOnePasswordRateLimitedError,
} from "./managedOnePasswordHelperMain";
import {
  isAllowedOnePasswordApiUrl,
  sanitizedManagedHelperEnv,
} from "./managedOnePasswordProtocol";

describe("managed 1Password fetch guard and environment isolation", () => {
  it("allows only HTTPS *.1password.{com,eu,ca} URLs and refuses everything else", () => {
    expect(isAllowedOnePasswordApiUrl("https://my.1password.com/api/v1/vault")).toBe(true);
    expect(isAllowedOnePasswordApiUrl("https://team.1password.eu/api/v2/account")).toBe(true);
    expect(isAllowedOnePasswordApiUrl("https://corp.1password.ca:443/api/v1/item")).toBe(true);
    for (const bad of [
      "http://my.1password.com/api/v1/vault",
      "https://1password.com/api/v1/vault",
      "https://evil1password.com/api/v1/vault",
      "https://my.1password.com:8443/api/v1/vault",
      "https://user:pass@my.1password.com/api/v1/vault",
      "https://my.1password.com/api/v1/vault#frag",
      "https://127.0.0.1/api/v1/vault",
    ]) {
      expect(isAllowedOnePasswordApiUrl(bad), bad).toBe(false);
    }
  });

  it("preserves response.url for WASM reqwest, forces redirect:error, caps bytes, and maps 429 with zero retries", async () => {
    const seenInits: Array<RequestInit | undefined> = [];
    const baseFetch = vi.fn(async (_input: Parameters<typeof fetch>[0], init?: RequestInit) => {
      seenInits.push(init);
      return new Response('{"ok":true}', {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }) as unknown as typeof globalThis.fetch;

    const guarded = createBoundedOnePasswordFetch(baseFetch, { maxResponseBytes: 64 });
    const okResponse = await guarded("https://my.1password.com/api/v1/test");
    expect(okResponse.url).toBe("https://my.1password.com/api/v1/test");
    expect(await okResponse.text()).toBe('{"ok":true}');
    expect(seenInits[0]?.redirect).toBe("error");

    await expect(guarded("https://evil.example.com/steal")).rejects.toBeInstanceOf(
      ManagedOnePasswordDestinationRefusedError,
    );
    expect(baseFetch).toHaveBeenCalledTimes(1);

    const rateLimitSpy = vi.fn();
    const rateLimitedFetch = createBoundedOnePasswordFetch(
      vi.fn(async () => new Response("slow down", { status: 429 })) as unknown as typeof fetch,
      { onRateLimited: rateLimitSpy },
    );
    await expect(rateLimitedFetch("https://my.1password.com/api/v1/item")).rejects.toBeInstanceOf(
      ManagedOnePasswordRateLimitedError,
    );
    expect(rateLimitSpy).toHaveBeenCalledTimes(1);

    const oversizedFetch = createBoundedOnePasswordFetch(
      vi.fn(async () => new Response("x".repeat(200), { status: 200 })) as unknown as typeof fetch,
      { maxResponseBytes: 64 },
    );
    await expect(oversizedFetch("https://my.1password.com/api/v1/item")).rejects.toThrow(
      "byte limit",
    );
  });

  it("strips OP_* and OCTANT_* variables from the managed helper environment", () => {
    const env = sanitizedManagedHelperEnv({
      PATH: "/usr/bin",
      HOME: "/tmp/home",
      OP_SERVICE_ACCOUNT_TOKEN: "ops_ambient",
      OP_SESSION_my: "session-secret",
      OCTANT_CREDENTIAL_BROKER_TOKEN: "broker-secret",
      CUSTOM_SECRET: "should-not-leak",
    });
    expect(env["PATH"]).toBe("/usr/bin");
    expect(env["HOME"]).toBe("/tmp/home");
    expect(env["OP_SERVICE_ACCOUNT_TOKEN"]).toBeUndefined();
    expect(env["OP_SESSION_my"]).toBeUndefined();
    expect(env["OCTANT_CREDENTIAL_BROKER_TOKEN"]).toBeUndefined();
    expect(env["CUSTOM_SECRET"]).toBeUndefined();
  });
});

describe("warm reusable killable helper process lifecycle", { timeout: 20_000 }, () => {
  it("reuses one warm child across lookups, passes token on stdin only with zero OP_* env, and SIGKILLs on timeout or dispose", async () => {
    const dir = mkdtempSync(join(tmpdir(), "octant-warm-helper-"));
    const scriptPath = join(dir, "fake-helper.mjs");
    writeFileSync(
      scriptPath,
      [
        'import { createInterface } from "node:readline";',
        "let initializedToken = undefined;",
        "const rl = createInterface({ input: process.stdin, crlfDelay: Infinity });",
        'rl.on("line", (line) => {',
        "  const req = JSON.parse(line);",
        '  if (req.op === "init") {',
        "    initializedToken = req.token;",
        '    const leakedOp = Object.keys(process.env).some((k) => k.toUpperCase().startsWith("OP_") || k.toUpperCase().startsWith("OCTANT_"));',
        "    const leakedArgv = process.argv.some((a) => a.includes(req.token));",
        "    if (leakedOp || leakedArgv) {",
        '      process.stdout.write(JSON.stringify({ id: req.id, ok: false, error: "invalid-token" }) + "\\n");',
        "      return;",
        "    }",
        '    process.stdout.write(JSON.stringify({ id: req.id, ok: true, op: "init" }) + "\\n");',
        "    return;",
        "  }",
        '  if (req.op === "read-field") {',
        '    if (req.fieldId === "hang") return;',
        '    process.stdout.write(JSON.stringify({ id: req.id, ok: true, op: "read-field", value: `${process.pid}:${initializedToken ? "ok" : "missing"}` }) + "\\n");',
        "  }",
        "});",
      ].join("\n"),
      "utf8",
    );

    const backend = createWarmOnePasswordHelperBackend({
      entryPoint: scriptPath,
      runtimeExecutable: process.execPath,
      runtimeArgs: [scriptPath],
      env: {
        ...process.env,
        OP_SERVICE_ACCOUNT_TOKEN: "ops_should_never_leak",
        OCTANT_CREDENTIAL_BROKER_TOKEN: "broker_should_never_leak",
      },
      requestTimeoutMs: 300,
      idleTimeoutMs: 60_000,
    });
    const vaultId = "v".repeat(26);
    const itemId = "i".repeat(26);
    const session = { key: "acct-1:rev-1", token: "ops_stdin_secret_token" };

    try {
      // Warm reuse: two lookups share the exact same helper PID (1 spawn, 1 init).
      const first = await backend.readField(session, { vaultId, itemId, fieldId: "credential" });
      const second = await backend.readField(session, { vaultId, itemId, fieldId: "credential" });
      expect(first.status).toBe("read");
      expect(second.status).toBe("read");
      if (first.status !== "read" || second.status !== "read") return;
      expect(first.value).toBe(second.value);
      expect(first.value.endsWith(":ok")).toBe(true);

      // Timeout SIGKILLs the hung helper and recovers cleanly on a subsequent call with a new PID.
      const startedHang = Date.now();
      const hung = await backend.readField(session, { vaultId, itemId, fieldId: "hang" });
      expect(hung).toEqual({ status: "unavailable" });
      expect(Date.now() - startedHang).toBeLessThan(2_000);

      const third = await backend.readField(session, { vaultId, itemId, fieldId: "credential" });
      expect(third.status).toBe("read");
      if (third.status === "read") {
        expect(third.value).not.toBe(first.value);
      }

      // dispose() SIGKILLs the warm child immediately so a subsequent read spawns a new PID.
      backend.dispose();
      const fourth = await backend.readField(session, { vaultId, itemId, fieldId: "credential" });
      expect(fourth.status).toBe("read");
      if (third.status === "read" && fourth.status === "read") {
        expect(fourth.value).not.toBe(third.value);
      }
    } finally {
      backend.dispose();
    }
  });
});
