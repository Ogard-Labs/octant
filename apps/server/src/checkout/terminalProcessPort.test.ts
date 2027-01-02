import { chmod, mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { spawnSync } from "node:child_process";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { createFakeSandboxConfinement } from "../process/fakeSandboxConfinement";
import { nativeSandboxTestDirectory } from "../process/nativeSandboxDirectory.test-support";
import { makeProcessConfinementLive, ProcessConfinementError } from "../process/seatbeltProfile";
import { configureSandboxRestrictionsAuthority } from "../process/sandboxRuntimePolicy";
import { decodeSandboxPolicySelection } from "@octant/contracts/sandbox-policy";
import { buildSandboxScope } from "../../../../scripts/build-sandbox-scope";
import { newestChildren, windowsProgramName } from "../process/windowsProcessTree";
import {
  ensureNodePtySpawnHelperExecutable,
  shellStateEnvironment,
  spawnHostPty,
  TerminalProcessPort,
} from "./terminalProcessPort";

const directories: string[] = [];

afterEach(() => {
  configureSandboxRestrictionsAuthority(undefined);
  vi.unstubAllEnvs();
  for (const directory of directories.splice(0)) {
    rmSync(directory, { recursive: true, force: true });
  }
});

function confinedOptions(overrides: ConstructorParameters<typeof TerminalProcessPort>[0] = {}) {
  const fake = createFakeSandboxConfinement();
  directories.push(fake.root);
  return {
    confinement: fake.confinement,
    temporaryDirectory: fake.temporaryDirectory,
    platform: "darwin" as const,
    ...overrides,
  };
}

describe("TerminalProcessPort", () => {
  it("on Windows names each shell's newest child from one listing, and a name it cannot trust as nothing", () => {
    expect(
      newestChildren(
        "4242 conhost.exe\r\n4242 node.exe\r\n5151 python.exe\r\n77 vim.exe\r\n",
        [4242, 5151],
      ),
    ).toEqual(
      new Map([
        [4242, "node"],
        [5151, "python"],
      ]),
    );
    expect(windowsProgramName("C:\\Program Files\\nodejs\\node.exe")).toBe("node");
    expect(windowsProgramName("")).toBeUndefined();
    expect(windowsProgramName("bad name; rm")).toBeUndefined();
  });

  it.skipIf(
    (process.platform !== "linux" && process.platform !== "darwin") ||
      (process.platform === "linux" && !existsSync("/usr/bin/bwrap")),
  )(
    "confines a Full access terminal's real writes under Strict and leaves an explicit Strict-off terminal native",
    async () => {
      const base = nativeSandboxTestDirectory("octant-terminal-policy-");
      directories.push(base);
      const project = join(base, "project"),
        work = join(base, "work"),
        authority = join(base, "authority"),
        external = join(base, "external"),
        shared = join(base, "shared");
      for (const path of [project, work, authority, external, shared])
        mkdirSync(path, { mode: 0o700 });
      if (process.platform === "darwin") {
        const executable = join(base, "octant-sandbox-scope");
        await buildSandboxScope(undefined, executable, process.arch === "x64" ? "x86_64" : "arm64");
        vi.stubEnv("OCTANT_SANDBOX_SCOPE_PATH", executable);
      }
      const selection = decodeSandboxPolicySelection({
        policy: {
          schemaVersion: 1,
          revision: 1,
          filesystem: { readOnlyRoots: [], readWriteRoots: [shared], protectedPaths: [] },
          network: "deny",
          hostServices: "blocked",
          credentials: "existing-policy",
        },
        context: {
          root: project,
          hostId: "host",
          projectId: "20000000-0000-4000-8000-000000000001",
          checkoutId: "checkout",
          sessionId: "terminal-native",
          provider: "terminal",
        },
      });
      configureSandboxRestrictionsAuthority({
        active: () => selection,
        validateSelection: (value) => value === selection,
        beginTurn: () => ({ status: "refused", message: "unused" }),
        storageDirectory: () => authority,
        deny: () => undefined,
        registerCleanup: () => () => undefined,
      });
      const port = new TerminalProcessPort({
        confinement: makeProcessConfinementLive(),
        temporaryDirectory: work,
        shellStateDirectory: join(base, "state"),
        networkEgress: "none",
      });
      const run = async (strict: boolean) => {
        const handle = port.start({
          shell: "/bin/sh",
          cwd: project,
          stateScope: "project:native",
          strict,
          ...(strict ? { sandboxPolicy: selection } : {}),
          executionPolicy: "full-access",
          command: `if printf x > '${join(external, "outside")}'; then printf outside-allowed; else printf outside-denied; fi; printf durable > '${join(project, "allowed")}'; printf granted > '${join(shared, "allowed")}'; printf terminal-done`,
          additionalReadRoots: [external],
          environment: { PATH: "/usr/bin:/bin", HOME: project },
          columns: 80,
          rows: 24,
        });
        let output = "";
        handle.onData((chunk) => {
          output += chunk;
        });
        const exited = new Promise<number>((resolve) =>
          handle.onExit(({ exitCode }) => resolve(exitCode)),
        );
        try {
          await handle.receiptReady;
          expect(await exited).toBe(0);
          return output;
        } finally {
          await handle.close();
        }
      };
      expect(await run(true)).toContain("outside-denied");
      expect(existsSync(join(external, "outside"))).toBe(false);
      expect(await readFile(join(project, "allowed"), "utf8")).toBe("durable");
      expect(await readFile(join(shared, "allowed"), "utf8")).toBe("granted");
      expect(await run(false)).toContain("outside-allowed");
      expect(await readFile(join(external, "outside"), "utf8")).toBe("x");
    },
    30_000,
  );
  it("runs a saved command as the process and reports its exit code without terminal input", async () => {
    const directory = mkdtempSync(join(tmpdir(), "octant-action-process-"));
    directories.push(directory);
    const handle = new TerminalProcessPort(confinedOptions()).start({
      shell: "/bin/sh",
      command: "printf action-ready; exit 7",
      cwd: directory,
      stateScope: "saved-action",
      environment: { PATH: "/usr/bin:/bin", HOME: directory },
      columns: 80,
      rows: 24,
    });
    let output = "";
    let exitCode: number | undefined;
    handle.onData((data) => {
      output += data;
    });
    handle.onExit((result) => {
      exitCode = result.exitCode;
    });
    try {
      await handle.receiptReady;
      await vi.waitFor(() => expect(exitCode).toBe(7));
      expect(output).toContain("action-ready");
    } finally {
      await handle.close();
    }
  });

  it("reports only live terminal roots whose process identity still matches", async () => {
    const pty = fakePty();
    const identity = vi.fn(async () => "original");
    const port = new TerminalProcessPort(
      confinedOptions({ spawn: () => pty, processIdentity: identity }),
    );
    const handle = port.start({
      shell: "/bin/zsh",
      cwd: tmpdir(),
      stateScope: "ownership",
      environment: {},
      columns: 80,
      rows: 24,
    });
    await handle.receiptReady;
    expect(await port.ownedProcessRoots()).toEqual(new Set([pty.pid]));
    identity.mockResolvedValue("replacement");
    expect(await port.ownedProcessRoots()).toEqual(new Set());
    identity.mockResolvedValue("original");
    for (const [listener] of pty.onExit.mock.calls) listener({ exitCode: 0 });
    expect(await port.ownedProcessRoots()).toEqual(new Set());
  });

  it("executes commands through the runtime PTY instead of only echoing terminal input", async () => {
    const handle = new TerminalProcessPort(confinedOptions()).start({
      shell: process.platform === "darwin" ? "/bin/zsh" : "/bin/sh",
      cwd: tmpdir(),
      stateScope: "repo_test",
      environment: {
        HOME: process.env.HOME ?? tmpdir(),
        PATH: process.env.PATH ?? "/usr/bin:/bin",
        TERM: "dumb",
      },
      columns: 80,
      rows: 24,
    });
    let output = "";
    handle.onData((data) => {
      output += data;
    });
    try {
      await handle.receiptReady;
      handle.write(`printf '%s\\n' "$((1729+1))"\r`);
      // The shell reads the person's own start-up files first, which takes seconds under load.
      await vi.waitFor(() => expect(output).toContain("1730"), { timeout: 15_000 });
      handle.write(`printf '%s\\n' "$TERM"\r`);
      await vi.waitFor(() => expect(output).toContain("xterm-256color"), { timeout: 3_000 });
    } finally {
      await handle.close();
    }
  });

  it("repairs a non-executable macOS node-pty spawn helper before launch", async () => {
    const packageRoot = await mkdtemp(join(tmpdir(), "octant-node-pty-"));
    const nativeDirectory = join(packageRoot, "prebuilds", "darwin-arm64");
    const helperPath = join(nativeDirectory, "spawn-helper");
    try {
      await mkdir(nativeDirectory, { recursive: true });
      await writeFile(join(nativeDirectory, "pty.node"), "native placeholder");
      await writeFile(helperPath, "helper placeholder", { mode: 0o644 });
      await chmod(helperPath, 0o644);

      ensureNodePtySpawnHelperExecutable({
        packageRoot,
        platform: "darwin",
        architecture: "arm64",
      });

      expect((await stat(helperPath)).mode & 0o111).toBe(0o111);
    } finally {
      await rm(packageRoot, { recursive: true, force: true });
    }
  });

  it("spawns the shell through Seatbelt with bounded geometry and environment", () => {
    const pty = fakePty();
    const spawn = vi.fn(() => pty);
    const fake = createFakeSandboxConfinement();
    directories.push(fake.root);
    const shellStateDirectory = join(fake.root, "terminal-shell");
    const port = new TerminalProcessPort({
      spawn,
      killProcessGroup: vi.fn(),
      confinement: fake.confinement,
      temporaryDirectory: fake.temporaryDirectory,
      shellStateDirectory,
      networkEgress: "none",
      platform: "darwin",
    });

    port.start({
      shell: "/bin/zsh",
      cwd: "/private/repo",
      stateScope: "repo_test",
      environment: { PATH: "/usr/bin", OCTANT_TOKEN: "secret", LANG: "nb_NO.UTF-8" },
      columns: 120,
      rows: 40,
    });

    // The shell keeps its history and prompt caches in the Octant-owned state
    // directory of its own bound root instead of failing against the read-only
    // home or sharing one history with every other repository.
    const stateDirectory = launchedStateDirectory(spawn);
    const launchedEnvironment = (
      spawn.mock.calls[0] as unknown as [string, string[], { env: EnvRecord }]
    )[2].env;
    expect(dirname(stateDirectory)).toBe(shellStateDirectory);
    expect(launchedEnvironment.DISABLE_AUTO_UPDATE).toBe("true");
    expect(launchedEnvironment.PROMPT_EOL_MARK).toBe("");
    expect(launchedEnvironment.DISABLE_UPDATE_PROMPT).toBe("true");
    expect(spawn).toHaveBeenCalledWith(
      fake.sandboxPath,
      expect.arrayContaining(["-p", "--", "/bin/zsh"]),
      {
        name: "xterm-256color",
        cwd: "/private/repo",
        env: {
          ...shellStateEnvironment(stateDirectory),
          PATH: "/usr/bin",
          OCTANT_TOKEN: "secret",
          LANG: "nb_NO.UTF-8",
        },
        cols: 120,
        rows: 40,
      },
    );
    expect(existsSync(stateDirectory)).toBe(true);
    const profile = launchedProfile(spawn);
    expect(profile).toContain("(deny default)");
    expect(profile).toContain('(allow file-ioctl (regex #"^/dev/ttys[0-9]+$"))');
    expect(profile).toContain("(allow pseudo-tty)");
    // `/usr/bin/git` finds the developer tools through these two links.
    expect(profile).toContain('(allow file-read* (literal "/private/var/select/developer_dir"))');
    expect(profile).toContain('(allow file-read* (literal "/private/var/db/xcode_select_link"))');
    expect(profile).toContain(`(allow file-write* (subpath "${realpathSync(stateDirectory)}"))`);
    expect(profile).not.toContain("(allow network*)");
  });

  it("lets the login shell read its configuration and version-manager homes but never credential homes", () => {
    const pty = fakePty();
    const spawn = vi.fn(() => pty);
    const fake = createFakeSandboxConfinement();
    directories.push(fake.root);
    // The fake confinement's home is its root: a rc, the framework it
    // sources, and a credential directory beside them.
    writeFileSync(join(fake.root, ".zshrc"), "source ~/.oh-my-zsh/oh-my-zsh.sh\n");
    mkdirSync(join(fake.root, ".oh-my-zsh"));
    writeFileSync(join(fake.root, ".oh-my-zsh", "oh-my-zsh.sh"), "# framework\n");
    mkdirSync(join(fake.root, ".ssh"));
    writeFileSync(join(fake.root, ".ssh", "id_ed25519"), "secret\n");
    // A version manager's shims resolve to toolchains elsewhere in its home,
    // beside credential homes that must stay denied.
    mkdirSync(join(fake.root, ".local", "share", "mise", "shims"), { recursive: true });
    mkdirSync(join(fake.root, ".aws"));
    writeFileSync(join(fake.root, ".aws", "credentials"), "secret\n");
    mkdirSync(join(fake.root, ".config", "mise"), { recursive: true });
    writeFileSync(join(fake.root, ".config", "mise", "config.toml"), "[tools]\n");
    mkdirSync(join(fake.root, ".config", "gh"), { recursive: true });
    writeFileSync(join(fake.root, ".config", "gh", "hosts.yml"), "secret\n");
    const port = new TerminalProcessPort({
      spawn,
      killProcessGroup: vi.fn(),
      confinement: fake.confinement,
      temporaryDirectory: fake.temporaryDirectory,
      shellStateDirectory: join(fake.root, "terminal-shell"),
      seatbeltHomeDirectory: fake.root,
      networkEgress: "none",
      platform: "darwin",
    });

    port.start({
      shell: "/bin/zsh",
      cwd: "/private/repo",
      stateScope: "repo_test",
      environment: { PATH: "/usr/bin" },
      columns: 80,
      rows: 24,
    });

    const home = realpathSync(fake.root);
    const profile = launchedProfile(spawn);
    expect(profile).toContain(`(allow file-read* (subpath "${join(home, ".zshrc")}"))`);
    expect(profile).toContain(`(allow file-read* (subpath "${join(home, ".oh-my-zsh")}"))`);
    expect(profile).toContain(`(allow file-read* (subpath "${join(home, ".local/share/mise")}"))`);
    expect(profile).not.toContain(
      `(allow file-write* (subpath "${join(home, ".local/share/mise")}"))`,
    );
    for (const credentials of [".ssh", ".aws", ".config/gh"]) {
      expect(profile).toContain(`(deny file-read* (subpath "${join(home, credentials)}"))`);
      expect(profile).not.toContain(`(allow file-read* (subpath "${join(home, credentials)}"))`);
    }
    expect(profile).not.toContain(`(allow file-write* (subpath "${join(home, ".zshrc")}"))`);
    expect(launchedCall(spawn)[1]).toEqual(expect.arrayContaining(["--", "/bin/zsh", "-l"]));
  });

  it("lets the shell read the launcher a Browser grant adds, and only to read", () => {
    const pty = fakePty();
    const spawn = vi.fn(() => pty);
    const fake = createFakeSandboxConfinement();
    directories.push(fake.root);
    // Inside the confinement's home, which it otherwise hides.
    const launcher = join(
      fake.root,
      "Applications",
      "Octant.app",
      "Contents",
      "Resources",
      "terminal-launcher",
    );
    mkdirSync(launcher, { recursive: true });
    const port = new TerminalProcessPort({
      spawn,
      killProcessGroup: vi.fn(),
      confinement: fake.confinement,
      temporaryDirectory: fake.temporaryDirectory,
      shellStateDirectory: join(fake.root, "terminal-shell"),
      seatbeltHomeDirectory: fake.root,
      networkEgress: "allow",
      platform: "darwin",
    });

    port.start({
      shell: "/bin/zsh",
      cwd: "/private/repo",
      stateScope: "repo_test",
      environment: { PATH: `${launcher}:/usr/bin` },
      columns: 80,
      rows: 24,
      additionalReadRoots: [launcher],
    });

    const profile = launchedProfile(spawn);
    const resolved = realpathSync(launcher);
    expect(profile).toContain(`(allow file-read* (subpath "${resolved}"))`);
    expect(profile).not.toContain(`(allow file-write* (subpath "${resolved}"))`);
    expect(profile).not.toContain(
      `(deny file-read* (subpath "${join(realpathSync(fake.root), "Applications")}"))`,
    );
  });

  it("lets the shell read and write an extra folder of the Project as it does its start folder", () => {
    const pty = fakePty();
    const spawn = vi.fn(() => pty);
    const fake = createFakeSandboxConfinement();
    directories.push(fake.root);
    const extra = join(fake.root, "project-notes");
    mkdirSync(extra, { recursive: true });
    const port = new TerminalProcessPort({
      spawn,
      killProcessGroup: vi.fn(),
      confinement: fake.confinement,
      temporaryDirectory: fake.temporaryDirectory,
      shellStateDirectory: join(fake.root, "terminal-shell"),
      seatbeltHomeDirectory: fake.root,
      networkEgress: "allow",
      platform: "darwin",
    });

    port.start({
      shell: "/bin/zsh",
      cwd: "/private/repo",
      stateScope: "repo_test",
      environment: { PATH: "/usr/bin" },
      columns: 80,
      rows: 24,
      extraFolders: [extra],
    });

    const resolved = realpathSync(extra);
    const profile = launchedProfile(spawn);
    expect(profile).toContain(`(allow file-read* (subpath "${resolved}"))`);
    expect(profile).toContain(`(allow file-write* (subpath "${resolved}"))`);
  });

  it("refuses to start a Plan mode terminal rather than spawning a writable shell", () => {
    const spawn = vi.fn(() => fakePty());
    const fake = createFakeSandboxConfinement();
    directories.push(fake.root);
    const port = new TerminalProcessPort({
      spawn,
      killProcessGroup: vi.fn(),
      confinement: fake.confinement,
      temporaryDirectory: fake.temporaryDirectory,
      shellStateDirectory: join(fake.root, "terminal-shell"),
      platform: "darwin",
    });

    expect(() =>
      port.start({
        shell: "/bin/zsh",
        cwd: "/private/repo",
        stateScope: "repo_test",
        environment: { PATH: "/usr/bin" },
        columns: 80,
        rows: 24,
        executionPolicy: "plan",
      }),
    ).toThrow(ProcessConfinementError);
    expect(spawn).not.toHaveBeenCalled();
  });

  it("keeps shell history and caches separate for every bound root", async () => {
    const fake = createFakeSandboxConfinement();
    directories.push(fake.root);
    const shellStateDirectory = join(fake.root, "terminal-shell");
    const first = await mkdtemp(join(fake.root, "checkout-a-"));
    const second = await mkdtemp(join(fake.root, "checkout-b-"));
    const launch = (cwd: string, stateScope = "repo_a") => {
      const spawn = vi.fn(() => fakePty());
      new TerminalProcessPort({
        spawn,
        killProcessGroup: vi.fn(),
        confinement: fake.confinement,
        temporaryDirectory: fake.temporaryDirectory,
        shellStateDirectory,
        platform: "darwin",
      }).start({ shell: "/bin/zsh", cwd, stateScope, environment: {}, columns: 80, rows: 24 });
      return {
        stateDirectory: launchedStateDirectory(spawn),
        profile: launchedProfile(spawn),
        environment: (spawn.mock.calls[0] as unknown as [string, string[], { env: EnvRecord }])[2]
          .env,
      };
    };

    const a = launch(first);
    const b = launch(second);

    // One Project's confined shell can neither read nor write the other's
    // history, where command lines can carry secrets.
    expect(a.stateDirectory).not.toBe(b.stateDirectory);
    expect(dirname(a.stateDirectory)).toBe(shellStateDirectory);
    expect(dirname(b.stateDirectory)).toBe(shellStateDirectory);
    expect(a.environment.HISTFILE).toBe(join(a.stateDirectory, "zsh_history"));
    expect(b.environment.HISTFILE).toBe(join(b.stateDirectory, "zsh_history"));
    for (const [own, other] of [
      [a, b],
      [b, a],
    ] as const) {
      expect(own.profile).toContain(
        `(allow file-write* (subpath "${realpathSync(own.stateDirectory)}"))`,
      );
      for (const permission of ["file-read*", "file-write*"]) {
        expect(own.profile).not.toContain(
          `(allow ${permission} (subpath "${realpathSync(other.stateDirectory)}"))`,
        );
      }
      // The shared base is never itself an allow root, and it is denied as a
      // whole so a sibling created after this profile was generated is out of
      // reach too — not just the siblings that existed at generation time.
      for (const permission of ["file-read*", "file-write*"]) {
        expect(own.profile).not.toContain(
          `(allow ${permission} (subpath "${realpathSync(shellStateDirectory)}"))`,
        );
      }
      expect(own.profile).toContain(
        `(deny file-read* (subpath "${realpathSync(shellStateDirectory)}"))`,
      );
      // The base can sit under an ancestor that is itself writable, so the
      // write side needs the same stable denial.
      expect(own.profile).toContain(
        `(deny file-write* (subpath "${realpathSync(shellStateDirectory)}"))`,
      );
      expect(
        own.profile.indexOf(`(deny file-write* (subpath "${realpathSync(shellStateDirectory)}"))`),
      ).toBeLessThan(
        own.profile.indexOf(`(allow file-write* (subpath "${realpathSync(own.stateDirectory)}"))`),
      );
      expect(
        own.profile.indexOf(`(deny file-read* (subpath "${realpathSync(shellStateDirectory)}"))`),
      ).toBeLessThan(
        own.profile.indexOf(`(allow file-read* (subpath "${realpathSync(own.stateDirectory)}"))`),
      );
    }

    // A path is reusable: remove a repository and create an unrelated one in
    // its place and the new shell must not inherit the old one's history.
    expect(launch(first, "repo_b").stateDirectory).not.toBe(a.stateDirectory);
    expect(launch(first).stateDirectory).toBe(a.stateDirectory);
  });

  it.skipIf(process.platform !== "darwin")(
    "lets shell startup create its caches while keeping sibling terminal state private",
    () => {
      const fake = createFakeSandboxConfinement();
      directories.push(fake.root);
      const shellStateDirectory = join(fake.root, "host-state", "code", "terminal-shell");
      const checkout = join(fake.root, "checkout");
      mkdirSync(checkout);
      const spawn = vi.fn(() => fakePty());
      new TerminalProcessPort({
        spawn,
        killProcessGroup: vi.fn(),
        confinement: fake.confinement,
        temporaryDirectory: fake.temporaryDirectory,
        shellStateDirectory,
        seatbeltHomeDirectory: fake.root,
        platform: "darwin",
      }).start({
        shell: "/bin/zsh",
        cwd: checkout,
        stateScope: "repo_test",
        environment: {},
        columns: 80,
        rows: 24,
      });
      const profile = launchedProfile(spawn);
      const ownCache = join(launchedStateDirectory(spawn), "cache", "zsh");
      const run = (command: string, args: ReadonlyArray<string>) =>
        spawnSync("/usr/bin/sandbox-exec", ["-p", profile, "--", command, ...args], {
          encoding: "utf8",
        });
      const cacheSetup = run("/bin/mkdir", ["-p", ownCache]);
      expect(cacheSetup.stderr).toBe("");
      expect(cacheSetup.status).toBe(0);
      expect(existsSync(ownCache)).toBe(true);

      const sibling = join(shellStateDirectory, "another-repository");
      mkdirSync(sibling);
      const history = join(sibling, "history");
      writeFileSync(history, "private terminal history\n");
      expect(run("/bin/ls", [shellStateDirectory]).status).not.toBe(0);
      expect(run("/bin/cat", [history]).status).not.toBe(0);
      expect(run("/usr/bin/touch", [join(sibling, "changed")]).status).not.toBe(0);
    },
  );

  it("starts the shell through bubblewrap on Linux", () => {
    const pty = fakePty();
    const spawn = vi.fn(() => pty);
    const root = realpathSync(mkdtempSync(join(tmpdir(), "octant-linux-terminal-")));
    directories.push(root);
    const bwrapPath = join(root, "bwrap");
    writeFileSync(bwrapPath, '#!/bin/sh\nexec "$@"\n', { mode: 0o700 });
    chmodSync(bwrapPath, 0o700);
    const temporaryDirectory = join(root, "tmp");
    const shellStateDirectory = join(root, "terminal-shell");
    const cwd = join(root, "repo");
    mkdirSync(temporaryDirectory);
    mkdirSync(cwd);
    // The shell's HOME is its state directory on Linux, so the person's
    // configuration and version-manager homes are never bound into it.
    const home = join(root, "home");
    mkdirSync(join(home, ".local", "share", "mise"), { recursive: true });
    writeFileSync(join(home, ".zshrc"), "# rc\n");
    const port = new TerminalProcessPort({
      spawn,
      killProcessGroup: vi.fn(),
      confinement: makeProcessConfinementLive({ platform: "linux", sandboxPath: bwrapPath }),
      temporaryDirectory,
      shellStateDirectory,
      seatbeltHomeDirectory: home,
      networkEgress: "none",
      platform: "linux",
    });

    port.start({
      shell: "/bin/bash",
      cwd,
      stateScope: "repo_test",
      environment: {},
      columns: 80,
      rows: 24,
    });

    expect(spawn).toHaveBeenCalledWith(
      bwrapPath,
      expect.arrayContaining(["--", "/bin/bash", "-l"]),
      expect.objectContaining({ cwd }),
    );
    expect(launchedCall(spawn)[1]).not.toContain("--new-session");
    expect(launchedCall(spawn)[2].env.HOME).toBe(launchedStateDirectory(spawn));
    expect(launchedCall(spawn)[1].some((argument) => String(argument).startsWith(home))).toBe(
      false,
    );
  });

  it("fails closed when Seatbelt confinement is unavailable", () => {
    expect(() =>
      new TerminalProcessPort({
        platform: "linux",
        sandboxPath: join(tmpdir(), "missing-bwrap"),
        spawn: vi.fn(),
      }).start({
        shell: "/bin/sh",
        cwd: tmpdir(),
        stateScope: "repo_test",
        environment: {},
        columns: 80,
        rows: 24,
      }),
    ).toThrow(ProcessConfinementError);
  });

  it.each([
    ["none", {}, "en_US.UTF-8"],
    ["only empty ones", { LANG: "", LC_ALL: "" }, "en_US.UTF-8"],
    ["the person's own", { LANG: "nb_NO.UTF-8" }, "nb_NO.UTF-8"],
    ["only a character set", { LC_CTYPE: "UTF-8" }, undefined],
  ])(
    "gives a macOS shell a UTF-8 locale when the app inherited %s",
    (_inherited, environment: Readonly<Record<string, string>>, expected) => {
      const pty = fakePty();
      const spawn = vi.fn(() => pty);
      new TerminalProcessPort({ spawn, killProcessGroup: vi.fn(), platform: "darwin" }).start({
        shell: "/bin/zsh",
        cwd: "/repo",
        stateScope: "repo_test",
        environment,
        columns: 80,
        rows: 24,
        strict: false,
      });

      expect(launchedCall(spawn)[2].env.LANG).toBe(expected);
    },
  );

  it("starts a terminal whose host environment carries lowercase proxy names", () => {
    const pty = fakePty();
    const spawn = vi.fn(() => pty);
    // Outside Strict a provider terminal takes the person's own environment,
    // where curl-style proxies are spelled in lowercase.
    new TerminalProcessPort({ spawn, killProcessGroup: vi.fn(), platform: "linux" }).start({
      shell: "/bin/bash",
      cwd: "/repo",
      stateScope: "repo_test",
      environment: { http_proxy: "http://proxy.internal:3128", no_proxy: "localhost" },
      columns: 80,
      rows: 24,
      strict: false,
    });

    expect(launchedCall(spawn)[2].env).toMatchObject({
      http_proxy: "http://proxy.internal:3128",
      no_proxy: "localhost",
    });
    expect(() =>
      new TerminalProcessPort({ spawn, killProcessGroup: vi.fn(), platform: "linux" }).start({
        shell: "/bin/bash",
        cwd: "/repo",
        stateScope: "repo_test",
        environment: { "BAD=NAME": "x" },
        columns: 80,
        rows: 24,
        strict: false,
      }),
    ).toThrow("Terminal environment is invalid.");
  });

  it("bounds input and geometry before invoking the PTY", () => {
    const pty = fakePty();
    const handle = new TerminalProcessPort(confinedOptions({ spawn: () => pty })).start({
      shell: "/bin/zsh",
      cwd: "/repo",
      stateScope: "repo_test",
      environment: {},
      columns: 80,
      rows: 24,
    });

    expect(() => handle.write("x".repeat(65_537))).toThrow();
    expect(() => handle.resize(0, 24)).toThrow();
    expect(() => handle.resize(80, 501)).toThrow();
    expect(pty.write).not.toHaveBeenCalled();
  });

  it("escalates TERM to verified process-group KILL without broad process names", async () => {
    const pty = fakePty();
    const signals: Array<[number, NodeJS.Signals]> = [];
    const waits = [false, true];
    const port = new TerminalProcessPort(
      confinedOptions({
        spawn: () => pty,
        killProcessGroup: vi.fn((pid, signal) => signals.push([pid, signal])),
        waitForExit: vi.fn(async () => waits.shift() ?? true),
      }),
    );
    const handle = port.start({
      shell: "/bin/zsh",
      cwd: "/repo",
      stateScope: "repo_test",
      environment: {},
      columns: 80,
      rows: 24,
    });

    await handle.close();

    expect(signals).toEqual([
      [-4321, "SIGTERM"],
      [-4321, "SIGKILL"],
    ]);
  });

  it("observes a PTY that exits while the graceful-exit listener is installed", async () => {
    const pty = fakePty();
    pty.onExit.mockImplementation((listener) => {
      listener({ exitCode: 0 });
      return { dispose: vi.fn() };
    });
    const killProcessGroup = vi.fn();
    const handle = new TerminalProcessPort(
      confinedOptions({ spawn: () => pty, killProcessGroup }),
    ).start({
      shell: "/bin/zsh",
      cwd: "/repo",
      stateScope: "repo_test",
      environment: {},
      columns: 80,
      rows: 24,
    });

    await expect(handle.close()).resolves.toBeUndefined();
    expect(killProcessGroup).toHaveBeenCalledOnce();
  });

  it("treats a process group that exits before TERM as already closed", async () => {
    const pty = fakePty();
    const waitForExit = vi.fn(async () => true);
    const killProcessGroup = vi.fn(() => {
      throw Object.assign(new Error("No such process"), { code: "ESRCH" });
    });
    const handle = new TerminalProcessPort(
      confinedOptions({
        spawn: () => pty,
        killProcessGroup,
        waitForExit,
      }),
    ).start({
      shell: "/bin/zsh",
      cwd: "/repo",
      stateScope: "repo_test",
      environment: {},
      columns: 80,
      rows: 24,
    });

    await expect(handle.close()).resolves.toBeUndefined();
    expect(killProcessGroup).toHaveBeenCalledWith(-4321, "SIGTERM");
    expect(waitForExit).not.toHaveBeenCalled();
  });

  it("treats a process group that exits before KILL as already closed", async () => {
    const pty = fakePty();
    const killProcessGroup = vi.fn((_pid: number, signal: NodeJS.Signals) => {
      if (signal === "SIGKILL") {
        throw Object.assign(new Error("No such process"), { code: "ESRCH" });
      }
    });
    const handle = new TerminalProcessPort(
      confinedOptions({
        spawn: () => pty,
        killProcessGroup,
        waitForExit: async () => false,
      }),
    ).start({
      shell: "/bin/zsh",
      cwd: "/repo",
      stateScope: "repo_test",
      environment: {},
      columns: 80,
      rows: 24,
    });

    await expect(handle.close()).resolves.toBeUndefined();
    expect(killProcessGroup).toHaveBeenCalledTimes(2);
  });

  it("writes a durable identity receipt for restart reconciliation", async () => {
    const receiptDirectory = await mkdtemp(join(tmpdir(), "octant-terminal-receipts-"));
    try {
      const pty = fakePty();
      const handle = new TerminalProcessPort(
        confinedOptions({
          spawn: () => pty,
          receiptDirectory,
          processIdentity: async () => `sha256:${"a".repeat(64)}`,
        }),
      ).start({
        shell: "/bin/zsh",
        cwd: "/repo",
        stateScope: "repo_test",
        environment: {},
        columns: 80,
        rows: 24,
      });
      await handle.receiptReady;
      const files = await readdir(receiptDirectory);
      expect(files).toHaveLength(1);
      expect(JSON.parse(await readFile(join(receiptDirectory, files[0]!), "utf8"))).toMatchObject({
        pid: 4321,
        processIdentity: `sha256:${"a".repeat(64)}`,
      });
    } finally {
      await rm(receiptDirectory, { recursive: true, force: true });
    }
  });

  it("removes the receipt when the PTY exits cleanly", async () => {
    const receiptDirectory = await mkdtemp(join(tmpdir(), "octant-terminal-receipts-"));
    try {
      const pty = fakePty();
      const handle = new TerminalProcessPort(
        confinedOptions({
          spawn: () => pty,
          receiptDirectory,
          processIdentity: async () => `sha256:${"a".repeat(64)}`,
        }),
      ).start({
        shell: "/bin/zsh",
        cwd: "/repo",
        stateScope: "repo_test",
        environment: {},
        columns: 80,
        rows: 24,
      });
      await handle.receiptReady;
      expect(await readdir(receiptDirectory)).toHaveLength(1);
      const exitListener = pty.onExit.mock.calls[0]?.[0] as
        | ((event: { exitCode: number }) => void)
        | undefined;
      exitListener?.({ exitCode: 0 });
      await vi.waitFor(async () => expect(await readdir(receiptDirectory)).toHaveLength(0));
    } finally {
      await rm(receiptDirectory, { recursive: true, force: true });
    }
  });

  it("removes a receipt after a fast PTY exit races identity inspection", async () => {
    const receiptDirectory = await mkdtemp(join(tmpdir(), "octant-terminal-receipts-"));
    try {
      let releaseIdentity!: () => void;
      const identity = new Promise<string>((resolve) => {
        releaseIdentity = () => resolve(`sha256:${"a".repeat(64)}`);
      });
      const pty = fakePty();
      const handle = new TerminalProcessPort(
        confinedOptions({
          spawn: () => pty,
          receiptDirectory,
          processIdentity: async () => identity,
        }),
      ).start({
        shell: "/bin/zsh",
        cwd: "/repo",
        stateScope: "repo_test",
        environment: {},
        columns: 80,
        rows: 24,
      });
      const exitListener = pty.onExit.mock.calls[0]?.[0] as
        | ((event: { exitCode: number }) => void)
        | undefined;
      exitListener?.({ exitCode: 0 });
      releaseIdentity();
      await handle.receiptReady;
      await vi.waitFor(async () => expect(await readdir(receiptDirectory)).toHaveLength(0));
    } finally {
      await rm(receiptDirectory, { recursive: true, force: true });
    }
  });

  it("retains the receipt when the terminal group survives bounded shutdown", async () => {
    const receiptDirectory = await mkdtemp(join(tmpdir(), "octant-terminal-receipts-"));
    try {
      const pty = fakePty();
      const handle = new TerminalProcessPort(
        confinedOptions({
          spawn: () => pty,
          receiptDirectory,
          processIdentity: async () => `sha256:${"a".repeat(64)}`,
          processGroupExists: () => true,
          killProcessGroup: vi.fn(),
          waitForExit: async () => true,
          gracefulTimeoutMs: 1,
        }),
      ).start({
        shell: "/bin/zsh",
        cwd: "/repo",
        stateScope: "repo_test",
        environment: {},
        columns: 80,
        rows: 24,
      });
      await handle.receiptReady;

      await expect(handle.close()).rejects.toThrow("did not exit");
      expect(await readdir(receiptDirectory)).toHaveLength(1);
    } finally {
      await rm(receiptDirectory, { recursive: true, force: true });
    }
  });

  it("does not wait for PTY exit twice when escalating to KILL after the shell already exited on TERM", async () => {
    const pty = fakePty();
    const signals: Array<[number, NodeJS.Signals]> = [];
    let groupAlive = true;
    const waitForExit = vi.fn(async () => true);
    const port = new TerminalProcessPort(
      confinedOptions({
        spawn: () => pty,
        processGroupExists: () => groupAlive,
        killProcessGroup: vi.fn((pid, signal) => {
          signals.push([pid, signal]);
          if (signal === "SIGKILL") groupAlive = false;
        }),
        waitForExit,
        gracefulTimeoutMs: 5,
      }),
    );
    const handle = port.start({
      shell: "/bin/zsh",
      cwd: "/repo",
      stateScope: "repo_test",
      environment: {},
      columns: 80,
      rows: 24,
    });

    await expect(handle.close()).resolves.toBeUndefined();
    expect(signals).toEqual([
      [-4321, "SIGTERM"],
      [-4321, "SIGKILL"],
    ]);
    expect(waitForExit).toHaveBeenCalledOnce();
  });

  it("caps paused Bun PTY output and clears foreground process reporting once exited", () => {
    let terminalData: ((terminal: unknown, data: Uint8Array) => void) | undefined;
    let onExitCallback:
      | ((subprocess: unknown, exitCode: number | null, signalCode: string | null) => void)
      | undefined;
    const originalBun = (globalThis as { Bun?: unknown }).Bun;
    (globalThis as { Bun?: unknown }).Bun = {
      Terminal: function FakeBunTerminal() {},
      spawn: (
        _cmd: string[],
        opts: {
          terminal: { data: (terminal: unknown, data: Uint8Array) => void };
          onExit: (subprocess: unknown, exitCode: number | null, signalCode: string | null) => void;
        },
      ) => {
        terminalData = opts.terminal.data;
        onExitCallback = opts.onExit;
        return {
          pid: process.pid,
          terminal: {
            write: vi.fn(),
            resize: vi.fn(),
            close: vi.fn(),
          },
          kill: vi.fn(),
        };
      },
    };
    try {
      const pty = spawnHostPty("/bin/sh", [], {
        name: "xterm-256color",
        cwd: "/tmp",
        env: {},
        cols: 80,
        rows: 24,
      });
      pty.pause();
      const encoder = new TextEncoder();
      const chunk = encoder.encode(`${"a".repeat(256 * 1024)}`);
      for (let i = 0; i < 6; i += 1) {
        terminalData?.(undefined, chunk);
      }
      terminalData?.(undefined, encoder.encode("TAIL-MARKER"));

      const received: string[] = [];
      pty.onData((data) => received.push(data));
      pty.resume();
      const combined = received.join("");
      expect(Buffer.byteLength(combined, "utf8")).toBeLessThanOrEqual(1024 * 1024);
      expect(combined.endsWith("TAIL-MARKER")).toBe(true);

      onExitCallback?.(undefined, 0, null);
      expect(pty.process).toBeUndefined();
    } finally {
      if (originalBun === undefined) {
        delete (globalThis as { Bun?: unknown }).Bun;
      } else {
        (globalThis as { Bun?: unknown }).Bun = originalBun;
      }
    }
  });
});

type EnvRecord = Record<string, string>;
type SpawnMock = { readonly mock: { readonly calls: ReadonlyArray<unknown> } };

function launchedCall(spawn: SpawnMock): [string, string[], { env: EnvRecord }] {
  return spawn.mock.calls[0] as [string, string[], { env: EnvRecord }];
}

/** The state directory one launch actually pointed its shell at. */
function launchedStateDirectory(spawn: SpawnMock): string {
  return dirname(String(launchedCall(spawn)[2].env.HISTFILE));
}

function launchedProfile(spawn: SpawnMock): string {
  return String(launchedCall(spawn)[1][1]);
}

function fakePty() {
  return {
    pid: 4321,
    write: vi.fn(),
    resize: vi.fn(),
    onData: vi.fn(() => ({ dispose: vi.fn() })),
    onExit: vi.fn((_listener: (event: { exitCode: number; signal?: number }) => void) => ({
      dispose: vi.fn(),
    })),
    pause: vi.fn(),
    resume: vi.fn(),
  };
}
