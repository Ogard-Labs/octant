import { Effect } from "effect";
import { describe, expect, it, vi } from "vitest";
import { decodeProviderInstanceId } from "@octant/contracts";
import {
  checkAccountSignIn,
  startAccountSignIn,
  withAccountSignIn,
  type AccountSignInProcess,
  type AccountSignInSpawn,
} from "./accountSignIn";

const instanceId = decodeProviderInstanceId("8a4f3c1e-2b7d-4e5f-9a6b-1c2d3e4f5a6b");

function fakeCli() {
  let output: (chunk: string) => void = () => undefined;
  let exit: (code: number | null) => void = () => undefined;
  const written: string[] = [];
  const stop = vi.fn();
  const process: AccountSignInProcess = {
    onOutput: (listener) => {
      output = listener;
    },
    onExit: (listener) => {
      exit = listener;
    },
    writeLine: (line) => {
      written.push(line);
    },
    stop,
  };
  const calls: Array<{ binaryPath: string; args: ReadonlyArray<string>; env: NodeJS.ProcessEnv }> =
    [];
  const spawn: AccountSignInSpawn = (binaryPath, args, env, cwd) => {
    calls.push({ binaryPath, args, env, ...(cwd === undefined ? {} : { cwd }) });
    return process;
  };
  return {
    spawn,
    calls,
    written,
    stop,
    print: (chunk: string) => output(chunk),
    exit: (code: number | null) => exit(code),
  };
}

const command = {
  instanceId,
  binaryPath: "/opt/claude/bin/claude",
  args: ["auth", "login"],
  signOutArgs: ["auth", "logout"],
  environment: { CLAUDE_CONFIG_DIR: "/Users/example/.claude-accounts/a" },
  codeEntry: true,
} as const;

describe("account sign-in through the account's own CLI", () => {
  it("runs the unmodified sign-in command under the account directory and offers the page it prints", async () => {
    const cli = fakeCli();
    const started = startAccountSignIn(command, cli.spawn);
    cli.print(
      "Opening browser to sign in…\nIf the browser didn't open, visit: https://claude.com/cai/oauth/authorize?code=true\n",
    );
    await expect(started).resolves.toMatchObject({
      status: "started",
      signInUrl: "https://claude.com/cai/oauth/authorize?code=true",
    });
    expect(cli.calls).toEqual([
      {
        binaryPath: "/opt/claude/bin/claude",
        args: ["auth", "login"],
        env: { CLAUDE_CONFIG_DIR: "/Users/example/.claude-accounts/a" },
      },
    ]);
  });

  it("offers the whole sign-in page when the CLI writes its address in pieces", async () => {
    const cli = fakeCli();
    const started = startAccountSignIn(command, cli.spawn);
    cli.print("visit: https://claude.com/cai/oauth/auth");
    cli.print("orize?code=true&state=abc\nPaste code here if prompted > ");
    await expect(started).resolves.toMatchObject({
      status: "started",
      signInUrl: "https://claude.com/cai/oauth/authorize?code=true&state=abc",
    });
  });

  it("stays pending until the CLI finishes, then reports the account signed in", async () => {
    const cli = fakeCli();
    const started = startAccountSignIn(command, cli.spawn);
    cli.print("visit: https://claude.com/cai/oauth/authorize\n");
    const attempt = await started;
    if (attempt.status !== "started") throw new Error("expected a started sign-in");
    expect(checkAccountSignIn({ instanceId, attemptId: attempt.attemptId })).toEqual({
      status: "pending",
    });
    cli.exit(0);
    expect(checkAccountSignIn({ instanceId, attemptId: attempt.attemptId })).toEqual({
      status: "completed",
    });
    expect(checkAccountSignIn({ instanceId, attemptId: attempt.attemptId })).toMatchObject({
      status: "failed",
    });
  });

  it("hands a pasted code to the CLI's input as one line", async () => {
    const cli = fakeCli();
    const started = startAccountSignIn(command, cli.spawn);
    cli.print("visit: https://claude.com/cai/oauth/authorize\nPaste code here if prompted > ");
    const attempt = await started;
    if (attempt.status !== "started") throw new Error("expected a started sign-in");
    checkAccountSignIn({ instanceId, attemptId: attempt.attemptId, code: "abc#def" });
    expect(
      checkAccountSignIn({ instanceId, attemptId: attempt.attemptId, code: "repeated" }),
    ).toMatchObject({ status: "failed" });
    expect(cli.written).toEqual(["abc#def"]);
  });

  it("does not relay CLI output on a failed sign-in", async () => {
    const cli = fakeCli();
    const started = startAccountSignIn(command, cli.spawn);
    cli.print("visit: https://claude.com/cai/oauth/authorize\n");
    const attempt = await started;
    if (attempt.status !== "started") throw new Error("expected a started sign-in");
    cli.print("\u001b[31mOAuth error: echoed-private-value\u001b[0m\n");
    cli.exit(1);
    expect(checkAccountSignIn({ instanceId, attemptId: attempt.attemptId })).toEqual({
      status: "failed",
      message: "Sign-in did not finish. Start it again.",
    });
  });

  it("refuses a sign-in check for another account", async () => {
    const cli = fakeCli();
    const started = startAccountSignIn(command, cli.spawn);
    cli.print("visit: https://claude.com/cai/oauth/authorize\n");
    const attempt = await started;
    if (attempt.status !== "started") throw new Error("expected a started sign-in");
    const other = decodeProviderInstanceId("1b2c3d4e-5f60-4a7b-8c9d-0e1f2a3b4c5d");
    expect(checkAccountSignIn({ instanceId: other, attemptId: attempt.attemptId })).toMatchObject({
      status: "failed",
    });
  });

  it("stops the earlier sign-in when the same account starts another", async () => {
    const first = fakeCli();
    const firstStarted = startAccountSignIn(command, first.spawn);
    first.print("visit: https://claude.com/cai/oauth/authorize\n");
    await firstStarted;
    const second = fakeCli();
    void startAccountSignIn(command, second.spawn);
    expect(first.stop).toHaveBeenCalledTimes(1);
  });

  it("allows only one pending login across personal Antigravity rows", async () => {
    const personal = {
      ...command,
      sharedLogin: "antigravity",
      binaryPath: "/bin/agy",
      args: ["login", "--no-browser"],
      signOutArgs: ["logout"],
      environment: {},
    } as const;
    const first = fakeCli();
    const firstStarted = startAccountSignIn(personal, first.spawn);
    first.print("https://accounts.google.com/o/oauth2/auth\n");
    await firstStarted;
    const second = fakeCli();
    const other = decodeProviderInstanceId("1b2c3d4e-5f60-4a7b-8c9d-0e1f2a3b4c5d");
    const started = startAccountSignIn({ ...personal, instanceId: other }, second.spawn);
    expect(first.stop).toHaveBeenCalledOnce();
    second.print("https://accounts.google.com/o/oauth2/auth\n");
    const result = await started;
    if (result.status !== "started") throw new Error("Expected Google sign-in");
    const attemptId = result.attemptId;
    expect(checkAccountSignIn({ instanceId, attemptId, code: "wrong-row" })).toMatchObject({
      status: "failed",
    });
    expect(
      checkAccountSignIn({
        instanceId: other,
        attemptId,
        sharedLogin: "antigravity",
        code: "selected-row",
      }),
    ).toEqual({
      status: "pending",
    });
    expect(second.written).toEqual(["selected-row"]);
    second.exit(0);
    expect(
      checkAccountSignIn({ instanceId: other, attemptId, sharedLogin: "antigravity" }),
    ).toEqual({ status: "completed" });
  });
});

it("keeps separate Google prompts, cancellation and pasted codes bound to one login", async () => {
  const cli = fakeCli();
  const other = fakeCli();
  const base = {
    kind: "antigravity" as const,
    probe: () => Effect.die("unused"),
    acquire: () => Effect.die("unused"),
  };
  const cwd = "/managed/google-a";
  const launch = {
    command: "/bin/sandbox",
    args: ["agy", "acp", "--login"],
    environment: { HOME: cwd },
    cwd,
  };
  const personal = withAccountSignIn(
    base,
    {
      ...command,
      binaryPath: "/bin/agy",
      args: ["login", "--no-browser"],
      sharedLogin: "antigravity",
    },
    other.spawn,
  );
  const released = vi.fn();
  const separate = withAccountSignIn(
    base,
    {
      instanceId,
      version: 1,
      kind: "antigravity",
      prepare: Effect.acquireRelease(Effect.succeed(launch), () => Effect.sync(released)),
    },
    cli.spawn,
  );
  if (
    !separate.beginAuthentication ||
    !separate.completeAuthentication ||
    !personal.cancelAuthentication ||
    !personal.completeAuthentication
  )
    throw new Error("Missing account controls.");
  const done = vi.fn(async () => undefined);
  const started = Effect.runPromise(
    Effect.scoped(
      separate.beginAuthentication({
        instanceId,
        remote: true,
        onAuthenticated: done,
      }),
    ),
  );
  await vi.waitFor(() => expect(cli.calls).toHaveLength(1));
  cli.print("Read https://example.com/help\nhttps://accounts.google.com/o/oauth2/");
  cli.print("auth?state=test\nEnter code: ");
  const result = await started;
  expect(result).toMatchObject({
    signInUrl: "https://accounts.google.com/o/oauth2/auth?state=test",
    codeEntry: true,
  });
  expect(cli.calls).toEqual([
    { binaryPath: launch.command, args: launch.args, env: launch.environment, cwd },
  ]);
  expect(separate.signOutCli).toBeUndefined();
  expect(released).not.toHaveBeenCalled();
  const input = { instanceId, attemptId: result.attemptId };
  // Reconfiguring this same row for the personal login cannot use an old prompt.
  await expect(
    Effect.runPromise(
      Effect.scoped(personal.completeAuthentication({ ...input, code: "wrong-login" })),
    ),
  ).rejects.toMatchObject({ category: "unauthenticated" });
  await expect(
    Effect.runPromise(Effect.scoped(personal.cancelAuthentication(input))),
  ).rejects.toMatchObject({ category: "unauthenticated" });
  expect(cli.stop).not.toHaveBeenCalled();
  await expect(
    Effect.runPromise(
      Effect.scoped(separate.completeAuthentication({ ...input, code: "returned-code" })),
    ),
  ).resolves.toBe("pending");
  expect(cli.written).toEqual(["returned-code"]);
  cli.exit(0);
  await vi.waitFor(() => expect(done).toHaveBeenCalledOnce());
  await vi.waitFor(() => expect(released).toHaveBeenCalledOnce());
  await expect(
    Effect.runPromise(Effect.scoped(separate.completeAuthentication(input))),
  ).resolves.toBe("reported");
});

it.each(["cancel", "account change", "prepare failure", "spawn failure"])(
  "releases the separate Google network guard on %s without passing a code",
  async (end) => {
    const cli = fakeCli();
    const released = vi.fn();
    const prepare = Effect.acquireRelease(
      Effect.succeed({
        command: "agy",
        args: ["acp", "--login"],
        environment: {},
        cwd: "/account",
      }),
      () => Effect.sync(released),
    ).pipe(
      Effect.tap(() =>
        end === "prepare failure"
          ? Effect.fail({ category: "incompatible" as const, message: "Blocked" })
          : Effect.void,
      ),
    );
    const driver = (version: number) =>
      withAccountSignIn(
        {
          kind: "antigravity",
          probe: () => Effect.die("unused"),
          acquire: () => Effect.die("unused"),
        },
        { instanceId, kind: "antigravity", version, prepare },
        end === "spawn failure"
          ? () => {
              throw new Error("Unavailable");
            }
          : cli.spawn,
      );
    const first = driver(1);
    const changed = driver(2);
    if (
      !first.beginAuthentication ||
      !first.cancelAuthentication ||
      !changed.completeAuthentication
    )
      throw new Error("Missing Google account controls.");
    const started = Effect.runPromise(
      Effect.scoped(first.beginAuthentication({ instanceId, remote: true })),
    );
    if (end === "prepare failure" || end === "spawn failure") {
      await expect(started).rejects.toMatchObject({
        category: end === "prepare failure" ? "incompatible" : "unauthenticated",
      });
      expect(cli.calls).toHaveLength(0);
    } else {
      await vi.waitFor(() => expect(cli.calls).toHaveLength(1));
      cli.print("https://accounts.google.com/o/oauth2/auth?state=test\n");
      const { attemptId } = await started;
      expect(released).not.toHaveBeenCalled();
      if (end === "cancel") {
        await Effect.runPromise(
          Effect.scoped(first.cancelAuthentication({ instanceId, attemptId })),
        );
      } else {
        await expect(
          Effect.runPromise(
            Effect.scoped(
              changed.completeAuthentication({
                instanceId,
                attemptId,
                code: "stale-code",
              }),
            ),
          ),
        ).rejects.toMatchObject({ category: "unauthenticated" });
      }
      expect(cli.stop).toHaveBeenCalledOnce();
      cli.exit(null);
    }
    await vi.waitFor(() => expect(released).toHaveBeenCalledOnce());
    expect(cli.written).toEqual([]);
  },
);

describe("separate ACP sign-in through the selected computer", () => {
  function separateCli(kind: "grok" | "devin" | "kimi-code" | "kilo") {
    const cli = fakeCli();
    const driver = withAccountSignIn(
      { kind, probe: () => Effect.die("unused"), acquire: () => Effect.die("unused") },
      {
        instanceId,
        version: 2,
        kind,
        prepare: Effect.succeed({
          command: "/sandbox",
          args: [kind, "login"],
          environment: { HOME: "/separate" },
          cwd: "/separate",
        }),
      },
      cli.spawn,
    );
    if (
      !driver.beginAuthentication ||
      !driver.completeAuthentication ||
      !driver.cancelAuthentication
    )
      throw new Error("Missing sign-in controls");
    expect(driver.signOutCli).toBeUndefined();
    const onAuthenticated = vi.fn(async () => undefined);
    const started = Effect.runPromise(
      Effect.scoped(
        driver.beginAuthentication({
          instanceId,
          remote: true,
          ...(kind === "kilo" ? { onAuthenticated } : {}),
        }),
      ),
    );
    return {
      ...cli,
      onAuthenticated,
      started,
      complete: driver.completeAuthentication,
      cancel: driver.cancelAuthentication,
    };
  }

  it.each([
    [
      "grok",
      "https://accounts.x.ai/oauth2/device",
      "To sign in, open this URL in your browser:\n\n  https://accounts.x.ai/oauth2/device\n\nThen enter this code:\n\n  ABCD-EFGH",
    ],
    [
      "grok",
      "https://accounts.x.ai/oauth2/device?user_code=ABCD-EFGH",
      "  https://accounts.x.ai/oauth2/device?user_code=ABCD-EFGH",
    ],
    [
      "kimi-code",
      "https://www.kimi.com/code/authorize_device?user_code=ABCD-EFGH",
      "Verification URL: https://www.kimi.com/code/authorize_device?user_code=ABCD-EFGH",
    ],
    [
      "kimi-code",
      "https://www.kimi.ai/code/authorize_device",
      "Opening browser for Kimi device login: https://www.kimi.ai/code/authorize_device\nIf the browser did not open, paste the URL above and enter code: ABCD-EFGH",
    ],
    [
      "kilo",
      "https://uts.kiloapps.io/device",
      "Open https://uts.kiloapps.io/device\nEnter code: ABCD-EFGH",
    ],
  ] as const)("relays only a complete %s device prompt for %s", async (kind, signInUrl, output) => {
    const cli = separateCli(kind);
    await vi.waitFor(() => expect(cli.calls).toHaveLength(1));
    cli.print("Read https://example.com/help\n");
    cli.print(output.slice(0, -2));
    cli.print(output.slice(-2) + "\r\n");
    const result = await cli.started;
    expect(result).toMatchObject({ signInUrl, userCode: "ABCD-EFGH" });
    expect(result).not.toHaveProperty("codeEntry");
    const input = { instanceId, attemptId: result.attemptId };
    await expect(
      Effect.runPromise(Effect.scoped(cli.complete({ ...input, code: "wrong-direction" }))),
    ).rejects.toMatchObject({ category: "unauthenticated" });
    expect(cli.written).toEqual([]);
    cli.exit(0);
    if (kind === "kilo") await vi.waitFor(() => expect(cli.onAuthenticated).toHaveBeenCalledOnce());
    await expect(Effect.runPromise(Effect.scoped(cli.complete(input)))).resolves.toBe(
      kind === "kilo" ? "reported" : "completed",
    );
  });

  it("relays the second organization approval at Kilo's original page when the first login is already saved", async () => {
    const cli = separateCli("kilo");
    await vi.waitFor(() => expect(cli.calls).toHaveLength(1));
    cli.print("Open https://uts.kiloapps.io/device\nEnter code: BCDF-GHJK\n");
    const { attemptId, userCode } = await cli.started;
    expect(userCode).toBe("BCDF-GHJK");
    const input = { instanceId, attemptId };
    cli.print(
      "Authorizing Kilo organization\nOpen https://uts.kiloapps.io/device\nEnter code: LMNP-",
    );
    await expect(Effect.runPromise(Effect.scoped(cli.complete(input)))).resolves.toBe("pending");
    cli.print("QRST\n");
    await expect(Effect.runPromise(Effect.scoped(cli.complete(input)))).resolves.toEqual({
      nextUserCode: "LMNP-QRST",
    });
    expect(cli.onAuthenticated).toHaveBeenCalledOnce();
    await Effect.runPromise(Effect.scoped(cli.cancel(input)));
    expect(cli.stop).toHaveBeenCalledOnce();
    expect(cli.calls).toHaveLength(1);
  });

  it("sends a single returned code only to the waiting Devin authorization flow", async () => {
    const cli = separateCli("devin");
    await vi.waitFor(() => expect(cli.calls).toHaveLength(1));
    const url =
      "https://windsurf.com/devin/account/login?response_type=code&code_challenge_method=S256&code_challenge=test&state=test";
    cli.print(
      "Visit \u001b]8;;" +
        url +
        "\u0007" +
        url +
        "\u001b]8;;\u0007 to sign in, then copy the code and paste it below.\r\n",
    );
    const result = await cli.started;
    expect(result).toMatchObject({ signInUrl: url, codeEntry: true });
    expect(result).not.toHaveProperty("userCode");
    const input = { instanceId, attemptId: result.attemptId, code: "returned-code" };
    await expect(Effect.runPromise(Effect.scoped(cli.complete(input)))).resolves.toBe("pending");
    await expect(Effect.runPromise(Effect.scoped(cli.complete(input)))).rejects.toMatchObject({
      category: "unauthenticated",
    });
    expect(cli.written).toEqual(["returned-code"]);
    await Effect.runPromise(Effect.scoped(cli.cancel(input)));
    expect(cli.stop).toHaveBeenCalledOnce();
  });

  it.each([
    ["grok", "https://accounts.x.ai/oauth2/device.evil\nABCD-EFGH"],
    [
      "grok",
      "https://accounts.x.ai/oauth2/device?user_code=ABCD-EFGH&redirect_uri=other\nABCD-EFGH",
    ],
    ["kimi-code", "https://accounts.x.ai/oauth2/device?user_code=ABCD-EFGH"],
    ["kilo", "Open https://uts.kiloapps.io/device\nEnter code: ABCD-EFGH9"],
    [
      "devin",
      "Visit https://windsurf.com/devin/account/login?response_type=token to sign in, then copy the code and paste it below.",
    ],
  ] as const)("rejects %s output without a matching provider prompt", async (kind, output) => {
    const cli = separateCli(kind);
    await vi.waitFor(() => expect(cli.calls).toHaveLength(1));
    cli.print(output + "\nprivate diagnostic\n");
    cli.exit(1);
    await expect(cli.started).rejects.toMatchObject({
      category: "unauthenticated",
      message: expect.not.stringMatching(/diagnostic|https:|ABCD/),
    });
    expect(cli.written).toEqual([]);
  });
});

function codexCli() {
  const cli = fakeCli();
  const driver = withAccountSignIn(
    {
      kind: "codex",
      probe: () => Effect.die("unused"),
      acquire: () => Effect.die("unused"),
    },
    {
      ...command,
      binaryPath: "/bin/codex",
      environment: { CODEX_HOME: "/accounts/example" },
      args: ["login"],
      signOutArgs: ["logout"],
      codeEntry: false,
    },
    cli.spawn,
  );
  if (!driver.beginAuthentication || !driver.cancelAuthentication || !driver.signOutCli) {
    throw new Error("Expected CLI account controls");
  }
  return {
    ...cli,
    begin: driver.beginAuthentication,
    cancel: driver.cancelAuthentication,
    signOut: driver.signOutCli,
  };
}

it("keeps browser login for local Codex and relays only a complete one-time code remotely", async () => {
  const cli = codexCli();
  const local = Effect.runPromise(Effect.scoped(cli.begin({ instanceId })));
  cli.print("https://auth.openai.com/oauth/authorize?state=example\n");
  expect(await local).not.toHaveProperty("userCode");
  const started = Effect.runPromise(Effect.scoped(cli.begin({ instanceId, remote: true })));
  cli.print("   \u001b[94mhttps://auth.openai.com/codex/device\u001b[0m\n\n");
  cli.print("2. Enter this one-time code\n   \u001b[1mA1BC-2DEF");
  cli.print("G\u001b[0m\n");
  const attempt = await started;
  expect(attempt).toMatchObject({
    signInUrl: "https://auth.openai.com/codex/device",
    userCode: "A1BC-2DEFG",
  });
  expect(cli.calls.map((call) => call.args)).toEqual([["login"], ["login", "--device-auth"]]);
  expect(cli.calls[1]?.env).toEqual({ CODEX_HOME: "/accounts/example" });
  expect(
    checkAccountSignIn({ instanceId, attemptId: attempt.attemptId, code: "wrong-direction" }),
  ).toMatchObject({ status: "failed" });
  expect(cli.written).toEqual([]);
  await Effect.runPromise(Effect.scoped(cli.cancel({ instanceId, attemptId: attempt.attemptId })));
  expect(cli.stop).toHaveBeenCalledTimes(2);
  expect(checkAccountSignIn({ instanceId, attemptId: attempt.attemptId })).toMatchObject({
    status: "failed",
  });
});

it("never falls back to a localhost callback or another device page on a remote Codex host", async () => {
  const cli = codexCli();
  const started = Effect.runPromise(Effect.scoped(cli.begin({ instanceId, remote: true })));
  cli.print(
    "https://auth.openai.com/oauth/authorize?state=private\nhttps://other.example/codex/device\nABCD-12345\n",
  );
  cli.exit(1);
  await expect(started).rejects.toMatchObject({
    category: "unauthenticated",
    message: expect.stringMatching(/^Codex could not start device sign-in\./),
  });
});

it("runs CLI sign-out under the selected home and does not return the CLI output", async () => {
  const cli = codexCli();
  const started = Effect.runPromise(Effect.scoped(cli.signOut({ instanceId })));
  expect(cli.calls).toEqual([
    { binaryPath: "/bin/codex", args: ["logout"], env: { CODEX_HOME: "/accounts/example" } },
  ]);
  cli.print("private output\n");
  cli.exit(0);
  await expect(started).resolves.toBeUndefined();
});

it("relays Grok Build 2.0 direct browser sign-in URLs and rejects tampered links", async () => {
  const grok2Url =
    "https://cursor.com/api/auth/login?redirect_uri=%2FloginDeepControl%3Fchallenge%3Dabc123%26uuid%3D11111111-2222-3333-4444-555555555555%26mode%3Dlogin%26redirectTarget%3Dcli%26surface%3Dgrok-build&force_authkit=1";
  const cli = fakeCli();
  const driver = withAccountSignIn(
    { kind: "grok", probe: () => Effect.die("unused"), acquire: () => Effect.die("unused") },
    {
      ...command,
      binaryPath: "/bin/grok",
      args: ["login", "--device-auth"],
      signOutArgs: ["logout"],
      sharedLogin: "grok",
      codeEntry: false,
    },
    cli.spawn,
  );
  if (!driver.beginAuthentication || !driver.completeAuthentication || !driver.signOutCli) {
    throw new Error("Expected Grok sign-in controls");
  }
  const started = Effect.runPromise(Effect.scoped(driver.beginAuthentication({ instanceId })));
  cli.print(`Open this URL in a browser to sign in:\n\n  ${grok2Url}\n\nWaiting...\n`);
  const attempt = await started;
  expect(attempt).toMatchObject({ signInUrl: grok2Url });
  expect(attempt).not.toHaveProperty("userCode");
  expect(attempt).not.toHaveProperty("codeEntry");
  cli.exit(0);
  await expect(
    Effect.runPromise(
      Effect.scoped(driver.completeAuthentication({ instanceId, attemptId: attempt.attemptId })),
    ),
  ).resolves.toBe("completed");

  const tampered = fakeCli();
  const badDriver = withAccountSignIn(
    { kind: "grok", probe: () => Effect.die("unused"), acquire: () => Effect.die("unused") },
    {
      ...command,
      binaryPath: "/bin/grok",
      args: ["login", "--device-auth"],
      signOutArgs: ["logout"],
      sharedLogin: "grok",
      codeEntry: false,
    },
    tampered.spawn,
  );
  if (!badDriver.beginAuthentication) throw new Error("Expected Grok sign-in controls");
  const badStart = Effect.runPromise(Effect.scoped(badDriver.beginAuthentication({ instanceId })));
  tampered.print(
    [
      "https://cursor.com/api/auth/login?redirect_uri=https://evil.example/steal",
      "https://cursor.com/api/auth/login?redirect_uri=%2FloginDeepControl%3Fsurface%3Dother%26redirectTarget%3Dcli%26challenge%3Da%26uuid%3Db",
      "https://user:pass@cursor.com/api/auth/login?redirect_uri=%2FloginDeepControl%3Fsurface%3Dgrok-build%26redirectTarget%3Dcli%26challenge%3Da%26uuid%3Db",
      "https://cursor.com/api/auth/login?redirect_uri=%2FloginDeepControl%3Fsurface%3Dgrok-build%26redirectTarget%3Dcli%26challenge%3Da%26uuid%3Db#frag",
      "https://cursor.com/api/auth/login?redirect_uri=%2FloginDeepControl%3Fsurface%3Dgrok-build%26redirectTarget%3Dcli%26challenge%3Da%26uuid%3Db&redirect_uri=%2Fother",
      "https://cursor.com/api/auth/login?redirect_uri=%2FloginDeepControl%3Fsurface%3Dgrok-build%26surface%3Dother%26redirectTarget%3Dcli%26challenge%3Da%26uuid%3Db",
      "",
    ].join("\n"),
  );
  tampered.exit(1);
  await expect(badStart).rejects.toMatchObject({ category: "unauthenticated" });
});
