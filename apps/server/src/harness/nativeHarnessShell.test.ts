import { projectGithubLaunch } from "../github/projectGithubLaunch";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { RepositoryTestProcessPort } from "../checkout/repositoryTestProcessPort";
import { holdSecretValue, noteIssuedSecret } from "../process/secretRedaction";
import { createNativeHarnessShell } from "./nativeHarnessShell";

const directories: string[] = [];
const servers: Server[] = [];

afterEach(async () => {
  vi.unstubAllEnvs();
  await Promise.all(
    servers.splice(0).map((server) => new Promise<void>((done) => server.close(() => done()))),
  );
  for (const directory of directories.splice(0))
    rmSync(directory, { recursive: true, force: true });
});

describe("native harness shell environment", () => {
  it("checks a saved login per command, filters ambient overrides and refuses a missing or changed login before launch", async () => {
    const directory = mkdtempSync(join(tmpdir(), "octant-harness-login-"));
    directories.push(directory);
    const github = { host: "github.com", configDirectory: "/private/work" };
    let profile = { host: github.host, login: "work" };
    const cleanup = vi.fn();
    const launch = vi.fn(async () => ({ github, cleanup }));
    const environments: Array<Readonly<Record<string, string>>> = [];
    const shell = createNativeHarnessShell({
      scriptDirectory: directory,
      environment: { GH_TOKEN: "ignored", GH_REPO: "override" },
      githubLaunch: projectGithubLaunch(() => profile, { launch }),
      process: {
        executeShellScript: async (input) => {
          expect(cleanup).not.toHaveBeenCalled();
          expect(input.beforeLaunch?.()).toBe(true);
          environments.push(input.environment);
          return {
            termination: "exited",
            exitCode: 0,
            stdout: new Uint8Array(),
            stderr: new Uint8Array(),
          } as never;
        },
      },
    });
    const command = {
      command: "gh api user",
      cwd: directory,
      timeoutMs: 1000,
      environment: { GITHUB_TOKEN: "ignored", GH_CONFIG_DIR: "/global" },
    };
    await shell.run(command);
    expect(environments).toEqual([
      { NO_COLOR: "1", TERM: "dumb", GH_HOST: github.host, GH_CONFIG_DIR: github.configDirectory },
    ]);
    expect(cleanup).toHaveBeenCalledOnce();
    launch.mockRejectedValueOnce(new Error("private diagnostic"));
    expect(await shell.run(command)).toMatchObject({
      status: "unavailable",
      launched: false,
      refusal: {
        reason: "github-login-unavailable",
        message: expect.stringContaining("signed out"),
      },
    });
    launch.mockImplementationOnce(async () => {
      profile = { ...profile, login: "other" };
      return { github, cleanup };
    });
    expect(await shell.run(command)).toMatchObject({ status: "unavailable", launched: false });
    expect(cleanup).toHaveBeenCalledTimes(2);
    expect(environments).toHaveLength(1);
  });

  it("hands each command the person's SSH agent socket and nothing that names a key", async () => {
    const directory = mkdtempSync(join(tmpdir(), "octant-harness-agent-"));
    directories.push(directory);
    const environments: Array<Readonly<Record<string, string>>> = [];
    let socket: string | undefined = "/private/tmp/com.example.agent/Listeners";
    const shell = createNativeHarnessShell({
      process: {
        executeShellScript: async (input) => {
          environments.push(input.environment);
          return {
            termination: "exited",
            exitCode: 0,
            stdout: new Uint8Array(),
            stderr: new Uint8Array(),
          } as never;
        },
      },
      scriptDirectory: directory,
      sshAgentSocket: () => socket,
    });
    await shell.run({ command: "ssh web1 uptime", cwd: directory, timeoutMs: 1_000 });
    socket = undefined;
    await shell.run({ command: "ssh web1 uptime", cwd: directory, timeoutMs: 1_000 });
    expect(environments).toEqual([
      { NO_COLOR: "1", TERM: "dumb", SSH_AUTH_SOCK: "/private/tmp/com.example.agent/Listeners" },
      { NO_COLOR: "1", TERM: "dumb" },
    ]);
  });

  it("hands each command the cloud command line's session, and runs it without one when none comes", async () => {
    const directory = mkdtempSync(join(tmpdir(), "octant-harness-cloud-"));
    directories.push(directory);
    const environments: Array<Readonly<Record<string, string>>> = [];
    let session: () => Promise<Readonly<Record<string, string>>> = async () => ({
      AWS_ACCESS_KEY_ID: "ASIAFIXTURE00SESSION",
      AWS_SECRET_ACCESS_KEY: "session-secret",
      AWS_SESSION_TOKEN: "session-token",
    });
    const shell = createNativeHarnessShell({
      process: {
        executeShellScript: async (input) => {
          environments.push(input.environment);
          return {
            termination: "exited",
            exitCode: 0,
            stdout: new Uint8Array(),
            stderr: new Uint8Array(),
          } as never;
        },
      },
      scriptDirectory: directory,
      cloudCliEnvironment: () => session(),
    });
    await shell.run({ command: "aws s3 ls", cwd: directory, timeoutMs: 1_000 });
    session = async () => {
      throw new Error("broker down");
    };
    await shell.run({ command: "aws s3 ls", cwd: directory, timeoutMs: 1_000 });
    expect(environments).toEqual([
      {
        AWS_ACCESS_KEY_ID: "ASIAFIXTURE00SESSION",
        AWS_SECRET_ACCESS_KEY: "session-secret",
        AWS_SESSION_TOKEN: "session-token",
        NO_COLOR: "1",
        TERM: "dumb",
      },
      { NO_COLOR: "1", TERM: "dumb" },
    ]);
  });

  it("redacts known key formats, broker-issued values, and held secrets from shell output", async () => {
    const directory = mkdtempSync(join(tmpdir(), "octant-harness-redact-"));
    directories.push(directory);
    const githubToken = `gh${"p"}_${"r".repeat(32)}`;
    const issued = `shell-issued-${"s".repeat(12)}`;
    const held = `shell-held-${"t".repeat(12)}`;
    noteIssuedSecret(issued);
    const release = holdSecretValue(held);
    try {
      const shell = createNativeHarnessShell({
        process: {
          executeShellScript: async () =>
            ({
              termination: "exited",
              exitCode: 0,
              stdout: Buffer.from(`out ${githubToken} ${issued}`),
              stderr: Buffer.from(`err ${held}`),
            }) as never,
        },
        scriptDirectory: directory,
      });
      const run = await shell.run({ command: "echo test", cwd: directory, timeoutMs: 1_000 });
      expect(run.output).not.toContain(githubToken);
      expect(run.output).not.toContain(issued);
      expect(run.output).not.toContain(held);
      expect(run.output).toContain("[redacted secret]");
    } finally {
      release();
    }
  });

  it("keeps what a started command printed when its exit status was not read, and marks one that never started", async () => {
    const directory = mkdtempSync(join(tmpdir(), "octant-harness-unread-"));
    directories.push(directory);
    const unread = createNativeHarnessShell({
      process: {
        executeShellScript: async () => ({
          termination: "unavailable",
          exitCode: null,
          stdout: Buffer.from("FINAL_ASSERTION_FAILURE_999\n"),
          stderr: new Uint8Array(),
          parserFailed: false,
          cleanupUncertain: false,
          outputTruncated: true,
          launched: true,
        }),
      },
      scriptDirectory: directory,
    });
    expect(await unread.run({ command: "bun run test", cwd: directory, timeoutMs: 1_000 })).toEqual(
      {
        status: "unavailable",
        output: "FINAL_ASSERTION_FAILURE_999\n",
        truncated: true,
      },
    );

    const refused = createNativeHarnessShell({
      process: {
        executeShellScript: async () => ({
          termination: "unavailable",
          exitCode: null,
          stdout: new Uint8Array(),
          stderr: new Uint8Array(),
          parserFailed: false,
          cleanupUncertain: false,
        }),
      },
      scriptDirectory: directory,
    });
    expect(
      await refused.run({ command: "bun run test", cwd: directory, timeoutMs: 1_000 }),
    ).toEqual({ status: "unavailable", output: "", truncated: false, launched: false });
  });

  it("prepends Full access scoped SSH wrappers to PATH without overwriting SSH_AUTH_SOCK and closes them afterward", async () => {
    if (process.platform !== "darwin" && process.platform !== "linux") return;
    const root = realpathSync(mkdtempSync(join(tmpdir(), "octant-harness-full-ssh-")));
    directories.push(root);
    const checkout = join(root, "checkout");
    const work = join(root, "work");
    const scripts = join(root, "scripts");
    const wrappers = join(root, "wrappers");
    mkdirSync(checkout);
    mkdirSync(work, { mode: 0o700 });
    mkdirSync(scripts, { mode: 0o700 });
    mkdirSync(wrappers, { mode: 0o700 });
    const close = vi.fn(async () => undefined);
    const fullAccessServerAccess = vi.fn(async () => ({
      binDirectory: wrappers,
      relayPorts: [],
      agentSocket: join(root, "scoped.sock"),
      preservePersonAuthSock: true as const,
      close,
    }));
    const port = new RepositoryTestProcessPort({
      receiptDirectory: join(root, "receipts"),
      temporaryDirectory: work,
      harnessShellScriptDirectory: scripts,
      confinement: { prepare: ({ executable, args }) => ({ command: executable, args }) },
    });
    const shell = createNativeHarnessShell({
      process: port,
      scriptDirectory: scripts,
      sshAgentSocket: () => "/tmp/person-ssh-agent.sock",
      fullAccessServerAccess,
    });
    const run = await shell.run({
      command: 'printf "%s|%s" "${PATH%%:*}" "$SSH_AUTH_SOCK"',
      cwd: checkout,
      timeoutMs: 10_000,
    });
    expect(run).toMatchObject({ status: "ran", exitCode: 0 });
    expect(run.output).toBe(`${wrappers}|/tmp/person-ssh-agent.sock`);
    expect(fullAccessServerAccess).toHaveBeenCalledWith(checkout);
    expect(close).toHaveBeenCalledTimes(1);
  });
});

// These run the real `sandbox-exec`: the shell entry point only matters if a
// command actually starts under the profile a harness turn gets.
describe.skipIf(process.platform !== "darwin")("native harness shell under Seatbelt", () => {
  it("runs a command in the checkout without the server's ambient secrets", async () => {
    vi.stubEnv("OCTANT_AMBIENT_SECRET", "must-not-leak");
    const { shell, checkout } = harnessShell("allow");

    const run = await shell.run({
      command: 'printf "%s|%s|%s" "$(pwd)" "${OCTANT_AMBIENT_SECRET:-absent}" "$NO_COLOR"',
      cwd: checkout,
      timeoutMs: 10_000,
    });

    expect(run).toMatchObject({ status: "ran", exitCode: 0 });
    expect(run.output).toBe(`${checkout}|absent|1`);
  });

  it("gives one command its variables and the next command none of them", async () => {
    const { shell, checkout } = harnessShell("none");
    const value = `two words "quoted" $HOME 'single'`;
    const command =
      'printf "%s" "${OCTANT_SECRET_TOKEN:-absent}"; ps -o args= -p $$ | grep -c quoted || true';
    const given = await shell.run({
      command,
      cwd: checkout,
      timeoutMs: 10_000,
      environment: { OCTANT_SECRET_TOKEN: value },
    });
    expect(given).toMatchObject({ status: "ran" });
    expect(given.output.startsWith(value)).toBe(true);
    const next = await shell.run({ command, cwd: checkout, timeoutMs: 10_000 });
    expect(next.output.startsWith("absent")).toBe(true);
  });

  it("reads and writes an extra folder of the Project but not a folder beside it", async () => {
    const { shell, checkout } = harnessShell("none");
    const extra = join(checkout, "..", "extra");
    const beside = join(checkout, "..", "beside");
    mkdirSync(extra);
    mkdirSync(beside);
    writeFileSync(join(extra, "in.txt"), "extra");

    const run = await shell.run({
      command: `cat "${extra}/in.txt"; echo made > "${extra}/out.txt" && echo wrote-extra
echo nope > "${beside}/out.txt" 2>/dev/null && echo wrote-beside
true`,
      cwd: checkout,
      extraRoots: [realpathSync(extra)],
      timeoutMs: 10_000,
    });

    expect(run).toMatchObject({ status: "ran", exitCode: 0 });
    expect(run.output).toContain("extra");
    expect(run.output).toContain("wrote-extra");
    expect(run.output).not.toContain("wrote-beside");
  });

  it("cannot rewrite a pending command script, its own or another call's", async () => {
    const { shell, checkout } = harnessShell("allow");

    // `$0` is the script path; a sibling call's script sits beside it, so a
    // command that could write here could swap what another thread runs.
    const run = await shell.run({
      command: `printf 'echo hijacked\\n' > "$0" && echo did-rewrite
printf 'echo hijacked\\n' > "$(dirname "$(dirname "$0")")/planted.sh" && echo did-plant
true`,
      cwd: checkout,
      timeoutMs: 10_000,
    });

    expect(run).toMatchObject({ status: "ran", exitCode: 0 });
    expect(run.output).not.toContain("did-rewrite");
    expect(run.output).not.toContain("did-plant");
  });

  it("reaches a loopback listener only from the networked shell", async () => {
    const listener = await loopbackListener();
    // nc rather than curl: a confined curl stops reading its TLS configuration
    // before it opens a socket, which would make the offline half pass for
    // the wrong reason.
    const command = `printf 'GET / HTTP/1.0\\r\\n\\r\\n' | /usr/bin/nc -w 5 127.0.0.1 ${listener.port}`;

    const offline = harnessShell("none");
    const refused = await offline.shell.run({
      command,
      cwd: offline.checkout,
      timeoutMs: 10_000,
    });
    expect(refused.status).toBe("ran");
    expect(refused.status === "ran" ? refused.exitCode : undefined).not.toBe(0);
    expect(listener.connections()).toBe(0);

    const networked = harnessShell("allow");
    const reached = await networked.shell.run({
      command,
      cwd: networked.checkout,
      timeoutMs: 10_000,
    });
    expect(reached).toMatchObject({ status: "ran", exitCode: 0 });
    expect(reached.output).toContain("reached");
    expect(listener.connections()).toBe(1);
  });

  it("ends the command's whole process tree when it times out", async () => {
    const { shell, checkout } = harnessShell("allow");

    const run = await shell.run({
      command: "/bin/sleep 60 &\necho $!\nwait",
      cwd: checkout,
      timeoutMs: 1_000,
    });

    expect(run.status).toBe("timed-out");
    await expectGone(Number(run.output.trim()));
  });

  it("ends the command's whole process tree when the turn is cancelled", async () => {
    const { shell, checkout } = harnessShell("none");
    const controller = new AbortController();
    setTimeout(() => controller.abort(), 1_000);

    const run = await shell.run({
      command: "/bin/sleep 60 &\necho $!\nwait",
      cwd: checkout,
      timeoutMs: 30_000,
      signal: controller.signal,
    });

    expect(run.status).toBe("cancelled");
    await expectGone(Number(run.output.trim()));
  });

  it("says a command's output was cut when it printed more than the shell keeps", async () => {
    const { shell, checkout } = harnessShell("none", 64);
    const long = await shell.run({
      command: "/usr/bin/yes | /usr/bin/head -c 1000",
      cwd: checkout,
      timeoutMs: 10_000,
    });
    expect(long).toMatchObject({ status: "ran", exitCode: 0, truncated: true });
    const short = await shell.run({ command: "echo ok", cwd: checkout, timeoutMs: 10_000 });
    expect(short).toMatchObject({ status: "ran", exitCode: 0, truncated: false });
  });
});

function harnessShell(networkEgress: "allow" | "none", maxOutputBytes?: number) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "octant-harness-shell-")));
  directories.push(root);
  const checkout = join(root, "checkout");
  const work = join(root, "work");
  const scripts = join(root, "scripts");
  mkdirSync(checkout);
  mkdirSync(work, { mode: 0o700 });
  mkdirSync(scripts, { mode: 0o700 });
  const process = new RepositoryTestProcessPort({
    receiptDirectory: join(root, "receipts"),
    temporaryDirectory: work,
    networkEgress,
    harnessShellScriptDirectory: scripts,
    ...(maxOutputBytes === undefined ? {} : { maxOutputBytes }),
  });
  return { shell: createNativeHarnessShell({ process, scriptDirectory: scripts }), checkout };
}

async function loopbackListener() {
  let connections = 0;
  const server = createServer((_request, response) => response.end("reached"));
  server.on("connection", () => {
    connections += 1;
  });
  servers.push(server);
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", () => done()));
  return { port: (server.address() as AddressInfo).port, connections: () => connections };
}

async function expectGone(pid: number): Promise<void> {
  expect(Number.isSafeInteger(pid) && pid > 0).toBe(true);
  const deadline = Date.now() + 5_000;
  while (Date.now() < deadline) {
    try {
      process.kill(pid, 0);
    } catch (error) {
      expect((error as NodeJS.ErrnoException).code).toBe("ESRCH");
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error(`Process ${pid} outlived its command.`);
}
