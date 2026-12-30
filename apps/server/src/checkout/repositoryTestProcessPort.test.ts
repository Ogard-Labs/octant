import { HostResourceBudget } from "../process/hostResourceBudget";
import { DEFAULT_HOST_RESOURCE_POLICY } from "@octant/contracts";
import { execFileSync } from "node:child_process";
import { EventEmitter } from "node:events";
import { readdir } from "node:fs/promises";
import {
  mkdtempSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { createServer as createHttpsServer } from "node:https";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createFakeSandboxConfinement } from "../process/fakeSandboxConfinement";
import { defaultTemporaryDirectory, RepositoryTestProcessPort } from "./repositoryTestProcessPort";

const directories: string[] = [];

afterEach(() => {
  vi.unstubAllEnvs();
  for (const directory of directories.splice(0))
    rmSync(directory, { recursive: true, force: true });
});

function confinedOptions(
  overrides: ConstructorParameters<typeof RepositoryTestProcessPort>[0] = {},
) {
  const fake = createFakeSandboxConfinement();
  directories.push(fake.root);
  return {
    confinement: fake.confinement,
    temporaryDirectory: fake.temporaryDirectory,
    ...overrides,
  };
}

describe("RepositoryTestProcessPort", () => {
  it("passes the reserved worker allocation to a command and releases it after exit", async () => {
    const budget = new HostResourceBudget({
      policy: () => ({
        ...DEFAULT_HOST_RESOURCE_POLICY,
        mode: "manual",
        maxCommands: 1,
        maxWorkers: 2,
      }),
    });
    const child = fakeChild(99999999);
    let environment: NodeJS.ProcessEnv | undefined;
    const port = new RepositoryTestProcessPort(
      confinedOptions({
        resourceBudget: budget,
        processGroupExists: () => false,
        spawn: (_command, _args, options) => {
          environment = options.env;
          return child;
        },
      }),
    );
    const pending = port.execute({
      argv: [process.execPath, "-e", "void 0"],
      cwd: realpathSync(temporaryDirectory()),
      environment: { VITEST_MAX_WORKERS: "100" },
      timeoutMs: 1000,
    });
    await vi.waitFor(() => expect(environment?.VITEST_MAX_WORKERS).toBe("2"));
    expect(budget.snapshot().activeCommands).toBe(1);
    child.close(0, null);
    expect(await pending).toMatchObject({ termination: "exited", cleanupUncertain: false });
    expect(budget.snapshot().activeCommands).toBe(0);
    budget.dispose();
  });

  it("shares host admission and rechecks authority after waiting", async () => {
    const budget = new HostResourceBudget({
      policy: () => ({
        ...DEFAULT_HOST_RESOURCE_POLICY,
        mode: "manual",
        maxCommands: 1,
        maxWorkers: 2,
      }),
    });
    const held = await budget.acquire(undefined, 1000);
    const spawn = vi.fn();
    const port = new RepositoryTestProcessPort(confinedOptions({ spawn, resourceBudget: budget }));
    const pending = port.execute({
      argv: [process.execPath, "-e", "void 0"],
      cwd: realpathSync(temporaryDirectory()),
      environment: {},
      timeoutMs: 1000,
      admitStart: () => false,
    });
    expect(budget.snapshot().queuedCommands).toBe(1);
    held?.release();
    expect((await pending).termination).toBe("cancelled");
    expect(spawn).not.toHaveBeenCalled();
    expect(budget.snapshot().activeCommands).toBe(0);
    budget.dispose();
  });

  it("takes nothing from a command's own time while a caller that shows the wait waits", async () => {
    let paused = true;
    const budget = new HostResourceBudget({
      policy: () => ({ ...DEFAULT_HOST_RESOURCE_POLICY, mode: paused ? "paused" : "manual" }),
    });
    const waits: Array<string | undefined> = [];
    const port = new RepositoryTestProcessPort(confinedOptions({ resourceBudget: budget }));
    const pending = port.execute({
      argv: [process.execPath, "-e", "process.stdout.write('ran')"],
      cwd: realpathSync(temporaryDirectory()),
      environment: {},
      timeoutMs: 1_500,
      onWaiting: (waitingFor) => waits.push(waitingFor),
    });
    await vi.waitFor(() => expect(waits).toEqual(["paused"]));
    // Longer than the command's own limit, which would have ended it unstarted.
    await new Promise((resolve) => setTimeout(resolve, 1_600));
    paused = false;
    const result = await pending;
    expect(result).toMatchObject({ termination: "exited", exitCode: 0 });
    expect(new TextDecoder().decode(result.stdout)).toBe("ran");
    expect(waits.at(-1)).toBeUndefined();
    budget.dispose();
  });

  it("cancels a resource wait without spawning a command", async () => {
    const budget = new HostResourceBudget({
      policy: () => ({ ...DEFAULT_HOST_RESOURCE_POLICY, mode: "paused" }),
    });
    const spawn = vi.fn();
    const controller = new AbortController();
    const port = new RepositoryTestProcessPort(confinedOptions({ spawn, resourceBudget: budget }));
    const pending = port.execute(
      {
        argv: [process.execPath, "-e", "void 0"],
        cwd: realpathSync(temporaryDirectory()),
        environment: {},
        timeoutMs: 1000,
      },
      controller.signal,
    );
    controller.abort();
    expect((await pending).termination).toBe("cancelled");
    expect(spawn).not.toHaveBeenCalled();
    expect(budget.snapshot().queuedCommands).toBe(0);
    budget.dispose();
  });

  it("refuses revoked named-command authority after asynchronous executable preparation and before spawn", async () => {
    const cwd = temporaryDirectory();
    const bin = temporaryDirectory();
    symlinkSync(process.execPath, join(bin, "qa-revoked-command"));
    vi.stubEnv("PATH", bin);
    let current = true;
    const spawn = vi.fn();
    const started = vi.fn();
    const port = new RepositoryTestProcessPort(confinedOptions({ spawn }));
    const admission = vi.fn(() => current);
    const pending = port.execute({
      argv: ["qa-revoked-command"],
      cwd: realpathSync(cwd),
      environment: {},
      timeoutMs: 1000,
      admitStart: admission,
      onStarted: started,
    });
    current = false;
    expect((await pending).termination).toBe("cancelled");
    expect(admission).toHaveBeenCalledOnce();
    expect(spawn).not.toHaveBeenCalled();
    expect(started).not.toHaveBeenCalled();
  });

  it("runs a discovered command name through confinement using the host executable path", async () => {
    const cwd = temporaryDirectory();
    const bin = temporaryDirectory();
    symlinkSync(process.execPath, join(bin, "qa-test-runner"));
    vi.stubEnv("PATH", bin);
    const port = new RepositoryTestProcessPort(confinedOptions());
    const result = await port.execute({
      argv: ["qa-test-runner", "-e", "process.stdout.write('fixture passed')"],
      cwd: realpathSync(cwd),
      environment: {},
      timeoutMs: 5000,
    });
    expect(result).toMatchObject({ termination: "exited", exitCode: 0 });
    expect(new TextDecoder().decode(result.stdout)).toBe("fixture passed");
  });

  it("does not launch when cancelled while resolving a discovered command", async () => {
    const cwd = temporaryDirectory();
    const bin = temporaryDirectory();
    symlinkSync(process.execPath, join(bin, "qa-test-runner"));
    vi.stubEnv("PATH", bin);
    const spawn = vi.fn();
    const port = new RepositoryTestProcessPort(confinedOptions({ spawn }));
    const controller = new AbortController();
    const execution = port.execute(
      {
        argv: ["qa-test-runner"],
        cwd: realpathSync(cwd),
        environment: {},
        timeoutMs: 5000,
      },
      controller.signal,
    );
    controller.abort();
    expect((await execution).termination).toBe("cancelled");
    expect(spawn).not.toHaveBeenCalled();
  });

  it("does not resolve commands from relative host search-path entries", async () => {
    const cwd = temporaryDirectory();
    symlinkSync(process.execPath, join(cwd, "qa-relative-runner"));
    vi.stubEnv("PATH", ".");
    const spawn = vi.fn();
    const port = new RepositoryTestProcessPort(confinedOptions({ spawn }));
    const result = await port.execute({
      argv: ["qa-relative-runner", "-e", "process.stdout.write('unexpected')"],
      cwd: realpathSync(cwd),
      environment: {},
      timeoutMs: 5000,
    });
    expect(result.termination).toBe("unavailable");
    expect(spawn).not.toHaveBeenCalled();
  });

  it("executes structured argv without a shell at the exact cwd using a sanitized environment", async () => {
    const cwd = temporaryDirectory();
    vi.stubEnv("OCTANT_UNSCOPED_SECRET", "must-not-leak");
    const port = new RepositoryTestProcessPort(confinedOptions());
    const script = [
      "process.stdout.write(JSON.stringify({cwd:process.cwd(),allowed:process.env.TEST_ALLOWED,leaked:process.env.OCTANT_UNSCOPED_SECRET,arg:process.argv[1]}));",
      "process.stderr.write('stderr');",
    ].join("");

    const result = await port.execute({
      argv: [process.execPath, "-e", script, "; touch should-not-run"],
      cwd: realpathSync(cwd),
      environment: { TEST_ALLOWED: "present" },
      timeoutMs: 5_000,
    });

    expect(result).toMatchObject({
      termination: "exited",
      exitCode: 0,
      parserFailed: false,
      cleanupUncertain: false,
    });
    expect(JSON.parse(new TextDecoder().decode(result.stdout))).toEqual({
      cwd: realpathSync(cwd),
      allowed: "present",
      arg: "; touch should-not-run",
    });
    expect(new TextDecoder().decode(result.stderr)).toBe("stderr");
  });

  it("hands the child the launch's temporary root when the host's TMPDIR is unusable", async () => {
    // Fixtures first: they are made under the real temporary directory.
    const cwd = temporaryDirectory();
    const options = confinedOptions();
    const port = new RepositoryTestProcessPort(options);
    vi.stubEnv("TMPDIR", "relative/tmp");
    vi.stubEnv("TEMP", "");
    const result = await port.execute({
      argv: [
        process.execPath,
        "-e",
        "process.stdout.write(JSON.stringify({tmpdir:process.env.TMPDIR,temp:process.env.TEMP??null}))",
      ],
      cwd: realpathSync(cwd),
      environment: {},
      timeoutMs: 5_000,
    });
    expect(result).toMatchObject({ termination: "exited", exitCode: 0 });
    expect(JSON.parse(new TextDecoder().decode(result.stdout))).toEqual({
      tmpdir: options.temporaryDirectory,
      temp: null,
    });
  });

  it("launches through Seatbelt and fails closed when sandbox-exec is unavailable", async () => {
    const child = fakeChild(99);
    const spawn = vi.fn(() => child);
    const fake = createFakeSandboxConfinement();
    directories.push(fake.root);
    const port = new RepositoryTestProcessPort({
      platform: "darwin",
      sandboxPath: fake.sandboxPath,
      temporaryDirectory: fake.temporaryDirectory,
      seatbeltHomeDirectory: fake.root,
      seatbeltUsersDirectory: fake.root,
      spawn,
      networkEgress: "none",
    });
    const execution = port.execute({
      argv: ["/usr/bin/true"],
      cwd: temporaryDirectory(),
      environment: {},
      timeoutMs: 1_000,
    });
    expect(spawn).toHaveBeenCalled();
    const firstCall = spawn.mock.calls[0] as unknown as [string, string[], unknown?];
    expect(firstCall[0]).toBe(fake.sandboxPath);
    expect(firstCall[1][0]).toBe("-p");
    expect(String(firstCall[1][1])).toContain("(deny default)");
    expect(String(firstCall[1][1])).not.toContain("(allow network*)");
    child.close(0, null);
    await expect(execution).resolves.toMatchObject({ termination: "exited", exitCode: 0 });

    const missingSpawn = vi.fn();
    const missing = new RepositoryTestProcessPort({
      platform: "darwin",
      sandboxPath: join(fake.root, "missing-sandbox-exec"),
      temporaryDirectory: fake.temporaryDirectory,
      spawn: missingSpawn,
    });
    await expect(
      missing.execute({
        argv: ["/usr/bin/true"],
        cwd: temporaryDirectory(),
        environment: {},
        timeoutMs: 1_000,
      }),
    ).resolves.toMatchObject({ termination: "unavailable" });
    expect(missingSpawn).not.toHaveBeenCalled();

    const linuxSpawn = vi.fn();
    const linux = new RepositoryTestProcessPort({
      platform: "linux",
      sandboxPath: join(fake.root, "missing-bwrap"),
      temporaryDirectory: fake.temporaryDirectory,
      spawn: linuxSpawn,
    });
    await expect(
      linux.execute({
        argv: ["/usr/bin/true"],
        cwd: temporaryDirectory(),
        environment: {},
        timeoutMs: 1_000,
      }),
    ).resolves.toMatchObject({ termination: "unavailable" });
    expect(linuxSpawn).not.toHaveBeenCalled();
  });

  it.skipIf(process.platform !== "darwin")(
    "lets a confined HTTPS client load the system TLS configuration, and reach the network only when allowed",
    async () => {
      const cwd = realpathSync(temporaryDirectory());
      execFileSync(
        "/usr/bin/openssl",
        [
          "req",
          "-x509",
          "-newkey",
          "rsa:2048",
          "-nodes",
          "-days",
          "1",
          "-subj",
          "/CN=127.0.0.1",
          "-addext",
          "subjectAltName=IP:127.0.0.1",
          "-keyout",
          join(cwd, "key.pem"),
          "-out",
          join(cwd, "cert.pem"),
        ],
        { stdio: "ignore" },
      );
      let connections = 0;
      const server = createHttpsServer(
        { key: readFileSync(join(cwd, "key.pem")), cert: readFileSync(join(cwd, "cert.pem")) },
        (_request, response) => response.end("tls-reached"),
      );
      server.on("connection", () => {
        connections += 1;
      });
      await new Promise<void>((done) => server.listen(0, "127.0.0.1", () => done()));
      try {
        const port = (server.address() as AddressInfo).port;
        const argv = [
          "/usr/bin/curl",
          "--silent",
          "--show-error",
          "--max-time",
          "5",
          "--cacert",
          join(cwd, "cert.pem"),
          `https://127.0.0.1:${port}/`,
        ];
        const launch = (networkEgress: "allow" | "none") =>
          new RepositoryTestProcessPort({
            temporaryDirectory: realpathSync(temporaryDirectory()),
            receiptDirectory: temporaryDirectory(),
            networkEgress,
          }).execute({ argv, cwd, environment: {}, timeoutMs: 10_000 });

        const offline = await launch("none");
        const offlineError = new TextDecoder().decode(offline.stderr);
        // It must fail at the socket, not before it: a client that cannot
        // read its TLS configuration never tries to connect at all.
        expect(offlineError).not.toContain("openssl.cnf");
        expect(offline.exitCode).not.toBe(0);
        expect(connections).toBe(0);

        const networked = await launch("allow");
        expect(new TextDecoder().decode(networked.stderr)).not.toContain("openssl.cnf");
        expect(networked).toMatchObject({ termination: "exited", exitCode: 0 });
        expect(new TextDecoder().decode(networked.stdout)).toBe("tls-reached");
        expect(connections).toBe(1);
      } finally {
        await new Promise<void>((done) => server.close(() => done()));
      }
    },
  );

  it.skipIf(process.platform !== "darwin")(
    "runs system executables from /bin and /usr/bin without exposing another directory",
    async () => {
      const cwd = temporaryDirectory();
      const other = temporaryDirectory();
      const inside = join(cwd, "inside.txt");
      const outside = join(other, "outside.txt");
      writeFileSync(inside, "inside");
      writeFileSync(outside, "outside");
      const port = new RepositoryTestProcessPort({
        temporaryDirectory: temporaryDirectory(),
        receiptDirectory: temporaryDirectory(),
        networkEgress: "none",
      });

      for (const command of ["/bin/cat", "/usr/bin/head"]) {
        const allowed = await port.execute({
          argv: [command, inside],
          cwd,
          environment: {},
          timeoutMs: 5_000,
        });
        expect(allowed).toMatchObject({ termination: "exited", exitCode: 0 });
        expect(new TextDecoder().decode(allowed.stdout)).toContain("inside");

        const refused = await port.execute({
          argv: [command, outside],
          cwd,
          environment: {},
          timeoutMs: 5_000,
        });
        expect(refused).toMatchObject({ termination: "exited", exitCode: 1 });
        expect(new TextDecoder().decode(refused.stdout)).not.toContain("outside");
        expect(new TextDecoder().decode(refused.stderr)).toContain("Operation not permitted");
      }
    },
  );

  it("lets a confined child read the exact host paths its caller names", async () => {
    const child = fakeChild(98);
    const spawn = vi.fn(() => child);
    const fake = createFakeSandboxConfinement();
    directories.push(fake.root);
    const port = new RepositoryTestProcessPort({
      platform: "darwin",
      sandboxPath: fake.sandboxPath,
      temporaryDirectory: fake.temporaryDirectory,
      seatbeltHomeDirectory: fake.root,
      seatbeltUsersDirectory: fake.root,
      spawn,
      networkEgress: "none",
      literalReadPaths: ["/private/var/select/developer_dir"],
    });
    const execution = port.execute({
      argv: ["/usr/bin/true"],
      cwd: temporaryDirectory(),
      environment: {},
      timeoutMs: 1_000,
    });
    const firstCall = spawn.mock.calls[0] as unknown as [string, string[], unknown?];
    const profile = String(firstCall[1][1]);
    const denial = profile.indexOf('(deny file-read* (subpath "/private"))');
    const allowance = profile.indexOf(
      '(allow file-read* (literal "/private/var/select/developer_dir"))',
    );
    // The allowance has to follow the denial: that narrow rule is what lets a
    // tool read host link state without opening the rest of /private.
    expect(denial).toBeGreaterThanOrEqual(0);
    expect(allowance).toBeGreaterThan(denial);
    child.close(0, null);
    await expect(execution).resolves.toMatchObject({ termination: "exited", exitCode: 0 });
  });

  it("reads an action-owned build directory without writing it or opening sibling artifacts", async () => {
    const child = fakeChild(97);
    const spawn = vi.fn(() => child);
    const fake = createFakeSandboxConfinement();
    directories.push(fake.root);
    const artifactRoot = join(fake.root, "artifacts");
    const derivedRoot = join(artifactRoot, "derived-action");
    mkdirSync(derivedRoot, { recursive: true });
    const port = new RepositoryTestProcessPort({
      platform: "darwin",
      sandboxPath: fake.sandboxPath,
      temporaryDirectory: fake.temporaryDirectory,
      seatbeltHomeDirectory: fake.root,
      seatbeltUsersDirectory: fake.root,
      spawn,
      networkEgress: "none",
    });
    const execution = port.execute({
      argv: ["/usr/bin/true"],
      cwd: temporaryDirectory(),
      environment: {},
      timeoutMs: 1_000,
      additionalReadRoots: [derivedRoot],
    });
    const firstCall = spawn.mock.calls[0] as unknown as [string, string[], unknown?];
    const profile = String(firstCall[1][1]);
    expect(profile).toContain(`(allow file-read* (subpath "${derivedRoot}"))`);
    expect(profile).not.toContain(`(allow file-read* (subpath "${artifactRoot}"))`);
    expect(profile).not.toContain(`(allow file-write* (subpath "${derivedRoot}"))`);
    child.close(0, null);
    await expect(execution).resolves.toMatchObject({ termination: "exited", exitCode: 0 });
  });

  it("lets a confined child read and write a store directory beneath the denied private home", async () => {
    const child = fakeChild(96);
    const spawn = vi.fn(() => child);
    const fake = createFakeSandboxConfinement();
    directories.push(fake.root);
    const store = join(fake.root, ".android");
    const sibling = join(fake.root, ".codex");
    mkdirSync(store);
    mkdirSync(sibling);
    const port = new RepositoryTestProcessPort({
      platform: "darwin",
      sandboxPath: fake.sandboxPath,
      temporaryDirectory: fake.temporaryDirectory,
      seatbeltHomeDirectory: fake.root,
      seatbeltUsersDirectory: fake.root,
      spawn,
      networkEgress: "none",
      additionalWritePaths: [store],
    });
    const execution = port.execute({
      argv: ["/usr/bin/true"],
      cwd: temporaryDirectory(),
      environment: {},
      timeoutMs: 1_000,
    });
    const firstCall = spawn.mock.calls[0] as unknown as [string, string[], unknown?];
    const profile = String(firstCall[1][1]);
    const resolvedStore = realpathSync(store);
    // A sibling private directory stays denied; the named store is allowed
    // for both reads and writes, and the allowances land after the denial so
    // last-match-wins resolution keeps them.
    const siblingDenial = profile.indexOf(`(deny file-read* (subpath "${realpathSync(sibling)}"))`);
    expect(siblingDenial).toBeGreaterThanOrEqual(0);
    expect(profile).not.toContain(`(deny file-read* (subpath "${resolvedStore}"))`);
    expect(profile.indexOf(`(allow file-read* (subpath "${resolvedStore}"))`)).toBeGreaterThan(
      siblingDenial,
    );
    expect(profile.indexOf(`(allow file-write* (subpath "${resolvedStore}"))`)).toBeGreaterThan(
      siblingDenial,
    );
    child.close(0, null);
    await expect(execution).resolves.toMatchObject({ termination: "exited", exitCode: 0 });
  });

  it("carries no Seatbelt literal rules into a Linux launch", async () => {
    // The literal-read paths are a Seatbelt spelling for paths beneath a
    // denied ancestor; Bubblewrap refuses them, and Linux reads the same host
    // paths through the file-read-star mount instead.
    const child = fakeChild(96);
    const spawn = vi.fn(() => child);
    const fake = createFakeSandboxConfinement();
    directories.push(fake.root);
    const captured: Parameters<typeof fake.confinement.prepare>[0][] = [];
    const port = new RepositoryTestProcessPort({
      platform: "linux",
      confinement: {
        prepare: (input) => {
          captured.push(input);
          return { command: "/usr/bin/true", args: [] };
        },
      },
      temporaryDirectory: fake.temporaryDirectory,
      spawn,
      literalReadPaths: ["/private/var/select/developer_dir"],
    });
    const execution = port.execute({
      argv: ["/usr/bin/true"],
      cwd: temporaryDirectory(),
      environment: {},
      timeoutMs: 1_000,
    });
    expect(captured.at(-1)?.extraRules).toBeUndefined();
    child.close(0, null);
    await expect(execution).resolves.toMatchObject({ termination: "exited", exitCode: 0 });
  });

  it("grants a launch only the host reads and operations it asks for, over the port defaults", async () => {
    // The confinement contract keeps per-launch grants attached to the launch
    // that names them: the test action that needs its measured host reads,
    // Mach lookups, pseudo-terminal, job creation, and signal scope carries
    // each one, and a plain launch carries none of them.
    const fake = createFakeSandboxConfinement();
    directories.push(fake.root);
    const recorded: Parameters<typeof fake.confinement.prepare>[0][] = [];
    const children: Array<ReturnType<typeof fakeChild>> = [];
    const spawn = vi.fn(() => {
      const spawned = fakeChild(96);
      children.push(spawned);
      return spawned;
    });
    const port = new RepositoryTestProcessPort({
      platform: "darwin",
      sandboxPath: fake.sandboxPath,
      temporaryDirectory: fake.temporaryDirectory,
      seatbeltHomeDirectory: fake.root,
      seatbeltUsersDirectory: fake.root,
      confinement: {
        prepare: (input) => {
          recorded.push(input);
          return fake.confinement.prepare(input);
        },
      },
      spawn,
      networkEgress: "none",
      literalReadPaths: ["/private/var/select/developer_dir"],
    });
    const granted = port.execute({
      argv: ["/usr/bin/true"],
      cwd: temporaryDirectory(),
      environment: {},
      timeoutMs: 1_000,
      literalReadPaths: ["/Users/octant/Library/Developer/Xcode/SDKToSimulatorIndexMapping.plist"],
      literalMetadataPaths: ["/private/var/tmp"],
      regexReadWritePaths: ["^/private/var/tmp/com\\\\.apple\\\\.launchd\\\\.[^/]+$"],
      machLookupNames: ["com.apple.PowerManagement.control"],
      allowPseudoTty: true,
      allowJobCreation: true,
      allowSignal: true,
    });
    children.at(-1)?.close(0, null);
    await granted;
    const plain = port.execute({
      argv: ["/usr/bin/true"],
      cwd: temporaryDirectory(),
      environment: {},
      timeoutMs: 1_000,
    });
    children.at(-1)?.close(0, null);
    await plain;

    expect(recorded).toHaveLength(2);
    expect(recorded[0]?.extraRules).toEqual(
      expect.arrayContaining([
        '(allow file-read* (literal "/private/var/select/developer_dir"))',
        '(allow file-read* (literal "/Users/octant/Library/Developer/Xcode/SDKToSimulatorIndexMapping.plist"))',
        '(allow file-read-metadata (literal "/private/var/tmp"))',
        '(allow file-read* file-write* (regex #"^/private/var/tmp/com\\\\.apple\\\\.launchd\\\\.[^/]+$"))',
        '(allow mach-lookup (global-name "com.apple.PowerManagement.control"))',
        "(allow pseudo-tty)",
        '(allow file-write* file-ioctl (literal "/dev/ptmx"))',
        '(allow file-write* file-ioctl (regex #"^/dev/ttys[0-9]+$"))',
        "(allow job-creation)",
        "(allow signal)",
      ]),
    );
    expect(recorded[1]?.extraRules).toEqual([
      '(allow file-read* (literal "/private/var/select/developer_dir"))',
    ]);
  });

  it("unions a launch's own write roots onto the port's, so a launch without them carries none", async () => {
    // The Apple screenshot names a host-private captures directory at launch
    // time; the port's wider set and the launch's set both reach the profile,
    // and a launch that names nothing gets only the port's.
    const fake = createFakeSandboxConfinement();
    directories.push(fake.root);
    const recorded: Parameters<typeof fake.confinement.prepare>[0][] = [];
    const children: Array<ReturnType<typeof fakeChild>> = [];
    const spawn = vi.fn(() => {
      const spawned = fakeChild(96);
      children.push(spawned);
      return spawned;
    });
    const port = new RepositoryTestProcessPort({
      platform: "darwin",
      sandboxPath: fake.sandboxPath,
      temporaryDirectory: fake.temporaryDirectory,
      seatbeltHomeDirectory: fake.root,
      seatbeltUsersDirectory: fake.root,
      confinement: {
        prepare: (input) => {
          recorded.push(input);
          return fake.confinement.prepare(input);
        },
      },
      spawn,
      networkEgress: "none",
      additionalWritePaths: [join(fake.root, "port-wide")],
    });
    const granted = port.execute({
      argv: ["/usr/bin/true"],
      cwd: temporaryDirectory(),
      environment: {},
      timeoutMs: 1_000,
      additionalWriteRoots: [join(fake.root, "launch-only")],
    });
    children.at(-1)?.close(0, null);
    await granted;
    const plain = port.execute({
      argv: ["/usr/bin/true"],
      cwd: temporaryDirectory(),
      environment: {},
      timeoutMs: 1_000,
    });
    children.at(-1)?.close(0, null);
    await plain;

    expect(recorded).toHaveLength(2);
    expect(recorded[0]?.additionalWriteRoots).toEqual([
      join(fake.root, "port-wide"),
      join(fake.root, "launch-only"),
    ]);
    expect(recorded[1]?.additionalWriteRoots).toEqual([join(fake.root, "port-wide")]);
  });

  it("forwards simulator control to the confinement only when the caller asks for it", async () => {
    // The Apple toolchain port is the only caller that sets this, and the
    // profile's Simulator rules only exist when it arrives. A regression that
    // drops the forward leaves every Apple command without them while the
    // profile builder keeps working, so the assertion is on what this port
    // hands to confinement rather than on the profile text.
    const recorded: Array<Record<string, unknown>> = [];
    const fake = createFakeSandboxConfinement();
    directories.push(fake.root);
    const recording = {
      prepare: (input: Parameters<typeof fake.confinement.prepare>[0]) => {
        recorded.push(input as unknown as Record<string, unknown>);
        return fake.confinement.prepare(input);
      },
    };

    for (const allowSimulatorControl of [true, false]) {
      const child = fakeChild(97);
      const port = new RepositoryTestProcessPort({
        platform: "darwin",
        sandboxPath: fake.sandboxPath,
        temporaryDirectory: fake.temporaryDirectory,
        seatbeltHomeDirectory: fake.root,
        seatbeltUsersDirectory: fake.root,
        confinement: recording,
        spawn: () => child,
        networkEgress: "none",
        allowSimulatorControl,
      });
      const execution = port.execute({
        argv: ["/usr/bin/true"],
        cwd: temporaryDirectory(),
        environment: {},
        timeoutMs: 1_000,
      });
      child.close(0, null);
      await execution;
    }

    expect(recorded).toHaveLength(2);
    expect(recorded[0]?.allowSimulatorControl).toBe(true);
    expect(recorded[1]?.allowSimulatorControl).toBe(false);
  });

  it("writes and removes a test-runner receipt around a clean exit", async () => {
    const receiptDirectory = temporaryDirectory();
    const child = fakeChild(4321);
    const port = new RepositoryTestProcessPort(
      confinedOptions({
        spawn: () => child,
        receiptDirectory,
        processIdentity: async () => `sha256:${"a".repeat(64)}`,
      }),
    );
    const execution = port.execute({
      argv: ["/usr/bin/test"],
      cwd: "/repo",
      environment: {},
      timeoutMs: 5_000,
    });
    await vi.waitFor(async () => expect(await readdir(receiptDirectory)).toHaveLength(1));
    child.close(0, null);
    await execution;
    await expect(readdir(receiptDirectory)).resolves.toHaveLength(0);
  });

  it("does not report a fast clean exit before its delayed receipt is removed", async () => {
    const receiptDirectory = temporaryDirectory();
    const child = fakeChild(4321);
    let releaseIdentity!: () => void;
    const identityReady = new Promise<string>((resolve) => {
      releaseIdentity = () => resolve(`sha256:${"a".repeat(64)}`);
    });
    const port = new RepositoryTestProcessPort(
      confinedOptions({
        spawn: () => child,
        receiptDirectory,
        processIdentity: async () => identityReady,
      }),
    );
    let settled = false;
    const execution = port
      .execute({
        argv: ["/usr/bin/test"],
        cwd: "/repo",
        environment: {},
        timeoutMs: 5_000,
      })
      .then((result) => {
        settled = true;
        return result;
      });

    child.close(0, null);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(settled).toBe(false);

    releaseIdentity();
    await expect(execution).resolves.toMatchObject({
      termination: "exited",
      cleanupUncertain: false,
    });
    await expect(readdir(receiptDirectory)).resolves.toHaveLength(0);
  });

  it("retains a normal-exit receipt when the detached group survives", async () => {
    const receiptDirectory = temporaryDirectory();
    const child = fakeChild(4321);
    const port = new RepositoryTestProcessPort(
      confinedOptions({
        spawn: () => child,
        receiptDirectory,
        processIdentity: async () => `sha256:${"a".repeat(64)}`,
        processGroupExists: () => true,
        gracefulTimeoutMs: 1,
      }),
    );
    const execution = port.execute({
      argv: ["/usr/bin/test"],
      cwd: "/repo",
      environment: {},
      timeoutMs: 5_000,
    });
    await vi.waitFor(async () => expect(await readdir(receiptDirectory)).toHaveLength(1));
    child.close(0, null);

    await expect(execution).resolves.toMatchObject({
      termination: "exited",
      exitCode: 0,
      cleanupUncertain: true,
    });
    await expect(readdir(receiptDirectory)).resolves.toHaveLength(1);
  });

  it("preserves a fast exit when receipt identity inspection loses the race", async () => {
    const child = fakeChild(4321);
    let releaseIdentity!: () => void;
    const identityReady = new Promise<string>((resolve) => {
      releaseIdentity = () => resolve(`sha256:${"a".repeat(64)}`);
    });
    const port = new RepositoryTestProcessPort(
      confinedOptions({
        spawn: () => child,
        receiptDirectory: temporaryDirectory(),
        processIdentity: async () => identityReady,
      }),
    );
    const execution = port.execute({
      argv: ["/usr/bin/true"],
      cwd: "/repo",
      environment: {},
      timeoutMs: 5_000,
    });
    child.stdout.write("done");
    child.close(0, null);
    await Promise.resolve();
    releaseIdentity();
    await expect(execution).resolves.toMatchObject({
      termination: "exited",
      exitCode: 0,
    });
  });

  it("reports a command's own exit status when it ends before its receipt can read its identity", async () => {
    const child = fakeChild(4321);
    let spawned!: () => void;
    const started = new Promise<void>((resolve) => {
      spawned = resolve;
    });
    const signals: Array<[number, NodeJS.Signals]> = [];
    const port = new RepositoryTestProcessPort(
      confinedOptions({
        spawn: () => {
          spawned();
          return child;
        },
        receiptDirectory: temporaryDirectory(),
        // What the host's identity read answers once the leader has been reaped.
        processIdentity: async () => undefined,
        processGroupExists: () => false,
        killProcessGroup: (pid, signal) => {
          signals.push([pid, signal]);
          child.close(null, signal);
        },
        gracefulTimeoutMs: 1,
      }),
    );
    const execution = port.execute({
      argv: ["/usr/bin/false"],
      cwd: "/repo",
      environment: {},
      timeoutMs: 5_000,
    });
    // The receipt fails first; the close arrives after, once the output drains.
    await started;
    await new Promise((resolve) => setTimeout(resolve, 0));
    child.stdout.write("FINAL_ASSERTION_FAILURE_999\n");
    child.close(1, null);

    const result = await execution;
    expect(result).toMatchObject({ termination: "exited", exitCode: 1, cleanupUncertain: false });
    expect(Buffer.from(result.stdout).toString("utf8")).toBe("FINAL_ASSERTION_FAILURE_999\n");
    expect(signals).toEqual([]);
  });

  it.each([
    { leader: "exited 0", exit: [0, null] },
    { leader: "exited 1", exit: [1, null] },
    { leader: "ended by a signal", exit: [null, "SIGSEGV"] },
    { leader: "status unknown", exit: undefined },
    { leader: "exited 0, receipt write failed", exit: [0, null], writeFails: true },
  ] as const)(
    "fails a check whose leader left something holding its output, with or without a receipt ($leader)",
    async (shape) => {
      const { exit } = shape;
      // `sh -c 'server > /dev/stdout & exit 0'`: the leader exits, and what it
      // started keeps the group and the pipes, so no close comes until a stop.
      const run = async (receipt: "kept" | "failed") => {
        const child = fakeChild(4321);
        let groupAlive = true;
        const signals: Array<[number, NodeJS.Signals]> = [];
        const port = new RepositoryTestProcessPort(
          confinedOptions({
            spawn: () => child,
            receiptDirectory: temporaryDirectory(),
            processIdentity: async () => {
              // Node reaps the leader, and says so, before the identity read finishes.
              if (exit !== undefined) child.emit("exit", exit[0], exit[1]);
              if (receipt === "kept") return `sha256:${"a".repeat(64)}`;
              if ("writeFails" in shape) throw new Error("disk full");
              return undefined;
            },
            processGroupExists: () => groupAlive,
            killProcessGroup: (pid, signal) => {
              signals.push([pid, signal]);
              if (!groupAlive) return;
              groupAlive = false;
              // The close comes after Octant's stop, so its code says nothing about the leader.
              child.close(0, null);
            },
            gracefulTimeoutMs: 20,
          }),
        );
        const result = await port.execute({
          argv: ["/usr/bin/test"],
          cwd: "/repo",
          environment: {},
          timeoutMs: 200,
        });
        return { result, signals };
      };
      const owned = await run("kept");
      const unowned = await run("failed");
      expect(owned.result).toMatchObject({ termination: "timed-out", cleanupUncertain: false });
      // Without a receipt the group is stopped after the grace, not held for the
      // whole timeout, and the check fails as one whose exit status went unread.
      expect(unowned.result).toMatchObject({
        termination: "unavailable",
        exitCode: null,
        launched: true,
        cleanupUncertain: false,
      });
      expect(unowned.signals[0]).toEqual([-4321, "SIGTERM"]);
      // Only an exit is ever read as a pass; neither path gives one.
      expect(owned.result.termination).not.toBe("exited");
      expect(unowned.result.termination).not.toBe("exited");
    },
  );

  it.each([
    { stop: "cancelled", timeoutMs: 5_000, cancelAfterMs: 20 },
    { stop: "timed-out", timeoutMs: 20, cancelAfterMs: undefined },
  ] as const)(
    "lets a $stop run end a command with no receipt during its grace, as it would with one",
    async ({ stop, timeoutMs, cancelAfterMs }) => {
      const child = fakeChild(4321);
      let groupAlive = true;
      const port = new RepositoryTestProcessPort(
        confinedOptions({
          spawn: () => child,
          receiptDirectory: temporaryDirectory(),
          processIdentity: async () => {
            child.emit("exit", 1, null);
            return undefined;
          },
          processGroupExists: () => groupAlive,
          killProcessGroup: () => {
            if (!groupAlive) return;
            groupAlive = false;
            child.close(null, "SIGTERM");
          },
          gracefulTimeoutMs: 2_000,
        }),
      );
      const controller = new AbortController();
      if (cancelAfterMs !== undefined) setTimeout(() => controller.abort(), cancelAfterMs);
      const started = Date.now();
      const result = await port.execute(
        { argv: ["/usr/bin/test"], cwd: "/repo", environment: {}, timeoutMs },
        controller.signal,
      );
      expect(result).toMatchObject({ termination: stop, cleanupUncertain: false });
      expect(Date.now() - started).toBeLessThan(1_000);
    },
  );

  it("lets a command whose group empties during the grace drain its last lines, unsignalled", async () => {
    const child = fakeChild(4321);
    let groupAlive = true;
    const signals: Array<[number, NodeJS.Signals]> = [];
    const port = new RepositoryTestProcessPort(
      confinedOptions({
        spawn: () => child,
        receiptDirectory: temporaryDirectory(),
        processIdentity: async () => {
          child.emit("exit", 1, null);
          setTimeout(() => {
            child.stdout.write("FINAL_ASSERTION_FAILURE_999\n");
            groupAlive = false;
            child.close(1, null);
          }, 5);
          return undefined;
        },
        processGroupExists: () => groupAlive,
        killProcessGroup: (pid, signal) => signals.push([pid, signal]),
        gracefulTimeoutMs: 500,
      }),
    );
    const result = await port.execute({
      argv: ["/usr/bin/test"],
      cwd: "/repo",
      environment: {},
      timeoutMs: 2_000,
    });
    expect(result).toMatchObject({ termination: "exited", exitCode: 1, cleanupUncertain: false });
    expect(Buffer.from(result.stdout).toString("utf8")).toContain("FINAL_ASSERTION_FAILURE_999");
    expect(signals).toEqual([]);
  });

  it("treats a group that is already gone when stopped as stopped, and keeps its last lines", async () => {
    const child = fakeChild(4321);
    let checks = 0;
    const port = new RepositoryTestProcessPort(
      confinedOptions({
        spawn: () => child,
        receiptDirectory: temporaryDirectory(),
        processIdentity: async () => {
          child.emit("exit", 1, null);
          return undefined;
        },
        // Present when looked at, gone by the time it is signalled.
        processGroupExists: () => (checks += 1) === 1,
        killProcessGroup: () => {
          setTimeout(() => {
            child.stdout.write("FINAL_ASSERTION_FAILURE_999\n");
            child.close(1, null);
          }, 5);
          throw Object.assign(new Error("kill ESRCH"), { code: "ESRCH" });
        },
        gracefulTimeoutMs: 1,
      }),
    );
    const result = await port.execute({
      argv: ["/usr/bin/test"],
      cwd: "/repo",
      environment: {},
      timeoutMs: 2_000,
    });
    // It outlasted the grace, so it fails; a group gone at the stop leaves nothing uncertain.
    expect(result).toMatchObject({
      termination: "unavailable",
      launched: true,
      cleanupUncertain: false,
    });
    expect(Buffer.from(result.stdout).toString("utf8")).toContain("FINAL_ASSERTION_FAILURE_999");
  });

  it.each([
    { receipts: "with a receipt directory", receiptDirectory: true },
    { receipts: "without one", receiptDirectory: false },
  ])(
    "reports a spawn that failed after it returned as never started ($receipts)",
    async ({ receiptDirectory }) => {
      const child = fakeFailedSpawn();
      const port = new RepositoryTestProcessPort(
        confinedOptions({
          spawn: () => {
            setTimeout(() => child.emit("error", new Error("spawn ENOENT")), 0);
            return child;
          },
          ...(receiptDirectory ? { receiptDirectory: temporaryDirectory() } : {}),
          processGroupExists: () => false,
          killProcessGroup: vi.fn(),
          gracefulTimeoutMs: 1,
        }),
      );
      const result = await port.execute({
        argv: ["/usr/bin/true"],
        cwd: "/repo",
        environment: {},
        timeoutMs: 5_000,
      });
      expect(result).toMatchObject({ termination: "unavailable", cleanupUncertain: false });
      expect(result.launched).toBeUndefined();
    },
  );

  it("reports uncertain cleanup when receipt persistence fails and the group survives", async () => {
    const child = fakeChild(4321);
    const port = new RepositoryTestProcessPort(
      confinedOptions({
        spawn: () => child,
        receiptDirectory: temporaryDirectory(),
        processIdentity: async () => {
          throw new Error("identity unavailable");
        },
        processGroupExists: () => true,
        killProcessGroup: vi.fn(),
        gracefulTimeoutMs: 1,
      }),
    );
    const execution = port.execute({
      argv: ["/usr/bin/test"],
      cwd: "/repo",
      environment: {},
      timeoutMs: 5_000,
    });
    await expect(execution).resolves.toMatchObject({
      termination: "unavailable",
      cleanupUncertain: true,
      launched: true,
    });
  });

  it("signals a surviving group when a fast-exit receipt attempt fails", async () => {
    const child = fakeChild(4321);
    const signals: Array<[number, NodeJS.Signals]> = [];
    const port = new RepositoryTestProcessPort(
      confinedOptions({
        spawn: () => child,
        receiptDirectory: temporaryDirectory(),
        processIdentity: async () => {
          throw new Error("identity unavailable");
        },
        processGroupExists: () => true,
        killProcessGroup: (pid, signal) => signals.push([pid, signal]),
        gracefulTimeoutMs: 1,
      }),
    );
    const execution = port.execute({
      argv: ["/usr/bin/true"],
      cwd: "/repo",
      environment: {},
      timeoutMs: 5_000,
    });
    child.close(0, null);
    await expect(execution).resolves.toMatchObject({ cleanupUncertain: true });
    await vi.waitFor(() => expect(signals).toContainEqual([-4321, "SIGTERM"]));
  });

  it.each(["timed-out", "cancelled"] as const)(
    "observes %s while receipt persistence is pending",
    async (termination) => {
      const child = fakeChild(4321);
      const receiptDirectory = temporaryDirectory();
      let releaseIdentity!: () => void;
      const identityReady = new Promise<string>((resolve) => {
        releaseIdentity = () => resolve(`sha256:${"a".repeat(64)}`);
      });
      const signals: Array<[number, NodeJS.Signals]> = [];
      const controller = new AbortController();
      const port = new RepositoryTestProcessPort(
        confinedOptions({
          spawn: () => child,
          receiptDirectory,
          processIdentity: async () => identityReady,
          processGroupExists: () => false,
          killProcessGroup: (pid, signal) => {
            signals.push([pid, signal]);
            child.close(null, signal);
          },
          gracefulTimeoutMs: 1,
        }),
      );
      const execution = port.execute(
        { argv: ["/usr/bin/test"], cwd: "/repo", environment: {}, timeoutMs: 1 },
        controller.signal,
      );
      if (termination === "cancelled") controller.abort();

      await expect(execution).resolves.toMatchObject({
        termination,
        cleanupUncertain: false,
      });
      expect(signals[0]).toEqual([-4321, "SIGTERM"]);
      releaseIdentity();
    },
  );

  it("interrupts a cancelled launch first and waits for it to finish before any harsher signal", async () => {
    const child = fakeChild(4321);
    const signals: Array<[number, NodeJS.Signals]> = [];
    const controller = new AbortController();
    const port = new RepositoryTestProcessPort(
      confinedOptions({
        spawn: () => child,
        killProcessGroup: (pid, signal) => {
          signals.push([pid, signal]);
          // The recorder finalizes its file, then exits a moment after SIGINT.
          if (signal === "SIGINT") setTimeout(() => child.close(0, null), 20);
        },
        gracefulTimeoutMs: 1,
        interruptTimeoutMs: 2_000,
      }),
    );
    const execution = port.execute(
      {
        argv: ["/usr/bin/test"],
        cwd: "/repo",
        environment: {},
        timeoutMs: 5_000,
        interruptFirst: true,
      },
      controller.signal,
    );
    controller.abort();

    await expect(execution).resolves.toMatchObject({
      termination: "cancelled",
      cleanupUncertain: false,
    });
    expect(signals).toEqual([[-4321, "SIGINT"]]);
  });

  it("escalates to SIGTERM when an interrupted launch does not exit in time", async () => {
    const child = fakeChild(4321);
    const signals: Array<[number, NodeJS.Signals]> = [];
    const controller = new AbortController();
    const port = new RepositoryTestProcessPort(
      confinedOptions({
        spawn: () => child,
        killProcessGroup: (pid, signal) => {
          signals.push([pid, signal]);
          if (signal === "SIGTERM") child.close(null, signal);
        },
        gracefulTimeoutMs: 1,
        interruptTimeoutMs: 5,
      }),
    );
    const execution = port.execute(
      {
        argv: ["/usr/bin/test"],
        cwd: "/repo",
        environment: {},
        timeoutMs: 5_000,
        interruptFirst: true,
      },
      controller.signal,
    );
    controller.abort();

    await expect(execution).resolves.toMatchObject({ termination: "cancelled" });
    expect(signals.map(([, signal]) => signal)).toEqual(["SIGINT", "SIGTERM"]);
  });

  it("bounds stdout and stderr together while retaining one overflow byte for the runner", async () => {
    const child = fakeChild(4321);
    const port = new RepositoryTestProcessPort(
      confinedOptions({ spawn: vi.fn(() => child), maxOutputBytes: 8 }),
    );

    const execution = port.execute({
      argv: ["/usr/bin/test"],
      cwd: "/repo",
      environment: {},
      timeoutMs: 5_000,
    });
    child.stdout.write("123456");
    child.stderr.write("abcdef");
    child.close(0, null);
    const result = await execution;

    expect(result.stdout.byteLength + result.stderr.byteLength).toBe(9);
    expect(new TextDecoder().decode(result.stdout)).toBe("123456");
    expect(new TextDecoder().decode(result.stderr)).toBe("abc");
  });

  it("keeps the newest output over the bound for a launch that asks for it, without splitting a character", async () => {
    const child = fakeChild(4321);
    const port = new RepositoryTestProcessPort(
      confinedOptions({ spawn: vi.fn(() => child), maxOutputBytes: 8 }),
    );

    const execution = port.execute({
      argv: ["/usr/bin/test"],
      cwd: "/repo",
      environment: {},
      timeoutMs: 5_000,
      outputRetention: "newest",
    });
    child.stdout.write("old line\n");
    child.stderr.write("é");
    child.stdout.write("new line\n");
    child.close(0, null);
    const result = await execution;

    expect(new TextDecoder().decode(result.stdout)).toBe("new line\n");
    expect(result.stderr.byteLength).toBe(0);
    expect(result.parserFailed).toBe(false);

    const split = fakeChild(4322);
    const splitPort = new RepositoryTestProcessPort(
      confinedOptions({ spawn: vi.fn(() => split), maxOutputBytes: 2 }),
    );
    const splitExecution = splitPort.execute({
      argv: ["/usr/bin/test"],
      cwd: "/repo",
      environment: {},
      timeoutMs: 5_000,
      outputRetention: "newest",
    });
    split.stdout.write("aé\nb");
    split.close(0, null);
    const splitResult = await splitExecution;
    // The three bytes kept from "aé\nb" would start inside "é"; the cut drops its rest.
    expect(new TextDecoder().decode(splitResult.stdout)).toBe("\nb");
    expect(splitResult.parserFailed).toBe(false);

    // Dropping a whole chunk that ends inside "é" leaves the next chunk
    // starting with its continuation byte, and no partial cut follows.
    const whole = fakeChild(4323);
    const wholePort = new RepositoryTestProcessPort(
      confinedOptions({ spawn: vi.fn(() => whole), maxOutputBytes: 4 }),
    );
    const wholeExecution = wholePort.execute({
      argv: ["/usr/bin/test"],
      cwd: "/repo",
      environment: {},
      timeoutMs: 5_000,
      outputRetention: "newest",
    });
    whole.stdout.write(new Uint8Array([97, 98, 99, 195]));
    whole.stdout.write(new Uint8Array([169, 120, 120, 120, 120]));
    whole.close(0, null);
    const wholeResult = await wholeExecution;
    expect(new TextDecoder().decode(wholeResult.stdout)).toBe("xxxx");
    expect(wholeResult.parserFailed).toBe(false);

    // With stderr between them, the stdout chunk left starting inside "é" is
    // not the oldest chunk retained, and is repaired all the same.
    const interleaved = fakeChild(4324);
    const interleavedPort = new RepositoryTestProcessPort(
      confinedOptions({ spawn: vi.fn(() => interleaved), maxOutputBytes: 5 }),
    );
    const interleavedExecution = interleavedPort.execute({
      argv: ["/usr/bin/test"],
      cwd: "/repo",
      environment: {},
      timeoutMs: 5_000,
      outputRetention: "newest",
    });
    interleaved.stdout.write(new Uint8Array([97, 98, 99, 195]));
    interleaved.stderr.write(new Uint8Array([119]));
    interleaved.stdout.write(new Uint8Array([169, 120, 120, 120, 120]));
    interleaved.close(0, null);
    const interleavedResult = await interleavedExecution;
    expect(new TextDecoder().decode(interleavedResult.stdout)).toBe("xxxx");
    expect(new TextDecoder().decode(interleavedResult.stderr)).toBe("w");
    expect(interleavedResult.parserFailed).toBe(false);
  });

  it("escalates timeout and cancellation from process-group TERM to KILL", async () => {
    for (const termination of ["timed-out", "cancelled"] as const) {
      const child = fakeChild(4321);
      const signals: Array<[number, NodeJS.Signals]> = [];
      const controller = new AbortController();
      const port = new RepositoryTestProcessPort(
        confinedOptions({
          spawn: () => child,
          killProcessGroup: (pid, signal) => {
            signals.push([pid, signal]);
            if (signal === "SIGKILL") child.close(null, "SIGKILL");
          },
          gracefulTimeoutMs: 1,
        }),
      );
      const execution = port.execute(
        { argv: ["/usr/bin/test"], cwd: "/repo", environment: {}, timeoutMs: 1 },
        controller.signal,
      );
      if (termination === "cancelled") controller.abort();

      await expect(execution).resolves.toMatchObject({
        termination,
        cleanupUncertain: false,
      });
      expect(signals).toEqual([
        [-4321, "SIGTERM"],
        [-4321, "SIGKILL"],
      ]);
    }
  });

  it("reports uncertain cleanup and fails closed on unsupported process-group platforms", async () => {
    const child = fakeChild(4321);
    const receiptDirectory = temporaryDirectory();
    // The receipt write is held until well after cleanup has given up on the
    // group, so an uncertain result reported without waiting for the receipt
    // reaches the assertion with nothing on disk for a restart to reap.
    let releaseIdentity = () => {};
    const identity = new Promise<string>((resolveIdentity) => {
      releaseIdentity = () => resolveIdentity(`sha256:${"a".repeat(64)}`);
    });
    const uncertain = new RepositoryTestProcessPort(
      confinedOptions({
        spawn: () => child,
        killProcessGroup: (_pid, signal) => {
          if (signal === "SIGKILL") setTimeout(releaseIdentity, 50);
        },
        processGroupExists: () => true,
        gracefulTimeoutMs: 1,
        receiptDirectory,
        processIdentity: () => identity,
      }),
    );
    await expect(
      uncertain.execute({ argv: ["/usr/bin/test"], cwd: "/repo", environment: {}, timeoutMs: 1 }),
    ).resolves.toMatchObject({ termination: "timed-out", cleanupUncertain: true });
    await expect(readdir(receiptDirectory)).resolves.toHaveLength(1);

    const spawn = vi.fn();
    const unsupported = new RepositoryTestProcessPort({ platform: "win32", spawn });
    await expect(
      unsupported.execute({ argv: ["C:/test.exe"], cwd: "C:/repo", environment: {}, timeoutMs: 1 }),
    ).resolves.toMatchObject({ termination: "unavailable", cleanupUncertain: false });
    expect(spawn).not.toHaveBeenCalled();

    const unknownSpawn = vi.fn();
    const unknown = new RepositoryTestProcessPort({
      platform: "haiku" as NodeJS.Platform,
      spawn: unknownSpawn,
    });
    await expect(
      unknown.execute({ argv: ["/usr/bin/test"], cwd: "/repo", environment: {}, timeoutMs: 1 }),
    ).resolves.toMatchObject({ termination: "unavailable", cleanupUncertain: false });
    expect(unknownSpawn).not.toHaveBeenCalled();
  });

  it("does not spawn an already-cancelled test and reports invalid output encoding", async () => {
    const spawn = vi.fn();
    const controller = new AbortController();
    controller.abort();
    const cancelled = new RepositoryTestProcessPort(confinedOptions({ spawn }));
    await expect(
      cancelled.execute(
        { argv: ["/usr/bin/test"], cwd: "/repo", environment: {}, timeoutMs: 1_000 },
        controller.signal,
      ),
    ).resolves.toMatchObject({ termination: "cancelled", cleanupUncertain: false });
    expect(spawn).not.toHaveBeenCalled();

    const child = fakeChild(4321);
    const invalid = new RepositoryTestProcessPort(confinedOptions({ spawn: () => child }));
    const execution = invalid.execute({
      argv: ["/usr/bin/test"],
      cwd: "/repo",
      environment: {},
      timeoutMs: 1_000,
    });
    child.stdout.write(new Uint8Array([0xff]));
    child.close(0, null);
    await expect(execution).resolves.toMatchObject({ parserFailed: true });
  });

  it("rejects shell-shaped argv before spawning", async () => {
    const spawn = vi.fn();
    const port = new RepositoryTestProcessPort(confinedOptions({ spawn }));

    for (const argv of [
      ["bash", "-c", "echo unsafe"],
      ["/bin/sh", "script.sh"],
      [process.execPath, "-c", "echo unsafe"],
    ]) {
      await expect(
        port.execute({ argv, cwd: "/repo", environment: {}, timeoutMs: 1_000 }),
      ).resolves.toMatchObject({ termination: "unavailable" });
    }
    expect(spawn).not.toHaveBeenCalled();
  });

  it("runs a harness shell script only as /bin/sh, reading just that script's own directory", async () => {
    const child = fakeChild(95);
    const spawn = vi.fn(() => child);
    const scripts = temporaryDirectory();
    const port = new RepositoryTestProcessPort(
      confinedOptions({ spawn, harnessShellScriptDirectory: scripts }),
    );
    const own = join(scripts, "octant-harness-1");
    mkdirSync(own);
    const script = join(own, "command.sh");
    writeFileSync(script, "echo ran\n");

    const started = vi.fn();
    const combined = vi.fn();
    const execution = port.executeShellScript({
      operationId: "owned-command",
      onStarted: started,
      onCombinedOutput: combined,
      script,
      cwd: temporaryDirectory(),
      environment: {},
      timeoutMs: 1_000,
    });
    await vi.waitFor(() => expect(spawn).toHaveBeenCalled());
    const [, args] = spawn.mock.calls[0] as unknown as [string, string[]];
    expect(args.slice(-2)).toEqual(["/bin/sh", realpathSync(script)]);
    const profile = String(args[1]);
    expect(profile).toContain(`(allow file-read* (subpath "${realpathSync(own)}"))`);
    expect(profile).not.toContain(`(allow file-read* (subpath "${realpathSync(scripts)}"))`);
    expect(profile).not.toContain(`(allow file-write* (subpath "${realpathSync(own)}"))`);
    expect(started).toHaveBeenCalledOnce();
    child.stdout.write("first");
    child.stderr.write("second");
    child.stdout.write("last");
    child.close(0, null);
    await expect(execution).resolves.toMatchObject({ termination: "exited", exitCode: 0 });
    expect(combined).toHaveBeenCalledWith(Buffer.from("firstsecondlast"));
  });

  it("runs a proxied harness script with only its proxy port open, and never from an offline port", async () => {
    const child = fakeChild(96);
    const spawn = vi.fn(() => child);
    const scripts = temporaryDirectory();
    const own = join(scripts, "octant-harness-1");
    mkdirSync(own);
    const script = join(own, "command.sh");
    writeFileSync(script, "curl https://registry.example.com/\n");
    const egressProxy = {
      endpoint: { kind: "loopback", port: 41_234 },
      token: "launch-token",
    } as const;

    const offline = new RepositoryTestProcessPort(
      confinedOptions({ spawn, harnessShellScriptDirectory: scripts, networkEgress: "none" }),
    );
    await expect(
      offline.executeShellScript({
        script,
        cwd: temporaryDirectory(),
        environment: {},
        timeoutMs: 1_000,
        egressProxy,
      }),
    ).resolves.toMatchObject({ termination: "unavailable" });
    expect(spawn).not.toHaveBeenCalled();

    const port = new RepositoryTestProcessPort(
      confinedOptions({ spawn, harnessShellScriptDirectory: scripts }),
    );
    const execution = port.executeShellScript({
      script,
      cwd: temporaryDirectory(),
      environment: {},
      timeoutMs: 1_000,
      egressProxy,
    });
    await vi.waitFor(() => expect(spawn).toHaveBeenCalled());
    const [, args, spawnOptions] = spawn.mock.calls[0] as unknown as [
      string,
      string[],
      { readonly env: Record<string, string> },
    ];
    const profile = String(args[1]);
    expect(profile).toContain('(allow network-outbound (remote ip "localhost:41234"))');
    expect(profile).not.toContain("(allow network*)");
    const proxyUrl = "http://octant:launch-token@127.0.0.1:41234";
    expect(spawnOptions.env).toMatchObject({
      HTTPS_PROXY: proxyUrl,
      https_proxy: proxyUrl,
      HTTP_PROXY: proxyUrl,
      http_proxy: proxyUrl,
      ALL_PROXY: proxyUrl,
      all_proxy: proxyUrl,
      NO_PROXY: "",
      no_proxy: "",
      NODE_USE_ENV_PROXY: "1",
    });
    child.close(0, null);
    await expect(execution).resolves.toMatchObject({ termination: "exited", exitCode: 0 });
  });

  it("refuses a harness shell script outside its own script subdirectory or from a port with none", async () => {
    const spawn = vi.fn();
    const scripts = temporaryDirectory();
    const options = confinedOptions({ spawn, harnessShellScriptDirectory: scripts });
    const outside = temporaryDirectory();
    const outsideScript = join(outside, "command.sh");
    writeFileSync(outsideScript, "echo escaped\n");
    mkdirSync(join(scripts, "octant-harness-1"));
    const linked = join(scripts, "octant-harness-1", "linked.sh");
    symlinkSync(outsideScript, linked);
    const inside = join(scripts, "octant-harness-1", "command.sh");
    writeFileSync(inside, "echo ran\n");
    const atRoot = join(scripts, "command.sh");
    writeFileSync(atRoot, "echo shared\n");
    const cwd = temporaryDirectory();

    const port = new RepositoryTestProcessPort(options);
    for (const script of [
      outsideScript,
      linked,
      atRoot,
      join(scripts, "octant-harness-1", "..", "..", "command.sh"),
      join(scripts, "octant-harness-1"),
      "command.sh",
    ]) {
      await expect(
        port.executeShellScript({ script, cwd, environment: {}, timeoutMs: 1_000 }),
      ).resolves.toMatchObject({ termination: "unavailable" });
    }
    const none = new RepositoryTestProcessPort(confinedOptions({ spawn }));
    await expect(
      none.executeShellScript({ script: inside, cwd, environment: {}, timeoutMs: 1_000 }),
    ).resolves.toMatchObject({ termination: "unavailable" });
    // A script directory a command could write would let it swap a pending script.
    const writable = new RepositoryTestProcessPort({
      ...options,
      harnessShellScriptDirectory: options.temporaryDirectory,
    });
    mkdirSync(join(options.temporaryDirectory, "octant-harness-2"));
    const inWorkDirectory = join(options.temporaryDirectory, "octant-harness-2", "command.sh");
    writeFileSync(inWorkDirectory, "echo ran\n");
    await expect(
      writable.executeShellScript({
        script: inWorkDirectory,
        cwd,
        environment: {},
        timeoutMs: 1_000,
      }),
    ).resolves.toMatchObject({ termination: "unavailable" });
    await expect(
      port.executeShellScript({ script: inside, cwd: scripts, environment: {}, timeoutMs: 1_000 }),
    ).resolves.toMatchObject({ termination: "unavailable" });
    // Naming a script directory does not let the ordinary entry point launch a shell.
    await expect(
      port.execute({ argv: ["/bin/sh", inside], cwd, environment: {}, timeoutMs: 1_000 }),
    ).resolves.toMatchObject({ termination: "unavailable" });
    // The script entry point keeps every other launch check.
    await expect(
      port.executeShellScript({
        script: inside,
        cwd,
        environment: { NODE_OPTIONS: "--require=attacker.js" },
        timeoutMs: 1_000,
      }),
    ).resolves.toMatchObject({ termination: "unavailable" });
    expect(spawn).not.toHaveBeenCalled();
  });

  it("rejects environment entries that can redirect executable loading or credential prompts", async () => {
    for (const name of [
      "PATH",
      "NODE_OPTIONS",
      "LD_PRELOAD",
      "DYLD_INSERT_LIBRARIES",
      "GIT_ASKPASS",
    ]) {
      const spawn = vi.fn();
      const port = new RepositoryTestProcessPort(confinedOptions({ spawn }));
      await expect(
        port.execute({
          argv: [process.execPath, "--version"],
          cwd: "/repo",
          environment: { [name]: "attacker-controlled" },
          timeoutMs: 1_000,
        }),
      ).resolves.toMatchObject({ termination: "unavailable" });
      expect(spawn).not.toHaveBeenCalled();
    }
  });

  it("reads only contained artifacts with a maximum-plus-one probe", async () => {
    const root = temporaryDirectory();
    const outside = temporaryDirectory();
    mkdirSync(join(root, "artifacts"));
    writeFileSync(join(root, "artifacts", "report.bin"), new Uint8Array([1, 2, 3, 4, 5]));
    writeFileSync(join(outside, "secret.bin"), "secret");
    symlinkSync(join(outside, "secret.bin"), join(root, "artifacts", "escape.bin"));
    const port = new RepositoryTestProcessPort(confinedOptions());

    await expect(
      port.readArtifact({
        checkoutRoot: root,
        relativePath: "artifacts/report.bin",
        maximumBytes: 3,
      }),
    ).resolves.toEqual(new Uint8Array([1, 2, 3, 4]));
    await expect(
      port.readArtifact({
        checkoutRoot: root,
        relativePath: "artifacts/missing.bin",
        maximumBytes: 3,
      }),
    ).resolves.toBeUndefined();
    await expect(
      port.readArtifact({
        checkoutRoot: root,
        relativePath: "artifacts/escape.bin",
        maximumBytes: 3,
      }),
    ).rejects.toThrow();
    await expect(
      port.readArtifact({ checkoutRoot: root, relativePath: "../secret.bin", maximumBytes: 3 }),
    ).rejects.toThrow();
    await expect(
      port.readArtifact({ checkoutRoot: root, relativePath: "artifacts", maximumBytes: 3 }),
    ).rejects.toThrow();
  });

  it.skipIf(process.platform === "win32")(
    "refuses an artifact that is a FIFO without waiting for a writer",
    async () => {
      const root = temporaryDirectory();
      mkdirSync(join(root, "artifacts"));
      execFileSync("mkfifo", [join(root, "artifacts", "report.bin")]);
      const port = new RepositoryTestProcessPort(confinedOptions());

      const outcome = await Promise.race([
        port
          .readArtifact({
            checkoutRoot: root,
            relativePath: "artifacts/report.bin",
            maximumBytes: 3,
          })
          .then(() => "read")
          .catch(() => "refused"),
        new Promise<"blocked">((resolve) => setTimeout(() => resolve("blocked"), 2_000)),
      ]);

      expect(outcome).toBe("refused");
    },
  );
});

describe("defaultTemporaryDirectory", () => {
  it("passes over an empty or relative TMPDIR to the first absolute value, else /tmp", () => {
    expect(defaultTemporaryDirectory({ TMPDIR: "", TMP: "/var/tmp/usable" })).toBe(
      "/var/tmp/usable",
    );
    expect(defaultTemporaryDirectory({ TMPDIR: "relative/tmp", TEMP: "/private/tmp" })).toBe(
      "/private/tmp",
    );
    expect(defaultTemporaryDirectory({ TMPDIR: "/var/folders/x/T/" })).toBe("/var/folders/x/T/");
    expect(defaultTemporaryDirectory({})).toBe("/tmp");
  });
});

function temporaryDirectory(): string {
  const directory = mkdtempSync(join(tmpdir(), "octant-repository-test-process-"));
  directories.push(directory);
  return directory;
}

function fakeChild(pid: number) {
  const events = new EventEmitter();
  const child = Object.assign(events, {
    pid,
    stdout: new PassThrough(),
    stderr: new PassThrough(),
    close(code: number | null, signal: NodeJS.Signals | null) {
      child.stdout.end();
      child.stderr.end();
      events.emit("close", code, signal);
    },
  });
  return child;
}

/** A child whose spawn failed after `spawn` returned: no pid, then an `error` event. */
function fakeFailedSpawn() {
  const events = new EventEmitter();
  return Object.assign(events, {
    stdout: new PassThrough(),
    stderr: new PassThrough(),
  });
}
