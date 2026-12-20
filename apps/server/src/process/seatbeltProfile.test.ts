import { spawn, spawnSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { createServer } from "node:net";
import { homedir, tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

// Passes through; the mid-walk test below wraps it to change a directory
// between its listing and the timestamp that is meant to vouch for it.
vi.mock("node:fs", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:fs")>();
  return { ...actual, readdirSync: vi.fn(actual.readdirSync) };
});
import {
  ProcessConfinementError,
  buildDenyDefaultSeatbeltProfile,
  escapeSeatbeltPath,
  makeProcessConfinementLive,
  privateHomeDenyReadRules,
  requireSandboxExec,
  SEATBELT_DENY_SERVER_CONTROL_SOCKETS,
  SERVER_CONTROL_SOCKET_PREFIX,
  seatbeltAllowLiteralReadRule,
  seatbeltAllowRule,
  seatbeltExecRule,
  seatbeltDenyRule,
  wrapCommandInSandboxExec,
} from "./seatbeltProfile";

const directories: string[] = [];
const REALPATH_PATH = "/bin/realpath";

afterEach(() => {
  for (const directory of directories.splice(0)) {
    rmSync(directory, { recursive: true, force: true });
  }
});

function temporaryRoot(): string {
  const directory = realpathSync(mkdtempSync(join(tmpdir(), "octant-seatbelt-")));
  directories.push(directory);
  return directory;
}

describe("shared Seatbelt profile builder", () => {
  it("keeps credential denials for a recipient whose binary parent overlaps an account home", () => {
    const base = temporaryRoot();
    const home = join(base, "home");
    const project = join(base, "project");
    mkdirSync(home);
    mkdirSync(project);
    const profile = buildDenyDefaultSeatbeltProfile({
      boundRoot: project,
      temporaryDirectory: project,
      networkEgress: "none",
      homeDirectory: home,
      usersDirectory: base,
      readRoots: [home],
      ownAccountAccess: "none",
    });
    expect(profile).toContain(
      `(deny file-read* file-write* (subpath "${escapeSeatbeltPath(join(home, ".codex/auth.json"))}"))`,
    );
  });

  it("refuses a provider outside Strict only other providers' sign-ins inside its folders, and every protected file under Strict", () => {
    const base = temporaryRoot();
    const home = join(base, "home");
    mkdirSync(home);
    const profileFor = (protectedFiles?: "provider-sign-ins") =>
      buildDenyDefaultSeatbeltProfile({
        boundRoot: home,
        temporaryDirectory: home,
        networkEgress: "none",
        homeDirectory: home,
        usersDirectory: base,
        ownAccountAccess: "none",
        ...(protectedFiles === undefined ? {} : { protectedFiles }),
      });
    const awsDenial = `"${escapeSeatbeltPath(join(home, ".aws/credentials"))}"`;
    const codexDenial = `(subpath "${escapeSeatbeltPath(join(home, ".codex/auth.json"))}")`;
    expect(profileFor()).toContain(awsDenial);
    expect(profileFor()).toContain(codexDenial);
    expect(profileFor("provider-sign-ins")).not.toContain(awsDenial);
    expect(profileFor("provider-sign-ins")).toContain(codexDenial);
  });

  it.skipIf(process.platform !== "darwin")(
    "starts the system shell without a shell-selection warning",
    () => {
      const root = temporaryRoot();
      const profile = buildDenyDefaultSeatbeltProfile({
        boundRoot: root,
        temporaryDirectory: root,
        networkEgress: "none",
        allowFileReadStar: true,
        privateHomeAllowPaths: [],
      });
      // The shell starts in the root the profile grants. Inheriting the test's
      // working directory would make it warn that it cannot read that
      // directory whenever the checkout sits under `/private`, which the
      // profile denies.
      const result = spawnSync(
        "/usr/bin/sandbox-exec",
        ["-p", profile, "/bin/sh", "-c", "printf shell-ok"],
        { encoding: "utf8", cwd: root },
      );
      expect(result.status).toBe(0);
      expect(result.stdout).toBe("shell-ok");
      expect(result.stderr).toBe("");
      const unrelatedFile = join(temporaryRoot(), "private.txt");
      writeFileSync(unrelatedFile, "must remain private");
      const denied = spawnSync(
        "/usr/bin/sandbox-exec",
        ["-p", profile, "/bin/cat", unrelatedFile],
        {
          encoding: "utf8",
          cwd: root,
        },
      );
      expect(denied.status).not.toBe(0);
      expect(denied.stdout).toBe("");
      expect(denied.stderr).toContain("Operation not permitted");
    },
  );

  it.skipIf(process.platform !== "darwin" || !existsSync(REALPATH_PATH))(
    "lets a program resolve a path inside the temporary directory it was granted",
    () => {
      // The temporary directory resolves beneath `/private`, which the profile
      // denies wholesale, and the kernel judges every component of a path. A
      // program that canonicalises a path inside its own temporary directory
      // was refused at that component even though the directory itself is
      // granted in full.
      const root = temporaryRoot();
      const profile = buildDenyDefaultSeatbeltProfile({
        boundRoot: root,
        temporaryDirectory: root,
        networkEgress: "none",
        allowFileReadStar: true,
        privateHomeAllowPaths: [],
      });
      const inside = join(root, "inside.txt");
      writeFileSync(inside, "resolvable");

      const resolved = spawnSync("/usr/bin/sandbox-exec", ["-p", profile, REALPATH_PATH, inside], {
        encoding: "utf8",
      });

      expect(resolved.stderr).toBe("");
      expect(resolved.status).toBe(0);
      expect(resolved.stdout.trim()).toBe(inside);
      // Stat is all that opens: the denied ancestors keep their contents and
      // their listings.
      const listed = spawnSync("/usr/bin/sandbox-exec", ["-p", profile, "/bin/ls", "/private"], {
        encoding: "utf8",
      });
      expect(listed.status).not.toBe(0);
    },
  );

  describe("a Project's extra folders", () => {
    function folders() {
      const root = temporaryRoot();
      const main = join(root, "main");
      const extra = join(root, "extra");
      const sibling = join(root, "sibling");
      const temporaryDirectory = join(root, "tmp");
      for (const folder of [main, extra, sibling, temporaryDirectory]) mkdirSync(folder);
      return { main, extra, sibling, temporaryDirectory };
    }

    it("grants an extra folder exactly the bound root's read and write rules", () => {
      const { main, extra, sibling, temporaryDirectory } = folders();
      const profile = buildDenyDefaultSeatbeltProfile({
        boundRoot: main,
        extraBoundRoots: [extra],
        temporaryDirectory,
        networkEgress: "none",
        privateHomeAllowPaths: [],
      });
      for (const folder of [main, extra]) {
        expect(profile).toContain(seatbeltAllowRule("file-read*", folder));
        expect(profile).toContain(seatbeltAllowRule("file-write*", folder));
      }
      expect(profile).not.toContain(seatbeltAllowRule("file-read*", sibling));
      expect(profile).not.toContain(seatbeltAllowRule("file-write*", sibling));
    });

    it("denies writes to an extra folder at a read-only level, as it does the bound root", () => {
      const { main, extra, temporaryDirectory } = folders();
      const profile = buildDenyDefaultSeatbeltProfile({
        boundRoot: main,
        extraBoundRoots: [extra],
        temporaryDirectory,
        networkEgress: "none",
        writeBoundRoot: false,
        privateHomeAllowPaths: [],
      });
      const lines = profile.split("\n");
      for (const folder of [main, extra]) {
        expect(lines).toContain(seatbeltAllowRule("file-read*", folder));
        expect(lines).toContain(seatbeltDenyRule("file-write*", folder));
        expect(lines).not.toContain(seatbeltAllowRule("file-write*", folder));
      }
    });

    it("keeps credential folders denied after granting the home folder as an extra folder", () => {
      const { main, temporaryDirectory } = folders();
      const home = join(temporaryRoot(), "home");
      mkdirSync(join(home, ".aws"), { recursive: true });
      const lines = buildDenyDefaultSeatbeltProfile({
        boundRoot: main,
        extraBoundRoots: [home],
        homeDirectory: home,
        temporaryDirectory,
        networkEgress: "none",
        privateHomeAllowPaths: [],
      }).split("\n");
      const granted = lines.lastIndexOf(seatbeltAllowRule("file-write*", home));
      const denied = lines.findLastIndex(
        (line) =>
          line.startsWith("(deny file-read* file-write*") && line.includes(join(home, ".aws")),
      );
      expect(granted).toBeGreaterThan(-1);
      expect(denied).toBeGreaterThan(granted);
    });

    it("refuses an extra folder that is relative or an ancestor of a denied system path", () => {
      const { main, temporaryDirectory } = folders();
      const build = (extra: string) =>
        buildDenyDefaultSeatbeltProfile({
          boundRoot: main,
          extraBoundRoots: [extra],
          temporaryDirectory,
          networkEgress: "none",
          privateHomeAllowPaths: [],
        });
      expect(() => build("notes")).toThrow(ProcessConfinementError);
      expect(() => build("/Library")).toThrow(ProcessConfinementError);
    });

    it.skipIf(process.platform !== "darwin")(
      "lets a confined process write into an extra folder and not into a sibling folder",
      () => {
        const { main, extra, sibling, temporaryDirectory } = folders();
        const launch = makeProcessConfinementLive({ platform: "darwin" }).prepare({
          executable: "/bin/sh",
          args: [
            "-c",
            `echo main > '${join(main, "a.txt")}'; echo extra > '${join(extra, "b.txt")}'; echo sibling > '${join(sibling, "c.txt")}'`,
          ],
          boundRoot: main,
          extraBoundRoots: [extra],
          temporaryDirectory,
          networkEgress: "none",
          allowFileReadStar: true,
        });
        const result = spawnSync(launch.command, [...launch.args], { cwd: main, encoding: "utf8" });
        expect(existsSync(join(main, "a.txt"))).toBe(true);
        expect(existsSync(join(extra, "b.txt"))).toBe(true);
        expect(existsSync(join(sibling, "c.txt"))).toBe(false);
        expect(result.stderr).toContain("Operation not permitted");
      },
    );
  });

  it("denies a bound root it may not write even when the temporary directory holds it", () => {
    // A scratch checkout under `$TMPDIR` — where the provider smokes put theirs
    // — was writable through the temporary directory's own subpath grant, so a
    // Plan launch could create a file inside the checkout it may only read.
    const temporaryDirectory = temporaryRoot();
    const checkout = join(temporaryDirectory, "checkout");
    mkdirSync(checkout);

    const profile = buildDenyDefaultSeatbeltProfile({
      boundRoot: checkout,
      temporaryDirectory,
      networkEgress: "none",
      writeBoundRoot: false,
      allowFileReadStar: true,
      privateHomeAllowPaths: [],
    });

    const lines = profile.split("\n");
    expect(lines).toContain(seatbeltDenyRule("file-write*", checkout));
    expect(lines.indexOf(seatbeltDenyRule("file-write*", checkout))).toBeGreaterThan(
      lines.indexOf(seatbeltAllowRule("file-write*", temporaryDirectory)),
    );
    expect(profile).not.toContain(seatbeltAllowRule("file-write*", checkout));
  });

  describe("a read-only bound root beneath a write grant", () => {
    function readOnlyProfile(input: {
      readonly boundRoot: string;
      readonly temporaryDirectory: string;
      readonly additionalWriteRoots?: ReadonlyArray<string>;
    }): string {
      return buildDenyDefaultSeatbeltProfile({
        ...input,
        networkEgress: "none",
        writeBoundRoot: false,
        allowFileReadStar: true,
        privateHomeAllowPaths: [],
      });
    }

    function writeFrom(profile: string, cwd: string, file: string): boolean {
      spawnSync("/usr/bin/sandbox-exec", ["-p", profile, "/bin/sh", "-c", `echo x > '${file}'`], {
        cwd,
        encoding: "utf8",
      });
      return existsSync(file);
    }

    it("denies the checkout after a write root above it, not before", () => {
      // A repository under a configured provider config directory: the write
      // root is an ancestor of the bound root, and its subpath allow re-opened
      // the checkout whenever it came after the denial.
      const root = temporaryRoot();
      const configHome = join(root, "claude-config");
      const checkout = join(configHome, "repo");
      const temporaryDirectory = join(root, "tmp");
      mkdirSync(checkout, { recursive: true });
      mkdirSync(temporaryDirectory);

      const lines = readOnlyProfile({
        boundRoot: checkout,
        temporaryDirectory,
        additionalWriteRoots: [configHome],
      }).split("\n");

      expect(lines.lastIndexOf(seatbeltDenyRule("file-write*", checkout))).toBeGreaterThan(
        lines.lastIndexOf(seatbeltAllowRule("file-write*", configHome)),
      );
    });

    it("re-allows a write grant at or beneath the bound root after denying it", () => {
      // Chat binds a provider's managed home as its root and lists the same
      // directory as a write root, so denying last must not take that away.
      const root = temporaryRoot();
      const managedHome = join(root, "managed-home");
      const state = join(managedHome, ".state");
      const temporaryDirectory = join(root, "tmp");
      mkdirSync(state, { recursive: true });
      mkdirSync(temporaryDirectory);

      const lines = readOnlyProfile({
        boundRoot: managedHome,
        temporaryDirectory,
        additionalWriteRoots: [managedHome, state],
      }).split("\n");
      const deny = lines.lastIndexOf(seatbeltDenyRule("file-write*", managedHome));

      expect(deny).toBeGreaterThan(-1);
      expect(lines.lastIndexOf(seatbeltAllowRule("file-write*", managedHome))).toBeGreaterThan(
        deny,
      );
      expect(lines.lastIndexOf(seatbeltAllowRule("file-write*", state))).toBeGreaterThan(deny);
    });

    it.skipIf(process.platform !== "darwin")(
      "refuses a write into a checkout that sits under a write root, and still writes the root",
      () => {
        const root = temporaryRoot();
        const configHome = join(root, "claude-config");
        const checkout = join(configHome, "repo");
        const temporaryDirectory = join(root, "tmp");
        mkdirSync(checkout, { recursive: true });
        mkdirSync(temporaryDirectory);
        const profile = readOnlyProfile({
          boundRoot: checkout,
          temporaryDirectory,
          additionalWriteRoots: [configHome],
        });

        expect(writeFrom(profile, root, join(checkout, "planted.txt"))).toBe(false);
        // The write root is still a write root outside the checkout.
        expect(writeFrom(profile, root, join(configHome, "state.txt"))).toBe(true);
      },
    );

    it.skipIf(process.platform !== "darwin")(
      "keeps a managed home writable when it is both the bound root and a write root",
      () => {
        const root = temporaryRoot();
        const managedHome = join(root, "managed-home");
        const temporaryDirectory = join(root, "tmp");
        mkdirSync(managedHome);
        mkdirSync(temporaryDirectory);
        const profile = readOnlyProfile({
          boundRoot: managedHome,
          temporaryDirectory,
          additionalWriteRoots: [managedHome],
        });

        expect(writeFrom(profile, root, join(managedHome, "session.json"))).toBe(true);
      },
    );

    it.skipIf(process.platform !== "darwin")(
      "keeps a write root beneath the checkout writable and the rest of the checkout read-only",
      () => {
        const root = temporaryRoot();
        const checkout = join(root, "project");
        const state = join(checkout, ".state");
        const temporaryDirectory = join(root, "tmp");
        mkdirSync(state, { recursive: true });
        mkdirSync(temporaryDirectory);
        const profile = readOnlyProfile({
          boundRoot: checkout,
          temporaryDirectory,
          additionalWriteRoots: [state],
        });

        expect(writeFrom(profile, root, join(state, "cache.bin"))).toBe(true);
        expect(writeFrom(profile, root, join(checkout, "planted.txt"))).toBe(false);
      },
    );
  });

  it("lets extraRules exec /usr/bin/security without opening the keychain files", () => {
    const root = temporaryRoot();
    const profile = buildDenyDefaultSeatbeltProfile({
      boundRoot: root,
      temporaryDirectory: root,
      networkEgress: "allow",
      allowFileReadStar: true,
      allowProcessExec: false,
      privateHomeAllowPaths: [],
      extraRules: [
        seatbeltExecRule("/usr/bin/security"),
        '(allow mach-lookup (global-name "com.apple.SecurityServer"))',
        '(allow mach-lookup (global-name "com.apple.securityd.xpc"))',
      ],
    });

    expect(profile).toContain(seatbeltExecRule("/usr/bin/security"));
    expect(profile).toContain('(allow mach-lookup (global-name "com.apple.SecurityServer"))');
    expect(profile).toContain(seatbeltDenyRule("file-read*", "/Library/Keychains"));
    expect(profile).not.toContain(seatbeltAllowRule("file-read*", "/Library/Keychains"));
    expect(profile).not.toContain(seatbeltExecRule("/bin/sh"));
  });

  it.skipIf(process.platform !== "darwin" || !existsSync("/usr/bin/security"))(
    "opens a Keychain sign-in to security and the one login keychain file, and nothing beside them",
    () => {
      const root = temporaryRoot();
      const home = join(root, "home");
      const keychains = join(home, "Library", "Keychains");
      const checkout = join(root, "checkout");
      const temporaryDirectory = join(root, "tmp");
      mkdirSync(keychains, { recursive: true });
      mkdirSync(checkout);
      mkdirSync(temporaryDirectory);
      const loginKeychain = join(keychains, "login.keychain-db");
      const otherKeychain = join(keychains, "metadata.keychain-db");
      writeFileSync(loginKeychain, "kych\n");
      writeFileSync(otherKeychain, "kych\n");
      const script = join(checkout, "runtime.sh");
      writeFileSync(
        script,
        [
          "#!/bin/bash",
          `IFS= read -r login < '${loginKeychain}' && echo login=read`,
          `IFS= read -r other < '${otherKeychain}' && echo other=read`,
          "/usr/bin/security help >/dev/null 2>&1 && echo security=ran",
          "/bin/sh -c 'echo shell=ran' >/dev/null 2>&1 && echo shell=ran",
          "echo reached-the-end",
          "",
        ].join("\n"),
        { mode: 0o700 },
      );
      // The rules a confined Claude subscription launch takes. Measured on
      // macOS 27.0.1 with Claude Code 2.1.296: the runtime is signed out with
      // any one of them missing, and needs no shell and no other keychain file.
      const profile = buildDenyDefaultSeatbeltProfile({
        boundRoot: checkout,
        temporaryDirectory,
        networkEgress: "none",
        writeBoundRoot: false,
        allowFileReadStar: true,
        allowProcessExec: false,
        allowProcessFork: true,
        execAllowPaths: ["/bin/bash", script],
        extraRules: [
          seatbeltExecRule("/usr/bin/security"),
          '(allow mach-lookup (global-name "com.apple.SecurityServer"))',
          '(allow mach-lookup (global-name "com.apple.securityd.xpc"))',
          seatbeltAllowLiteralReadRule(loginKeychain),
        ],
        homeDirectory: home,
        usersDirectory: root,
      });

      expect(profile).not.toContain(seatbeltExecRule("/bin/sh"));
      expect(profile).not.toContain("(allow process-exec)\n");
      const output = spawnSync("/usr/bin/sandbox-exec", ["-p", profile, script], {
        cwd: checkout,
        encoding: "utf8",
      }).stdout;
      expect(output).toContain("reached-the-end");
      expect(output).toContain("login=read");
      expect(output).toContain("security=ran");
      // The rest of the folder and every shell stay closed.
      expect(output).not.toContain("other=read");
      expect(output).not.toContain("shell=ran");
    },
  );

  it("grants the resolved form of a launch root reached through a symlink", () => {
    const root = temporaryRoot();
    const checkout = join(root, "project");
    mkdirSync(checkout);
    const lexical = join(root, "project-link");
    symlinkSync(checkout, lexical);

    const profile = buildDenyDefaultSeatbeltProfile({
      boundRoot: lexical,
      temporaryDirectory: lexical,
      networkEgress: "none",
      allowFileReadStar: true,
      privateHomeAllowPaths: [],
    });

    const resolved = realpathSync(lexical);
    expect(resolved).not.toBe(lexical);
    expect(profile).toContain(seatbeltAllowRule("file-read*", resolved));
    expect(profile).toContain(seatbeltAllowRule("file-write*", resolved));
    expect(profile).toContain(seatbeltAllowRule("file-read*", lexical));
  });

  it("refuses a launch root whose resolved form is an ancestor of a denied path", () => {
    const root = temporaryRoot();
    const link = join(root, "root-link");
    symlinkSync("/", link);

    expect(() =>
      buildDenyDefaultSeatbeltProfile({
        boundRoot: link,
        temporaryDirectory: join(root, "tmp"),
        networkEgress: "none",
        allowFileReadStar: true,
        privateHomeAllowPaths: [],
      }),
    ).toThrow(ProcessConfinementError);
  });

  it("builds a deny-default profile with exactly one bound root write plus private temp", () => {
    const root = temporaryRoot();
    const boundRoot = join(root, "project");
    const temporaryDirectory = join(root, "tmp");
    mkdirSync(boundRoot);
    mkdirSync(temporaryDirectory);
    const homeSibling = join(root, "home-sibling");
    mkdirSync(homeSibling);

    const profile = buildDenyDefaultSeatbeltProfile({
      boundRoot,
      temporaryDirectory,
      readRoots: [boundRoot, temporaryDirectory],
      networkEgress: "none",
      privateHomeAllowPaths: [boundRoot, temporaryDirectory],
      homeDirectory: root,
      usersDirectory: root,
    });

    expect(profile).toContain("(version 1)");
    expect(profile).toContain("(deny default)");
    expect(profile).toContain("(allow process-exec)");
    expect(profile).toContain("(allow process-fork)");
    expect(profile).toContain("(allow signal (target self))");
    expect(profile).toContain("(allow signal (target children))");
    expect(profile).toContain("(allow sysctl-read)");
    expect(profile).not.toContain("(allow network*)");
    expect(profile).toContain(seatbeltAllowRule("file-write*", boundRoot));
    expect(profile).toContain(seatbeltAllowRule("file-write*", temporaryDirectory));
    expect(profile).toContain(seatbeltAllowRule("file-read*", boundRoot));
    expect(profile).toContain('(allow file-write-data (literal "/dev/null"))');
    expect(profile).toContain(seatbeltDenyRule("file-read*", homeSibling));
    expect(profile.split(seatbeltAllowRule("file-write*", boundRoot)).length - 1).toBe(1);
  });

  it("includes network* only when OS egress materializes to allow", () => {
    const root = temporaryRoot();
    const boundRoot = join(root, "project");
    const temporaryDirectory = join(root, "tmp");
    mkdirSync(boundRoot);
    mkdirSync(temporaryDirectory);

    const denied = buildDenyDefaultSeatbeltProfile({
      boundRoot,
      temporaryDirectory,
      networkEgress: "none",
      privateHomeAllowPaths: [boundRoot, temporaryDirectory],
      homeDirectory: root,
      usersDirectory: root,
    });
    const allowed = buildDenyDefaultSeatbeltProfile({
      boundRoot,
      temporaryDirectory,
      networkEgress: "allow",
      privateHomeAllowPaths: [boundRoot, temporaryDirectory],
      homeDirectory: root,
      usersDirectory: root,
    });

    expect(denied).not.toContain("(allow network*)");
    expect(allowed).toContain("(allow network*)");
    for (const profile of [denied, allowed]) {
      expect(profile.trimEnd().endsWith(SEATBELT_DENY_SERVER_CONTROL_SOCKETS.join("\n"))).toBe(
        true,
      );
    }
  });

  it.skipIf(process.platform !== "darwin")(
    "keeps a launch with network from opening a server Project's control socket",
    async () => {
      const folder = mkdtempSync(SERVER_CONTROL_SOCKET_PREFIX);
      const socket = join(folder, "control");
      const listener = createServer((connection) => connection.end("reached\n"));
      await new Promise<void>((resolve) => listener.listen(socket, resolve));
      try {
        const run = (profile: string, script: string) =>
          new Promise<string>((resolve) => {
            const child = spawn("/usr/bin/sandbox-exec", ["-p", profile, "/bin/sh", "-c", script]);
            let output = "";
            child.stdout.on("data", (chunk: Buffer) => (output += chunk.toString()));
            child.on("close", () => resolve(output));
          });
        const moved = `${folder}-moved`;
        const open = "(version 1)\n(allow default)\n(allow network*)";
        const guarded = [open, ...SEATBELT_DENY_SERVER_CONTROL_SOCKETS].join("\n");
        expect(await run(open, `nc -U '${socket}'`)).toBe("reached\n");
        expect(await run(guarded, `nc -U '${socket}'`)).toBe("");
        expect(await run(guarded, `mv '${socket}' '${moved}' && nc -U '${moved}'`)).toBe("");
        expect(await run(guarded, `ln '${socket}' '${moved}' && nc -U '${moved}'`)).toBe("");
      } finally {
        listener.close();
        rmSync(folder, { recursive: true, force: true });
        rmSync(`${folder}-moved`, { force: true });
      }
    },
  );

  it("opens only the launch's proxy port on proxied network, and refuses a proxy it cannot name", () => {
    const root = temporaryRoot();
    const boundRoot = join(root, "project");
    const temporaryDirectory = join(root, "tmp");
    mkdirSync(boundRoot);
    mkdirSync(temporaryDirectory);
    const input = {
      boundRoot,
      temporaryDirectory,
      privateHomeAllowPaths: [boundRoot, temporaryDirectory],
      homeDirectory: root,
      usersDirectory: root,
    };

    const proxied = buildDenyDefaultSeatbeltProfile({
      ...input,
      networkEgress: { kind: "proxied", endpoint: { kind: "loopback", port: 50_123 } },
    });

    const network = proxied.split("\n").filter((line) => line.startsWith("(allow network"));
    expect(network).toEqual(['(allow network-outbound (remote ip "localhost:50123"))']);
    // TLS still runs in the client, so the trust daemon stays reachable.
    expect(proxied).toContain('(allow mach-lookup (global-name "com.apple.trustd"))');
    expect(proxied).not.toContain("mDNSResponder");
    for (const endpoint of [
      { kind: "unix-socket", path: join(root, "proxy.sock") },
      { kind: "loopback", port: 0 },
      { kind: "loopback", port: 65_536 },
    ] as const) {
      expect(() =>
        buildDenyDefaultSeatbeltProfile({
          ...input,
          networkEgress: { kind: "proxied", endpoint },
        }),
      ).toThrow(ProcessConfinementError);
    }
  });

  it("denies sensitive system reads even for toolchain profiles with network egress", () => {
    const profile = buildDenyDefaultSeatbeltProfile({
      boundRoot: "/private/tmp/octant-project",
      temporaryDirectory: "/private/tmp/octant-temporary",
      networkEgress: "allow",
      allowFileReadStar: true,
      readRoots: ["/private/tmp/octant-project", "/private/tmp/octant-temporary"],
      privateHomeAllowPaths: [],
    });

    for (const path of ["/etc/ssh", "/var/root", "/Library/Keychains", "/private"]) {
      expect(profile).toContain(seatbeltDenyRule("file-read*", path));
    }
    expect(profile).toContain("(allow network*)");

    // The broad /private deny must not make a legitimate exact bound root
    // unreadable; the later allow is the narrow exception for this launch.
    expect(profile.indexOf(seatbeltDenyRule("file-read*", "/private"))).toBeLessThan(
      profile.indexOf(seatbeltAllowRule("file-read*", "/private/tmp/octant-project")),
    );
  });

  it("opens the Simulator lookups and the runtime mount only when the launch drives the Simulator", () => {
    const common = {
      boundRoot: "/private/tmp/octant-project",
      temporaryDirectory: "/private/tmp/octant-temporary",
      networkEgress: "none",
      privateHomeAllowPaths: [],
    } as const;
    const ordinary = buildDenyDefaultSeatbeltProfile({ ...common });
    const simulator = buildDenyDefaultSeatbeltProfile({
      ...common,
      allowSimulatorControl: true,
    });

    // A repository test run never talks to CoreSimulatorService, so it keeps
    // the tighter profile.
    expect(ordinary).not.toContain("mach-lookup");
    expect(ordinary).not.toContain("cryptexd");
    expect(simulator).toContain(
      '(allow mach-lookup (global-name-prefix "com.apple.CoreSimulator."))',
    );
    expect(simulator).toContain(
      '(allow mach-lookup (global-name "com.apple.system.opendirectoryd.libinfo"))',
    );
    // The installed runtimes live on the cryptex mount. Without this read
    // `simctl` still exits 0, but reports an empty device set.
    expect(simulator).toContain(
      seatbeltAllowRule("file-read*", "/private/var/run/com.apple.security.cryptexd/mnt"),
    );
    // No unbounded wildcard: the named prefix above is the whole exception.
    expect(simulator).not.toContain('(allow mach-lookup (global-name "com.apple."))');
    expect(simulator).not.toContain("(allow mach-lookup)");
    expect(simulator.match(/mach-lookup/g)).toHaveLength(2);
  });

  it("keeps a toolchain launch able to read its own roots without restating them", () => {
    // The broad-read escape hatch exists for runtimes like Git and provider
    // CLIs. macOS resolves the temporary directory beneath `/private`, so a
    // launch that did not repeat its roots in `readRoots` lost the one
    // directory every one of those runtimes writes through.
    const profile = buildDenyDefaultSeatbeltProfile({
      boundRoot: "/private/tmp/octant-project",
      temporaryDirectory: "/private/tmp/octant-temporary",
      additionalWriteRoots: ["/private/tmp/octant-provider-home"],
      networkEgress: "none",
      allowFileReadStar: true,
      privateHomeAllowPaths: [],
    });

    // Assert the deny rule is actually present before comparing indexOf
    // positions below: indexOf returns -1 for a missing rule, which is
    // smaller than any real match position, so the ordering check would
    // pass vacuously if this deny rule were ever dropped from the profile.
    expect(profile).toContain(seatbeltDenyRule("file-read*", "/private"));

    for (const path of [
      "/private/tmp/octant-project",
      "/private/tmp/octant-temporary",
      "/private/tmp/octant-provider-home",
    ]) {
      expect(profile).toContain(seatbeltAllowRule("file-read*", path));
      expect(profile.indexOf(seatbeltDenyRule("file-read*", "/private"))).toBeLessThan(
        profile.indexOf(seatbeltAllowRule("file-read*", path)),
      );
    }
  });

  it("denies the sensitive paths no matter what a caller asks for", () => {
    // The boundary is the product's, not the caller's: a launch that could
    // replace it would pair an empty list with the broad read rule and reach
    // the Keychain.
    const profile = buildDenyDefaultSeatbeltProfile({
      boundRoot: "/private/tmp/octant-project",
      temporaryDirectory: "/private/tmp/octant-temporary",
      networkEgress: "none",
      allowFileReadStar: true,
      additionalDenyReadPaths: ["/private/tmp/octant-sibling"],
      privateHomeAllowPaths: [],
    });

    for (const path of ["/Volumes", "/Network", "/etc/ssh", "/var/root", "/Library/Keychains"]) {
      expect(profile).toContain(seatbeltDenyRule("file-read*", path));
    }
    expect(profile).toContain(seatbeltDenyRule("file-read*", "/private/tmp/octant-sibling"));
  });

  it("re-allows the public TLS configuration under /private but not OpenSSL's private-key directory", () => {
    const profile = buildDenyDefaultSeatbeltProfile({
      boundRoot: "/private/tmp/octant-project",
      temporaryDirectory: "/private/tmp/octant-temporary",
      networkEgress: "none",
      allowFileReadStar: true,
      privateHomeAllowPaths: [],
    });
    const denial = profile.indexOf(seatbeltDenyRule("file-read*", "/private"));
    for (const path of [
      "/private/etc/ssl/openssl.cnf",
      "/private/etc/ssl/x509v3.cnf",
      "/private/etc/ssl/cert.pem",
    ]) {
      expect(profile.indexOf(seatbeltAllowLiteralReadRule(path))).toBeGreaterThan(denial);
    }
    expect(
      profile.indexOf(seatbeltAllowRule("file-read*", "/private/etc/ssl/certs")),
    ).toBeGreaterThan(denial);
    // `/etc/ssl/private` is where OpenSSL keeps keys by default; a subpath
    // grant on the parent would hand it to every confined launch.
    expect(profile).not.toContain('(subpath "/private/etc/ssl")');
    expect(profile).not.toContain("/private/etc/ssl/private");
  });

  it("refuses a launch root that is an ancestor of a denied sensitive path", () => {
    // Seatbelt is last-match-wins: the launch-root allow rules are emitted
    // after the DEFAULT_DENY_READ_PATHS deny rules (see the comment above
    // that block), so an allow subpath at or above a denied path would win
    // and reopen the whole denied subtree, including /Library/Keychains.
    expect(() =>
      buildDenyDefaultSeatbeltProfile({
        boundRoot: "/Library",
        temporaryDirectory: "/private/tmp/octant-temporary",
        networkEgress: "none",
        privateHomeAllowPaths: [],
      }),
    ).toThrow(ProcessConfinementError);
  });

  it("refuses a launch root equal to a denied sensitive path", () => {
    expect(() =>
      buildDenyDefaultSeatbeltProfile({
        boundRoot: "/private/tmp/octant-project",
        temporaryDirectory: "/private",
        networkEgress: "none",
        privateHomeAllowPaths: [],
      }),
    ).toThrow(ProcessConfinementError);
  });

  it("still allows a launch root that is a descendant of a denied sensitive path", () => {
    // The temporary directory always resolves under /private/var, so a
    // descendant of a denied path must remain reachable even though the
    // ancestor itself is refused.
    const profile = buildDenyDefaultSeatbeltProfile({
      boundRoot: "/private/tmp/octant-project",
      temporaryDirectory: "/private/tmp/octant-temporary",
      networkEgress: "none",
      privateHomeAllowPaths: [],
    });
    expect(profile).toContain(seatbeltAllowRule("file-read*", "/private/tmp/octant-project"));
  });

  it("escapes Seatbelt path literals", () => {
    expect(escapeSeatbeltPath('/tmp/weird"path\\here')).toBe('/tmp/weird\\"path\\\\here');
    expect(seatbeltAllowRule("file-read*", '/tmp/x"y')).toBe(
      '(allow file-read* (subpath "/tmp/x\\"y"))',
    );
    expect(seatbeltDenyRule("file-write*", "/tmp/z")).toBe('(deny file-write* (subpath "/tmp/z"))');
  });

  it("enumerates deny rules for the remainder of the user home", () => {
    const root = temporaryRoot();
    const allowed = join(root, "allowed");
    const denied = join(root, "denied");
    mkdirSync(allowed);
    mkdirSync(denied);

    const rules = privateHomeDenyReadRules({
      allowedPaths: [allowed],
      homeDirectory: root,
      usersDirectory: root,
    });

    expect(rules).toContain(seatbeltDenyRule("file-read*", denied));
    expect(rules).not.toContain(seatbeltDenyRule("file-read*", allowed));
  });

  it("reuses the private-home deny rules while the home folder is unchanged", () => {
    const root = temporaryRoot();
    const allowed = join(root, "allowed");
    mkdirSync(allowed);
    const input = {
      allowedPaths: [allowed],
      homeDirectory: root,
      usersDirectory: root,
    };

    const first = privateHomeDenyReadRules(input);
    // A rebuilt rule set is a new array; the cached answer is the same one.
    expect(privateHomeDenyReadRules(input)).toBe(first);
  });

  it("denies a folder created in the home directory after the rules were first built", async () => {
    const root = temporaryRoot();
    const allowed = join(root, "allowed");
    mkdirSync(allowed);
    const input = {
      allowedPaths: [allowed],
      homeDirectory: root,
      usersDirectory: root,
    };
    privateHomeDenyReadRules(input);

    // The cache keys on directory mtimes, which resolve to the millisecond;
    // a pause keeps the fixture off the boundary it shares with the first walk.
    await new Promise((resolve) => setTimeout(resolve, 5));
    const created = join(root, "created-later");
    mkdirSync(created);

    expect(privateHomeDenyReadRules(input)).toContain(seatbeltDenyRule("file-read*", created));
  });

  it("does not keep rules a directory changed under while they were being read", async () => {
    const root = temporaryRoot();
    const allowed = join(root, "allowed");
    mkdirSync(allowed);
    const input = {
      allowedPaths: [allowed],
      homeDirectory: root,
      usersDirectory: root,
    };
    // Directory mtimes resolve to the millisecond; the pause keeps the
    // mid-walk write off the boundary it would otherwise share with `mkdir`.
    await new Promise((resolve) => setTimeout(resolve, 5));
    const actual = await vi.importActual<typeof import("node:fs")>("node:fs");
    const created = join(root, "created-mid-walk");
    let listedRoot = false;
    vi.mocked(readdirSync).mockImplementation((...args: Parameters<typeof readdirSync>) => {
      const entries = actual.readdirSync(...args);
      if (!listedRoot && args[0] === root) {
        listedRoot = true;
        writeFileSync(created, "");
      }
      return entries;
    });
    try {
      privateHomeDenyReadRules(input);
      expect(privateHomeDenyReadRules(input)).toContain(seatbeltDenyRule("file-read*", created));
    } finally {
      vi.mocked(readdirSync).mockImplementation(actual.readdirSync);
    }
  });

  it("opens Apple trust evaluation only when the launch may reach the network", () => {
    const root = temporaryRoot();
    const input = {
      boundRoot: join(root, "project"),
      temporaryDirectory: join(root, "tmp"),
      privateHomeAllowPaths: [] as ReadonlyArray<string>,
    };
    const reachable = buildDenyDefaultSeatbeltProfile({ ...input, networkEgress: "allow" });
    expect(reachable).toContain('(allow mach-lookup (global-name "com.apple.trustd"))');
    expect(reachable).toContain('(allow mach-lookup (global-name "com.apple.trustd.agent"))');
    expect(reachable).toContain(seatbeltAllowRule("file-read*", "/System/Library/Keychains"));
    expect(reachable).toContain(seatbeltAllowRule("file-read*", "/System/Library/Security"));

    const offline = buildDenyDefaultSeatbeltProfile({ ...input, networkEgress: "none" });
    expect(offline).not.toContain("mach-lookup");
    expect(offline).not.toContain("/System/Library/Keychains");
    expect(offline).not.toContain("/System/Library/Security");
  });

  it("wraps a command with sandbox-exec -p profile --", () => {
    const launch = wrapCommandInSandboxExec({
      sandboxPath: "/usr/bin/sandbox-exec",
      profile: "(version 1)\n(deny default)\n",
      executable: "/usr/bin/git",
      args: ["status"],
    });
    expect(launch).toEqual({
      command: "/usr/bin/sandbox-exec",
      args: ["-p", "(version 1)\n(deny default)\n", "--", "/usr/bin/git", "status"],
    });
  });

  it("places fixed recipient admission and proxy promotion inside the prepared sandbox", () => {
    const root = temporaryRoot();
    const sandboxPath = join(root, "sandbox-exec");
    writeFileSync(sandboxPath, "#!/bin/sh\n", { mode: 0o700 });
    const confinement = makeProcessConfinementLive({ platform: "darwin", sandboxPath });
    const input = {
      executable: "/bin/echo",
      args: ["literal recipient argument"],
      boundRoot: root,
      temporaryDirectory: root,
      networkEgress: {
        kind: "proxied" as const,
        endpoint: { kind: "loopback" as const, port: 8735 },
      },
      recipientAdmission: { digest: "0".repeat(64), identity: "fixture-identity" },
      ownAccountAccess: "none" as const,
    };
    const launch = confinement.prepare(input);
    expect(launch.command).toBe(sandboxPath);
    expect(launch.args.slice(0, 1)).toEqual(["-p"]);
    const boundary = launch.args.indexOf("--");
    expect(launch.args[boundary + 1]).toBe("/usr/bin/env");
    expect(launch.args).toContain("-e");
    expect(launch.args.slice(-4)).toEqual([
      "/bin/echo",
      "0".repeat(64),
      "fixture-identity",
      "literal recipient argument",
    ]);
    expect(() => confinement.prepare({ ...input, networkEgress: "allow" })).toThrow(
      ProcessConfinementError,
    );
  });

  it("fails closed when sandbox-exec is missing or not executable", () => {
    const root = temporaryRoot();
    const missing = join(root, "missing-sandbox-exec");
    expect(() => requireSandboxExec({ platform: "darwin", sandboxPath: missing })).toThrow(
      ProcessConfinementError,
    );
    expect(() =>
      requireSandboxExec({ platform: "linux", sandboxPath: "/usr/bin/sandbox-exec" }),
    ).toThrow(ProcessConfinementError);

    const notExecutable = join(root, "sandbox-exec");
    writeFileSync(notExecutable, "#!/bin/sh\n", { mode: 0o600 });
    expect(() => requireSandboxExec({ platform: "darwin", sandboxPath: notExecutable })).toThrow(
      ProcessConfinementError,
    );
  });

  it("live confinement prepares a sandboxed launch and never falls back unconfined", () => {
    const root = temporaryRoot();
    const boundRoot = join(root, "project");
    const temporaryDirectory = join(root, "tmp");
    const sandboxPath = join(root, "sandbox-exec");
    mkdirSync(boundRoot);
    mkdirSync(temporaryDirectory);
    writeFileSync(sandboxPath, "#!/bin/sh\n", { mode: 0o700 });
    chmodSync(sandboxPath, 0o700);

    const confinement = makeProcessConfinementLive({
      platform: "darwin",
      sandboxPath,
      homeDirectory: root,
      usersDirectory: root,
    });
    const launch = confinement.prepare({
      executable: "/usr/bin/true",
      args: [],
      boundRoot,
      temporaryDirectory,
      networkEgress: "none",
    });

    expect(launch.command).toBe(sandboxPath);
    expect(launch.args[0]).toBe("-p");
    expect(launch.args[1]).toContain("(deny default)");
    expect(launch.args[1]).toContain(seatbeltAllowRule("file-write*", boundRoot));
    expect(launch.args[1]).toContain(seatbeltAllowRule("file-write*", temporaryDirectory));
    expect(launch.args[1]).not.toContain("(allow network*)");
    expect(launch.args.slice(2, 4)).toEqual(["--", "/usr/bin/true"]);

    const missing = makeProcessConfinementLive({
      platform: "darwin",
      sandboxPath: join(root, "absent"),
      homeDirectory: root,
      usersDirectory: root,
    });
    expect(() =>
      missing.prepare({
        executable: "/usr/bin/true",
        args: [],
        boundRoot,
        temporaryDirectory,
        networkEgress: "allow",
      }),
    ).toThrow(ProcessConfinementError);
    expect(existsSync(join(root, "absent"))).toBe(false);
  });

  it("supports provider-style additional write roots without dropping bound-root semantics", () => {
    const root = temporaryRoot();
    const boundRoot = join(root, "project");
    const temporaryDirectory = join(root, "tmp");
    const providerHome = join(root, "provider-home");
    mkdirSync(boundRoot);
    mkdirSync(temporaryDirectory);
    mkdirSync(providerHome);

    const profile = buildDenyDefaultSeatbeltProfile({
      boundRoot,
      temporaryDirectory,
      additionalWriteRoots: [providerHome],
      readRoots: [boundRoot, temporaryDirectory, providerHome],
      networkEgress: "allow",
      allowFileReadStar: true,
      privateHomeAllowPaths: [boundRoot, temporaryDirectory, providerHome],
      homeDirectory: root,
      usersDirectory: root,
    });

    expect(profile).toContain("(allow file-read*)");
    expect(profile).toContain(seatbeltDenyRule("file-read*", "/Volumes"));
    expect(profile).toContain(seatbeltDenyRule("file-read*", "/Network"));
    expect(profile).toContain(seatbeltAllowRule("file-write*", boundRoot));
    expect(profile).toContain(seatbeltAllowRule("file-write*", temporaryDirectory));
    expect(profile).toContain(seatbeltAllowRule("file-write*", providerHome));
  });

  it("denies an isolated root to a launch bound to its ancestor while the launch carrying it stays allowed", () => {
    const root = temporaryRoot();
    const boundRoot = root;
    const temporaryDirectory = join(root, "tmp");
    const captures = join(root, "data", "apple-runtime", "captures");
    mkdirSync(temporaryDirectory);
    mkdirSync(captures, { recursive: true });
    const shared = {
      boundRoot,
      temporaryDirectory,
      networkEgress: "allow" as const,
      allowFileReadStar: true,
      readRoots: [boundRoot, temporaryDirectory],
      isolatedRoots: [captures],
      homeDirectory: root,
      usersDirectory: root,
    };

    const withoutGrant = buildDenyDefaultSeatbeltProfile(shared).split("\n");
    const rootAllowIndex = withoutGrant.findIndex(
      (line) => line.includes("allow file-read*") && line.includes(boundRoot),
    );
    const denyReadIndex = withoutGrant.findIndex(
      (line) => line.includes("deny file-read*") && line.includes(captures),
    );
    const denyWriteIndex = withoutGrant.findIndex(
      (line) => line.includes("deny file-write*") && line.includes(captures),
    );
    expect(denyReadIndex).toBeGreaterThan(rootAllowIndex);
    expect(denyWriteIndex).toBeGreaterThan(rootAllowIndex);
    expect(
      withoutGrant.some((line) => line.includes("allow file") && line.includes(captures)),
    ).toBe(false);

    const withGrant = buildDenyDefaultSeatbeltProfile({
      ...shared,
      additionalWriteRoots: [captures],
    }).split("\n");
    const lastDenyIndex = Math.max(
      withGrant.findIndex((line) => line.includes("deny file-read*") && line.includes(captures)),
      withGrant.findIndex((line) => line.includes("deny file-write*") && line.includes(captures)),
    );
    expect(
      withGrant.findIndex(
        (line, index) =>
          index > lastDenyIndex && line.includes("allow file-read*") && line.includes(captures),
      ),
    ).toBeGreaterThan(-1);
    expect(
      withGrant.findIndex(
        (line, index) =>
          index > lastDenyIndex && line.includes("allow file-write*") && line.includes(captures),
      ),
    ).toBeGreaterThan(-1);
  });

  it("can omit bound-root writes for plan/read-only profiles", () => {
    const root = temporaryRoot();
    const boundRoot = join(root, "project");
    const temporaryDirectory = join(root, "tmp");
    const providerHome = join(root, "provider-home");
    mkdirSync(boundRoot);
    mkdirSync(temporaryDirectory);
    mkdirSync(providerHome);

    const profile = buildDenyDefaultSeatbeltProfile({
      boundRoot,
      temporaryDirectory,
      writeBoundRoot: false,
      additionalWriteRoots: [providerHome],
      allowFileReadStar: true,
      networkEgress: "allow",
      allowProcessExec: false,
      allowProcessFork: false,
      privateHomeAllowPaths: [boundRoot, temporaryDirectory, providerHome],
      homeDirectory: root,
      usersDirectory: root,
    });

    expect(profile).not.toContain("(allow process-exec)");
    expect(profile).not.toContain("(allow process-fork)");
    expect(profile).not.toContain(seatbeltAllowRule("file-write*", boundRoot));
    expect(profile).toContain(seatbeltAllowRule("file-write*", providerHome));
    expect(profile).toContain(seatbeltAllowRule("file-write*", temporaryDirectory));
  });

  it("prepares a Plan launch without process-exec, process-fork, or bound-root writes", () => {
    const root = temporaryRoot();
    const boundRoot = join(root, "project");
    const temporaryDirectory = join(root, "tmp");
    const providerHome = join(root, "provider-home");
    const sandboxPath = join(root, "sandbox-exec");
    mkdirSync(boundRoot);
    mkdirSync(temporaryDirectory);
    mkdirSync(providerHome);
    writeFileSync(sandboxPath, "#!/bin/sh\n", { mode: 0o700 });
    chmodSync(sandboxPath, 0o700);

    const launch = makeProcessConfinementLive({
      platform: "darwin",
      sandboxPath,
      homeDirectory: root,
      usersDirectory: root,
    }).prepare({
      executable: "/usr/bin/true",
      args: [],
      boundRoot,
      temporaryDirectory,
      networkEgress: "none",
      writeBoundRoot: false,
      allowProcessExec: false,
      allowProcessFork: false,
      additionalWriteRoots: [providerHome],
    });

    const profile = launch.args[1];
    expect(profile).not.toContain("(allow process-exec)");
    expect(profile).not.toContain("(allow process-fork)");
    expect(profile).not.toContain(seatbeltAllowRule("file-write*", boundRoot));
    expect(profile).toContain(seatbeltAllowRule("file-write*", temporaryDirectory));
    expect(profile).toContain(seatbeltAllowRule("file-write*", providerHome));
  });

  it("keeps a confined script and its env-resolved interpreter executable when exec is otherwise denied", () => {
    const root = temporaryRoot();
    const boundRoot = join(root, "project");
    const temporaryDirectory = join(root, "tmp");
    const binDirectory = join(root, "bin");
    const sandboxPath = join(root, "sandbox-exec");
    const interpreter = join(binDirectory, "node");
    const script = join(root, "cli.js");
    mkdirSync(boundRoot);
    mkdirSync(temporaryDirectory);
    mkdirSync(binDirectory);
    writeFileSync(sandboxPath, "#!/bin/sh\n", { mode: 0o700 });
    writeFileSync(interpreter, "#!/bin/sh\n", { mode: 0o700 });
    writeFileSync(script, "#!/usr/bin/env node\nconsole.log(1)\n", { mode: 0o700 });

    const launch = makeProcessConfinementLive({
      platform: "darwin",
      sandboxPath,
      homeDirectory: root,
      usersDirectory: root,
      interpreterSearchPath: `/nonexistent:${binDirectory}`,
    }).prepare({
      executable: script,
      args: ["--mode", "rpc"],
      boundRoot,
      temporaryDirectory,
      networkEgress: "none",
      writeBoundRoot: false,
      allowProcessExec: false,
      allowProcessFork: false,
    });

    const profile = launch.args[1];
    expect(profile).not.toContain("(allow process-exec)");
    expect(profile).toContain(seatbeltExecRule(realpathSync(script)));
    expect(profile).toContain(seatbeltExecRule("/usr/bin/env"));
    expect(profile).toContain(seatbeltExecRule(realpathSync(interpreter)));
    expect(profile).not.toContain(seatbeltExecRule("/bin/sh"));
  });

  it("keeps an env-resolved interpreter launcher readable without opening its sibling binaries", () => {
    const root = temporaryRoot();
    const boundRoot = join(root, "project");
    const temporaryDirectory = join(root, "tmp");
    const launcherDirectory = join(root, ".local/bin");
    const runtimeDirectory = join(root, ".hermes/node/bin");
    const packageDirectory = join(root, ".local/lib/provider");
    const sandboxPath = join(root, "sandbox-exec");
    const interpreter = join(runtimeDirectory, "node");
    const launcher = join(launcherDirectory, "node");
    const sibling = join(launcherDirectory, "npm");
    const script = join(packageDirectory, "cli.js");
    mkdirSync(boundRoot);
    mkdirSync(temporaryDirectory);
    mkdirSync(launcherDirectory, { recursive: true });
    mkdirSync(runtimeDirectory, { recursive: true });
    mkdirSync(packageDirectory, { recursive: true });
    writeFileSync(sandboxPath, "#!/bin/sh\n", { mode: 0o700 });
    writeFileSync(interpreter, "#!/bin/sh\n", { mode: 0o700 });
    writeFileSync(sibling, "#!/bin/sh\n", { mode: 0o700 });
    symlinkSync(interpreter, launcher);
    writeFileSync(script, "#!/usr/bin/env node\nconsole.log(1)\n", { mode: 0o700 });

    const launch = makeProcessConfinementLive({
      platform: "darwin",
      sandboxPath,
      homeDirectory: root,
      usersDirectory: root,
      interpreterSearchPath: launcherDirectory,
    }).prepare({
      executable: script,
      args: [],
      boundRoot,
      temporaryDirectory,
      networkEgress: "none",
      allowFileReadStar: true,
      allowProcessExec: false,
      allowProcessFork: false,
    });

    const profile = launch.args[1];
    expect(profile).toContain(seatbeltExecRule(launcher));
    expect(profile).toContain(seatbeltExecRule(interpreter));
    expect(profile).not.toContain(seatbeltDenyRule("file-read*", launcherDirectory));
    expect(profile).not.toContain(seatbeltDenyRule("file-read*", launcher));
    expect(profile).toContain(seatbeltDenyRule("file-read*", sibling));
  });

  it("resolves the interpreter past env options and environment assignments", () => {
    const root = temporaryRoot();
    const boundRoot = join(root, "project");
    const temporaryDirectory = join(root, "tmp");
    const binDirectory = join(root, "bin");
    const sandboxPath = join(root, "sandbox-exec");
    const interpreter = join(binDirectory, "node");
    const script = join(root, "cli.js");
    mkdirSync(boundRoot);
    mkdirSync(temporaryDirectory);
    mkdirSync(binDirectory);
    writeFileSync(sandboxPath, "#!/bin/sh\n", { mode: 0o700 });
    writeFileSync(interpreter, "#!/bin/sh\n", { mode: 0o700 });
    writeFileSync(script, "#!/usr/bin/env -u NODE_OPTIONS FORCE_COLOR=0 node\nconsole.log(1)\n", {
      mode: 0o700,
    });

    const launch = makeProcessConfinementLive({
      platform: "darwin",
      sandboxPath,
      homeDirectory: root,
      usersDirectory: root,
      interpreterSearchPath: binDirectory,
    }).prepare({
      executable: script,
      args: [],
      boundRoot,
      temporaryDirectory,
      networkEgress: "none",
      writeBoundRoot: false,
      allowProcessExec: false,
      allowProcessFork: false,
    });

    const profile = launch.args[1];
    expect(profile).toContain(seatbeltExecRule(realpathSync(interpreter)));
  });

  it("allows the exact Python framework companion launched by a script interpreter", () => {
    const root = temporaryRoot();
    const boundRoot = join(root, "project");
    const temporaryDirectory = join(root, "tmp");
    const sandboxPath = join(root, "sandbox-exec");
    const frameworkRoot = join(root, "Python.framework", "Versions", "3.14");
    const interpreter = join(frameworkRoot, "bin", "python3.14");
    const companion = join(frameworkRoot, "Resources/Python.app/Contents/MacOS/Python");
    const script = join(root, "vibe-acp");
    mkdirSync(boundRoot);
    mkdirSync(temporaryDirectory);
    mkdirSync(join(frameworkRoot, "bin"), { recursive: true });
    mkdirSync(join(frameworkRoot, "Resources/Python.app/Contents/MacOS"), { recursive: true });
    writeFileSync(sandboxPath, "#!/bin/sh\n", { mode: 0o700 });
    writeFileSync(interpreter, "#!/bin/sh\n", { mode: 0o700 });
    writeFileSync(companion, "#!/bin/sh\n", { mode: 0o700 });
    writeFileSync(script, `#!${interpreter}\n`, { mode: 0o700 });

    const launch = makeProcessConfinementLive({
      platform: "darwin",
      sandboxPath,
      homeDirectory: root,
      usersDirectory: root,
    }).prepare({
      executable: script,
      args: [],
      boundRoot,
      temporaryDirectory,
      networkEgress: "none",
      allowProcessExec: false,
      allowProcessFork: false,
    });

    const profile = launch.args[1]!;
    expect(profile).toContain(seatbeltExecRule(realpathSync(companion)));
    expect(profile).not.toContain("(allow process-exec)\n");
  });

  it("keeps process-exec fully denied for a program with no interpreter beyond itself", () => {
    const root = temporaryRoot();
    const boundRoot = join(root, "project");
    const temporaryDirectory = join(root, "tmp");
    const sandboxPath = join(root, "sandbox-exec");
    // A system utility can be a symlink, which legitimately needs two literals.
    const executable = realpathSync(process.execPath);
    mkdirSync(boundRoot);
    mkdirSync(temporaryDirectory);
    writeFileSync(sandboxPath, "#!/bin/sh\n", { mode: 0o700 });

    const launch = makeProcessConfinementLive({
      platform: "darwin",
      sandboxPath,
      homeDirectory: root,
      usersDirectory: root,
    }).prepare({
      executable,
      args: [],
      boundRoot,
      temporaryDirectory,
      networkEgress: "none",
      allowProcessExec: false,
    });

    const execRules = launch.args[1]!.split("\n").filter((line) => line.includes("process-exec"));
    expect(execRules).toEqual([seatbeltExecRule(executable)]);
  });

  it("grants a terminal launch its pseudo-terminal and shell-state ancestor metadata on macOS", () => {
    const root = temporaryRoot();
    const boundRoot = join(root, "project");
    const temporaryDirectory = join(root, "tmp");
    const shellStateDirectory = join(root, "shell-state", "repo_test");
    const sandboxPath = join(root, "sandbox-exec");
    mkdirSync(boundRoot);
    mkdirSync(temporaryDirectory);
    mkdirSync(shellStateDirectory, { recursive: true });
    writeFileSync(sandboxPath, "#!/bin/sh\n", { mode: 0o700 });

    const launch = makeProcessConfinementLive({
      platform: "darwin",
      sandboxPath,
      homeDirectory: root,
      usersDirectory: root,
    }).prepare({
      executable: "/usr/bin/true",
      args: [],
      boundRoot,
      temporaryDirectory,
      networkEgress: "none",
      terminal: { shellStateDirectory },
    });

    const profile = launch.args[1]!;
    expect(profile).toContain("(allow pseudo-tty)");
    expect(profile).toContain('(allow file-ioctl (regex #"^/dev/ttys[0-9]+$"))');
    expect(profile).toContain(
      `(allow file-read-metadata (literal "${dirname(realpathSync(shellStateDirectory))}"))`,
    );
    expect(profile.indexOf('(allow file-write-data (literal "/dev/null"))')).toBeLessThan(
      profile.indexOf("(allow pseudo-tty)"),
    );
  });
});

describe("host home deny helper defaults", () => {
  it("uses the process home when callers do not override directories", () => {
    const allowed = realpathSync(homedir());
    const rules = privateHomeDenyReadRules({ allowedPaths: [allowed] });
    expect(rules.every((rule) => rule.startsWith("(deny file-read*"))).toBe(true);
  });

  it("keeps a link that resolves through an allowed directory readable", () => {
    // A versioned launcher (`~/.local/bin/tool` -> `.../_versions/current/bin/tool`)
    // is only executable if the kernel can resolve the links on the way, and
    // resolving a link needs read-metadata on the link itself. The allowed
    // path is the resolved version directory, so the `current` link is not a
    // prefix of it and would otherwise be denied.
    const root = temporaryRoot();
    const versions = join(root, "versions");
    const allowedVersion = join(versions, "1.2.3");
    mkdirSync(join(allowedVersion, "bin"), { recursive: true });
    const allowedBinary = join(allowedVersion, "bin", "tool");
    writeFileSync(allowedBinary, "#!/bin/sh\n");
    symlinkSync("1.2.3", join(versions, "current"));
    mkdirSync(join(root, "elsewhere"));

    const rules = privateHomeDenyReadRules({
      allowedPaths: [allowedBinary, allowedVersion, join(root, "bin")],
      homeDirectory: root,
      usersDirectory: root,
    });

    expect(rules).not.toContain(seatbeltDenyRule("file-read*", join(versions, "current")));
    expect(rules).toContain(seatbeltDenyRule("file-read*", join(root, "elsewhere")));
  });

  it("keeps a broken link readable only while its target text is on an allowed path", () => {
    // The allowance reads the link's own target text and never follows it, so
    // a broken link onto an allowed path grants link metadata and nothing
    // else — there is no file to open. A broken link whose target is unrelated
    // to the allowed set stays denied.
    const root = temporaryRoot();
    const allowed = join(root, "allowed");
    mkdirSync(allowed);
    const ontoAllowed = join(root, "onto-allowed");
    const ontoElsewhere = join(root, "onto-elsewhere");
    symlinkSync(join(allowed, "missing"), ontoAllowed);
    symlinkSync(join(root, "elsewhere", "missing"), ontoElsewhere);

    const rules = privateHomeDenyReadRules({
      allowedPaths: [allowed],
      homeDirectory: root,
      usersDirectory: root,
    });

    expect(rules).not.toContain(seatbeltDenyRule("file-read*", ontoAllowed));
    expect(rules).toContain(seatbeltDenyRule("file-read*", ontoElsewhere));
  });

  it("keeps a link to a path outside the allowed set denied", () => {
    const root = temporaryRoot();
    const allowed = join(root, "allowed");
    const secrets = join(root, "secrets");
    mkdirSync(allowed);
    mkdirSync(secrets);
    symlinkSync(secrets, join(root, "escape"));

    const rules = privateHomeDenyReadRules({
      allowedPaths: [allowed],
      homeDirectory: root,
      usersDirectory: root,
    });

    expect(rules).toContain(seatbeltDenyRule("file-read*", join(root, "escape")));
  });
});
