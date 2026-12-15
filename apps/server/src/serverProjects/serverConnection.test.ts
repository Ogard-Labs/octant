import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync, chmodSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  ServerConnection,
  serverRemoteCommand,
  serverSshArguments,
  serverSshEnvironment,
} from "./serverConnection";
import {
  canRunThrowawaySshd,
  startThrowawaySshd,
  type ThrowawaySshd,
} from "./throwawaySshd.test-support";

describe("a server connection's arguments", () => {
  it("names no key, forwards nothing, and accepts no new host key", () => {
    const args = serverSshArguments({ alias: "web1", user: "deploy" }, "true", {
      terminal: false,
    });
    expect(args).not.toContain("-i");
    expect(args).not.toContain("-A");
    expect(args).not.toContain("-F");
    for (const option of [
      "BatchMode=yes",
      "StrictHostKeyChecking=yes",
      "ForwardAgent=no",
      "ClearAllForwardings=yes",
      "PermitLocalCommand=no",
      "ControlPath=none",
      "ControlMaster=no",
      "ControlPersist=no",
    ]) {
      expect(args).toContain(option);
    }
    expect(args.slice(-5)).toEqual(["-l", "deploy", "--", "web1", "true"]);
  });

  it("shares a connection only through the socket it is given", () => {
    const args = serverSshArguments({ alias: "web1", user: "deploy" }, "true", {
      terminal: false,
      controlSocket: "/tmp/octant-ssh-x/0123456789abcdef",
    });
    expect(args).toContain("ControlMaster=auto");
    expect(args).toContain("ControlPath=/tmp/octant-ssh-x/0123456789abcdef");
    expect(args).not.toContain("ControlPath=none");
  });

  it("hands ssh the person's agent and none of this host's secrets", () => {
    const environment = serverSshEnvironment(
      {
        PATH: "/usr/bin",
        HOME: "/Users/person",
        OCTANT_DESKTOP_BRIDGE_SECRET: "secret",
        OPENAI_API_KEY: "sk-test",
      },
      "/tmp/agent.sock",
    );
    expect(environment).toEqual({
      PATH: "/usr/bin",
      HOME: "/Users/person",
      SSH_AUTH_SOCK: "/tmp/agent.sock",
    });
  });

  it("runs nothing when the shared connection's folder cannot be made", async () => {
    const connection = new ServerConnection({
      agentSocket: () => undefined,
      sshPath: "/nonexistent/ssh",
      controlDirectory: () => {
        throw new Error("read-only /tmp");
      },
    });
    const call = await connection.run(
      { alias: "web1", user: "deploy" },
      { script: "true", timeoutMs: 1_000, maxOutputBytes: 64 },
    );
    expect(call).toMatchObject({ status: "unreachable", notStarted: true });
  });

  it("runs nothing for a word that cannot travel or a call too long to send", async () => {
    const connection = new ServerConnection({
      agentSocket: () => undefined,
      sshPath: "/nonexistent/ssh",
    });
    const send = (args: ReadonlyArray<string>) =>
      connection.run(
        { alias: "web1", user: "deploy" },
        { script: "true", args, timeoutMs: 1_000, maxOutputBytes: 64 },
      );
    expect(await send(["a\0b"])).toMatchObject({
      status: "unreachable",
      message: expect.stringContaining("NUL"),
      notStarted: true,
    });
    expect(await send(["!".repeat(40_000)])).toMatchObject({
      status: "unreachable",
      message: expect.stringContaining("too long"),
      notStarted: true,
    });
  });

  it("refuses a call to a server the host refuses now with its reason, and starts no ssh", async () => {
    const asked: Array<string> = [];
    const connection = new ServerConnection({
      agentSocket: () => undefined,
      sshPath: "/nonexistent/ssh",
      refuses: (server) => {
        asked.push(`${server.user}@${server.alias}`);
        return server.alias === "m-1.machines.test" ? "This machine is suspended." : undefined;
      },
    });
    const call = await connection.run(
      { alias: "m-1.machines.test", user: "octant" },
      { script: "true", timeoutMs: 1_000, maxOutputBytes: 64 },
    );
    expect(call).toEqual({
      status: "unreachable",
      message: "This machine is suspended.",
      notStarted: true,
    });
    expect(asked).toEqual(["octant@m-1.machines.test"]);
  });

  it("says nothing ran when ssh itself could not be started", async () => {
    const scratch = mkdtempSync(join(tmpdir(), "octant-ssh-control-"));
    try {
      const connection = new ServerConnection({
        agentSocket: () => undefined,
        sshPath: "/nonexistent/ssh",
        controlDirectory: () => scratch,
      });
      const call = await connection.run(
        { alias: "web1", user: "deploy" },
        { script: "true", timeoutMs: 1_000, maxOutputBytes: 64 },
      );
      expect(call).toMatchObject({ status: "unreachable", notStarted: true });
    } finally {
      rmSync(scratch, { recursive: true, force: true });
    }
  });

  it.skipIf(process.platform === "win32")(
    "does not say a call never ran when ssh started and the mark never arrived",
    async () => {
      // The server prints the mark and starts the script at once, so a
      // connection that drops before the mark arrives may still have run it.
      const scratch = mkdtempSync(join(tmpdir(), "octant-dropped-ssh-"));
      const executable = join(scratch, "ssh");
      writeFileSync(executable, "#!/bin/sh\nexit 255\n");
      chmodSync(executable, 0o700);
      try {
        const connection = new ServerConnection({
          sshPath: executable,
          agentSocket: () => undefined,
          controlDirectory: () => scratch,
        });
        const call = await connection.run(
          { alias: "web1", user: "deploy" },
          { script: "git push", timeoutMs: 5_000, maxOutputBytes: 64 },
        );
        expect(call.status).toBe("unreachable");
        expect(call).not.toHaveProperty("notStarted");
      } finally {
        rmSync(scratch, { recursive: true, force: true });
      }
    },
  );

  it("checks a pinned server's host key against its pinned keys alone", () => {
    const args = serverSshArguments({ alias: "m-1.machines.test", user: "octant" }, "true", {
      terminal: false,
      pinnedKnownHosts: "/tmp/octant-ssh-x/0123456789abcdef.known_hosts",
    });
    for (const option of [
      "StrictHostKeyChecking=yes",
      'UserKnownHostsFile="/tmp/octant-ssh-x/0123456789abcdef.known_hosts"',
      "GlobalKnownHostsFile=none",
      "KnownHostsCommand=none",
      "VerifyHostKeyDNS=no",
      "CheckHostIP=no",
      "UpdateHostKeys=no",
      "HostKeyAlias=octant-pinned-host",
    ]) {
      expect(args).toContain(option);
    }
    expect(
      serverSshArguments({ alias: "web1", user: "deploy" }, "true", { terminal: false }).some(
        (option) => option.startsWith("UserKnownHostsFile") || option.startsWith("HostKeyAlias"),
      ),
    ).toBe(false);
  });

  it.skipIf(spawnSync("ssh", ["-V"]).status !== 0)(
    "signs in to the destination with the kept agent over the person's config, leaving the jump host on their own agent",
    () => {
      const scratch = mkdtempSync(join(tmpdir(), "octant-kept-ssh-"));
      try {
        const config = join(scratch, "config");
        writeFileSync(
          config,
          [
            "Host web1",
            "  HostName 10.0.0.5",
            "  IdentityAgent /home/me/personal.sock",
            "  IdentitiesOnly yes",
            "  ProxyJump jump",
            "Host jump",
            "  IdentityAgent /home/me/personal.sock",
            "",
          ].join("\n"),
        );
        const args = serverSshArguments({ alias: "web1", user: "deploy" }, "true", {
          terminal: false,
          configFile: config,
          identityAgent: "/tmp/octant-key-1/agent",
        });
        const destination = spawnSync("ssh", ["-G", ...args], { encoding: "utf8" }).stdout;
        expect(destination).toContain("identityagent /tmp/octant-key-1/agent\n");
        expect(destination).toContain("identitiesonly no\n");
        expect(destination).toContain("hostname 10.0.0.5\n");
        expect(destination).toContain("proxyjump jump\n");
        // OpenSSH starts the ProxyJump hop as `ssh -F <config> ... jump` with
        // none of the destination's `-o` options, so the hop reads this.
        const jump = spawnSync("ssh", ["-G", "-F", config, "jump"], { encoding: "utf8" }).stdout;
        expect(jump).toContain("identityagent /home/me/personal.sock\n");
      } finally {
        rmSync(scratch, { recursive: true, force: true });
      }
    },
  );
});

it.skipIf(process.platform === "win32")(
  "force-stops only its fresh probe when the SSH child ignores cancellation",
  async () => {
    const scratch = mkdtempSync(join(tmpdir(), "octant-fresh-ssh-"));
    const pidFile = join(scratch, "pid");
    const executable = join(scratch, "ssh");
    writeFileSync(
      executable,
      `#!/usr/bin/env node
const fs=require('node:fs');process.on('SIGTERM',()=>{});fs.writeFileSync(${JSON.stringify(pidFile)},String(process.pid));setTimeout(()=>process.exit(0),5000);`,
    );
    chmodSync(executable, 0o700);
    const abort = new AbortController();
    const connection = new ServerConnection({ sshPath: executable, agentSocket: () => undefined });
    let pending: ReturnType<ServerConnection["run"]> | undefined;
    try {
      pending = connection.run(
        { alias: "fixture", user: "fixture" },
        {
          script: "pwd",
          timeoutMs: 3_000,
          maxOutputBytes: 64,
          freshConnection: true,
          signal: abort.signal,
        },
      );
      // The fixture creates the file before it writes the pid. Read while still
      // empty, the pid was 0, and `process.kill(0, 0)` signals this test's own
      // process group and never throws: the test failed that way in a loaded
      // full server run on 2026-12-15.
      const readPid = () => (existsSync(pidFile) ? Number(readFileSync(pidFile, "utf8")) : 0);
      const deadline = Date.now() + 2_000;
      let pid = readPid();
      while (!(pid > 0) && Date.now() < deadline) {
        await new Promise((resolve) => setTimeout(resolve, 10));
        pid = readPid();
      }
      expect(pid).toBeGreaterThan(0);
      abort.abort();
      expect(await pending).toMatchObject({ status: "cancelled" });
      expect(() => process.kill(pid, 0)).toThrow();
    } finally {
      abort.abort();
      await pending;
      rmSync(scratch, { recursive: true, force: true });
    }
  },
);

describe("the text a server's login shell is handed", () => {
  const HOSTILE = [
    'x\\\'; touch "$MARK"; #',
    "it's",
    "\\",
    "\\\\'",
    '$(touch "$MARK")',
    '\`touch "$MARK"\`',
    "a\nb\n",
    "!!",
    "",
    "-n",
    "%s\\c",
    "ünï",
    "x".repeat(20_000),
  ];

  it("holds nothing a shell could act on, whatever the argument", () => {
    const wire = serverRemoteCommand("printf ok", HOSTILE);
    expect(wire).not.toMatch(/\n|!|\\'|\\\\|\`/);
    // Past the fixed decoder, only plain bytes, quotes, and octal escapes.
    const words = wire.slice(wire.indexOf("' octant ") + 9);
    expect(/^(?:'(?:[\w./ -]|\\0[0-7]{3})*' ?)+$/.test(words)).toBe(true);
  });

  // What sshd does with the text: the login shell's `-c`. Fish and the csh
  // family read single quotes differently; the shells here run on every
  // machine that has them, and all of them in the release's container check.
  const shells = ["sh", "bash", "dash", "zsh", "ksh", "fish", "tcsh", "csh"]
    .map((name) => spawnSync("/bin/sh", ["-c", `command -v ${name}`], { encoding: "utf8" }))
    .map((found) => found.stdout.trim())
    .filter((path) => path.length > 0);

  it.each(shells)("%s hands every argument to the script unchanged and runs none", (shell) => {
    const scratch = mkdtempSync(join(tmpdir(), "octant-login-shell-"));
    const mark = join(scratch, "ran");
    try {
      const out = spawnSync(
        shell,
        ["-c", serverRemoteCommand(`for a in "$@"; do printf '%s\\0' "$a"; done`, HOSTILE)],
        { env: { PATH: process.env.PATH, MARK: mark, HOME: scratch }, encoding: "utf8" },
      );
      expect(out.stdout === HOSTILE.map((word) => `${word}\0`).join("")).toBe(true);
      expect(existsSync(mark)).toBe(false);
    } finally {
      rmSync(scratch, { recursive: true, force: true });
    }
  });
});

describe.skipIf(!canRunThrowawaySshd)("a call on a throwaway server", () => {
  let sshd: ThrowawaySshd;
  let connection: ServerConnection;

  beforeAll(async () => {
    sshd = await startThrowawaySshd();
    connection = new ServerConnection({
      agentSocket: () => sshd.agentSocket,
      configFile: sshd.configFile,
    });
  }, 30_000);

  afterAll(() => sshd?.stop());

  const server = () => ({ alias: sshd.alias, user: sshd.user });
  /** A throwaway host key in the form a provider reports it: type and base64, nothing else. */
  const publicKey = (name: string) =>
    readFileSync(join(sshd.root, name), "utf8").split(" ").slice(0, 2).join(" ");

  it("runs a script there with its arguments and exit status", async () => {
    const call = await connection.run(server(), {
      script: `printf '%s|%s' "$1" "$2"; exit 3`,
      args: ["one word", "it's"],
      timeoutMs: 10_000,
      maxOutputBytes: 1_024,
    });
    expect(call).toMatchObject({ status: "ran", exitCode: 3 });
    if (call.status !== "ran") return;
    expect(call.output.toString()).toBe("one word|it's");
  });

  it("forwards no agent to the server", async () => {
    const call = await connection.run(server(), {
      script: `printf '[%s]' "$SSH_AUTH_SOCK"`,
      timeoutMs: 10_000,
      maxOutputBytes: 1_024,
    });
    expect(call.status === "ran" && call.output.toString()).toBe("[]");
  });

  it("refuses a server whose host key the person has not accepted", async () => {
    const call = await connection.run(
      { alias: sshd.unknownHostAlias, user: sshd.user },
      { script: "touch reached", timeoutMs: 10_000, maxOutputBytes: 1_024 },
    );
    expect(call.status).toBe("unreachable");
    expect(existsSync(join(sshd.root, "reached"))).toBe(false);
  });

  it("reaches a brand-new server whose host key the host pinned, with nothing in the person's known hosts", async () => {
    const pinned = new ServerConnection({
      agentSocket: () => sshd.agentSocket,
      configFile: sshd.configFile,
      pinnedHostKeys: (address) =>
        address.alias === sshd.unknownHostAlias ? [publicKey("hostkey.pub")] : undefined,
    });
    const call = await pinned.run(
      { alias: sshd.unknownHostAlias, user: sshd.user },
      { script: "printf pinned", timeoutMs: 10_000, maxOutputBytes: 1_024 },
    );
    expect(call.status === "ran" && call.output.toString()).toBe("pinned");
  });

  it("refuses a pinned server whose host key changed, even where the person's known hosts accept it", async () => {
    const pinned = new ServerConnection({
      agentSocket: () => sshd.agentSocket,
      configFile: sshd.configFile,
      pinnedHostKeys: () => [publicKey("otherhostkey.pub")],
    });
    const call = await pinned.run(server(), {
      script: "touch reached-through-changed-key",
      timeoutMs: 10_000,
      maxOutputBytes: 1_024,
    });
    expect(call.status).toBe("unreachable");
    expect(existsSync(join(sshd.root, "reached-through-changed-key"))).toBe(false);
  });

  it("lets no setting of the person's (DNS, address or another known hosts file) vouch for a pinned server's key", () => {
    const config = join(sshd.root, "vouching_config");
    writeFileSync(
      config,
      [
        "Host *",
        "  VerifyHostKeyDNS yes",
        "  CheckHostIP yes",
        "  UpdateHostKeys yes",
        `  UserKnownHostsFile ${join(sshd.root, "known_hosts")}`,
        `  GlobalKnownHostsFile ${join(sshd.root, "known_hosts")}`,
        "  HostKeyAlias web1",
        "",
      ].join("\n"),
    );
    const args = serverSshArguments(server(), undefined, {
      terminal: false,
      configFile: config,
      pinnedKnownHosts: join(sshd.root, "pinned_known_hosts"),
    });
    // `ssh -G` prints the settings ssh would connect with, after every source.
    const effective = spawnSync("ssh", ["-G", ...args], { encoding: "utf8" }).stdout;
    expect(effective).toContain("verifyhostkeydns false");
    expect(effective).toContain("checkhostip no");
    expect(effective).toContain("updatehostkeys false");
    expect(effective).toContain(`userknownhostsfile ${join(sshd.root, "pinned_known_hosts")}\n`);
    expect(effective).toContain("globalknownhostsfile none");
    expect(effective).toContain("hostkeyalias octant-pinned-host");
    expect(effective).toContain("stricthostkeychecking true");
  });

  it("opens a new shared connection once a pin is installed, instead of reusing one trusted before it", async () => {
    let pinned: ReadonlyArray<string> | undefined;
    const shared = new ServerConnection({
      agentSocket: () => sshd.agentSocket,
      configFile: sshd.configFile,
      pinnedHostKeys: () => pinned,
    });
    const before = await shared.run(server(), {
      script: "printf before",
      timeoutMs: 10_000,
      maxOutputBytes: 1_024,
    });
    expect(before.status === "ran" && before.output.toString()).toBe("before");

    // The machine now answers with a key the pin does not hold.
    pinned = [publicKey("otherhostkey.pub")];
    const after = await shared.run(server(), {
      script: "touch reached-through-old-connection",
      timeoutMs: 10_000,
      maxOutputBytes: 1_024,
    });
    expect(after.status).toBe("unreachable");
    expect(existsSync(join(sshd.root, "reached-through-old-connection"))).toBe(false);
  });

  it("is unreachable where nothing listens", async () => {
    const call = await connection.run(
      { alias: sshd.closedAlias, user: sshd.user },
      { script: "true", timeoutMs: 10_000, maxOutputBytes: 1_024 },
    );
    expect(call.status).toBe("unreachable");
  });

  it("is unreachable when the connection drops mid-call", async () => {
    const pending = connection.run(server(), {
      script: "sleep 20",
      timeoutMs: 30_000,
      maxOutputBytes: 1_024,
    });
    await new Promise((resolve) => setTimeout(resolve, 1_500));
    sshd.dropConnections();
    expect((await pending).status).toBe("unreachable");
  }, 40_000);

  it("is unreachable when the server ends the session itself, whatever ssh prints", async () => {
    // The session's own sshd process is the login shell's parent; killing it
    // closes the connection from the server's side, as a restart would.
    const call = await connection.run(server(), {
      script: `kill -9 "$(ps -o ppid= -p "$PPID" | tr -d ' ')" "$PPID"; sleep 5`,
      timeoutMs: 15_000,
      maxOutputBytes: 1_024,
    });
    expect(call.status).toBe("unreachable");
  });

  it("reuses one login for calls to the same server, and logs in again after a drop", async () => {
    const connectionOf = async () => {
      const call = await connection.run(server(), {
        script: `printf '%s' "$SSH_CONNECTION"`,
        timeoutMs: 10_000,
        maxOutputBytes: 1_024,
      });
      return call.status === "ran" ? call.output.toString() : call.status;
    };
    const first = await connectionOf();
    expect(first).toMatch(/^127\.0\.0\.1 \d+ /);
    expect(await connectionOf()).toBe(first);
    sshd.dropConnections();
    await new Promise((resolve) => setTimeout(resolve, 500));
    const after = await connectionOf();
    expect(after).toMatch(/^127\.0\.0\.1 \d+ /);
    expect(after).not.toBe(first);
  }, 40_000);

  it("keeps a script's own exit status apart from a lost connection", async () => {
    const call = await connection.run(server(), {
      script: "exit 255",
      timeoutMs: 10_000,
      maxOutputBytes: 1_024,
    });
    expect(call).toMatchObject({ status: "ran", exitCode: 254 });
  });

  it("hangs up a timed-out terminal call's process on the server", async () => {
    const marker = join(sshd.root, "still-running");
    const call = await connection.run(server(), {
      script: `echo $$ > "$1"; sleep 30`,
      args: [marker],
      terminal: true,
      timeoutMs: 1_500,
      maxOutputBytes: 1_024,
    });
    expect(call.status).toBe("timed-out");
    const pid = Number(readFileSync(marker, "utf8").trim());
    await new Promise((resolve) => setTimeout(resolve, 1_000));
    expect(() => process.kill(pid, 0)).toThrow();
  }, 20_000);
});

describe.skipIf(process.platform === "win32")("a stream to a process on a server", () => {
  function standInSsh(greeting = "") {
    const scratch = mkdtempSync(join(tmpdir(), "octant-stream-ssh-"));
    const executable = join(scratch, "ssh");
    // The last argument is the remote command, which a server's login shell
    // runs, after printing whatever greeting its startup files print.
    writeFileSync(
      executable,
      `#!/usr/bin/env node
const { spawn } = require('node:child_process');
process.stdout.write(${JSON.stringify(greeting)});
const child = spawn('sh', ['-c', process.argv[process.argv.length - 1]], { stdio: 'inherit' });
child.on('exit', (code) => process.exit(code ?? 1));`,
    );
    chmodSync(executable, 0o700);
    const connection = new ServerConnection({
      sshPath: executable,
      agentSocket: () => undefined,
      controlDirectory: () => scratch,
    });
    return { connection, scratch };
  }
  const server = { alias: "fixture", user: "fixture" };

  it("carries a long-running program's standard streams both ways, with its arguments", async () => {
    const { connection, scratch } = standInSsh();
    try {
      const stream = connection.openStream(server, {
        script: 'printf "%s\\n" "$1"; exec cat',
        args: ["it's ready"],
      });
      if (stream.status !== "open") throw new Error(stream.message);
      const chunks: Buffer[] = [];
      stream.stdout.on("data", (chunk: Buffer) => chunks.push(chunk));
      stream.stdin.write("first line\n");
      stream.stdin.write("second line\n");
      stream.stop();
      expect(await stream.exited).toEqual({ exitCode: 0 });
      expect(Buffer.concat(chunks).toString("utf8")).toBe("it's ready\nfirst line\nsecond line\n");
    } finally {
      rmSync(scratch, { recursive: true, force: true });
    }
  });

  it("keeps a login shell's greeting out of the program's output", async () => {
    const { connection, scratch } = standInSsh("Welcome to the build box\n");
    try {
      const stream = connection.openStream(server, { script: "exec cat" });
      if (stream.status !== "open") throw new Error(stream.message);
      const chunks: Buffer[] = [];
      stream.stdout.on("data", (chunk: Buffer) => chunks.push(chunk));
      stream.stdin.write('{"id":1}\n');
      stream.stop();
      expect(await stream.exited).toEqual({ exitCode: 0 });
      expect(Buffer.concat(chunks).toString("utf8")).toBe('{"id":1}\n');
    } finally {
      rmSync(scratch, { recursive: true, force: true });
    }
  });

  it("ends the program when the stream closes its standard input", async () => {
    const { connection, scratch } = standInSsh();
    try {
      const stream = connection.openStream(server, { script: "exec cat" });
      if (stream.status !== "open") throw new Error(stream.message);
      stream.stop();
      expect(await stream.exited).toEqual({ exitCode: 0 });
    } finally {
      rmSync(scratch, { recursive: true, force: true });
    }
  });

  it("settles its exit after stopping even when nobody reads the program's output", async () => {
    const { connection, scratch } = standInSsh();
    try {
      const stream = connection.openStream(server, { script: "exec head -c 1048576 /dev/zero" });
      if (stream.status !== "open") throw new Error(stream.message);
      stream.stop();
      expect((await stream.exited).exitCode).not.toBeUndefined();
    } finally {
      rmSync(scratch, { recursive: true, force: true });
    }
  }, 15_000);

  it("opens nothing for a refused server or an argument it cannot carry", () => {
    const refused = new ServerConnection({
      sshPath: "/nonexistent/ssh",
      agentSocket: () => undefined,
      refuses: () => "The machine is suspended.",
    });
    expect(refused.openStream(server, { script: "exec cat" })).toEqual({
      status: "unreachable",
      message: "The machine is suspended.",
    });
    const { connection, scratch } = standInSsh();
    try {
      expect(connection.openStream(server, { script: "exec cat", args: ["a\0b"] })).toMatchObject({
        status: "unreachable",
      });
    } finally {
      rmSync(scratch, { recursive: true, force: true });
    }
  });
});
