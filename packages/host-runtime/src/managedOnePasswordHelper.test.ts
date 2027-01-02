import { randomUUID } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { startCredentialBroker } from "./credentialBroker";
import { CredentialStoreFailure, type CredentialStore } from "./credentialStore";
import { createWarmOnePasswordHelperBackend } from "./managedOnePasswordHelperClient";
import {
  classifyManagedOnePasswordSdkError,
  createBoundedOnePasswordFetch,
  ManagedOnePasswordDestinationRefusedError,
  ManagedOnePasswordRateLimitedError,
} from "./managedOnePasswordHelperMain";
import {
  isAllowedOnePasswordApiUrl,
  isAllowedOnePasswordHost,
  ONEPASSWORD_PERMISSION,
  sanitizedManagedHelperEnv,
} from "./managedOnePasswordProtocol";
import {
  makeManagedOnePasswordStore,
  managedOnePasswordStatePath,
} from "./managedOnePasswordStore";

describe("managed 1Password fetch guard and environment isolation", () => {
  it("allows only HTTPS *.1password.{com,eu,ca} URLs and refuses everything else", () => {
    expect(isAllowedOnePasswordApiUrl("https://my.1password.com/api/v1/vault")).toBe(true);
    expect(isAllowedOnePasswordApiUrl("https://my.1password.com./api/v1/vault")).toBe(true);
    expect(isAllowedOnePasswordApiUrl("https://team.1password.eu/api/v2/account")).toBe(true);
    expect(isAllowedOnePasswordApiUrl("https://corp.1password.ca:443/api/v1/item")).toBe(true);
    expect(isAllowedOnePasswordHost(`${".".repeat(10_000)}evil`)).toBe(false);
    expect(isAllowedOnePasswordHost("my.1password.com.")).toBe(true);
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

    // Null-body statuses (204, 304) reconstruct cleanly without TypeError.
    for (const status of [204, 304] as const) {
      const emptyFetch = createBoundedOnePasswordFetch(
        vi.fn(async () => new Response(null, { status })) as unknown as typeof fetch,
      );
      const reply = await emptyFetch("https://my.1password.com/api/v1/ping");
      expect(reply.status).toBe(status);
      expect(reply.url).toBe("https://my.1password.com/api/v1/ping");
    }
  });

  it("classifies offline and HTTP 503 SDK failures as unavailable rather than invalid-token", async () => {
    expect(
      classifyManagedOnePasswordSdkError(
        new Error("authentication error: error sending request for url"),
        {
          sawRateLimit: false,
          sawAuthFailureStatus: false,
          sawNotFoundStatus: false,
          sawServerOrNetworkFailure: true,
        },
      ),
    ).toBe("unavailable");
    expect(
      classifyManagedOnePasswordSdkError(new Error("authentication error: 401"), {
        sawRateLimit: false,
        sawAuthFailureStatus: true,
        sawNotFoundStatus: false,
        sawServerOrNetworkFailure: false,
      }),
    ).toBe("invalid-token");

    // Verify against the real @1password/sdk WASM client with a stubbed global fetch.
    const { createClient } = await import("@1password/sdk");
    const fakeToken = `ops_${Buffer.from(
      JSON.stringify({
        email: "synthetic@1passwordserviceaccounts.com",
        muk: {
          alg: "A256GCM",
          ext: true,
          k: Buffer.alloc(32, 1).toString("base64url"),
          key_ops: ["encrypt", "decrypt"],
          kty: "oct",
          kid: "mp",
        },
        secretKey: "A3-AAAAAA-BBBBBB-CCCCC-DDDDD-EEEEE-FFFFF",
        srpX: "11".repeat(32),
        signInAddress: "my.1password.com",
        userAuth: {
          method: "SRPg-4096",
          alg: "PBES2g-HS256",
          iterations: 100000,
          salt: Buffer.alloc(16, 2).toString("base64url"),
        },
        throttleSecret: {
          seed: "22".repeat(32),
          uuid: "AAAAAAAAAAAAAAAAAAAAAAAAAA",
        },
        deviceUuid: "bbbbbbbbbbbbbbbbbbbbbbbbbb",
      }),
      "utf8",
    ).toString("base64url")}`;

    const runWithBaseFetch = async (baseFetch: typeof globalThis.fetch) => {
      const telemetry = {
        sawRateLimit: false,
        sawAuthFailureStatus: false,
        sawNotFoundStatus: false,
        sawServerOrNetworkFailure: false,
      };
      const originalFetch = globalThis.fetch;
      globalThis.fetch = createBoundedOnePasswordFetch(baseFetch, {
        onRateLimited: () => {
          telemetry.sawRateLimit = true;
        },
        onNetworkError: () => {
          telemetry.sawServerOrNetworkFailure = true;
        },
        onHttpStatus: (status) => {
          if (status === 429) telemetry.sawRateLimit = true;
          else if (status === 401 || status === 403) telemetry.sawAuthFailureStatus = true;
          else if (status === 404) telemetry.sawNotFoundStatus = true;
          else if (status >= 500) telemetry.sawServerOrNetworkFailure = true;
        },
      });
      try {
        await createClient({
          auth: fakeToken,
          integrationName: "Octant",
          integrationVersion: "1.0.0",
        });
        return "unexpected-ok";
      } catch (error) {
        return classifyManagedOnePasswordSdkError(error, telemetry);
      } finally {
        globalThis.fetch = originalFetch;
      }
    };

    const offlineBase = vi.fn(async () => {
      throw new TypeError("fetch failed");
    }) as unknown as typeof fetch;
    expect(await runWithBaseFetch(offlineBase)).toBe("unavailable");
    expect(offlineBase).toHaveBeenCalledTimes(1);

    const outageBase = vi.fn(
      async () => new Response("service unavailable", { status: 503 }),
    ) as unknown as typeof fetch;
    expect(await runWithBaseFetch(outageBase)).toBe("unavailable");
    expect(outageBase).toHaveBeenCalledTimes(1);

    const unauthorizedBase = vi.fn(
      async () => new Response("unauthorized", { status: 401 }),
    ) as unknown as typeof fetch;
    expect(await runWithBaseFetch(unauthorizedBase)).toBe("invalid-token");
    expect(unauthorizedBase).toHaveBeenCalledTimes(1);

    const rateLimitBase = vi.fn(
      async () => new Response("too many requests", { status: 429 }),
    ) as unknown as typeof fetch;
    expect(await runWithBaseFetch(rateLimitBase)).toBe("rate-limited");
    expect(rateLimitBase).toHaveBeenCalledTimes(1);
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

      // A helper killed out-of-band right before stdin.write must not crash the host with EPIPE.
      if (fourth.status === "read") {
        const deadPid = Number(fourth.value.split(":")[0]);
        process.kill(deadPid, "SIGKILL");
        const busyUntil = Date.now() + 60;
        while (Date.now() < busyUntil) {
          // Keep event loop busy so close is delayed until after stdin.write attempts EPIPE.
        }
        const afterDeath = await backend.readField(session, {
          vaultId,
          itemId,
          fieldId: "credential",
        });
        expect(["unavailable", "read"]).toContain(afterDeath.status);
        const recovered = await backend.readField(session, {
          vaultId,
          itemId,
          fieldId: "credential",
        });
        expect(recovered.status).toBe("read");
      }
    } finally {
      backend.dispose();
    }
  });

  it("cancels queued reads without spawning on dispose() or close() and SIGKILLs helper on HTTP broker abort", async () => {
    const dir = mkdtempSync(join(tmpdir(), "octant-warm-helper-abort-"));
    const spawnLogPath = join(dir, "spawns.log");
    const activePidPath = join(dir, "active.pid");
    const scriptPath = join(dir, "fake-helper-abort.mjs");
    writeFileSync(
      scriptPath,
      [
        'import { appendFileSync, writeFileSync } from "node:fs";',
        'import { createInterface } from "node:readline";',
        `appendFileSync(${JSON.stringify(spawnLogPath)}, String(process.pid) + "\\n");`,
        "const rl = createInterface({ input: process.stdin, crlfDelay: Infinity });",
        'rl.on("line", (line) => {',
        "  const req = JSON.parse(line);",
        '  if (req.op === "init") {',
        '    process.stdout.write(JSON.stringify({ id: req.id, ok: true, op: "init" }) + "\\n");',
        "    return;",
        "  }",
        '  if (req.op === "inspect-vaults") {',
        `    const vaultId = ${JSON.stringify("v".repeat(26))};`,
        `    const readOnly = ${JSON.stringify(ONEPASSWORD_PERMISSION.READ_ITEMS | ONEPASSWORD_PERMISSION.REVEAL_ITEM_PASSWORD)};`,
        '    process.stdout.write(JSON.stringify({ id: req.id, ok: true, op: "inspect-vaults", inspection: { vaults: [{ id: vaultId, title: "Octant", vaultType: "userCreated", activeItemCount: 1 }], detail: { id: vaultId, title: "Octant", vaultType: "userCreated", activeItemCount: 1, access: [{ accessorType: "user", permissions: readOnly }] } } }) + "\\n");',
        "    return;",
        "  }",
        '  if (req.op === "read-field") {',
        '    if (req.fieldId === "setup") {',
        '      process.stdout.write(JSON.stringify({ id: req.id, ok: true, op: "read-field", value: "setup-ok" }) + "\\n");',
        "      return;",
        "    }",
        `    writeFileSync(${JSON.stringify(activePidPath)}, String(process.pid));`,
        "    // Deliberately hang until SIGKILL.",
        "  }",
        "});",
      ].join("\n"),
      "utf8",
    );

    const isPidAlive = (pid: number): boolean => {
      try {
        process.kill(pid, 0);
        return true;
      } catch {
        return false;
      }
    };

    const vaultId = "v".repeat(26);
    const itemId = "i".repeat(26);
    const session = { key: "acct-q:rev-1", token: "ops_token" };

    // 1. Queued reads + dispose() must not spawn a second helper.
    const backend = createWarmOnePasswordHelperBackend({
      entryPoint: scriptPath,
      runtimeExecutable: process.execPath,
      runtimeArgs: [scriptPath],
      requestTimeoutMs: 10_000,
      idleTimeoutMs: 60_000,
    });
    const first = backend.readField(session, { vaultId, itemId, fieldId: "hang" });
    const second = backend.readField(session, { vaultId, itemId, fieldId: "hang" });
    await vi.waitFor(() => expect(existsSync(activePidPath)).toBe(true));
    const firstPid = Number(readFileSync(activePidPath, "utf8"));
    backend.dispose();
    expect(await first).toEqual({ status: "unavailable" });
    expect(await second).toEqual({ status: "unavailable" });
    const spawnsAfterDispose = readFileSync(spawnLogPath, "utf8").trim().split("\n");
    expect(spawnsAfterDispose).toHaveLength(1);
    await vi.waitFor(() => expect(isPidAlive(firstPid)).toBe(false));

    // 2. Permanent close() prevents future spawns too.
    backend.close?.();
    expect(await backend.readField(session, { vaultId, itemId, fieldId: "setup" })).toEqual({
      status: "unavailable",
    });
    expect(readFileSync(spawnLogPath, "utf8").trim().split("\n")).toHaveLength(1);

    // 3. Aborting an HTTP broker /v1/managed-onepassword/read-operation SIGKILLs the helper immediately.
    const abortPidPath = join(dir, "broker-active.pid");
    const abortScriptPath = join(dir, "fake-helper-broker-abort.mjs");
    writeFileSync(
      abortScriptPath,
      readFileSync(scriptPath, "utf8").replace(activePidPath, abortPidPath),
      "utf8",
    );
    const tokens = new Map<string, string>();
    const tokenStore: CredentialStore = {
      set: async (id, value) => {
        tokens.set(id, value);
      },
      has: async (id) => tokens.has(id),
      resolve: async (id) => {
        const value = tokens.get(id);
        if (value === undefined) throw new CredentialStoreFailure("missing");
        return value;
      },
      delete: async (id) => {
        tokens.delete(id);
      },
    };
    const brokerBackend = createWarmOnePasswordHelperBackend({
      entryPoint: abortScriptPath,
      runtimeExecutable: process.execPath,
      runtimeArgs: [abortScriptPath],
      requestTimeoutMs: 10_000,
      idleTimeoutMs: 60_000,
    });
    const managed = makeManagedOnePasswordStore({
      statePath: managedOnePasswordStatePath(dir),
      tokenStore,
      backend: brokerBackend,
    });
    const broker = await startCredentialBroker(
      tokenStore,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      managed,
    );
    try {
      const saToken = `ops_${Buffer.from(
        JSON.stringify({
          signInAddress: "my.1password.com",
          email: "sa@1passwordserviceaccounts.com",
          deviceUuid: "dev-1",
        }),
        "utf8",
      ).toString("base64")}`;
      const configured = await managed.configure({
        displayName: "Work",
        token: saToken,
        ownerConfirmedReadOnlyScope: true,
      });
      expect(configured.status).toBe("configured");
      const saved = await managed.saveBinding({
        displayName: "Slow field",
        itemId,
        fieldId: "setup",
        allowedOperationIds: ["linear-account-check"],
      });
      if (saved.status !== "saved") throw new Error("expected saved binding");
      // Replace fieldId on disk so read-operation triggers the hanging branch.
      const stateFile = managedOnePasswordStatePath(dir);
      writeFileSync(stateFile, readFileSync(stateFile, "utf8").replace('"setup"', '"hang"'));

      const controller = new AbortController();
      const httpCall = fetch(new URL("/v1/managed-onepassword/read-operation", broker.url), {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-octant-credential-broker-token": broker.token,
        },
        body: JSON.stringify({
          bindingId: saved.binding.bindingId,
          bindingRevision: saved.binding.revision,
          operationId: "linear-account-check",
        }),
        signal: controller.signal,
      });
      await vi.waitFor(() => expect(existsSync(abortPidPath)).toBe(true));
      const helperPid = Number(readFileSync(abortPidPath, "utf8"));
      expect(isPidAlive(helperPid)).toBe(true);

      const startedAbort = Date.now();
      controller.abort();
      await expect(httpCall).rejects.toThrow();
      await vi.waitFor(() => expect(isPidAlive(helperPid)).toBe(false), { timeout: 3_000 });
      expect(Date.now() - startedAbort).toBeLessThan(3_000);

      // 4. Queued reads during managed.remove() and managed.close() never spawn a helper with the old token.
      const removeSpawnLog = join(dir, "remove-spawns.log");
      const removePidPath = join(dir, "remove-active.pid");
      const removeScriptPath = join(dir, "fake-helper-remove.mjs");
      writeFileSync(
        removeScriptPath,
        readFileSync(scriptPath, "utf8")
          .replace(spawnLogPath, removeSpawnLog)
          .replace(activePidPath, removePidPath),
        "utf8",
      );
      const removeDir = mkdtempSync(join(tmpdir(), "octant-managed-remove-queue-"));
      const removeBackend = createWarmOnePasswordHelperBackend({
        entryPoint: removeScriptPath,
        runtimeExecutable: process.execPath,
        runtimeArgs: [removeScriptPath],
        requestTimeoutMs: 10_000,
        idleTimeoutMs: 60_000,
      });
      const removeStore = makeManagedOnePasswordStore({
        statePath: managedOnePasswordStatePath(removeDir),
        tokenStore,
        backend: removeBackend,
      });
      expect(
        (
          await removeStore.configure({
            displayName: "Work",
            token: saToken,
            ownerConfirmedReadOnlyScope: true,
          })
        ).status,
      ).toBe("configured");
      const removeBinding = await removeStore.saveBinding({
        displayName: "Slow",
        itemId,
        fieldId: "setup",
        allowedOperationIds: ["linear-account-check"],
      });
      if (removeBinding.status !== "saved") throw new Error("expected saved binding");
      const removeStateFile = managedOnePasswordStatePath(removeDir);
      writeFileSync(
        removeStateFile,
        readFileSync(removeStateFile, "utf8").replace('"setup"', '"hang"'),
      );
      const spawnsBeforeReads = readFileSync(removeSpawnLog, "utf8").trim().split("\n").length;

      const r1 = removeStore.readForOperation({
        bindingId: removeBinding.binding.bindingId,
        bindingRevision: removeBinding.binding.revision,
        operationId: "linear-account-check",
      });
      const r2 = removeStore.readForOperation({
        bindingId: removeBinding.binding.bindingId,
        bindingRevision: removeBinding.binding.revision,
        operationId: "linear-account-check",
      });
      await vi.waitFor(() => expect(existsSync(removePidPath)).toBe(true));
      const activePidBeforeRemove = Number(readFileSync(removePidPath, "utf8"));
      expect((await removeStore.remove()).status).toBe("removed");
      expect(await r1).toEqual({ status: "changed" });
      expect(await r2).toEqual({ status: "changed" });
      await vi.waitFor(() => expect(isPidAlive(activePidBeforeRemove)).toBe(false));
      // Exactly one warm helper spawned for the reads (not a second one after remove).
      const allPidsAfterRemove = readFileSync(removeSpawnLog, "utf8").trim().split("\n");
      expect(allPidsAfterRemove.length).toBeLessThanOrEqual(spawnsBeforeReads + 1);
      for (const pidText of allPidsAfterRemove) {
        expect(isPidAlive(Number(pidText))).toBe(false);
      }
      removeStore.close();

      // 5. Reads and listItems started in the mid-save window (between update() change and atomic rename)
      // with a slow tokenStore.resolve must never spawn a warm helper after remove() or configure() replace.
      for (const scenario of ["remove", "replace"] as const) {
        const raceDir = mkdtempSync(join(tmpdir(), `octant-managed-midsave-${scenario}-`));
        const raceSpawnLog = join(raceDir, "spawns.log");
        const raceScript = join(raceDir, "fake-helper-midsave.mjs");
        writeFileSync(
          raceScript,
          [
            'import { appendFileSync } from "node:fs";',
            'import { createInterface } from "node:readline";',
            `appendFileSync(${JSON.stringify(raceSpawnLog)}, String(process.pid) + "\\n");`,
            "const rl = createInterface({ input: process.stdin, crlfDelay: Infinity });",
            'rl.on("line", (line) => {',
            "  const req = JSON.parse(line);",
            '  if (req.op === "init") {',
            '    process.stdout.write(JSON.stringify({ id: req.id, ok: true, op: "init" }) + "\\n");',
            "    return;",
            "  }",
            '  if (req.op === "inspect-vaults") {',
            `    const v = ${JSON.stringify(vaultId)};`,
            `    const ro = ${JSON.stringify(ONEPASSWORD_PERMISSION.READ_ITEMS | ONEPASSWORD_PERMISSION.REVEAL_ITEM_PASSWORD)};`,
            '    process.stdout.write(JSON.stringify({ id: req.id, ok: true, op: "inspect-vaults", inspection: { vaults: [{ id: v, title: "Octant", vaultType: "userCreated", activeItemCount: 1 }], detail: { id: v, title: "Octant", vaultType: "userCreated", activeItemCount: 1, access: [{ accessorType: "user", permissions: ro }] } } }) + "\\n");',
            "    return;",
            "  }",
            '  if (req.op === "list-items") {',
            `    process.stdout.write(JSON.stringify({ id: req.id, ok: true, op: "list-items", items: [{ id: ${JSON.stringify(itemId)}, title: "Secret Item" }], truncated: false }) + "\\n");`,
            "    return;",
            "  }",
            '  if (req.op === "read-field") {',
            '    process.stdout.write(JSON.stringify({ id: req.id, ok: true, op: "read-field", value: "stale-secret" }) + "\\n");',
            "  }",
            "});",
          ].join("\n"),
          "utf8",
        );

        const raceTokens = new Map<string, string>();
        let holdResolve = false;
        let firstAccountId = "";
        let sawFirstAccountResolve = false;
        const resolveGates: Array<() => void> = [];
        const releaseResolveGates = (): void => {
          holdResolve = false;
          while (resolveGates.length > 0) {
            resolveGates.shift()?.();
          }
        };
        const slowTokenStore: CredentialStore = {
          set: async (id, value) => {
            raceTokens.set(id, value);
          },
          has: async (id) => raceTokens.has(id),
          resolve: async (id) => {
            const value = raceTokens.get(id);
            if (id === firstAccountId) {
              sawFirstAccountResolve = true;
              if (holdResolve) {
                await new Promise<void>((resolve) => resolveGates.push(resolve));
              }
            }
            if (value === undefined) throw new CredentialStoreFailure("missing");
            return value;
          },
          delete: async (id) => {
            raceTokens.delete(id);
          },
        };

        let triggerInSave = false;
        let midRead: Promise<{ readonly status: string }> | undefined;
        let midList: Promise<{ readonly status: string }> | undefined;
        let bindingIdForRace = "";
        let bindingRevForRace = "";
        const raceBackend = createWarmOnePasswordHelperBackend({
          entryPoint: raceScript,
          runtimeExecutable: process.execPath,
          runtimeArgs: [raceScript],
          requestTimeoutMs: 10_000,
          idleTimeoutMs: 60_000,
        });
        const raceStore = makeManagedOnePasswordStore({
          statePath: managedOnePasswordStatePath(raceDir),
          tokenStore: slowTokenStore,
          backend: raceBackend,
          uuid: () => {
            if (triggerInSave) {
              triggerInSave = false;
              // Fired right inside update() when naming the staging file, after
              // change() ran and before atomic rename replaces statePath on disk.
              midRead = raceStore.readForOperation({
                bindingId: bindingIdForRace,
                bindingRevision: bindingRevForRace,
                operationId: "linear-account-check",
              });
              midList = raceStore.listItems();
            }
            return randomUUID();
          },
        });
        try {
          const configuredFirst = await raceStore.configure({
            displayName: "First",
            token: saToken,
            ownerConfirmedReadOnlyScope: true,
          });
          expect(configuredFirst.status).toBe("configured");
          if (configuredFirst.status !== "configured") throw new Error("expected configured");
          firstAccountId = configuredFirst.account.accountId;
          const savedRace = await raceStore.saveBinding({
            displayName: "Linear",
            itemId,
            fieldId: "credential",
            allowedOperationIds: ["linear-account-check"],
          });
          if (savedRace.status !== "saved") throw new Error("expected saved binding");
          bindingIdForRace = savedRace.binding.bindingId;
          bindingRevForRace = savedRace.binding.revision;
          raceBackend.dispose();

          const spawnsBeforeRace = readFileSync(raceSpawnLog, "utf8").trim().split("\n").length;
          sawFirstAccountResolve = false;
          holdResolve = true;
          let extraStoreToClose: ReturnType<typeof makeManagedOnePasswordStore> | undefined;
          try {
            if (scenario === "remove") {
              triggerInSave = true;
              expect((await raceStore.remove()).status).toBe("removed");
            } else {
              const origInspect = raceBackend.inspectVaults;
              let triggered = false;
              let triggerCount = 0;
              const raceStoreReplace = makeManagedOnePasswordStore({
                statePath: managedOnePasswordStatePath(raceDir),
                tokenStore: slowTokenStore,
                backend: {
                  ...raceBackend,
                  inspectVaults: async (s, sig) => {
                    const res = await origInspect(s, sig);
                    triggered = true;
                    return res;
                  },
                },
                uuid: () => {
                  const generated = randomUUID();
                  if (triggered) {
                    // Wait for accountId + revision (2 calls), then fire on staging file (3rd call).
                    triggerCount += 1;
                    if (triggerCount === 3) {
                      triggered = false;
                      midRead = raceStoreReplace.readForOperation({
                        bindingId: bindingIdForRace,
                        bindingRevision: bindingRevForRace,
                        operationId: "linear-account-check",
                      });
                      midList = raceStoreReplace.listItems();
                    }
                  }
                  return generated;
                },
              });
              extraStoreToClose = raceStoreReplace;
              expect(
                (
                  await raceStoreReplace.configure({
                    displayName: "Second",
                    token: saToken,
                    ownerConfirmedReadOnlyScope: true,
                  })
                ).status,
              ).toBe("configured");
            }

            // Release slow tokenStore.resolve calls after remove()/configure() finished
            // (and BEFORE close(), so the test exercises post-rename generation invalidation).
            releaseResolveGates();
            expect(midRead).toBeDefined();
            expect(midList).toBeDefined();
            const readResult = await midRead;
            const listResult = await midList;
            if (scenario === "remove") {
              expect(["changed", "not-linked"]).toContain(readResult?.status);
              expect(["changed", "not-configured"]).toContain(listResult?.status);
            } else {
              expect(["changed", "missing", "not-linked"]).toContain(readResult?.status);
              expect(
                sawFirstAccountResolve
                  ? ["changed", "not-configured"]
                  : ["changed", "listed", "not-configured"],
              ).toContain(listResult?.status);
            }

            const allPidsAfterRace = readFileSync(raceSpawnLog, "utf8").trim().split("\n");
            // For remove: 0 new spawns; for replace: only the 1 probe helper (plus at most
            // 1 new-account helper if midList loaded after rename on a slow CI runner).
            const expectedMaxSpawns =
              scenario === "remove"
                ? spawnsBeforeRace
                : spawnsBeforeRace + (listResult?.status === "listed" ? 2 : 1);
            expect(allPidsAfterRace.length).toBeLessThanOrEqual(expectedMaxSpawns);
            extraStoreToClose?.close();
            extraStoreToClose = undefined;
            for (const pidText of allPidsAfterRace) {
              await vi.waitFor(() => expect(isPidAlive(Number(pidText))).toBe(false));
            }
          } finally {
            releaseResolveGates();
            extraStoreToClose?.close();
          }
        } finally {
          raceStore.close();
        }
      }
    } finally {
      await broker.close();
    }
  });

  it("transfers 1,000 220-character item titles across the helper IPC boundary and normalizes padded titles", async () => {
    const dir = mkdtempSync(join(tmpdir(), "octant-1p-large-list-"));
    const vaultId = "v".repeat(26);
    const scriptPath = join(dir, "fake-large-list-helper.mjs");
    writeFileSync(
      scriptPath,
      [
        'import { createInterface } from "node:readline";',
        "const rl = createInterface({ input: process.stdin, crlfDelay: Infinity });",
        'rl.on("line", (line) => {',
        "  if (!line.trim()) return;",
        "  const req = JSON.parse(line);",
        '  if (req.op === "init" || req.op === "close") {',
        '    process.stdout.write(JSON.stringify({ id: req.id, ok: true, op: req.op }) + "\\n");',
        '    if (req.op === "close") process.exit(0);',
        "    return;",
        "  }",
        '  if (req.op === "inspect-vaults") {',
        `    const v = ${JSON.stringify(vaultId)};`,
        `    const ro = ${JSON.stringify(ONEPASSWORD_PERMISSION.READ_ITEMS | ONEPASSWORD_PERMISSION.REVEAL_ITEM_PASSWORD)};`,
        '    process.stdout.write(JSON.stringify({ id: req.id, ok: true, op: "inspect-vaults", inspection: { vaults: [{ id: v, title: "Octant", vaultType: "userCreated", activeItemCount: 1000 }], detail: { id: v, title: "Octant", vaultType: "userCreated", activeItemCount: 1000, access: [{ accessorType: "user", permissions: ro }] } } }) + "\\n");',
        "    return;",
        "  }",
        '  if (req.op === "list-items") {',
        '    const longTitle = "T".repeat(220);',
        '    const items = Array.from({ length: 1000 }, (_, i) => ({ id: String(i).padStart(6, "0") + "a".repeat(20), title: i === 0 ? "  Padded  " : i === 1 ? "   " : longTitle }));',
        '    process.stdout.write(JSON.stringify({ id: req.id, ok: true, op: "list-items", items, truncated: false }) + "\\n");',
        "  }",
        "});",
      ].join("\n"),
    );

    const tokens = new Map<string, string>();
    const tokenStore: CredentialStore = {
      has: async (id) => tokens.has(id),
      set: async (id, secret) => {
        tokens.set(id, secret);
      },
      resolve: async (id) => {
        const secret = tokens.get(id);
        if (secret === undefined) throw new CredentialStoreFailure("missing");
        return secret;
      },
      delete: async (id) => {
        tokens.delete(id);
      },
    };
    const backend = createWarmOnePasswordHelperBackend({
      entryPoint: scriptPath,
      runtimeExecutable: process.execPath,
      runtimeArgs: [scriptPath],
      requestTimeoutMs: 5_000,
      idleTimeoutMs: 60_000,
    });
    const store = makeManagedOnePasswordStore({
      statePath: managedOnePasswordStatePath(dir),
      tokenStore,
      backend,
    });
    const saToken = `ops_${Buffer.from(
      JSON.stringify({
        signInAddress: "my.1password.com",
        email: "svc@example.com",
        deviceUuid: "device-large-list",
      }),
      "utf8",
    ).toString("base64url")}`;
    try {
      const configured = await store.configure({
        displayName: "Large Vault",
        token: saToken,
        ownerConfirmedReadOnlyScope: true,
      });
      expect(configured.status).toBe("configured");
      const listed = await store.listItems();
      expect(listed.status).toBe("listed");
      if (listed.status !== "listed") throw new Error("Expected listed items");
      expect(listed.items).toHaveLength(1_000);
      expect(listed.items[0]?.title).toBe("Padded");
      expect(listed.items[1]?.title).toBe("000001" + "a".repeat(20));
      expect(listed.items[999]?.title).toBe("T".repeat(220));
    } finally {
      store.close();
    }
  });

  it("drains pending token deletions with cleanupOnly without removing a newly configured connection or bindings", async () => {
    const dir = mkdtempSync(join(tmpdir(), "octant-1p-cleanup-only-"));
    const vaultId = "v".repeat(26);
    const itemId = "i".repeat(26);
    const scriptPath = join(dir, "fake-cleanup-helper.mjs");
    writeFileSync(
      scriptPath,
      [
        'import { createInterface } from "node:readline";',
        "const rl = createInterface({ input: process.stdin, crlfDelay: Infinity });",
        'rl.on("line", (line) => {',
        "  if (!line.trim()) return;",
        "  const req = JSON.parse(line);",
        '  if (req.op === "init" || req.op === "close") {',
        '    process.stdout.write(JSON.stringify({ id: req.id, ok: true, op: req.op }) + "\\n");',
        '    if (req.op === "close") process.exit(0);',
        "    return;",
        "  }",
        '  if (req.op === "inspect-vaults") {',
        `    const v = ${JSON.stringify(vaultId)};`,
        `    const ro = ${JSON.stringify(ONEPASSWORD_PERMISSION.READ_ITEMS | ONEPASSWORD_PERMISSION.REVEAL_ITEM_PASSWORD)};`,
        '    process.stdout.write(JSON.stringify({ id: req.id, ok: true, op: "inspect-vaults", inspection: { vaults: [{ id: v, title: "Octant", vaultType: "userCreated", activeItemCount: 1 }], detail: { id: v, title: "Octant", vaultType: "userCreated", activeItemCount: 1, access: [{ accessorType: "user", permissions: ro }] } } }) + "\\n");',
        "    return;",
        "  }",
        '  if (req.op === "read-field") {',
        '    process.stdout.write(JSON.stringify({ id: req.id, ok: true, op: "read-field", value: "tok_val" }) + "\\n");',
        "  }",
        "});",
      ].join("\n"),
    );

    let lockedDeletes = true;
    const tokens = new Map<string, string>();
    const tokenStore: CredentialStore = {
      has: async (id) => tokens.has(id),
      set: async (id, secret) => {
        tokens.set(id, secret);
      },
      resolve: async (id) => {
        const secret = tokens.get(id);
        if (secret === undefined) throw new CredentialStoreFailure("missing");
        return secret;
      },
      delete: async (id) => {
        if (lockedDeletes) throw new CredentialStoreFailure("unavailable");
        tokens.delete(id);
      },
    };
    const backend = createWarmOnePasswordHelperBackend({
      entryPoint: scriptPath,
      runtimeExecutable: process.execPath,
      runtimeArgs: [scriptPath],
      requestTimeoutMs: 5_000,
      idleTimeoutMs: 60_000,
    });
    const store = makeManagedOnePasswordStore({
      statePath: managedOnePasswordStatePath(dir),
      tokenStore,
      backend,
    });
    const saToken = `ops_${Buffer.from(
      JSON.stringify({
        signInAddress: "my.1password.com",
        email: "svc@example.com",
        deviceUuid: "device-cleanup-only",
      }),
      "utf8",
    ).toString("base64url")}`;

    try {
      const first = await store.configure({
        displayName: "Old Vault",
        token: saToken,
        ownerConfirmedReadOnlyScope: true,
      });
      expect(first.status).toBe("configured");
      if (first.status !== "configured") throw new Error("expected configured");
      const oldAccountId = first.account.accountId;

      // Remove while OS credential store is locked leaves oldAccountId pending deletion.
      const removed = await store.remove();
      expect(removed).toMatchObject({ status: "host-unlock-required", pendingDeletion: true });
      expect((await store.status()).pendingDeletion).toBe(true);

      // Another window connects a new account and saves a binding before cleanup runs.
      const second = await store.configure({
        displayName: "New Vault",
        token: saToken,
        ownerConfirmedReadOnlyScope: true,
      });
      expect(second.status).toBe("configured");
      if (second.status !== "configured") throw new Error("expected configured");
      const newAccountId = second.account.accountId;
      const saved = await store.saveBinding({
        displayName: "Work Linear",
        itemId,
        fieldId: "credential",
        allowedOperationIds: ["linear-account-check"],
      });
      expect(saved.status).toBe("saved");

      // Unlock credential store and run atomic cleanupOnly: old token deleted, new account & binding preserved.
      lockedDeletes = false;
      const cleaned = await store.remove({ cleanupOnly: true });
      expect(cleaned).toEqual({ status: "removed" });
      expect(tokens.has(oldAccountId)).toBe(false);
      expect(tokens.has(newAccountId)).toBe(true);

      const finalStatus = await store.status();
      expect(finalStatus.configured).toBe(true);
      expect(finalStatus.account?.accountId).toBe(newAccountId);
      expect(finalStatus.bindings).toHaveLength(1);
      expect(finalStatus.pendingDeletion).toBeUndefined();
    } finally {
      store.close();
    }
  });
});
