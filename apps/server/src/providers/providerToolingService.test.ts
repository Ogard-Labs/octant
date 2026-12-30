import { execFileSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  decodeProviderInstance,
  decodeProviderToolingAppliedRecord,
  type ProviderInstance,
  type ProviderToolingAppliedRecord,
  type ProviderToolingPlan,
  type ProviderToolingRequest,
} from "@octant/contracts";
import type { ProviderCredentialStore } from "./credentialBrokerClient";
import { runProviderToolingProcess } from "./providerToolingRunner";
import { ProviderToolingService, type ProviderToolingCaller } from "./providerToolingService";

const CLAUDE_ID = "80000000-0000-4000-8000-0000000000a1";
const CODEX_ID = "80000000-0000-4000-8000-0000000000a2";
const SECRET = "plain-secret-value-123";
const LOCAL: ProviderToolingCaller = { kind: "local-window", windowId: "window-1" };
const REMOTE: ProviderToolingCaller = { kind: "remote-device", windowId: "device-1" };

let root: string;
let bin: string;
let claudeHome: string;
let codexHome: string;
let log: string;

/**
 * A stand-in provider program: it records its arguments as JSON (so any
 * character survives), the variables a test asks about, and answers like the
 * real thing for the list commands.
 */
function installFakeCli(name: "claude" | "codex", options: { readonly exitCode?: number } = {}) {
  const script = `#!/bin/sh
LOG="${log}.${name}"
${process.execPath} -e 'require("fs").writeFileSync(process.argv[1], JSON.stringify(process.argv.slice(2)))' "$LOG.json" "$@"
printf '%s' "\${MCP_CLIENT_SECRET-}" > "$LOG.secret"
printf '%s' "\${ANTHROPIC_API_KEY-}\${OPENAI_API_KEY-}" > "$LOG.canary"
printf '%s' "\${CLAUDE_CONFIG_DIR-}|\${CODEX_HOME-}" > "$LOG.dirs"
pwd > "$LOG.cwd"
case "$1 $2" in
  "mcp list")
    echo "Could not create temporary command aliases" >&2
    if [ "${name}" = codex ]; then echo '[{"name":"files","enabled":true,"transport":{"type":"stdio","command":"node","args":["a"]}}]'; else printf 'Checking MCP server health…\\n\\nfiles: node a - ✓ Connected\\n'; fi; exit 0 ;;
  "plugin list")
    if [ "${name}" = codex ]; then
      echo '{"installed":[{"name":"hello","marketplaceName":"market","version":"1.0.0","enabled":true}]}'
    else
      echo '[{"id":"hello@market","version":"1.0.0","scope":"user","enabled":true}]'
    fi; exit 0 ;;
  "plugin marketplace")
    if [ "${name}" = codex ]; then
      echo '{"marketplaces":[{"name":"market","marketplaceSource":{"source":"owner/repo"}}]}'
    else
      echo '[{"name":"market","source":"github","repo":"owner/repo"}]'
    fi; exit 0 ;;
esac
echo "ran: $*"
echo "secret-seen: \${MCP_CLIENT_SECRET-}" >&2
exit ${options.exitCode ?? 0}
`;
  const path = join(bin, name);
  writeFileSync(path, script);
  chmodSync(path, 0o755);
  return path;
}

function recordedArgv(name: string): ReadonlyArray<string> {
  return JSON.parse(readFileSync(`${log}.${name}.json`, "utf8"));
}

function instance(kind: "claude" | "codex"): ProviderInstance {
  return decodeProviderInstance(
    kind === "claude"
      ? {
          id: CLAUDE_ID,
          displayName: "Claude A",
          driverKind: "claude",
          configuration: {
            kind: "claude-agent-sdk",
            binaryPath: join(bin, "claude"),
            authentication: "subscription",
            configDirectory: claudeHome,
          },
          enabled: true,
          environmentPolicy: "inherit-host",
          version: 1,
          createdAt: "2026-07-16T11:00:00.000Z",
          updatedAt: "2026-07-16T11:00:00.000Z",
        }
      : {
          id: CODEX_ID,
          displayName: "Codex A",
          driverKind: "codex",
          configuration: {
            kind: "codex-cli",
            binaryPath: join(bin, "codex"),
            codexHome,
          },
          enabled: true,
          environmentPolicy: "inherit-host",
          version: 1,
          createdAt: "2026-07-16T11:00:00.000Z",
          updatedAt: "2026-07-16T11:00:00.000Z",
        },
  );
}

class Broker implements ProviderCredentialStore {
  readonly held = new Map<string, string>();
  readonly deleted: string[] = [];
  async set(id: string, value: string) {
    this.held.set(id, value);
  }
  async delete(id: string) {
    this.held.delete(id);
    this.deleted.push(id);
  }
  async has(id: string) {
    return this.held.has(id);
  }
  async resolve(id: string) {
    const value = this.held.get(id);
    if (value === undefined) throw new Error("missing");
    return value;
  }
}

function make(
  options: {
    broker?: Broker | null;
    now?: () => number;
    confirmMinutes?: () => number;
    replace?: ProviderInstance;
    /** Holds every command until it resolves, to queue a second one behind the first. */
    gate?: Promise<void>;
  } = {},
) {
  const records: ProviderToolingAppliedRecord[] = [];
  const broker = options.broker === null ? undefined : (options.broker ?? new Broker());
  let current: Record<string, ProviderInstance> = {
    [CLAUDE_ID]: instance("claude"),
    [CODEX_ID]: instance("codex"),
  };
  const service = new ProviderToolingService({
    readInstance: (id) => current[String(id)],
    runner:
      options.gate === undefined
        ? runProviderToolingProcess
        : async (input) => {
            await options.gate;
            return runProviderToolingProcess(input);
          },
    hostEnvironment: () => ({
      PATH: `${bin}:/usr/bin:/bin`,
      HOME: root,
      ANTHROPIC_API_KEY: "host-canary-key",
      OPENAI_API_KEY: "host-canary-key",
    }),
    homeDirectory: root,
    workingDirectory: join(root, "work"),
    ...(broker === undefined ? {} : { secrets: broker }),
    record: (change) => records.push(change),
    ...(options.now === undefined ? {} : { now: options.now }),
    ...(options.confirmMinutes === undefined ? {} : { confirmMinutes: options.confirmMinutes }),
  });
  return {
    service,
    records,
    broker,
    setInstance(next: ProviderInstance) {
      current = { ...current, [String(next.id)]: next };
    },
  };
}

async function planned(
  service: ProviderToolingService,
  id: string,
  request: ProviderToolingRequest,
): Promise<ProviderToolingPlan> {
  const plan = await service.plan(LOCAL, id as never, request);
  if (plan.status !== "planned") throw new Error(`not planned: ${JSON.stringify(plan)}`);
  return plan;
}

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "octant-tooling-"));
  bin = join(root, "bin");
  claudeHome = join(root, "claude-home");
  codexHome = join(root, "codex-home");
  log = join(root, "log");
  for (const dir of [bin, claudeHome, codexHome]) mkdirSync(dir, { recursive: true, mode: 0o700 });
  installFakeCli("claude");
  installFakeCli("codex");
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

describe("provider tooling service", () => {
  it("hands the confirmed sign-in to the account's own browser flow without returning its URL", async () => {
    const { service, records } = make();
    const request = { kind: "mcp-login", name: "calendar" } as const;
    expect(await service.plan(LOCAL, CLAUDE_ID as never, request)).toMatchObject({
      status: "refused",
    });
    expect(
      await service.plan(LOCAL, CODEX_ID as never, { ...request, name: "--bad" }),
    ).toMatchObject({ status: "refused" });
    expect(await service.plan(REMOTE, CODEX_ID as never, request)).toMatchObject({
      status: "refused",
    });
    const p = await planned(service, CODEX_ID, request);
    expect(p.commandLine).toContain("mcp login calendar");
    expect(existsSync(log + ".codex.json")).toBe(false);
    const result = await service.apply(LOCAL, { planId: p.planId, digest: p.digest });
    expect(result).toEqual({ status: "applied", output: "" });
    expect(recordedArgv("codex")).toEqual(["mcp", "login", "calendar"]);
    expect(readFileSync(log + ".codex.dirs", "utf8")).toBe("|" + codexHome);
    expect(records[0]).toMatchObject({
      commandKind: "mcp-login",
      name: "calendar",
      outcome: "succeeded",
    });
    expect(decodeProviderToolingAppliedRecord(records[0])).toEqual(records[0]);
  });
  it("lists what an account has through its own commands, in that account's folder and without host keys", async () => {
    const { service } = make();
    const claude = await service.list(LOCAL, CLAUDE_ID as never);
    expect(claude.status).toBe("listed");
    if (claude.status !== "listed") return;
    expect(claude.sections.map((section) => section.kind)).toEqual([
      "mcp-servers",
      "plugins",
      "marketplaces",
    ]);
    expect(claude.sections[0]?.entries[0]).toMatchObject({ name: "files" });
    expect(claude.accountDirectory).toBe(claudeHome);
    // An account the person never changed runs as itself, the default.
    expect(claude.runsAsItself).toBe(true);
    expect(readFileSync(`${log}.claude.dirs`, "utf8")).toBe(`${claudeHome}|`);
    expect(readFileSync(`${log}.claude.canary`, "utf8")).toBe("");
    expect(readFileSync(`${log}.claude.cwd`, "utf8").trim()).toContain("work");

    const codex = await service.list(LOCAL, CODEX_ID as never);
    expect(codex.status).toBe("listed");
    if (codex.status !== "listed") return;
    expect(codex.sections).toMatchObject([
      { kind: "mcp-servers", status: "listed", entries: [{ name: "files" }] },
      { kind: "plugins", status: "listed", entries: [{ name: "hello" }] },
      { kind: "marketplaces", status: "listed", entries: [{ name: "market" }] },
    ]);
    expect(readFileSync(`${log}.codex.dirs`, "utf8")).toBe(`|${codexHome}`);
    expect(readFileSync(`${log}.codex.canary`, "utf8")).toBe("");
  });

  it("recognizes an unsupported list command reported only on standard error", async () => {
    writeFileSync(join(bin, "codex"), "#!/bin/sh\necho 'unknown command' >&2\nexit 1\n");
    const { service } = make();
    const result = await service.list(LOCAL, CODEX_ID as never);
    expect(result.status).toBe("listed");
    if (result.status !== "listed") return;
    expect(result.sections[0]).toMatchObject({ kind: "mcp-servers", status: "no-command" });
  });

  it("runs a confirmed plan once with every hostile value as one argument and no shell", async () => {
    const { service, records } = make();
    const marker = join(root, "pwned");
    const hostile = [
      "a b",
      "a;b",
      `$(touch ${marker})`,
      `\`touch ${marker}\``,
      "'q' \"q\"",
      "--help",
      "-x",
      "x".repeat(2000),
    ];
    const plan = await planned(service, CLAUDE_ID, {
      kind: "mcp-add-stdio",
      name: "files",
      command: "/opt/my server/run",
      args: hostile,
      env: [{ name: "MODE", value: `a b;$(touch ${marker})` }],
    });
    expect(plan.commandLine).toContain("claude");
    const applied = await service.apply(LOCAL, { planId: plan.planId, digest: plan.digest });
    expect(applied.status).toBe("applied");
    expect(recordedArgv("claude")).toEqual([
      "mcp",
      "add",
      "--scope",
      "user",
      "--env",
      `MODE=a b;$(touch ${marker})`,
      "--",
      "files",
      "/opt/my server/run",
      ...hostile,
    ]);
    expect(existsSync(marker)).toBe(false);
    expect(records).toEqual([
      {
        provider: "claude",
        providerInstanceId: CLAUDE_ID,
        commandKind: "mcp-add-stdio",
        name: "files",
        outcome: "succeeded",
        usedSecret: false,
      },
    ]);
    const again = await service.apply(LOCAL, { planId: plan.planId, digest: plan.digest });
    expect(again).toMatchObject({ status: "refused" });
    expect(records).toHaveLength(1);
  });

  it("holds a secret in the broker, hands it over by environment only, and leaves it out of everything returned or recorded", async () => {
    const { service, records, broker } = make();
    const plan = await planned(service, CLAUDE_ID, {
      kind: "mcp-add-url",
      name: "hosted",
      url: "https://example.com/mcp",
      oauthClientId: "client-1",
      oauthClientSecret: SECRET,
    });
    expect(plan.usesSecret).toBe(true);
    expect(plan.commandLine).toContain("MCP_CLIENT_SECRET=<secret>");
    expect(JSON.stringify(plan)).not.toContain(SECRET);
    expect(broker?.held.get(plan.planId)).toBe(SECRET);

    const applied = await service.apply(LOCAL, { planId: plan.planId, digest: plan.digest });
    expect(applied.status).toBe("applied");
    // The program printed the secret it received; the answer shows a placeholder.
    expect(readFileSync(`${log}.claude.secret`, "utf8")).toBe(SECRET);
    expect(JSON.stringify(applied)).not.toContain(SECRET);
    expect(applied.status === "applied" && applied.output).toContain("secret-seen: <secret>");
    expect(recordedArgv("claude").join(" ")).not.toContain(SECRET);
    expect(JSON.stringify(records)).not.toContain(SECRET);
    expect(records[0]).toMatchObject({ usedSecret: true, name: "hosted" });
    expect(broker?.held.size).toBe(0);
    expect(broker?.deleted).toEqual([plan.planId]);
  });

  it("deletes the held secret when the person cancels, and refuses to cancel another window's plan", async () => {
    const { service, broker } = make();
    const plan = await planned(service, CLAUDE_ID, {
      kind: "mcp-add-url",
      name: "hosted",
      url: "https://example.com/mcp",
      oauthClientId: "client-1",
      oauthClientSecret: SECRET,
    });
    expect(broker?.held.size).toBe(1);
    const other = await service.cancel(
      { kind: "local-window", windowId: "other" as never },
      plan.planId,
    );
    expect(other).toMatchObject({ status: "refused", reason: "unknown-plan" });
    expect(broker?.held.size).toBe(1);
    expect(await service.cancel(LOCAL, plan.planId)).toEqual({ status: "cancelled" });
    expect(broker?.held.size).toBe(0);
    const later = await service.apply(LOCAL, { planId: plan.planId, digest: plan.digest });
    expect(later).toMatchObject({ status: "refused", reason: "unknown-plan" });
    expect(
      await service.cancel({ kind: "remote-device", windowId: "r" as never }, plan.planId),
    ).toMatchObject({ reason: "not-a-local-window" });
  });

  it("refuses a secret Codex would put on its command line, and refuses a secret when the host has no broker", async () => {
    const { service } = make();
    expect(
      await service.plan(LOCAL, CODEX_ID as never, {
        kind: "mcp-add-url",
        name: "hosted",
        url: "https://example.com/mcp",
        oauthClientSecret: SECRET,
      }),
    ).toMatchObject({ status: "refused", reason: "secret-unsupported" });
    const withoutBroker = make({ broker: null });
    expect(
      await withoutBroker.service.plan(LOCAL, CLAUDE_ID as never, {
        kind: "mcp-add-url",
        name: "hosted",
        url: "https://example.com/mcp",
        oauthClientId: "c",
        oauthClientSecret: SECRET,
      }),
    ).toMatchObject({ status: "refused", reason: "unavailable" });
  });

  it("refuses every step from a paired device and runs nothing", async () => {
    const { service, records } = make();
    expect(await service.list(REMOTE, CLAUDE_ID as never)).toMatchObject({
      reason: "not-a-local-window",
    });
    expect(
      await service.plan(REMOTE, CLAUDE_ID as never, { kind: "mcp-remove", name: "files" }),
    ).toMatchObject({ reason: "not-a-local-window" });
    const plan = await planned(service, CLAUDE_ID, { kind: "mcp-remove", name: "files" });
    expect(await service.apply(REMOTE, { planId: plan.planId, digest: plan.digest })).toMatchObject(
      { reason: "not-a-local-window" },
    );
    expect(existsSync(`${log}.claude.json`)).toBe(false);
    expect(records).toEqual([]);
  });

  it("runs only the plan that was shown, in the window that asked, before it expires", async () => {
    let clock = 1_000_000;
    const { service } = make({ now: () => clock });
    const plan = await planned(service, CODEX_ID, { kind: "mcp-remove", name: "files" });
    expect(
      await service.apply(LOCAL, { planId: plan.planId, digest: "0".repeat(64) }),
    ).toMatchObject({ reason: "changed-plan" });
    expect(
      await service.apply(
        { kind: "local-window", windowId: "other-window" },
        { planId: plan.planId, digest: plan.digest },
      ),
    ).toMatchObject({ reason: "unknown-plan" });
    expect(
      await service.apply(LOCAL, {
        planId: "11111111-1111-4111-8111-111111111111",
        digest: plan.digest,
      }),
    ).toMatchObject({ reason: "unknown-plan" });
    clock += 11 * 60_000;
    expect(await service.apply(LOCAL, { planId: plan.planId, digest: plan.digest })).toMatchObject({
      reason: "expired-plan",
    });
    expect(existsSync(`${log}.codex.json`)).toBe(false);
  });

  it("keeps a shown command runnable for as many minutes as the person set in Settings", async () => {
    let clock = 1_000_000;
    const { service } = make({ now: () => clock, confirmMinutes: () => 30 });
    const plan = await planned(service, CODEX_ID, { kind: "mcp-remove", name: "files" });
    expect(Date.parse(plan.expiresAt) - clock).toBe(30 * 60_000);
    clock += 29 * 60_000;
    expect(
      await service.apply(LOCAL, { planId: plan.planId, digest: plan.digest }),
    ).not.toMatchObject({ reason: "expired-plan" });
  });

  it("refuses to run a plan whose account moved to another folder after it was shown", async () => {
    const { service, setInstance } = make();
    const plan = await planned(service, CLAUDE_ID, { kind: "mcp-remove", name: "files" });
    const moved = instance("claude");
    if (moved.driverKind !== "claude") throw new Error("fixture");
    setInstance({
      ...moved,
      configuration: { ...moved.configuration, configDirectory: join(root, "elsewhere") },
    });
    expect(await service.apply(LOCAL, { planId: plan.planId, digest: plan.digest })).toMatchObject({
      reason: "changed-plan",
    });
    expect(existsSync(`${log}.claude.json`)).toBe(false);
  });

  it("checks the account again when a queued command's turn comes, so a move while it waited stops it", async () => {
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const { service, setInstance, records } = make({ gate });
    const first = await planned(service, CLAUDE_ID, { kind: "mcp-remove", name: "first" });
    const second = await planned(service, CLAUDE_ID, { kind: "mcp-remove", name: "second" });
    const firstRun = service.apply(LOCAL, { planId: first.planId, digest: first.digest });
    const secondRun = service.apply(LOCAL, { planId: second.planId, digest: second.digest });
    // Let the first command start and block at the gate, then another window
    // moves the account while it holds the line.
    await new Promise((resolve) => setTimeout(resolve, 20));
    const moved = instance("claude");
    if (moved.driverKind !== "claude") throw new Error("fixture");
    setInstance({
      ...moved,
      configuration: { ...moved.configuration, configDirectory: join(root, "elsewhere") },
    });
    release();
    expect(await firstRun).toMatchObject({ status: "applied" });
    expect(await secondRun).toMatchObject({ status: "refused", reason: "changed-plan" });
    expect(records.map((record) => record.name)).toEqual(["first"]);
  });

  it("reports a failing command with its scrubbed output and records the failure", async () => {
    installFakeCli("codex", { exitCode: 3 });
    const { service, records } = make();
    const plan = await planned(service, CODEX_ID, { kind: "mcp-remove", name: "files" });
    const result = await service.apply(LOCAL, { planId: plan.planId, digest: plan.digest });
    expect(result).toMatchObject({
      status: "failed",
      exitCode: 3,
      timedOut: false,
      message:
        "Codex could not remove the MCP server files. Open the output to see why, then try again.",
    });
    expect(records[0]).toMatchObject({ outcome: "failed", commandKind: "mcp-remove" });
  });

  it("refuses an account that is not Claude Code or Codex", async () => {
    const { service } = make();
    expect(
      await service.list(LOCAL, "80000000-0000-4000-8000-0000000000ff" as never),
    ).toMatchObject({ reason: "unknown-account" });
  });
});

describe("the journal record of a change", () => {
  it("carries no field a secret could travel in", () => {
    expect(() =>
      decodeProviderToolingAppliedRecord({
        provider: "claude",
        providerInstanceId: CLAUDE_ID,
        commandKind: "mcp-add-url",
        outcome: "succeeded",
        usedSecret: true,
        secret: SECRET,
      }),
    ).toThrow();
  });
});

describe("the provider process runner", () => {
  it("stops a command that runs too long and reports the timeout", async () => {
    const sleeper = join(bin, "sleeper");
    writeFileSync(sleeper, "#!/bin/sh\nsleep 30\n");
    chmodSync(sleeper, 0o755);
    const result = await runProviderToolingProcess({
      binary: sleeper,
      argv: [],
      environment: { PATH: "/usr/bin:/bin" },
      cwd: root,
      timeoutMs: 200,
      outputLimitBytes: 1024,
    });
    expect(result).toMatchObject({ timedOut: true, exitCode: null });
  });

  it("caps what a command prints", async () => {
    const loud = join(bin, "loud");
    writeFileSync(loud, "#!/bin/sh\nyes aaaaaaaaaaaaaaaaaaaaaaaa | head -c 100000\n");
    chmodSync(loud, 0o755);
    const result = await runProviderToolingProcess({
      binary: loud,
      argv: [],
      environment: { PATH: "/usr/bin:/bin" },
      cwd: root,
      timeoutMs: 5000,
      outputLimitBytes: 2048,
    });
    expect(result.exitCode).toBe(0);
    expect(result.stdout.length + result.stderr.length).toBeLessThanOrEqual(2048);
  });

  it("reports a program that cannot start without throwing", async () => {
    const result = await runProviderToolingProcess({
      binary: join(root, "missing"),
      argv: [],
      environment: {},
      cwd: root,
      timeoutMs: 1000,
      outputLimitBytes: 1024,
    });
    expect(result).toMatchObject({ startFailed: true, exitCode: null });
  });
});

function installedBinary(name: string): string | undefined {
  try {
    return execFileSync("which", [name], { encoding: "utf8" }).trim() || undefined;
  } catch {
    return undefined;
  }
}

describe.skipIf(installedBinary("claude") === undefined || installedBinary("codex") === undefined)(
  "against the installed command line tools",
  () => {
    it(
      "lists, adds, and removes a local server in throwaway folders",
      { timeout: 120_000 },
      async () => {
        const claudeBinary = installedBinary("claude") as string;
        const codexBinary = installedBinary("codex") as string;
        const records: ProviderToolingAppliedRecord[] = [];
        const claudeInstance = instance("claude");
        const codexInstance = instance("codex");
        if (claudeInstance.driverKind !== "claude" || codexInstance.driverKind !== "codex") {
          throw new Error("fixture");
        }
        const instances: Record<string, ProviderInstance> = {
          [CLAUDE_ID]: {
            ...claudeInstance,
            configuration: { ...claudeInstance.configuration, binaryPath: claudeBinary },
          },
          [CODEX_ID]: {
            ...codexInstance,
            configuration: { ...codexInstance.configuration, binaryPath: codexBinary },
          },
        };
        const service = new ProviderToolingService({
          readInstance: (id) => instances[String(id)],
          runner: runProviderToolingProcess,
          hostEnvironment: () => ({
            PATH: process.env.PATH ?? "/usr/bin:/bin",
            HOME: root,
          }),
          homeDirectory: root,
          workingDirectory: join(root, "work"),
          record: (change) => records.push(change),
        });
        for (const id of [CLAUDE_ID, CODEX_ID]) {
          const before = await service.list(LOCAL, id as never);
          expect(before.status).toBe("listed");
          const request: ProviderToolingRequest = {
            kind: "mcp-add-stdio",
            name: "octant-probe",
            command: "/bin/echo",
            args: ["hi there", "--flag"],
            env: [],
          };
          const add = await planned(service, id, request);
          expect(
            await service.apply(LOCAL, { planId: add.planId, digest: add.digest }),
          ).toMatchObject({
            status: "applied",
          });
          const listed = await service.list(LOCAL, id as never);
          expect(
            listed.status === "listed" &&
              listed.sections[0]?.entries.some((entry) => entry.name === "octant-probe"),
          ).toBe(true);
          const remove = await planned(service, id, { kind: "mcp-remove", name: "octant-probe" });
          expect(
            await service.apply(LOCAL, { planId: remove.planId, digest: remove.digest }),
          ).toMatchObject({ status: "applied" });
        }
        // The commands changed the throwaway folders, never the host's own.
        expect(existsSync(join(claudeHome, ".claude.json"))).toBe(true);
        expect(existsSync(join(codexHome, "config.toml"))).toBe(true);
        expect(records.map((record) => record.outcome)).toEqual([
          "succeeded",
          "succeeded",
          "succeeded",
          "succeeded",
        ]);
      },
    );
  },
);
