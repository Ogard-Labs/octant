import {
  accessSync,
  chmodSync,
  constants,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { spawn, spawnSync } from "node:child_process";
import { afterEach, describe, expect, it } from "vitest";
import {
  buildLinuxAllowDefaultDenyLaunch,
  buildBubblewrapLaunch,
  bubblewrapPrivilege,
  DEFAULT_BWRAP_PATH,
  requireLinuxConfinement,
} from "./linuxConfinement";
import { LINUX_EGRESS_FORWARDER_PORT, LINUX_EGRESS_FORWARDER_SOURCE } from "./proxiedNetworkEgress";
import { applyProtectedFilesChoice, configureSecretGuardLocations } from "./secretGuard";
import { ProcessConfinementError } from "./seatbeltProfile";

const SETPRIV_PATH = "/usr/bin/setpriv";
const ORDINARY_UID = 65_534;
const SETUID_BIT = 0o4000;
const directories: string[] = [];

afterEach(() => {
  for (const directory of directories.splice(0)) {
    rmSync(directory, { recursive: true, force: true });
  }
});

function fixture(): {
  readonly root: string;
  readonly boundRoot: string;
  readonly temporaryDirectory: string;
  readonly bwrapPath: string;
} {
  // The launch builder resolves bind sources through symlinks; macOS's tmpdir
  // sits behind /var → /private/var, so the fixture must hand out resolved
  // paths or every bind-pair expectation fails on a Mac host.
  const root = realpathSync(mkdtempSync(join(tmpdir(), "octant-linux-confinement-")));
  directories.push(root);
  const boundRoot = join(root, "project");
  const temporaryDirectory = join(root, "tmp");
  const bwrapPath = join(root, "bwrap");
  mkdirSync(boundRoot);
  mkdirSync(temporaryDirectory);
  writeFileSync(bwrapPath, '#!/bin/sh\nexec "$@"\n', { mode: 0o700 });
  chmodSync(bwrapPath, 0o700);
  return { root, boundRoot, temporaryDirectory, bwrapPath };
}

describe("pinned recipient admission in a Linux capsule", () => {
  it("starts the fixed runtime bootstrap only after the capsule and forwarder", () => {
    const f = fixture();
    const sockets = join(f.root, "egress");
    mkdirSync(sockets);
    const launch = buildBubblewrapLaunch(
      {
        executable: "/bin/echo",
        args: ["fixed argument"],
        boundRoot: f.boundRoot,
        temporaryDirectory: f.temporaryDirectory,
        networkEgress: {
          kind: "proxied",
          endpoint: { kind: "unix-socket", path: join(sockets, "proxy.sock") },
        },
        ownAccountAccess: "none",
        recipientAdmission: { digest: "0".repeat(64), identity: "fixture-identity" },
      },
      { bwrapPath: f.bwrapPath },
    );
    expect(launch.command).toBe(f.bwrapPath);
    expect(launch.args).toContain("-e");
    expect(launch.args.some((argument) => argument.includes("${OCTANT_COMMAND_PROXY_URL}"))).toBe(
      true,
    );
    expect(launch.args.slice(-4)).toEqual([
      "/bin/echo",
      "0".repeat(64),
      "fixture-identity",
      "fixed argument",
    ]);
  });
});

function canRunHostBwrap(): boolean {
  try {
    accessSync(DEFAULT_BWRAP_PATH, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

describe("Linux Full access extension denials", () => {
  it("keeps the host root and overlays denied files and directories", () => {
    const { boundRoot, bwrapPath, root } = fixture();
    const skills = join(root, "skills");
    const mcp = join(root, "mcp.json");
    mkdirSync(skills);
    writeFileSync(mcp, "{}\n");
    const launch = buildLinuxAllowDefaultDenyLaunch(
      {
        executable: "/bin/true",
        args: ["acp"],
        cwd: boundRoot,
        denyPaths: [skills, mcp],
      },
      { bwrapPath },
    );
    expect(launch.command).toBe(bwrapPath);
    expect(launch.args.slice(0, 9)).toEqual([
      "--die-with-parent",
      "--bind",
      "/",
      "/",
      "--dev-bind",
      "/dev",
      "/dev",
      "--proc",
      "/proc",
    ]);
    expect(launch.args).toContain("--tmpfs");
    expect(launch.args).toContain(skills);
    expect(launch.args).toContain("--ro-bind");
    expect(launch.args.at(-2)).toBe("/bin/true");
    expect(launch.args.at(-1)).toBe("acp");
  });

  it("leaves a deny path that does not exist alone instead of creating it in the folder", () => {
    const { boundRoot, bwrapPath } = fixture();
    const missingSkills = join(boundRoot, ".claude", "skills");
    const missingAgents = join(boundRoot, ".agents");
    const launch = buildLinuxAllowDefaultDenyLaunch(
      {
        executable: "/bin/true",
        args: ["acp"],
        cwd: boundRoot,
        denyPaths: [missingSkills, missingAgents],
      },
      { bwrapPath },
    );
    // With the host root bound writable, Bubblewrap would make the mount point
    // in the person's own Project and leave an empty folder behind.
    expect(launch.args).not.toContain(missingSkills);
    expect(launch.args).not.toContain(missingAgents);
    expect(launch.args).not.toContain("--tmpfs");
  });

  it("refuses a setuid Bubblewrap and tells the person what to change", () => {
    const { boundRoot, bwrapPath, root } = fixture();
    const skills = join(root, "skills");
    mkdirSync(skills);
    // Setuid by its owner, read from the file itself: root here when the
    // suite runs as root, the test user otherwise.
    chmodSync(bwrapPath, 0o4755);
    expect(bubblewrapPrivilege(bwrapPath)).toEqual({
      status: "setuid",
      ownerUid: statSync(bwrapPath).uid,
    });
    const launch = () =>
      buildLinuxAllowDefaultDenyLaunch(
        { executable: "/bin/true", args: ["acp"], cwd: boundRoot, denyPaths: [skills] },
        { bwrapPath },
      );
    expect(launch).toThrow(ProcessConfinementError);
    expect(launch).toThrow(`${bwrapPath} is setuid`);
    expect(launch).toThrow(
      "Enable unprivileged user namespaces and install a Bubblewrap that is not setuid",
    );
  });

  it("refuses a setuid Bubblewrap reached through a link, as an alternatives-managed bwrap is", () => {
    const { boundRoot, bwrapPath, root } = fixture();
    const skills = join(root, "skills");
    mkdirSync(skills);
    chmodSync(bwrapPath, 0o4755);
    const linked = join(root, "bwrap-link");
    symlinkSync(bwrapPath, linked);
    expect(() =>
      buildLinuxAllowDefaultDenyLaunch(
        { executable: "/bin/true", args: ["acp"], cwd: boundRoot, denyPaths: [skills] },
        { bwrapPath: linked },
      ),
    ).toThrow(`${linked} is setuid`);
  });

  it("reports a Bubblewrap without the setuid bit as unprivileged and launches through it", () => {
    const { boundRoot, bwrapPath, root } = fixture();
    const skills = join(root, "skills");
    mkdirSync(skills);
    chmodSync(bwrapPath, 0o755);
    expect(bubblewrapPrivilege(bwrapPath)).toEqual({ status: "unprivileged" });
    const launch = buildLinuxAllowDefaultDenyLaunch(
      { executable: "/bin/true", args: ["acp"], cwd: boundRoot, denyPaths: [skills] },
      { bwrapPath },
    );
    expect(launch.command).toBe(bwrapPath);
  });

  it("fails closed when a deny file cannot be overlaid", () => {
    const { boundRoot, bwrapPath, root } = fixture();
    const fifo = join(root, "mcp.json");
    spawnSync("mkfifo", [fifo], { stdio: "ignore" });
    if (!existsSync(fifo)) return;
    expect(() =>
      buildLinuxAllowDefaultDenyLaunch(
        {
          executable: "/bin/true",
          args: ["acp"],
          cwd: boundRoot,
          denyPaths: [fifo],
        },
        { bwrapPath },
      ),
    ).toThrow(/could not be overlaid/);
  });

  it.runIf(process.platform === "linux" && canRunHostBwrap())(
    "hides a linked file or folder at its target and still starts the command",
    () => {
      const { root, boundRoot } = fixture();
      const shared = join(root, "shared");
      mkdirSync(join(shared, "skills"), { recursive: true });
      mkdirSync(join(shared, "agents"));
      writeFileSync(join(shared, "mcp.json"), "hidden");
      writeFileSync(join(shared, "settings.json"), "hidden");
      writeFileSync(join(shared, "skills", "SKILL.md"), "hidden");
      writeFileSync(join(shared, "agents", "SKILL.md"), "hidden");
      // Absolute links refused the whole launch with "Can't mount tmpfs on
      // /newroot/..." before the command started; relative ones are covered
      // the same way so both forms behave alike.
      symlinkSync(join(shared, "mcp.json"), join(boundRoot, ".mcp.json"));
      symlinkSync(join(shared, "skills"), join(boundRoot, "skills"));
      symlinkSync("../shared/settings.json", join(boundRoot, "settings.json"));
      symlinkSync("../shared/agents", join(boundRoot, ".agents"));
      const denied = [".mcp.json", "skills", "settings.json", ".agents"].map((name) =>
        join(boundRoot, name),
      );
      const launch = buildLinuxAllowDefaultDenyLaunch({
        executable: "/bin/sh",
        args: [
          "-c",
          'for path in "$@"; do cat "$path" "$path/SKILL.md"; done; echo end',
          "sh",
          ...denied,
        ],
        cwd: boundRoot,
        denyPaths: denied,
      });
      const result = spawnSync(launch.command, [...launch.args], { encoding: "utf8" });
      // The command's own refusals stay on stderr; only Bubblewrap's would
      // mean the launch never started.
      expect(result.stderr).not.toContain("bwrap:");
      expect(result.status).toBe(0);
      expect(result.stdout).toBe("end\n");
    },
  );

  it.runIf(process.platform === "linux" && canRunHostBwrap())(
    "lets the command use /dev/null and /dev/urandom while denied paths stay hidden",
    () => {
      const { root, boundRoot } = fixture();
      const skills = join(boundRoot, "skills");
      const mcp = join(boundRoot, ".mcp.json");
      mkdirSync(skills);
      writeFileSync(join(skills, "SKILL.md"), "hidden");
      writeFileSync(mcp, "hidden");
      const shared = join(root, "shared");
      mkdirSync(shared);
      writeFileSync(join(shared, "settings.json"), "hidden");
      const linked = join(boundRoot, "settings.json");
      symlinkSync(join(shared, "settings.json"), linked);
      const launch = buildLinuxAllowDefaultDenyLaunch({
        executable: "/bin/sh",
        args: [
          "-c",
          'echo discarded > /dev/null && head -c 4 /dev/urandom | wc -c && cat "$@"; echo end',
          "sh",
          join(skills, "SKILL.md"),
          mcp,
          linked,
        ],
        cwd: boundRoot,
        denyPaths: [skills, mcp, linked],
      });
      const result = spawnSync(launch.command, [...launch.args], { encoding: "utf8" });
      expect(result.stderr).not.toContain("bwrap:");
      expect(result.stderr).not.toContain("/dev/");
      expect(result.status).toBe(0);
      expect(result.stdout.replace(/\s+/g, " ").trim()).toBe("4 end");
    },
  );

  it.runIf(process.platform === "linux" && canRunHostBwrap())(
    "keeps a denied link to a missing file from being written through",
    () => {
      const { root, boundRoot } = fixture();
      const shared = join(root, "shared");
      mkdirSync(shared);
      const absolute = join(boundRoot, ".mcp.json");
      const relative = join(boundRoot, "settings.json");
      symlinkSync(join(shared, "mcp.json"), absolute);
      symlinkSync("../shared/settings.json", relative);
      const launch = buildLinuxAllowDefaultDenyLaunch({
        executable: "/bin/sh",
        args: [
          "-c",
          'for path in "$@"; do { echo planted > "$path"; } && echo written; done; echo end',
          "sh",
          absolute,
          relative,
        ],
        cwd: boundRoot,
        denyPaths: [absolute, relative],
      });
      const result = spawnSync(launch.command, [...launch.args], { encoding: "utf8" });
      expect(result.stderr).not.toContain("bwrap:");
      expect(result.status).toBe(0);
      expect(result.stdout).toBe("end\n");
    },
  );

  it.runIf(process.platform === "linux" && canRunHostBwrap())(
    "hides a denied link into another denied folder and still starts the command",
    () => {
      const { boundRoot } = fixture();
      mkdirSync(join(boundRoot, ".agents"));
      writeFileSync(join(boundRoot, ".agents", "mcp.json"), "hidden");
      symlinkSync(".agents/mcp.json", join(boundRoot, ".mcp.json"));
      const launch = buildLinuxAllowDefaultDenyLaunch({
        executable: "/bin/sh",
        args: ["-c", "cat .mcp.json .agents/mcp.json; echo end"],
        cwd: boundRoot,
        denyPaths: [join(boundRoot, ".agents"), join(boundRoot, ".mcp.json")],
      });
      const result = spawnSync(launch.command, [...launch.args], { encoding: "utf8" });
      expect(result.stderr).not.toContain("bwrap:");
      expect(result.status).toBe(0);
      expect(result.stdout).toBe("end\n");
    },
  );

  it.runIf(process.platform === "linux" && canRunHostBwrap())(
    "starts the command when a denied link names a file this user could not create",
    () => {
      const { root, boundRoot } = fixture();
      // A root host can still write the locked folder, so the file in the
      // way is what refuses Bubblewrap there.
      const locked = join(root, "locked");
      mkdirSync(locked, { mode: 0o555 });
      writeFileSync(join(root, "file"), "");
      const unwritable = join(boundRoot, ".mcp.json");
      const underFile = join(boundRoot, "settings.json");
      symlinkSync(join(locked, "mcp.json"), unwritable);
      symlinkSync("../file/settings.json", underFile);
      const launch = buildLinuxAllowDefaultDenyLaunch({
        executable: "/bin/sh",
        args: [
          "-c",
          'for path in "$@"; do { echo planted > "$path"; } && echo written; done; echo end',
          "sh",
          unwritable,
          underFile,
        ],
        cwd: boundRoot,
        denyPaths: [unwritable, underFile],
      });
      const result = spawnSync(launch.command, [...launch.args], { encoding: "utf8" });
      expect(result.stderr).not.toContain("bwrap:");
      expect(result.status).toBe(0);
      expect(result.stdout).toBe("end\n");
    },
  );

  it.runIf(
    process.platform === "linux" &&
      canRunHostBwrap() &&
      (process.getuid?.() !== 0 || existsSync(SETPRIV_PATH)),
  )(
    "keeps an ordinary user's denied folder out of reach through the /proc root of that user's other processes",
    async (context) => {
      if ((statSync(DEFAULT_BWRAP_PATH).mode & SETUID_BIT) !== 0) {
        // Measured on bwrap 0.9.0 installed setuid: the capsule stayed in the
        // host user namespace and read the denied file through both paths,
        // so Full access refuses such a bwrap before it starts.
        context.skip("Full access refuses a setuid bwrap");
      }
      const probe = spawnSync(
        ...asOrdinaryUser(DEFAULT_BWRAP_PATH, ["--bind", "/", "/", "/bin/true"]),
        { encoding: "utf8" },
      );
      if (probe.status !== 0) {
        context.skip(`bwrap cannot start as an ordinary user here: ${probe.stderr.trim()}`);
      }
      const { root, boundRoot } = fixture();
      chmodSync(root, 0o755);
      const skills = join(boundRoot, "skills");
      mkdirSync(skills, { mode: 0o755 });
      const secret = join(skills, "SKILL.md");
      writeFileSync(secret, "hidden", { mode: 0o644 });
      const outside = spawnSync(...asOrdinaryUser("/bin/cat", [secret]), { encoding: "utf8" });
      if (outside.stdout !== "hidden") {
        context.skip(`the ordinary user cannot read the test folder: ${outside.stderr.trim()}`);
      }
      // Another of the same user's processes, living in the host mount
      // namespace where nothing covers the folder.
      const holder = spawn(...asOrdinaryUser("/bin/sh", ["-c", "echo ready; exec sleep 60"]), {
        stdio: ["ignore", "pipe", "ignore"],
      });
      try {
        await new Promise<void>((resolve, reject) => {
          holder.once("error", reject);
          holder.stdout.once("data", () => resolve());
        });
        const launch = buildLinuxAllowDefaultDenyLaunch({
          executable: "/bin/sh",
          args: [
            "-c",
            [
              'cat "$1" 2>/dev/null && echo "read directly"',
              'for pid in "$PPID" "$2"; do',
              '  cat "/proc/$pid/root$1" 2>/dev/null && echo "read through $pid"',
              "done",
              "echo end",
            ].join("\n"),
            "sh",
            secret,
            String(holder.pid),
          ],
          cwd: boundRoot,
          denyPaths: [skills],
        });
        const result = spawnSync(...asOrdinaryUser(launch.command, launch.args), {
          encoding: "utf8",
        });
        // An unprivileged Bubblewrap puts the capsule in a user namespace of
        // its own. Reading another process's /proc root needs CAP_SYS_PTRACE
        // over that process's user namespace, which a capsule never holds over
        // the host's, so the same uid is not enough.
        expect(result.stderr).not.toContain("bwrap:");
        expect(result.status).toBe(0);
        expect(result.stdout).toBe("end\n");
      } finally {
        holder.kill("SIGKILL");
      }
    },
  );
});

/** Runs a command as an ordinary user, dropping root to `nobody` first. */
function asOrdinaryUser(
  command: string,
  args: ReadonlyArray<string>,
): [command: string, args: string[]] {
  if (process.getuid?.() !== 0) return [command, [...args]];
  return [
    SETPRIV_PATH,
    [
      `--reuid=${String(ORDINARY_UID)}`,
      `--regid=${String(ORDINARY_UID)}`,
      "--clear-groups",
      "--",
      command,
      ...args,
    ],
  ];
}

describe("Linux Bubblewrap confinement", () => {
  it("keeps a linked launcher visible through its parent without overlaying the link", () => {
    const { root, boundRoot, temporaryDirectory, bwrapPath } = fixture();
    const bin = join(root, "home", ".local", "bin");
    const versions = join(root, "home", ".local", "share", "tool", "versions");
    mkdirSync(bin, { recursive: true });
    mkdirSync(versions, { recursive: true });
    const target = join(versions, "1.2.3");
    writeFileSync(target, "#!/bin/sh\nexit 0\n", { mode: 0o755 });
    const linked = join(bin, "tool");
    symlinkSync(target, linked);
    const launch = buildBubblewrapLaunch(
      {
        executable: linked,
        args: ["--version"],
        boundRoot,
        temporaryDirectory,
        readRoots: [bin, versions],
        allowProcessExec: true,
        networkEgress: "none",
      },
      { bwrapPath },
    );

    expect(launch.args.slice(-2)).toEqual([linked, "--version"]);
    expect(boundPairs(launch.args, "--ro-bind")).toContainEqual([bin, bin]);
    expect(boundPairs(launch.args, "--ro-bind")).toContainEqual([versions, versions]);
    expect(boundPairs(launch.args, "--ro-bind")).not.toContainEqual([target, linked]);
    expect(launch.args).not.toContain("--share-net");
  });

  it("names only an absent runtime as one a person can fix by installing it", () => {
    const root = realpathSync(mkdtempSync(join(tmpdir(), "octant-linux-bwrap-")));
    directories.push(root);
    const notExecutable = join(root, "bwrap");
    writeFileSync(notExecutable, "");
    chmodSync(notExecutable, 0o644);

    const refusal = (path: string) => {
      try {
        requireLinuxConfinement(path);
      } catch (error) {
        return error;
      }
      return undefined;
    };

    const absent = refusal(join(root, "missing", "bwrap"));
    expect(absent).toBeInstanceOf(ProcessConfinementError);
    expect((absent as ProcessConfinementError).userFixable).toBe("linux-bubblewrap-missing");

    const unusable = refusal(notExecutable);
    expect(unusable).toBeInstanceOf(ProcessConfinementError);
    expect((unusable as ProcessConfinementError).userFixable).toBeUndefined();
  });

  it("binds a Project's extra folder as it binds the root, writable or read-only alike", () => {
    const { root, boundRoot, temporaryDirectory, bwrapPath } = fixture();
    const extra = join(root, "extra");
    const sibling = join(root, "sibling");
    mkdirSync(extra);
    mkdirSync(sibling);
    const launch = (writeBoundRoot: boolean) =>
      buildBubblewrapLaunch(
        {
          executable: "/bin/true",
          args: [],
          boundRoot,
          extraBoundRoots: [extra],
          temporaryDirectory,
          networkEgress: "none",
          writeBoundRoot,
        },
        { bwrapPath },
      );

    const writable = launch(true);
    expect(boundPairs(writable.args, "--bind")).toContainEqual([boundRoot, boundRoot]);
    expect(boundPairs(writable.args, "--bind")).toContainEqual([extra, extra]);
    expect(writable.args.some((arg) => arg.startsWith(sibling))).toBe(false);
    // Commands still start in the main folder.
    expect(hasFlagValue(writable.args, "--chdir", boundRoot)).toBe(true);

    const readOnly = launch(false);
    expect(boundPairs(readOnly.args, "--ro-bind")).toContainEqual([extra, extra]);
    expect(boundPairs(readOnly.args, "--bind")).not.toContainEqual([extra, extra]);
    expect(boundPairs(readOnly.args, "--bind")).not.toContainEqual([boundRoot, boundRoot]);
  });

  it("uses a private tmpfs for /tmp instead of binding the host directory", () => {
    const { boundRoot, bwrapPath } = fixture();
    const launch = buildBubblewrapLaunch(
      {
        executable: "/bin/true",
        args: [],
        boundRoot,
        temporaryDirectory: "/tmp",
        networkEgress: "none",
      },
      { bwrapPath },
    );

    expect(launch.command).toBe(bwrapPath);
    expect(launch.args).toContain("--unshare-all");
    expect(tmpfsTargets(launch.args)).toContain("/tmp");
    expect(boundPairs(launch.args, "--bind")).not.toContainEqual(["/tmp", "/tmp"]);
    expect(hasFlagValue(launch.args, "--remount-ro", "/tmp")).toBe(false);
    expect(hasFlagValue(launch.args, "--remount-ro", "/")).toBe(true);
  });

  it("does not treat a sibling folder whose name extends the bound root's as inside it", () => {
    const { boundRoot, temporaryDirectory, bwrapPath } = fixture();
    const sibling = `${boundRoot}-b`;
    mkdirSync(sibling);
    const denied = join(boundRoot, ".mcp.json");
    symlinkSync(join(sibling, "mcp.json"), denied);
    const launch = buildBubblewrapLaunch(
      {
        executable: "/bin/true",
        args: [],
        boundRoot,
        temporaryDirectory,
        networkEgress: "none",
        additionalDenyWritePaths: [denied],
      },
      { bwrapPath },
    );
    // The sibling is not bound, so the capsule cannot write the file the link
    // names and nothing is covered there.
    expect(launch.args.some((arg) => arg.startsWith(sibling))).toBe(false);
  });

  it("still binds a dedicated temporary directory after hiding host /tmp", () => {
    const { boundRoot, temporaryDirectory, bwrapPath } = fixture();
    const launch = buildBubblewrapLaunch(
      {
        executable: "/bin/true",
        args: [],
        boundRoot,
        temporaryDirectory,
        networkEgress: "none",
      },
      { bwrapPath },
    );

    expect(tmpfsTargets(launch.args)).toContain("/tmp");
    expect(boundPairs(launch.args, "--bind")).toContainEqual([
      temporaryDirectory,
      temporaryDirectory,
    ]);
    expect(hasFlagValue(launch.args, "--remount-ro", "/tmp")).toBe(false);
  });

  it("keeps write-denied entries of a writable folder readable with their contents", () => {
    const { boundRoot, temporaryDirectory, bwrapPath, root } = fixture();
    const accountHome = join(root, "account");
    const config = join(accountHome, "config.toml");
    const skills = join(accountHome, "skills");
    const secret = join(accountHome, "secret");
    mkdirSync(skills, { recursive: true });
    writeFileSync(config, 'model_provider = "local"\n');
    writeFileSync(secret, "hidden");
    const launch = buildBubblewrapLaunch(
      {
        executable: "/bin/true",
        args: [],
        boundRoot,
        temporaryDirectory,
        networkEgress: "none",
        additionalWriteRoots: [accountHome],
        additionalDenyWritePaths: [config, skills, secret],
        additionalDenyReadPaths: [secret],
      },
      { bwrapPath },
    );

    const readOnly = boundPairs(launch.args, "--ro-bind");
    expect(readOnly).toContainEqual([config, config]);
    expect(readOnly).toContainEqual([skills, skills]);
    expect(tmpfsTargets(launch.args)).not.toContain(skills);
    // A read denial still hides what a write denial bound read-only.
    expect(readOnly.find(([, target]) => target === secret)?.[0]).not.toBe(secret);
  });

  it("applies a read denial that only overlaps a read-only mount", () => {
    const { boundRoot, temporaryDirectory, bwrapPath, root } = fixture();
    const readRoot = join(root, "readable");
    const denied = join(readRoot, "secret");
    mkdirSync(denied, { recursive: true });
    const launch = buildBubblewrapLaunch(
      {
        executable: "/bin/true",
        args: [],
        boundRoot,
        temporaryDirectory,
        networkEgress: "none",
        readRoots: [readRoot],
        additionalDenyReadPaths: [denied],
      },
      { bwrapPath },
    );

    expect(boundPairs(launch.args, "--ro-bind")).toContainEqual([readRoot, readRoot]);
    expect(tmpfsTargets(launch.args)).toContain(denied);
    expect(hasFlagValue(launch.args, "--remount-ro", denied)).toBe(true);
  });

  it("keeps Plan from writing the bound root or spawning host processes", () => {
    const { boundRoot, temporaryDirectory, bwrapPath, root } = fixture();
    const executable = join(root, "true");
    writeFileSync(executable, "#!/bin/sh\n", { mode: 0o700 });
    chmodSync(executable, 0o700);
    const launch = buildBubblewrapLaunch(
      {
        executable,
        args: [],
        boundRoot,
        temporaryDirectory,
        networkEgress: "none",
        writeBoundRoot: false,
        allowProcessExec: false,
        allowProcessFork: false,
      },
      { bwrapPath },
    );

    expect(boundPairs(launch.args, "--bind")).not.toContainEqual([boundRoot, boundRoot]);
    expect(boundPairs(launch.args, "--ro-bind")).toContainEqual([boundRoot, boundRoot]);
    expect(boundPairs(launch.args, "--bind")).toContainEqual([
      temporaryDirectory,
      temporaryDirectory,
    ]);
    expect(tmpfsTargets(launch.args)).toContain("/bin");
    expect(boundPairs(launch.args, "--ro-bind")).toContainEqual([executable, executable]);
    expect(launch.command).toBe("/bin/sh");
    expect(launch.args[0]).toBe("-c");
    expect(launch.args[1]).toContain("--seccomp 3");
    const seccompPath = launch.args[4] ?? "";
    expect(seccompPath.endsWith(".bpf")).toBe(true);
    expect(seccompPath).toMatch(/[/\\]octant-seccomp-[^/\\]+[/\\]process-deny/);
    expect(existsSync(seccompPath)).toBe(true);
  });

  it("keeps a Plan script's interpreter through the mask over the host executable directories", () => {
    const { boundRoot, temporaryDirectory, bwrapPath, root } = fixture();
    const executable = join(root, "tool");
    writeFileSync(executable, "#!/bin/sh\n", { mode: 0o700 });
    chmodSync(executable, 0o700);
    const launch = buildBubblewrapLaunch(
      {
        executable,
        args: [],
        boundRoot,
        temporaryDirectory,
        networkEgress: "none",
        writeBoundRoot: false,
        allowProcessExec: false,
        allowProcessFork: false,
      },
      { bwrapPath },
    );

    // `/bin` is replaced by an empty overlay in this posture, so a script whose
    // interpreter is not bound back cannot start at all.
    expect(tmpfsTargets(launch.args)).toContain("/bin");
    expect(boundPairs(launch.args, "--ro-bind")).toContainEqual([
      realpathSync("/bin/sh"),
      "/bin/sh",
    ]);
  });

  it("writes the seccomp filter into a private directory instead of a predictable path", () => {
    const { boundRoot, temporaryDirectory, bwrapPath, root } = fixture();
    const predictablePath = join(temporaryDirectory, "octant-linux-process-deny-fork-exec.bpf");
    const trapFile = join(root, "seccomp-trap");
    writeFileSync(trapFile, "untouched", { mode: 0o600 });
    symlinkSync(trapFile, predictablePath);
    const launch = buildBubblewrapLaunch(
      {
        executable: "/bin/true",
        args: [],
        boundRoot,
        temporaryDirectory,
        networkEgress: "none",
        writeBoundRoot: false,
        allowProcessExec: false,
        allowProcessFork: false,
      },
      { bwrapPath },
    );

    const seccompPath = launch.args[4] ?? "";
    expect(seccompPath).not.toBe(predictablePath);
    expect(readFileSync(trapFile, "utf8")).toBe("untouched");
    expect(seccompPath).toMatch(/[/\\]octant-seccomp-[^/\\]+[/\\]process-deny/);
  });

  it("refuses a temporary directory whose path contains a symlink component", () => {
    const { boundRoot, bwrapPath, root } = fixture();
    const realTemporaryDirectory = join(root, "real-temp");
    const linkedTemporaryDirectory = join(root, "linked-temp");
    mkdirSync(realTemporaryDirectory);
    symlinkSync(realTemporaryDirectory, linkedTemporaryDirectory);
    expect(() =>
      buildBubblewrapLaunch(
        {
          executable: "/bin/true",
          args: [],
          boundRoot,
          temporaryDirectory: linkedTemporaryDirectory,
          networkEgress: "none",
          allowProcessExec: false,
          allowProcessFork: false,
        },
        { bwrapPath },
      ),
    ).toThrow(ProcessConfinementError);
  });

  it("does not install a process-deny seccomp filter when exec and fork stay allowed", () => {
    const { boundRoot, temporaryDirectory, bwrapPath } = fixture();
    const launch = buildBubblewrapLaunch(
      {
        executable: "/bin/true",
        args: [],
        boundRoot,
        temporaryDirectory,
        networkEgress: "none",
      },
      { bwrapPath },
    );

    expect(launch.command).toBe(bwrapPath);
    expect(launch.args[0]).toBe("--unshare-all");
    expect(launch.args).not.toContain("--seccomp");
  });

  it("mounts the exec-only Landlock helper, remounts /tmp read-only, unsets requested env vars, and omits nested read denies under an already-masked tmpfs", () => {
    const { boundRoot, temporaryDirectory, bwrapPath, root } = fixture();
    const helperPath = join(root, "octant-sandbox-launch");
    writeFileSync(helperPath, "#!/bin/sh\n", { mode: 0o700 });
    chmodSync(helperPath, 0o700);
    const launch = buildBubblewrapLaunch(
      {
        executable: "/bin/true",
        args: ["--flag"],
        boundRoot,
        temporaryDirectory,
        networkEgress: "none",
        writeBoundRoot: false,
        readOnlySharedTemporaryRoots: true,
        unsetEnv: ["PWD"],
        additionalDenyReadPaths: ["/etc/ssl"],
        allowProcessExec: false,
        allowProcessFork: false,
      },
      { bwrapPath, execOnlyHelperPath: helperPath },
    );

    expect(boundPairs(launch.args, "--ro-bind")).toContainEqual([
      realpathSync(helperPath),
      "/octant-exec-only",
    ]);
    const boundary = launch.args.indexOf("--");
    expect(launch.args.slice(boundary + 1)).toEqual([
      "/octant-exec-only",
      "--exec-only",
      "--unsetenv",
      "PWD",
      "--",
      "/bin/true",
      "--flag",
    ]);
    expect(
      launch.args.some((arg, index) => arg === "--remount-ro" && launch.args[index + 1] === "/tmp"),
    ).toBe(true);
    expect(
      launch.args.some((arg, index) => arg === "--unsetenv" && launch.args[index + 1] === "PWD"),
    ).toBe(true);
    // `/etc/ssl` is already overlaid with an empty read-only tmpfs, so `/etc/ssl/private`
    // is not mounted inside it as an extra empty directory.
    expect(tmpfsTargets(launch.args)).toContain("/etc/ssl");
    expect(tmpfsTargets(launch.args)).not.toContain("/etc/ssl/private");

    expect(() =>
      buildBubblewrapLaunch(
        {
          executable: "/bin/true",
          args: [],
          boundRoot,
          temporaryDirectory,
          networkEgress: "none",
          allowProcessExec: false,
          allowProcessFork: false,
        },
        { bwrapPath, execOnlyHelperPath: join(root, "missing-helper") },
      ),
    ).toThrow(ProcessConfinementError);
  });

  it("fails closed when Plan process denial runs on an unsupported architecture", () => {
    const { boundRoot, temporaryDirectory, bwrapPath } = fixture();
    expect(() =>
      buildBubblewrapLaunch(
        {
          executable: "/bin/true",
          args: [],
          boundRoot,
          temporaryDirectory,
          networkEgress: "none",
          writeBoundRoot: false,
          allowProcessExec: false,
          allowProcessFork: false,
        },
        { bwrapPath, processArch: "ia32" },
      ),
    ).toThrow(ProcessConfinementError);
  });

  it("fails closed when bubblewrap is missing", () => {
    const { boundRoot, temporaryDirectory, root } = fixture();
    expect(() =>
      buildBubblewrapLaunch(
        {
          executable: "/bin/true",
          args: [],
          boundRoot,
          temporaryDirectory,
          networkEgress: "none",
        },
        { bwrapPath: join(root, "missing-bwrap") },
      ),
    ).toThrow(ProcessConfinementError);
  });

  it("still starts a confined launch through a setuid Bubblewrap in a PID namespace of its own", () => {
    const { boundRoot, temporaryDirectory, bwrapPath } = fixture();
    chmodSync(bwrapPath, 0o4755);
    // Unlike Full access's host-root bind, this capsule's procfs shows only
    // its own processes, so no other process's /proc root reaches past its
    // covers whether or not Bubblewrap made a user namespace.
    const plan = buildBubblewrapLaunch(
      {
        executable: "/bin/true",
        args: [],
        boundRoot,
        temporaryDirectory,
        networkEgress: "none",
        writeBoundRoot: false,
        allowProcessExec: false,
        allowProcessFork: false,
      },
      { bwrapPath },
    );
    expect(plan.args).toContain("--unshare-all");
    expect(plan.args).toContain(bwrapPath);
    const gated = buildBubblewrapLaunch(
      { executable: "/bin/true", args: [], boundRoot, temporaryDirectory, networkEgress: "allow" },
      { bwrapPath },
    );
    expect(gated.command).toBe(bwrapPath);
    expect(gated.args.slice(0, 2)).toEqual(["--unshare-all", "--share-net"]);
  });

  it.runIf(process.platform === "linux" && canRunHostBwrap())(
    "hides a host /tmp sentinel from a process whose temporary directory is /tmp",
    () => {
      const { boundRoot } = fixture();
      const sentinel = join("/tmp", `octant-host-tmp-${process.pid}`);
      writeFileSync(sentinel, "host-visible", { mode: 0o600 });
      directories.push(sentinel);
      const result = spawnSync(
        DEFAULT_BWRAP_PATH,
        buildBubblewrapLaunch({
          executable: "/bin/sh",
          args: ["-c", 'test ! -r "$1" && printf confined', "sh", sentinel],
          boundRoot,
          temporaryDirectory: "/tmp",
          networkEgress: "none",
        }).args,
        { encoding: "utf8" },
      );
      expect(result.error).toBeUndefined();
      expect(result.status).toBe(0);
      expect(result.stdout).toBe("confined");
    },
  );

  it.runIf(process.platform === "linux" && canRunHostBwrap())(
    "still launches a Plan command after installing the process-deny filter",
    () => {
      const { boundRoot, temporaryDirectory } = fixture();
      const launch = buildBubblewrapLaunch({
        executable: "/bin/true",
        args: [],
        boundRoot,
        temporaryDirectory,
        networkEgress: "none",
        writeBoundRoot: false,
        allowProcessExec: false,
        allowProcessFork: false,
      });
      const result = spawnSync(launch.command, [...launch.args], { encoding: "utf8" });
      expect(result.error).toBeUndefined();
      expect(result.status).toBe(0);
    },
  );

  it.runIf(process.platform === "linux" && canRunHostBwrap())(
    "blocks a Plan subshell from forking after the command has started",
    () => {
      const { boundRoot, temporaryDirectory } = fixture();
      const launch = buildBubblewrapLaunch({
        executable: "/bin/sh",
        args: ["-c", "printf parent; (printf nested)"],
        boundRoot,
        temporaryDirectory,
        networkEgress: "none",
        writeBoundRoot: false,
        allowProcessExec: false,
        allowProcessFork: false,
      });
      const result = spawnSync(launch.command, [...launch.args], { encoding: "utf8" });
      expect(result.stdout).toContain("parent");
      expect(result.stdout).not.toContain("nested");
      expect(result.status).not.toBe(0);
    },
  );

  it.runIf(process.platform === "linux" && canRunHostBwrap())(
    "leaves a confined process no capability to remount, unmount, or write through a read-only bind",
    () => {
      const { boundRoot, temporaryDirectory } = fixture();
      const sentinel = join(boundRoot, "sentinel");
      const secret = join(boundRoot, "secret");
      writeFileSync(sentinel, "host");
      writeFileSync(secret, "hidden");
      // Measured on bwrap 0.9.0 as uid 0 before capabilities were dropped: the
      // capsule kept every capability, so the remount below made the
      // read-only bind writable and the write reached the host file.
      const launch = buildBubblewrapLaunch({
        executable: "/bin/sh",
        args: [
          "-c",
          [
            "cd /",
            'while read -r key value; do [ "$key" = CapEff: ] && echo "effective=$value"; done < /proc/self/status',
            'mount -o remount,bind,rw "$1" 2>/dev/null && echo remounted',
            'printf escaped 2>/dev/null > "$1/sentinel" && echo wrote',
            'umount "$1/secret" 2>/dev/null && echo unmounted',
            'grep -q hidden "$1/secret" 2>/dev/null && echo revealed',
            "exit 0",
          ].join("\n"),
          "sh",
          boundRoot,
        ],
        boundRoot,
        temporaryDirectory,
        networkEgress: "none",
        writeBoundRoot: false,
        additionalDenyReadPaths: [secret],
      });
      const result = spawnSync(launch.command, [...launch.args], { encoding: "utf8" });
      expect(result.error).toBeUndefined();
      expect(result.status).toBe(0);
      expect(result.stdout.trim().split("\n")).toEqual(["effective=0000000000000000"]);
      expect(readFileSync(sentinel, "utf8")).toBe("host");
    },
  );

  it.runIf(process.platform === "linux" && canRunHostBwrap())(
    "keeps the host kernel's settings read-only while a confined process can still read them",
    () => {
      const { boundRoot, temporaryDirectory } = fixture();
      // `kernel.core_pattern` names a program the host runs as root when any
      // process dumps core, so a writable one is a way out of the capsule.
      const launch = buildBubblewrapLaunch({
        executable: "/bin/sh",
        args: [
          "-c",
          [
            "for key in kernel/core_pattern vm/swappiness; do",
            '  test -w "/proc/sys/$key" && echo "writable $key"',
            "done",
            "test -r /proc/sys/kernel/pid_max && echo readable",
            "exit 0",
          ].join("\n"),
        ],
        boundRoot,
        temporaryDirectory,
        networkEgress: "none",
      });
      const result = spawnSync(launch.command, [...launch.args], { encoding: "utf8" });
      expect(result.error).toBeUndefined();
      expect(result.status).toBe(0);
      expect(result.stdout.trim().split("\n")).toEqual(["readable"]);
    },
  );

  it.runIf(process.platform === "linux" && canRunHostBwrap())(
    "hides the host's password hashes and private keys while the rest of /etc stays readable",
    () => {
      const { boundRoot, temporaryDirectory } = fixture();
      const launch = buildBubblewrapLaunch({
        executable: "/bin/sh",
        args: [
          "-c",
          [
            "for path in /etc/shadow /etc/gshadow /etc/ssh/ssh_host_*_key /etc/ssl/private/*; do",
            '  [ -s "$path" ] && echo "exposed $path"',
            "done",
            "test -r /etc/passwd && echo passwd",
            "exit 0",
          ].join("\n"),
        ],
        boundRoot,
        temporaryDirectory,
        networkEgress: "none",
      });
      const result = spawnSync(launch.command, [...launch.args], { encoding: "utf8" });
      expect(result.error).toBeUndefined();
      expect(result.status).toBe(0);
      expect(result.stdout.trim().split("\n")).toEqual(["passwd"]);
    },
  );

  it.runIf(process.platform === "linux" && canRunHostBwrap())(
    "still hides a denied file after a temp cleaner removes the empty file that covered it",
    () => {
      const { boundRoot, temporaryDirectory } = fixture();
      const secret = join(boundRoot, "secret");
      writeFileSync(secret, "hidden");
      const launchReadingSecret = () =>
        buildBubblewrapLaunch({
          executable: "/bin/sh",
          args: ["-c", 'cat "$1" 2>/dev/null; echo end', "sh", secret],
          boundRoot,
          temporaryDirectory,
          networkEgress: "none",
          additionalDenyReadPaths: [secret],
        });
      const first = launchReadingSecret();
      const cover = boundPairs(first.args, "--ro-bind").find(([, target]) => target === secret);
      if (cover === undefined) throw new Error("The denied file was not covered.");
      // systemd-tmpfiles ages out the host /tmp while the server keeps running.
      rmSync(dirname(cover[0]), { recursive: true, force: true });

      const result = spawnSync(DEFAULT_BWRAP_PATH, [...launchReadingSecret().args], {
        encoding: "utf8",
      });
      expect(result.stderr).toBe("");
      expect(result.status).toBe(0);
      expect(result.stdout).toBe("end\n");
    },
  );

  it.runIf(process.platform === "linux" && canRunHostBwrap())(
    "denies a linked path at its target, and skips one whose target the capsule cannot reach",
    () => {
      const { root, boundRoot, temporaryDirectory } = fixture();
      const shared = join(root, "shared");
      const sharedSecret = join(shared, "token");
      const unbound = join(root, "unbound");
      mkdirSync(shared);
      mkdirSync(unbound);
      writeFileSync(sharedSecret, "hidden");
      writeFileSync(join(unbound, "SKILL.md"), "hidden");
      // Absolute links, as a person makes them: Bubblewrap followed each one
      // from outside the new root and refused the launch with "Can't create
      // file at" before the command started.
      const linkedFile = join(boundRoot, "token");
      const linkedFolder = join(boundRoot, "skills");
      symlinkSync(sharedSecret, linkedFile);
      symlinkSync(unbound, linkedFolder);
      const result = spawnSync(
        DEFAULT_BWRAP_PATH,
        [
          ...buildBubblewrapLaunch({
            executable: "/bin/sh",
            args: [
              "-c",
              'for path in "$@"; do cat "$path" 2>/dev/null; done; echo end',
              "sh",
              linkedFile,
              sharedSecret,
              join(linkedFolder, "SKILL.md"),
            ],
            boundRoot,
            temporaryDirectory,
            networkEgress: "none",
            readRoots: [shared],
            additionalDenyReadPaths: [linkedFile, linkedFolder],
          }).args,
        ],
        { encoding: "utf8" },
      );
      expect(result.stderr).toBe("");
      expect(result.status).toBe(0);
      expect(result.stdout).toBe("end\n");
    },
  );

  it.runIf(process.platform === "linux" && canRunHostBwrap())(
    "keeps every thread's secrets from a command that holds the folder around them, whatever the list keeps",
    () => {
      const { boundRoot, temporaryDirectory } = fixture();
      const runtime = join(boundRoot, "runtime");
      const files = ["own", "other"].map((thread) =>
        join(runtime, "thread-secrets", "host", thread, "TOKEN"),
      );
      for (const file of files) {
        mkdirSync(dirname(file), { recursive: true });
        writeFileSync(file, "private-value");
      }
      configureSecretGuardLocations({
        dataDirectory: join(boundRoot, "data"),
        runtimeDirectory: runtime,
      });
      try {
        for (const removed of [[], ["octant-credentials"]] as const) {
          applyProtectedFilesChoice({ added: [], removed });
          const result = spawnSync(
            DEFAULT_BWRAP_PATH,
            [
              ...buildBubblewrapLaunch({
                executable: "/bin/sh",
                args: [
                  "-c",
                  'echo x > "$1"; shift; for path in "$@"; do cat "$path" 2>/dev/null; done; echo end',
                  "sh",
                  join(runtime, "beside"),
                  ...files,
                ],
                boundRoot,
                temporaryDirectory,
                networkEgress: "none",
              }).args,
            ],
            { encoding: "utf8" },
          );
          expect(result.stderr).toBe("");
          expect(result.stdout).toBe("end\n");
          // The launch can write beside it: what stops it is the guard alone.
          expect(readFileSync(join(runtime, "beside"), "utf8")).toBe("x\n");
        }
      } finally {
        applyProtectedFilesChoice({ added: [], removed: [] });
      }
    },
  );

  it.runIf(process.platform === "linux" && canRunHostBwrap())(
    "still hides a denied file under a bound root the launch names through a link",
    () => {
      const { root, temporaryDirectory } = fixture();
      const project = join(root, "real-project");
      const linkedProject = join(root, "linked-project");
      mkdirSync(project);
      writeFileSync(join(project, ".env"), "hidden");
      symlinkSync(project, linkedProject);
      // The bound root keeps the path the launch names, so the denial must
      // land there too, not at the resolved folder the capsule never sees.
      const secret = join(linkedProject, ".env");
      const result = spawnSync(
        DEFAULT_BWRAP_PATH,
        [
          ...buildBubblewrapLaunch({
            executable: "/bin/sh",
            args: ["-c", 'cat "$1" 2>/dev/null; echo end', "sh", secret],
            boundRoot: linkedProject,
            temporaryDirectory,
            networkEgress: "none",
            additionalDenyReadPaths: [secret],
          }).args,
        ],
        { encoding: "utf8" },
      );
      expect(result.stderr).toBe("");
      expect(result.status).toBe(0);
      expect(result.stdout).toBe("end\n");
    },
  );

  it.runIf(process.platform === "linux" && canRunHostBwrap())(
    "hides a relative link that climbs out of a root named through a link where the capsule follows it",
    () => {
      const { root, temporaryDirectory } = fixture();
      // On the host `../shared` climbs out of the resolved project folder; in
      // the capsule it climbs out of the root's linked name and reaches a
      // different, bound folder.
      const elsewhere = join(root, "elsewhere");
      const project = join(elsewhere, "real-project");
      mkdirSync(join(elsewhere, "shared"), { recursive: true });
      mkdirSync(project);
      writeFileSync(join(elsewhere, "shared", "token"), "decoy");
      const shared = join(root, "shared");
      mkdirSync(shared);
      writeFileSync(join(shared, "token"), "hidden");
      const linkedProject = join(root, "linked-project");
      symlinkSync(project, linkedProject);
      symlinkSync("../shared/token", join(project, "token"));
      const denied = join(linkedProject, "token");
      const result = spawnSync(
        DEFAULT_BWRAP_PATH,
        [
          ...buildBubblewrapLaunch({
            executable: "/bin/sh",
            args: ["-c", 'cat "$1" 2>/dev/null; echo end', "sh", denied],
            boundRoot: linkedProject,
            temporaryDirectory,
            networkEgress: "none",
            readRoots: [shared],
            additionalDenyReadPaths: [denied],
          }).args,
        ],
        { encoding: "utf8" },
      );
      expect(result.stderr).toBe("");
      expect(result.status).toBe(0);
      expect(result.stdout).toBe("end\n");
    },
  );

  it.runIf(process.platform === "linux" && canRunHostBwrap())(
    "keeps a write-denied link to a missing file from being written through",
    () => {
      const { boundRoot, temporaryDirectory } = fixture();
      mkdirSync(join(boundRoot, "shared"));
      const denied = join(boundRoot, ".mcp.json");
      symlinkSync("shared/mcp.json", denied);
      const result = spawnSync(
        DEFAULT_BWRAP_PATH,
        [
          ...buildBubblewrapLaunch({
            executable: "/bin/sh",
            args: [
              "-c",
              '{ echo planted > "$1"; } 2>/dev/null && echo written; echo end',
              "sh",
              denied,
            ],
            boundRoot,
            temporaryDirectory,
            networkEgress: "none",
            additionalDenyWritePaths: [denied],
          }).args,
        ],
        { encoding: "utf8" },
      );
      expect(result.stderr).toBe("");
      expect(result.stdout).toBe("end\n");
    },
  );

  it("makes a new cover for a denied file when other users could change the old one", () => {
    const { boundRoot, temporaryDirectory, bwrapPath } = fixture();
    const secret = join(boundRoot, "secret");
    writeFileSync(secret, "hidden");
    const coverOf = () =>
      boundPairs(
        buildBubblewrapLaunch(
          {
            executable: "/bin/sh",
            args: [],
            boundRoot,
            temporaryDirectory,
            networkEgress: "none",
            additionalDenyReadPaths: [secret],
          },
          { bwrapPath },
        ).args,
        "--ro-bind",
      ).find(([, target]) => target === secret)?.[0];
    const first = coverOf();
    if (first === undefined) throw new Error("The denied file was not covered.");
    // A cleaner can remove the folder, and another user can then make one of
    // the same name, open to them, in the shared temp directory.
    chmodSync(dirname(first), 0o777);

    const second = coverOf();
    expect(second).toBeDefined();
    expect(second).not.toBe(first);
  });

  it("keeps a proxied launch in its private network and starts it behind the forwarder", () => {
    const { root, boundRoot, temporaryDirectory, bwrapPath } = fixture();
    const sockets = join(root, "egress-launch");
    mkdirSync(sockets, { mode: 0o700 });
    const socket = join(sockets, "proxy.sock");
    const runtimeDirectory = join(root, "runtime");
    mkdirSync(runtimeDirectory);
    const runtime = join(runtimeDirectory, "node");

    const launch = buildBubblewrapLaunch(
      {
        executable: "/bin/sh",
        args: ["/scripts/command.sh"],
        boundRoot,
        temporaryDirectory,
        networkEgress: { kind: "proxied", endpoint: { kind: "unix-socket", path: socket } },
      },
      { bwrapPath, forwarderRuntime: runtime },
    );

    expect(launch.args).toContain("--unshare-all");
    expect(launch.args).not.toContain("--share-net");
    expect(boundPairs(launch.args, "--ro-bind")).not.toContainEqual([
      "/run/systemd/resolve",
      "/run/systemd/resolve",
    ]);
    expect(boundPairs(launch.args, "--ro-bind")).toContainEqual([sockets, sockets]);
    expect(boundPairs(launch.args, "--bind")).not.toContainEqual([sockets, sockets]);
    const forwarder = join(sockets, "forwarder.cjs");
    expect(launch.args.slice(launch.args.indexOf("--") + 1)).toEqual([
      runtime,
      "--no-warnings",
      forwarder,
      socket,
      String(LINUX_EGRESS_FORWARDER_PORT),
      "/bin/sh",
      "/scripts/command.sh",
    ]);
    expect(readFileSync(forwarder, "utf8")).toBe(LINUX_EGRESS_FORWARDER_SOURCE);
  });

  it("starts a process-denied proxied launch in a nested capsule that loads the filter onto the command alone", () => {
    const { root, boundRoot, temporaryDirectory, bwrapPath } = fixture();
    const sockets = join(root, "egress-plan");
    mkdirSync(sockets, { mode: 0o700 });
    const socket = join(sockets, "proxy.sock");
    const runtimeDirectory = join(root, "runtime");
    mkdirSync(runtimeDirectory);
    const runtime = join(runtimeDirectory, "node");
    writeFileSync(runtime, "", { mode: 0o755 });

    const launch = buildBubblewrapLaunch(
      {
        executable: "/bin/true",
        args: ["--acp"],
        boundRoot,
        temporaryDirectory,
        networkEgress: { kind: "proxied", endpoint: { kind: "unix-socket", path: socket } },
        allowProcessExec: false,
        allowProcessFork: false,
        writeBoundRoot: false,
      },
      { bwrapPath, forwarderRuntime: runtime },
    );

    // The forwarder runs unfiltered: no outer `--seccomp`, and no shell to hand it one.
    expect(launch.command).toBe(bwrapPath);
    const command = launch.args.slice(launch.args.indexOf("--") + 1);
    expect(command.slice(0, 6)).toEqual([
      runtime,
      "--no-warnings",
      join(sockets, "forwarder.cjs"),
      socket,
      String(LINUX_EGRESS_FORWARDER_PORT),
      "--child-seccomp",
    ]);
    const filter = command[6] ?? "";
    expect(readFileSync(filter).byteLength).toBeGreaterThan(0);
    // The nested capsule loads that filter onto the command, in a pid namespace
    // of its own with its own `/proc`, keeping every mount of the outer one.
    const nested = command.slice(7);
    expect(nested[0]).toBe(bwrapPath);
    expect(nested).toEqual(
      expect.arrayContaining(["--unshare-pid", "--seccomp", "3", "--cap-drop", "ALL"]),
    );
    expect(nested).not.toContain("--share-net");
    expect(nested).not.toContain("--unshare-net");
    expect(nested.slice(nested.indexOf("--") + 1)).toEqual(["/bin/true", "--acp"]);
    // The masks still hide host programs; the forwarder's runtime and Bubblewrap are bound alone.
    expect(boundPairs(launch.args, "--ro-bind")).toContainEqual([runtime, runtime]);
    expect(boundPairs(launch.args, "--ro-bind")).toContainEqual([bwrapPath, bwrapPath]);
  });

  it("hands the forwarder a loopback relay for each tool bridge port, and only for a proxied launch", () => {
    const { root, boundRoot, temporaryDirectory, bwrapPath } = fixture();
    const sockets = join(root, "egress-relay");
    mkdirSync(sockets, { mode: 0o700 });
    const socket = join(sockets, "proxy.sock");
    const runtime = join(root, "node");
    const proxied = {
      kind: "proxied",
      endpoint: { kind: "unix-socket", path: socket },
    } as const;

    const launch = buildBubblewrapLaunch(
      {
        executable: "/bin/true",
        args: [],
        boundRoot,
        temporaryDirectory,
        networkEgress: proxied,
        loopbackRelayPorts: [47011, 47012, 47011],
      },
      { bwrapPath, forwarderRuntime: runtime },
    );

    expect(launch.args.slice(launch.args.indexOf("--") + 1)).toEqual([
      runtime,
      "--no-warnings",
      join(sockets, "forwarder.cjs"),
      socket,
      String(LINUX_EGRESS_FORWARDER_PORT),
      "--loopback",
      "47011",
      "--loopback",
      "47012",
      "/bin/true",
    ]);
    for (const input of [
      { networkEgress: "allow", loopbackRelayPorts: [47011] },
      { networkEgress: proxied, loopbackRelayPorts: [LINUX_EGRESS_FORWARDER_PORT] },
      { networkEgress: proxied, loopbackRelayPorts: [0] },
    ] as const) {
      expect(() =>
        buildBubblewrapLaunch(
          { executable: "/bin/true", args: [], boundRoot, temporaryDirectory, ...input },
          { bwrapPath, forwarderRuntime: runtime },
        ),
      ).toThrow(ProcessConfinementError);
    }
  });

  it("hands the forwarder a server relay for each registered server, and only for a proxied launch", () => {
    const { root, boundRoot, temporaryDirectory, bwrapPath } = fixture();
    const sockets = join(root, "egress-relay");
    mkdirSync(sockets, { mode: 0o700 });
    const socket = join(sockets, "proxy.sock");
    const runtime = join(root, "node");
    const relaySocket = join(root, "ssh-sockets", "relay-0");
    const proxied = {
      kind: "proxied",
      endpoint: { kind: "unix-socket", path: socket },
    } as const;

    const launch = buildBubblewrapLaunch(
      {
        executable: "/bin/sh",
        args: ["script.sh"],
        boundRoot,
        temporaryDirectory,
        networkEgress: proxied,
        serverRelays: [{ port: 2201, socketPath: relaySocket }],
      },
      { bwrapPath, forwarderRuntime: runtime },
    );

    expect(launch.args.slice(launch.args.indexOf("--") + 1)).toEqual([
      runtime,
      "--no-warnings",
      join(sockets, "forwarder.cjs"),
      socket,
      String(LINUX_EGRESS_FORWARDER_PORT),
      "--server-relay",
      "2201",
      relaySocket,
      "/bin/sh",
      "script.sh",
    ]);
    for (const input of [
      { networkEgress: "allow", serverRelays: [{ port: 2201, socketPath: relaySocket }] },
      { networkEgress: proxied, serverRelays: [{ port: 2201, socketPath: "relay-0" }] },
      {
        networkEgress: proxied,
        serverRelays: [{ port: LINUX_EGRESS_FORWARDER_PORT, socketPath: relaySocket }],
      },
      {
        networkEgress: proxied,
        serverRelays: [
          { port: 2201, socketPath: relaySocket },
          { port: 2201, socketPath: relaySocket },
        ],
      },
    ] as const) {
      expect(() =>
        buildBubblewrapLaunch(
          { executable: "/bin/true", args: [], boundRoot, temporaryDirectory, ...input },
          { bwrapPath, forwarderRuntime: runtime },
        ),
      ).toThrow(ProcessConfinementError);
    }
  });

  it("refuses a proxied launch without its socket", () => {
    const { boundRoot, temporaryDirectory, bwrapPath } = fixture();
    for (const input of [
      { networkEgress: { kind: "proxied", endpoint: { kind: "loopback", port: 3128 } } },
      { networkEgress: { kind: "proxied", endpoint: { kind: "unix-socket", path: "proxy.sock" } } },
    ] as const) {
      expect(() =>
        buildBubblewrapLaunch(
          { executable: "/bin/true", args: [], boundRoot, temporaryDirectory, ...input },
          { bwrapPath },
        ),
      ).toThrow(ProcessConfinementError);
    }
  });

  it("starts an interactive shell on Linux without any Seatbelt rules", () => {
    const { root, boundRoot, temporaryDirectory, bwrapPath } = fixture();
    const shellStateDirectory = join(root, "shell-state");
    mkdirSync(shellStateDirectory);
    const launch = buildBubblewrapLaunch(
      {
        executable: "/bin/bash",
        args: ["-l"],
        boundRoot,
        temporaryDirectory,
        networkEgress: "none",
        terminal: { shellStateDirectory },
      },
      { bwrapPath },
    );

    expect(launch.command).toBe(bwrapPath);
    // Measured on bwrap 0.6.1: `--new-session` setsid()s the shell off its
    // pty, so job control dies ("no job control in this shell", `fg` refuses).
    expect(launch.args).not.toContain("--new-session");
    expect(launch.args).toContain("--dev");

    const nonTerminal = buildBubblewrapLaunch(
      {
        executable: "/bin/bash",
        args: ["-l"],
        boundRoot,
        temporaryDirectory,
        networkEgress: "none",
      },
      { bwrapPath },
    );
    expect(nonTerminal.args).toContain("--new-session");
  });

  it("still refuses raw Seatbelt rules on Linux even for a terminal", () => {
    const { root, boundRoot, temporaryDirectory, bwrapPath } = fixture();
    const shellStateDirectory = join(root, "shell-state");
    mkdirSync(shellStateDirectory);
    expect(() =>
      buildBubblewrapLaunch(
        {
          executable: "/bin/bash",
          args: ["-l"],
          boundRoot,
          temporaryDirectory,
          networkEgress: "none",
          terminal: { shellStateDirectory },
          extraRules: ["(allow pseudo-tty)"],
        },
        { bwrapPath },
      ),
    ).toThrow(ProcessConfinementError);
  });
});

// A provider runtime is launched with its Project as the bound root, its own
// state folder as a read root, and read-everywhere asked for, which Linux does
// not grant. The CI job that installs Bubblewrap sets
// OCTANT_REQUIRE_LINUX_ISOLATION so a missing bwrap fails instead of skipping.
describe("a provider runtime under Bubblewrap", () => {
  const previousHome = process.env.HOME;
  afterEach(() => {
    if (previousHome === undefined) delete process.env.HOME;
    else process.env.HOME = previousHome;
  });

  it("cannot read the person's credentials, whether outside its Project or inside a home opened as one", (context) => {
    if (process.platform !== "linux" || !canRunHostBwrap()) {
      if (process.env.OCTANT_REQUIRE_LINUX_ISOLATION === "1") {
        throw new Error(`Bubblewrap is required at ${DEFAULT_BWRAP_PATH} but cannot run.`);
      }
      context.skip("needs a runnable Bubblewrap on Linux");
    }
    const { root, temporaryDirectory } = fixture();
    const home = join(root, "home");
    const project = join(home, "project");
    const runtimeState = join(home, ".runtime-state");
    for (const folder of [project, runtimeState, join(home, ".aws"), join(home, ".ssh")]) {
      mkdirSync(folder, { recursive: true });
    }
    const awsCredentials = join(home, ".aws", "credentials");
    const sshKey = join(home, ".ssh", "id_ed25519");
    writeFileSync(awsCredentials, "aws-secret");
    writeFileSync(sshKey, "ssh-secret");
    writeFileSync(`${sshKey}.pub`, "ssh-ed25519 public");
    writeFileSync(join(home, "notes.txt"), "notes");
    writeFileSync(join(runtimeState, "settings.json"), "state");
    // The secret guard resolves the protected list against the account home.
    process.env.HOME = home;

    const runtimeReads = (boundRoot: string) => {
      const launch = buildBubblewrapLaunch({
        executable: "/bin/sh",
        args: [
          "-c",
          'for file in "$@"; do if text=$(cat "$file" 2>/dev/null); then echo "read:$text"; else echo refused; fi; done',
          "sh",
          awsCredentials,
          sshKey,
          join(runtimeState, "settings.json"),
          join(home, "notes.txt"),
        ],
        boundRoot,
        temporaryDirectory,
        readRoots: [boundRoot, temporaryDirectory, runtimeState],
        networkEgress: "none",
        writeBoundRoot: false,
        allowProcessExec: true,
        allowProcessFork: true,
        allowFileReadStar: true,
      });
      const result = spawnSync(launch.command, [...launch.args], { encoding: "utf8" });
      expect(result.stderr).not.toContain("bwrap:");
      expect(result.status).toBe(0);
      return result.stdout.trim().split("\n");
    };

    // Credentials beside the Project are absent from the capsule.
    expect(runtimeReads(project)).toEqual(["refused", "refused", "read:state", "refused"]);
    // Opening the home itself as the Project binds the credentials' folders,
    // and the secret guard covers each file; ordinary files stay readable.
    expect(runtimeReads(home)).toEqual(["read:", "read:", "read:state", "read:notes"]);
  });
});

describe("a Linux Chat or Plan capsule that admits processes", () => {
  it("starts a process but refuses every write outside its private temp and the runtime's state", (context) => {
    if (process.platform !== "linux" || !canRunHostBwrap()) {
      if (process.env.OCTANT_REQUIRE_LINUX_ISOLATION === "1") {
        throw new Error(`Bubblewrap is required at ${DEFAULT_BWRAP_PATH} but cannot run.`);
      }
      context.skip("needs a runnable Bubblewrap on Linux");
    }
    const { root, boundRoot, temporaryDirectory } = fixture();
    const runtimeState = join(root, "runtime-state");
    mkdirSync(runtimeState);
    writeFileSync(join(boundRoot, "README.md"), "checkout");
    // The flags a Linux Chat or Plan launch passes once its jail admits
    // processes: the checkout read-only, processes allowed, the runtime's own
    // state folder its one writable root beside the private temp.
    const launch = buildBubblewrapLaunch({
      executable: "/bin/sh",
      args: [
        "-c",
        [
          'attempt() { if (echo x > "$1") 2>/dev/null; then echo "wrote:$2"; else echo "refused:$2"; fi; }',
          'attempt "$1/README.md" checkout',
          'attempt "$1/new-file" checkout-new',
          'attempt "$2/scratch" temp',
          'attempt "$3/state" state',
          "attempt /etc/octant-plan-probe system",
          "attempt /tmp/octant-plan-probe shared-temp",
          'if /bin/cat "$1/README.md" >/dev/null && /bin/true; then echo started; else echo refused:process; fi',
        ].join("\n"),
        "sh",
        boundRoot,
        temporaryDirectory,
        runtimeState,
      ],
      boundRoot,
      temporaryDirectory,
      additionalWriteRoots: [runtimeState],
      readRoots: [boundRoot, temporaryDirectory, runtimeState],
      networkEgress: "none",
      writeBoundRoot: false,
      allowProcessExec: true,
      allowProcessFork: true,
      allowFileReadStar: true,
    });
    expect(launch.args).not.toContain("--seccomp");
    expect(launch.args).toContain("--cap-drop");
    const result = spawnSync(launch.command, [...launch.args], { encoding: "utf8" });
    expect(result.stderr).not.toContain("bwrap:");
    expect(result.status).toBe(0);
    expect(result.stdout.trim().split("\n")).toEqual([
      "refused:checkout",
      "refused:checkout-new",
      "wrote:temp",
      "wrote:state",
      "refused:system",
      // The capsule's own `/tmp` is a private tmpfs, never the host's.
      "wrote:shared-temp",
      "started",
    ]);
    expect(readFileSync(join(boundRoot, "README.md"), "utf8")).toBe("checkout");
    expect(existsSync(join(boundRoot, "new-file"))).toBe(false);
    expect(existsSync("/tmp/octant-plan-probe")).toBe(false);
  });

  it("omits a redundant read-only bind over a symlink inside a read-only parent while keeping sibling symlink binds and canonical targets", () => {
    const f = fixture();
    const home = join(f.root, "home");
    const awsDir = join(home, ".aws");
    const dotfiles = join(f.root, "dotfiles");
    const realNestedConfig = join(dotfiles, "nested-aws-config");
    const realSiblingConfig = join(dotfiles, "sibling-aws-config");
    const nestedLink = join(awsDir, "config");
    const siblingLink = join(home, "custom-aws-config");
    mkdirSync(awsDir, { recursive: true });
    mkdirSync(dotfiles, { recursive: true });
    writeFileSync(realNestedConfig, "[profile nested]\n");
    writeFileSync(realSiblingConfig, "[profile sibling]\n");
    symlinkSync(realNestedConfig, nestedLink);
    symlinkSync(realSiblingConfig, siblingLink);

    const launch = buildBubblewrapLaunch(
      {
        executable: "/bin/sh",
        args: ["-c", "true"],
        boundRoot: f.boundRoot,
        temporaryDirectory: f.temporaryDirectory,
        readRoots: [awsDir, nestedLink, realNestedConfig, siblingLink, realSiblingConfig],
        privateHomeAllowPaths: [
          awsDir,
          nestedLink,
          realNestedConfig,
          siblingLink,
          realSiblingConfig,
        ],
        protectedFiles: "provider-sign-ins",
        networkEgress: "allow",
      },
      { bwrapPath: f.bwrapPath },
    );

    const roBinds = boundPairs(launch.args, "--ro-bind");
    expect(roBinds).toContainEqual([awsDir, awsDir]);
    expect(roBinds).toContainEqual([realNestedConfig, realNestedConfig]);
    expect(roBinds).toContainEqual([realSiblingConfig, siblingLink]);
    expect(roBinds.some(([, target]) => target === nestedLink)).toBe(false);
  });
});

function hasFlagValue(args: ReadonlyArray<string>, flag: string, value: string): boolean {
  for (const [index, arg] of args.entries()) {
    if (arg === flag && args[index + 1] === value) return true;
  }
  return false;
}

function tmpfsTargets(args: ReadonlyArray<string>): string[] {
  const targets: string[] = [];
  for (const [index, arg] of args.entries()) {
    if (arg === "--tmpfs") {
      const target = args[index + 1];
      if (target !== undefined) targets.push(target);
    }
  }
  return targets;
}

function boundPairs(
  args: ReadonlyArray<string>,
  flag: "--bind" | "--ro-bind",
): Array<[string, string]> {
  const pairs: Array<[string, string]> = [];
  for (const [index, arg] of args.entries()) {
    if (arg !== flag) continue;
    const source = args[index + 1];
    const target = args[index + 2];
    if (source !== undefined && target !== undefined) pairs.push([source, target]);
  }
  return pairs;
}
