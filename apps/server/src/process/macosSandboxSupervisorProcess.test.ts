import { execFileSync, spawn, spawnSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  readdirSync,
  renameSync,
  symlinkSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it, vi } from "vitest";
import { nativeSandboxTestDirectory } from "./nativeSandboxDirectory.test-support";
import { configureSandboxRestrictionsAuthority } from "./sandboxRuntimePolicy";
import { decodeSandboxPolicySelection } from "@octant/contracts/sandbox-policy";
import { makeProcessConfinementLive, buildDenyDefaultSeatbeltProfile } from "./seatbeltProfile";

function heartbeat(path: string): string {
  try {
    return readFileSync(path, "utf8");
  } catch {
    return "";
  }
}

describe.skipIf(process.platform !== "darwin")("native sandbox scope supervisor", () => {
  it("preserves stdio and cwd, revokes detached descendants after client death and recovers its receipt", async () => {
    const root = nativeSandboxTestDirectory("octant-supervisor-");
    chmodSync(root, 0o700);
    // The programs it starts keep their temporary files here too, and no Python cache elsewhere.
    vi.stubEnv("TMPDIR", root);
    vi.stubEnv("PYTHONPYCACHEPREFIX", undefined);
    const executable = join(root, "scope");
    const beat = join(root, "heartbeat");
    const extensionProbe = join(root, "extension-probe");
    const script = join(root, "work.py");
    const epoch = "native-test:epoch";
    let child: ReturnType<typeof spawn> | undefined;
    try {
      execFileSync(
        "/usr/bin/xcrun",
        [
          "clang",
          "-DOCTANT_SCOPE_TRACE",
          "-O2",
          "-Wall",
          "-Wextra",
          "-Werror",
          "-Wl,-sectcreate,__RESTRICT,__restrict,/dev/null",
          "-o",
          executable,
          fileURLToPath(
            new URL("../../../desktop/native/sandbox-scope/OctantSandboxScope.c", import.meta.url),
          ),
        ],
        { timeout: 20000 },
      );
      execFileSync(
        "/usr/bin/xcrun",
        [
          "clang",
          "-O2",
          "-Wall",
          "-Wextra",
          "-Werror",
          "-Wno-deprecated-declarations",
          "-o",
          extensionProbe,
          fileURLToPath(new URL("./fixtures/macosFileExtension.c", import.meta.url)),
          "-lsandbox",
        ],
        { timeout: 20000 },
      );
      const extension = spawnSync(extensionProbe, [root], { encoding: "utf8", timeout: 10000 });
      expect(extension.status, extension.stderr).toBe(0);
      console.info("native object-bound extension capability:", extension.stdout.trim());
      writeFileSync(
        script,
        `import os, sys, time, signal
signal.alarm(15)
print("cwd=" + os.getcwd(), flush=True)
print("input=" + sys.stdin.readline().strip(), flush=True)
if os.fork() == 0:
 os.setsid()
 for i in range(600):
  with open("${beat}", "w") as f: f.write(str(i))
  time.sleep(.02)
 os._exit(0)
time.sleep(12)
`,
      );
      child = spawn(
        executable,
        [
          "--run",
          root,
          epoch,
          "--",
          "/usr/bin/sandbox-exec",
          "-p",
          "(version 1)(allow default)",
          "/usr/bin/python3",
          script,
        ],
        { cwd: root },
      );
      let stdout = "",
        stderr = "";
      child.stdout?.on("data", (chunk) => {
        stdout += String(chunk);
      });
      child.stderr?.on("data", (chunk) => {
        stderr += String(chunk);
      });
      child.stdin?.end("host input\n");
      const exited = new Promise<void>((resolve) => child?.once("exit", () => resolve()));
      // The heartbeat can reach disk before Node delivers the flushed stdout chunks.
      await vi.waitFor(
        () => {
          expect(heartbeat(beat)).not.toBe("");
          expect(stdout, stderr).toContain(`cwd=${root}`);
          expect(stdout).toContain("input=host input");
        },
        { timeout: 12000 },
      );
      expect(readdirSync(root).some((name) => name.endsWith(".scope"))).toBe(true);
      child.kill("SIGKILL");
      await exited;
      // The launchd supervisor notices EOF independently of its dead client.
      await expect
        .poll(
          () => {
            const before = heartbeat(beat);
            return new Promise<boolean>((resolve) =>
              setTimeout(() => resolve(heartbeat(beat) === before), 100),
            );
          },
          { timeout: 6000 },
        )
        .toBe(true);
      execFileSync(executable, ["--reap", root, epoch], { timeout: 10000 });
      expect(readdirSync(root).some((name) => name.endsWith(".scope"))).toBe(false);
      const after = heartbeat(beat);
      await new Promise((resolve) => setTimeout(resolve, 150));
      expect(heartbeat(beat)).toBe(after);
      const normal = spawnSync(
        executable,
        [
          "--run",
          root,
          epoch,
          "--",
          "/usr/bin/sandbox-exec",
          "-p",
          "(version 1)(allow default)",
          "/bin/sh",
          "-c",
          "printf completed; exit 7",
        ],
        { cwd: root, encoding: "utf8", timeout: 10000 },
      );
      expect(normal.status, normal.stderr).toBe(7);
      expect(normal.stdout).toBe("completed");
      expect(readdirSync(root).some((name) => name.endsWith(".scope"))).toBe(false);

      const native = spawnSync(
        executable,
        [
          "--run-native",
          root,
          "native-provider:epoch",
          "--",
          "/bin/sh",
          "-c",
          "printf native-provider; exit 9",
        ],
        { cwd: root, encoding: "utf8", timeout: 10000 },
      );
      expect(native.status, native.stderr).toBe(9);
      expect(native.stdout).toBe("native-provider");
      expect(readdirSync(root).some((name) => name.endsWith(".scope"))).toBe(false);

      // A launch macOS gives no helper runs nothing, and says so.
      const unstarted = spawnSync(
        "/usr/bin/sandbox-exec",
        [
          "-p",
          '(version 1)(allow default)(deny process-exec (literal "/bin/launchctl"))',
          executable,
          "--run-native",
          root,
          "no-helper:epoch",
          "--",
          "/bin/sh",
          "-c",
          "printf ran",
        ],
        { cwd: root, encoding: "utf8", timeout: 10000 },
      );
      expect(unstarted.status, unstarted.stderr).toBe(125);
      expect(unstarted.stdout).toBe("");
      expect(unstarted.stderr).toContain("macOS did not start the sandbox helper");
      expect(readdirSync(root).some((name) => name.endsWith(".scope"))).toBe(false);

      // Recover even if both trusted control processes die before revocation.
      // The durable receipt binds the kernel coalition across orphaning.
      rmSync(beat, { force: true });
      const lost = spawn(
        process.execPath,
        [
          "--input-type=module",
          "-e",
          `
import {spawn} from 'node:child_process';
const child=spawn(process.argv[1],["--run-native",process.argv[2],"lost-owners:epoch","--","/usr/bin/python3",process.argv[3]],{cwd:process.argv[2],stdio:["pipe","ignore","ignore"]});
child.stdin.end("restart recovery\\n");
setTimeout(()=>process.exit(0),15000);
`,
          executable,
          root,
          script,
        ],
        { cwd: root },
      );
      child = lost;
      lost.stdout?.resume();
      lost.stderr?.resume();
      const lostExit = new Promise<void>((resolve) => lost.once("exit", () => resolve()));
      await expect
        .poll(() => readdirSync(root).filter((name) => name.endsWith(".scope")).length, {
          timeout: 10000,
        })
        .toBe(1);
      await expect.poll(() => heartbeat(beat), { timeout: 10000 }).not.toBe("");
      const receiptName = readdirSync(root).find((name) => name.endsWith(".scope"));
      if (receiptName === undefined) throw new Error("Missing durable scope receipt");
      const receipt = readFileSync(join(root, receiptName));
      const owner = receipt.readInt32LE(24),
        client = receipt.readInt32LE(28);
      expect(owner).toBe(lost.pid);
      const label = receipt.subarray(232, 392).toString("utf8").split("\0")[0];
      const job = execFileSync("/bin/launchctl", ["print", `gui/${process.getuid?.()}/${label}`], {
        encoding: "utf8",
        timeout: 3000,
      });
      const service = Number(job.match(/\bpid = (\d+)/)?.[1]);
      expect(service).toBeGreaterThan(1);
      expect(service).not.toBe(process.pid);
      process.kill(service, "SIGKILL");
      process.kill(client, "SIGKILL");
      lost.kill("SIGKILL");
      await lostExit;
      execFileSync(executable, ["--reap", root, "--stale"], { timeout: 10000 });
      expect(readdirSync(root).some((name) => name.endsWith(".scope"))).toBe(false);
      const recoveredHeartbeat = heartbeat(beat);
      await new Promise((resolve) => setTimeout(resolve, 150));
      expect(heartbeat(beat)).toBe(recoveredHeartbeat);

      const librarySource = join(root, "loader.c");
      const library = join(root, "loader.dylib");
      const payloadSource = join(root, "payload.c");
      const payload = join(root, "payload");
      const canary = join(root, "outside-profile");
      writeFileSync(
        librarySource,
        `#include <fcntl.h>
#include <stdlib.h>
#include <unistd.h>
__attribute__((constructor)) static void injected(void) {
 const char *path=getenv("OCTANT_SCOPE_LOADER_CANARY");
 if(path){int fd=open(path,O_WRONLY|O_CREAT,0600);if(fd>=0){write(fd,"escaped",7);close(fd);}}
}`,
      );
      writeFileSync(payloadSource, "int main(void) { return 0; }\n");
      execFileSync(
        "/usr/bin/xcrun",
        ["clang", "-Wall", "-Wextra", "-Werror", "-dynamiclib", "-o", library, librarySource],
        { timeout: 15000 },
      );
      execFileSync(
        "/usr/bin/xcrun",
        ["clang", "-Wall", "-Wextra", "-Werror", "-o", payload, payloadSource],
        { timeout: 15000 },
      );
      const loaderEnvironment = {
        ...process.env,
        DYLD_INSERT_LIBRARIES: library,
        OCTANT_SCOPE_LOADER_CANARY: canary,
      };
      const control = spawnSync(payload, [], { cwd: root, env: loaderEnvironment, timeout: 5000 });
      expect(control.status).toBe(0);
      expect(existsSync(canary)).toBe(true);
      rmSync(canary);
      const loader = spawnSync(
        executable,
        [
          "--run",
          root,
          "loader:epoch",
          "--",
          "/usr/bin/sandbox-exec",
          "-p",
          `(version 1)(allow default)(deny file-write* (literal "${canary}"))`,
          payload,
        ],
        {
          cwd: root,
          timeout: 10000,
          encoding: "utf8",
          env: loaderEnvironment,
        },
      );
      expect(loader.status, loader.stderr).toBe(0);
      expect(existsSync(canary)).toBe(false);

      const previous = heartbeat(beat);
      const hostScript = `const {spawn}=require("node:child_process"); const fs=require("node:fs");
const child=spawn(process.argv[1],["--run",process.argv[2],"host-death:epoch","--","/usr/bin/sandbox-exec","-p","(version 1)(allow default)","/usr/bin/python3",process.argv[3]],{cwd:process.argv[2],stdio:"ignore"});
const deadline=setTimeout(()=>{child.kill("SIGKILL");process.exit(2)},12000);
const timer=setInterval(()=>{try {if(fs.readFileSync(process.argv[4],"utf8")!==process.argv[5]){clearTimeout(deadline);clearInterval(timer);process.exit(0)}}catch{}},20);`;
      const host = spawn(
        process.execPath,
        ["-e", hostScript, executable, root, script, beat, previous],
        { stdio: "ignore" },
      );
      const hostExit = await new Promise<number | null>((resolve) => host.once("exit", resolve));
      expect(hostExit).toBe(0);
      await expect
        .poll(
          () => {
            const before = heartbeat(beat);
            return new Promise<boolean>((resolve) =>
              setTimeout(() => resolve(heartbeat(beat) === before), 100),
            );
          },
          { timeout: 6000 },
        )
        .toBe(true);
      execFileSync(executable, ["--reap", root, "--stale"], { timeout: 10000 });
      expect(readdirSync(root).some((name) => name.endsWith(".scope"))).toBe(false);

      const escapeLabel = `app.octant.sandbox.escape.${root.split("/").at(-1)}`;
      const escapePlist = join(root, "escape.plist");
      const escapeCanary = join(root, "escaped-job");
      writeFileSync(
        escapePlist,
        `<?xml version="1.0"?><plist version="1.0"><dict><key>Label</key><string>${escapeLabel}</string><key>ProgramArguments</key><array><string>/usr/bin/touch</string><string>${escapeCanary}</string></array><key>RunAtLoad</key><true/></dict></plist>`,
      );
      const profile = buildDenyDefaultSeatbeltProfile({
        boundRoot: root,
        temporaryDirectory: root,
        networkEgress: "none",
        allowFileReadStar: true,
      });
      try {
        const escaped = spawnSync(
          executable,
          [
            "--run",
            root,
            "escape:epoch",
            "--",
            "/usr/bin/sandbox-exec",
            "-p",
            profile,
            "/bin/sh",
            "-c",
            `if /bin/launchctl bootstrap gui/${process.getuid?.()} '${escapePlist}'; then exit 31; fi; if /usr/bin/sudo -n /usr/bin/true; then exit 32; fi; if '${executable}' --run '${root}' nested:epoch -- /usr/bin/sandbox-exec -p '(version 1)(allow default)' /usr/bin/touch '${escapeCanary}'; then exit 33; fi; printf escape-refused`,
          ],
          { cwd: root, encoding: "utf8", timeout: 15000 },
        );
        expect(escaped.status, escaped.stderr).toBe(0);
        expect(escaped.stdout).toContain("escape-refused");
        expect(existsSync(escapeCanary)).toBe(false);
      } finally {
        spawnSync("/bin/launchctl", ["bootout", `gui/${process.getuid?.()}/${escapeLabel}`], {
          timeout: 5000,
          stdio: "ignore",
        });
      }

      const project = join(root, "project");
      const authority = join(root, "authority");
      const scratch = join(root, "scratch");
      for (const directory of [project, authority, scratch]) mkdirSync(directory, { mode: 0o700 });
      const selection = decodeSandboxPolicySelection({
        policy: {
          schemaVersion: 1,
          revision: 1,
          filesystem: { readOnlyRoots: [], readWriteRoots: [], protectedPaths: [] },
          network: "deny",
          credentials: "existing-policy",
          hostServices: "blocked",
        },
        context: {
          root: project,
          hostId: "host",
          projectId: "20000000-0000-4000-8000-000000000001",
          checkoutId: "checkout",
          sessionId: "native-compiler:epoch",
          provider: "native-harness",
        },
      });
      const previousScopePath = process.env.OCTANT_SANDBOX_SCOPE_PATH;
      process.env.OCTANT_SANDBOX_SCOPE_PATH = executable;
      configureSandboxRestrictionsAuthority({
        validateSelection: () => true,
        registerCleanup: () => () => undefined,
        storageDirectory: () => authority,
        beginTurn: () => ({ status: "refused", message: "unused" }),
        active: () => selection,
        deny: () => undefined,
      });
      try {
        const launch = makeProcessConfinementLive().prepare({
          executable: "/bin/sh",
          args: [
            "-c",
            `printf allowed > allowed; if printf escaped > '${join(root, "outside-project")}'; then exit 31; fi`,
          ],
          boundRoot: project,
          temporaryDirectory: scratch,
          networkEgress: "none",
          sandboxPolicy: selection,
          allowFileReadStar: true,
        });
        expect(launch.command).toBe(executable);
        expect(launch.policyReceipt?.backend).toBe("seatbelt-v1");
        const run = spawnSync(launch.command, [...launch.args], {
          cwd: project,
          encoding: "utf8",
          timeout: 15000,
        });
        expect(run.status, run.stderr).toBe(0);
        expect(readFileSync(join(project, "allowed"), "utf8")).toBe("allowed");
        expect(existsSync(join(root, "outside-project"))).toBe(false);
        expect(readdirSync(join(authority, "sandbox-scopes"))).toEqual([]);
        const heldProject = join(root, "held-project");
        renameSync(project, heldProject);
        try {
          mkdirSync(project);
          const replaced = spawnSync(launch.command, [...launch.args], {
            cwd: project,
            encoding: "utf8",
            timeout: 15000,
          });
          expect(replaced.status, replaced.stderr).toBe(125);
          expect(existsSync(join(project, "allowed"))).toBe(false);
          rmSync(project, { recursive: true });
          symlinkSync(heldProject, project);
          const linked = spawnSync(launch.command, [...launch.args], {
            cwd: heldProject,
            encoding: "utf8",
            timeout: 15000,
          });
          expect(linked.status, linked.stderr).toBe(125);
        } finally {
          rmSync(project, { recursive: true, force: true });
          renameSync(heldProject, project);
        }

        const python = execFileSync("/usr/bin/xcrun", ["--find", "python3"], {
          encoding: "utf8",
        }).trim();
        const live = makeProcessConfinementLive().prepare({
          executable: realpathSync(python),
          args: [
            "-c",
            "import signal,time; signal.alarm(12); f=open('live-heartbeat','w'); exec(\"for i in range(600):\\n f.seek(0); f.write(str(i)); f.flush(); time.sleep(.02)\")",
          ],
          boundRoot: project,
          temporaryDirectory: scratch,
          networkEgress: "none",
          sandboxPolicy: selection,
          allowFileReadStar: true,
        });
        const running = spawn(live.command, [...live.args], { cwd: project, stdio: "ignore" });
        child = running;
        const ended = new Promise<void>((resolve) => running.once("exit", () => resolve()));
        await expect
          .poll(() => heartbeat(join(project, "live-heartbeat")), { timeout: 10000 })
          .not.toBe("");
        renameSync(project, heldProject);
        try {
          await Promise.race([
            ended,
            new Promise<never>((_, reject) =>
              setTimeout(() => reject(new Error("Changed folder scope remained active")), 6000),
            ),
          ]);
          expect(running.exitCode).toBe(125);
          const stopped = heartbeat(join(heldProject, "live-heartbeat"));
          await new Promise((resolve) => setTimeout(resolve, 150));
          expect(heartbeat(join(heldProject, "live-heartbeat"))).toBe(stopped);
          expect(readdirSync(join(authority, "sandbox-scopes"))).toEqual([]);
        } finally {
          renameSync(heldProject, project);
        }
      } finally {
        configureSandboxRestrictionsAuthority(undefined);
        if (previousScopePath === undefined) delete process.env.OCTANT_SANDBOX_SCOPE_PATH;
        else process.env.OCTANT_SANDBOX_SCOPE_PATH = previousScopePath;
      }

      const terminal = spawnSync(
        "/usr/bin/python3",
        [
          "-c",
          `import os, pty, signal, select, time
signal.alarm(20)
args=["${executable}","--run","${root}","terminal:epoch","--","/usr/bin/sandbox-exec","-p","(version 1)(allow default)","/bin/sh","-c","test -t 0 && test -t 1 && test -t 2 && printf terminal-ready"]
pid, master=pty.fork()
if pid == 0: os.execv(args[0], args)
status=None
try:
 deadline=time.monotonic()+12
 while time.monotonic()<deadline:
  ready,_,_=select.select([master],[],[],.05)
  if ready:
   try: data=os.read(master,65536)
   except OSError: data=b""
   if data: os.write(1,data)
  found,value=os.waitpid(pid,os.WNOHANG)
  if found:
   status=value
   break
 if status is None: raise RuntimeError("owned terminal client did not exit")
finally:
 os.close(master)
 if status is None:
  os.kill(pid,signal.SIGKILL)
  os.waitpid(pid,0)
raise SystemExit(os.waitstatus_to_exitcode(status))
`,
        ],
        { encoding: "utf8", timeout: 22000 },
      );
      expect(
        terminal.status,
        JSON.stringify({
          stdout: terminal.stdout,
          stderr: terminal.stderr,
          signal: terminal.signal,
          error: terminal.error?.message,
        }),
      ).toBe(0);
      expect(terminal.stdout).toContain("terminal-ready");
      expect(readdirSync(root).some((name) => name.endsWith(".scope"))).toBe(false);
    } finally {
      vi.unstubAllEnvs();
      child?.kill("SIGKILL");
      if (existsSync(executable)) {
        for (const ownedEpoch of [
          epoch,
          "host-death:epoch",
          "lost-owners:epoch",
          "native-provider:epoch",
          "terminal:epoch",
          "loader:epoch",
          "escape:epoch",
          "nested:epoch",
        ]) {
          try {
            execFileSync(executable, ["--reap", root, ownedEpoch], { timeout: 10000 });
          } catch {
            /* Preserve test failure; native payload has a finite lifetime. */
          }
        }
      }
      rmSync(root, { recursive: true, force: true });
    }
  }, 60000);
});
