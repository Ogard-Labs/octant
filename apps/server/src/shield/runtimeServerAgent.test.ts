import { spawn, spawnSync } from "node:child_process";
import { generateKeyPairSync, sign } from "node:crypto";
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { Effect } from "effect";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import {
  canRunThrowawaySshd,
  startThrowawaySshd,
  type ThrowawaySshd,
} from "../serverProjects/throwawaySshd.test-support";
import { makeProcessConfinementLive } from "../process/seatbeltProfile";
import {
  acquireProviderServerAccess,
  serverAccessSeatbeltRules,
  withServerAccess,
} from "../network/providerRuntimeNetwork";
import { openRuntimeServerAccess } from "./runtimeServerAccess";
import { openRuntimeServerAgent, type RuntimeAgentServer } from "./runtimeServerAgent";
import { resolveWithPersonConfig } from "./serverSshAccess";

describe.skipIf(!canRunThrowawaySshd)("a provider runtime's own ssh signing in", () => {
  let sshd: ThrowawaySshd;
  let socketParent = "";
  let hostKey = Buffer.alloc(0);

  beforeAll(async () => {
    sshd = await startThrowawaySshd();
    // A Unix socket path has a short length limit.
    socketParent = realpathSync(mkdtempSync("/tmp/octant-runtime-agent-"));
    hostKey = Buffer.from(
      readFileSync(join(sshd.root, "hostkey.pub"), "utf8").split(" ")[1] ?? "",
      "base64",
    );
  }, 30_000);

  afterAll(() => {
    sshd.stop();
    rmSync(socketParent, { recursive: true, force: true });
  });

  // The runtime's own command: the person's config, the agent socket Octant gave the launch.
  const runtimeSsh = (agentSocket: string, alias: string) =>
    new Promise<{ readonly code: number | null; readonly output: string }>((done) => {
      const child = spawn(
        "/usr/bin/ssh",
        [
          "-F",
          sshd.configFile,
          "-o",
          "BatchMode=yes",
          "-o",
          `IdentityAgent=${agentSocket}`,
          alias,
          "echo",
          "runtime-reached",
        ],
        { env: { PATH: process.env.PATH ?? "/usr/bin:/bin", HOME: sshd.root } },
      );
      let output = "";
      child.stdout.on("data", (chunk: Buffer) => (output += chunk.toString()));
      child.stderr.on("data", (chunk: Buffer) => (output += chunk.toString()));
      child.on("close", (code) => done({ code, output }));
    });

  async function agentFor(servers: ReadonlyArray<RuntimeAgentServer>) {
    const agent = await openRuntimeServerAgent({
      servers: async () => servers,
      personAgentSocket: () => sshd.agentSocket,
      signWithOctantKey: async () => undefined,
      socketParent,
    });
    if (agent === undefined) throw new Error("Expected an agent socket.");
    return agent;
  }

  it("signs in to a registered server whose recorded host key answered", async () => {
    const agent = await agentFor([{ serverId: "s1", user: sshd.user, hostKeys: [hostKey] }]);
    try {
      const run = await runtimeSsh(agent.socketPath, sshd.alias);
      expect(run.output).toContain("runtime-reached");
      expect(run.code).toBe(0);
    } finally {
      await agent.close();
    }
  }, 30_000);

  it("signs in as the user of whichever registered server on that machine matches", async () => {
    const agent = await agentFor([
      { serverId: "s0", user: "someone-else", hostKeys: [hostKey] },
      { serverId: "s1", user: sshd.user, hostKeys: [hostKey] },
    ]);
    try {
      const run = await runtimeSsh(agent.socketPath, sshd.alias);
      expect(run.output).toContain("runtime-reached");
    } finally {
      await agent.close();
    }
  }, 30_000);

  it("lets the key ssh offers pick among registrations for one machine and user", async () => {
    // The first registration signs in only with an Octant key the server never
    // saw; the person's key belongs to the second.
    const agent = await agentFor([
      {
        serverId: "s0",
        user: sshd.user,
        hostKeys: [hostKey],
        // A real key the server does not accept: the server's own host key.
        octantKey: hostKey,
        octantOnly: true,
      },
      { serverId: "s1", user: sshd.user, hostKeys: [hostKey] },
    ]);
    try {
      expect((await runtimeSsh(agent.socketPath, sshd.alias)).output).toContain("runtime-reached");
    } finally {
      await agent.close();
    }
  }, 30_000);

  it("signs nothing for a host that is not a registered server, or for another user", async () => {
    const otherKey = Buffer.from(
      readFileSync(join(sshd.root, "userkey.pub"), "utf8").split(" ")[1] ?? "",
      "base64",
    );
    for (const servers of [
      [],
      [{ serverId: "s1", user: sshd.user, hostKeys: [otherKey] }],
      [{ serverId: "s1", user: "someone-else", hostKeys: [hostKey] }],
    ]) {
      const agent = await agentFor(servers);
      try {
        const run = await runtimeSsh(agent.socketPath, sshd.alias);
        expect(run.output).not.toContain("runtime-reached");
        expect(run.code).not.toBe(0);
      } finally {
        await agent.close();
      }
    }
  }, 60_000);

  it("lists the person's keys but removes and adds none, and leaves nothing behind", async () => {
    const agent = await agentFor([{ serverId: "s1", user: sshd.user, hostKeys: [hostKey] }]);
    const sshAdd = (args: ReadonlyArray<string>) =>
      new Promise<number | null>((done) => {
        const child = spawn("/usr/bin/ssh-add", [...args], {
          env: { ...process.env, SSH_AUTH_SOCK: agent.socketPath },
          stdio: "ignore",
        });
        child.on("close", (code) => done(code));
      });
    expect(await sshAdd(["-l"])).toBe(0);
    expect(await sshAdd(["-D"])).not.toBe(0);
    expect(await sshAdd(["-q", join(sshd.root, "hostkey")])).not.toBe(0);
    await agent.close();
    const listed = spawnSync("/usr/bin/ssh-add", ["-l"], {
      env: { ...process.env, SSH_AUTH_SOCK: sshd.agentSocket },
      encoding: "utf8",
    });
    expect(listed.stdout.trim().split("\n")).toHaveLength(1);
    expect(() => readFileSync(agent.socketPath)).toThrow();
  }, 30_000);
});

const canConfine =
  process.platform === "darwin" || (process.platform === "linux" && existsSync("/usr/bin/bwrap"));

describe.skipIf(!canRunThrowawaySshd)(
  "a provider runtime's own ssh through its server folder",
  () => {
    let sshd: ThrowawaySshd;
    let socketParent = "";

    beforeAll(async () => {
      sshd = await startThrowawaySshd();
      socketParent = realpathSync(mkdtempSync("/tmp/octant-runtime-access-"));
    }, 30_000);

    afterAll(() => {
      sshd.stop();
      rmSync(socketParent, { recursive: true, force: true });
    });

    // The runtime's command, with only what the launch hands it: no person's config or key.
    const runtimeCommand = (environment: Readonly<Record<string, string>>, command: string) =>
      new Promise<{ readonly code: number | null; readonly output: string }>((done) => {
        const child = spawn("/bin/sh", ["-c", command], {
          env: { ...environment, HOME: socketParent },
        });
        let output = "";
        child.stdout.on("data", (chunk: Buffer) => (output += chunk.toString()));
        child.stderr.on("data", (chunk: Buffer) => (output += chunk.toString()));
        child.on("close", (code) => done({ code, output }));
      });

    it("reaches a registered server by its alias, and nothing else", async () => {
      let user = sshd.user;
      const access = await openRuntimeServerAccess(
        () => [
          { serverId: "5e7e0000-0000-4000-8000-0000000000d1" as never, alias: sshd.alias, user },
        ],
        {
          personAgentSocket: () => sshd.agentSocket,
          resolve: (alias) => resolveWithPersonConfig(alias, sshd.configFile),
          socketParent,
        },
      );
      if (access === undefined) throw new Error("Expected access.");
      const environment = {
        PATH: `${access.binDirectory}:/usr/bin:/bin`,
        SSH_AUTH_SOCK: access.agentSocket,
      };
      try {
        const reached = await runtimeCommand(environment, `ssh ${sshd.alias} echo runtime-alias`);
        expect(reached.output).toContain("runtime-alias");
        expect(reached.code).toBe(0);
        // An alias the folder does not name, and the server's address by hand.
        // Inside Octant's own OS profile for a runtime: the folder is a read
        // root. Linux needs Bubblewrap for it, which not every runner has.
        if (canConfine) {
          const work = realpathSync(mkdtempSync(join(socketParent, "work-")));
          const launch = makeProcessConfinementLive().prepare({
            executable: "/bin/sh",
            args: ["-c", `ssh ${sshd.alias} echo runtime-confined`],
            boundRoot: work,
            temporaryDirectory: work,
            networkEgress: "allow",
            allowFileReadStar: true,
            readRoots: [access.folder],
            privateHomeAllowPaths: [work, access.folder],
            ...(process.platform === "darwin"
              ? {
                  extraRules: serverAccessSeatbeltRules({
                    folder: access.folder,
                    binDirectory: access.binDirectory,
                    agentSocket: access.agentSocket,
                  }),
                }
              : {}),
          });
          const confined = await new Promise<string>((done) => {
            const child = spawn(launch.command, [...launch.args], {
              env: { ...environment, HOME: work },
              cwd: work,
            });
            let output = "";
            child.stdout.on("data", (chunk: Buffer) => (output += chunk.toString()));
            child.stderr.on("data", (chunk: Buffer) => (output += chunk.toString()));
            child.on("close", () => done(output));
          });
          expect(confined).toContain("runtime-confined");
        }
        for (const command of [
          `ssh ${sshd.unknownHostAlias} echo runtime-alias`,
          `ssh -o StrictHostKeyChecking=no -p 1 127.0.0.1 echo runtime-alias`,
        ]) {
          const refused = await runtimeCommand(environment, command);
          expect(refused.output, command).not.toContain("runtime-alias\n");
        }
        // A registration changed while the runtime runs signs nothing more under its old terms.
        user = "someone-else";
        const changed = await runtimeCommand(environment, `ssh ${sshd.alias} echo runtime-alias`);
        expect(changed.output).not.toContain("runtime-alias\n");
      } finally {
        await access.close();
      }
    }, 60_000);

    it("routes registered octant-key servers through the scoped signer at Full access while preserving ~/.ssh/config and SSH_AUTH_SOCK for unregistered hosts", async () => {
      const sshWire = (payload: Buffer): Buffer => {
        const header = Buffer.alloc(4);
        header.writeUInt32BE(payload.length, 0);
        return Buffer.concat([header, payload]);
      };
      const pair = generateKeyPairSync("ed25519");
      const rawPub = pair.publicKey.export({ type: "spki", format: "der" }).subarray(-32);
      const pubBlob = Buffer.concat([sshWire(Buffer.from("ssh-ed25519")), sshWire(rawPub)]);
      const pubLine = `ssh-ed25519 ${pubBlob.toString("base64")}`;
      appendFileSync(join(sshd.root, "authorized_keys"), `\n${pubLine}\n`);

      const signLogin = vi.fn(async (_serverId: string, data: Buffer) =>
        Buffer.concat([
          sshWire(Buffer.from("ssh-ed25519")),
          sshWire(sign(null, data, pair.privateKey)),
        ]),
      );
      const keys = {
        publicKey: async () => pubLine,
        signLogin,
      };
      const serverId = "5e7e0000-0000-4000-8000-0000000000f1" as never;
      const changedId = "5e7e0000-0000-4000-8000-0000000000f2" as never;
      const access = await openRuntimeServerAccess(
        () => [
          { serverId, alias: sshd.alias, user: sshd.user, signIn: "octant-key" as const },
          {
            serverId: changedId,
            alias: sshd.changedHostAlias,
            user: sshd.user,
            signIn: "octant-key" as const,
          },
        ],
        {
          mode: "full-access",
          personAgentSocket: () => sshd.agentSocket,
          keys,
          resolve: (alias) => resolveWithPersonConfig(alias, sshd.configFile),
          socketParent,
        },
      );
      if (access === undefined) throw new Error("Expected Full access server folder.");
      try {
        expect(access.preservePersonAuthSock).toBe(true);
        const config = readFileSync(join(access.folder, "config"), "utf8");
        const includeIndex = config.indexOf("Include ~/.ssh/config");
        expect(includeIndex).toBeGreaterThan(config.indexOf(`Host ${sshd.alias}`));
        expect(config).toContain(
          `Host * !${sshd.alias} !${sshd.changedHostAlias}\n  Include ~/.ssh/config\n  Include /etc/ssh/ssh_config`,
        );

        // withServerAccess keeps the person's SSH_AUTH_SOCK intact at Full access.
        const env = withServerAccess(
          { PATH: "/usr/bin:/bin", SSH_AUTH_SOCK: sshd.agentSocket },
          access,
        );
        expect(env.PATH).toBe(`${access.binDirectory}:/usr/bin:/bin`);
        expect(env.SSH_AUTH_SOCK).toBe(sshd.agentSocket);

        // Registered octant-key alias signs via the broker even when person's SSH_AUTH_SOCK is absent.
        const signed = await runtimeCommand(
          { PATH: `${access.binDirectory}:/usr/bin:/bin`, SSH_AUTH_SOCK: "/nonexistent/agent" },
          `ssh ${sshd.alias} echo full-access-octant-key`,
        );
        expect(signed.code).toBe(0);
        expect(signed.output).toContain("full-access-octant-key");
        expect(signLogin).toHaveBeenCalledTimes(1);

        // Changed host key is refused before the broker signs anything.
        const callsBefore = signLogin.mock.calls.length;
        const refusedChanged = await runtimeCommand(
          { PATH: `${access.binDirectory}:/usr/bin:/bin`, SSH_AUTH_SOCK: sshd.agentSocket },
          `ssh ${sshd.changedHostAlias} echo should-not-run`,
        );
        expect(refusedChanged.code).not.toBe(0);
        expect(refusedChanged.output).not.toContain("should-not-run");
        expect(signLogin.mock.calls.length).toBe(callsBefore);

        // Unregistered alias in ~/.ssh/config still connects via person's config + SSH_AUTH_SOCK.
        const personHome = realpathSync(mkdtempSync(join(socketParent, "home-")));
        mkdirSync(join(personHome, ".ssh"), { mode: 0o700 });
        const unregisteredConfig = readFileSync(sshd.configFile, "utf8").replace(
          new RegExp(`Host ${sshd.alias}`, "g"),
          "Host unregistered-git-host",
        );
        writeFileSync(join(personHome, ".ssh", "config"), unregisteredConfig, { mode: 0o600 });
        const unregistered = await new Promise<{
          readonly code: number | null;
          readonly output: string;
        }>((done) => {
          const child = spawn("/bin/sh", ["-c", "ssh unregistered-git-host echo person-agent-ok"], {
            env: {
              PATH: `${access.binDirectory}:/usr/bin:/bin`,
              SSH_AUTH_SOCK: sshd.agentSocket,
              HOME: personHome,
            },
          });
          let output = "";
          child.stdout.on("data", (chunk: Buffer) => (output += chunk.toString()));
          child.stderr.on("data", (chunk: Buffer) => (output += chunk.toString()));
          child.on("close", (code) => done({ code, output }));
        });
        expect(unregistered.code).toBe(0);
        expect(unregistered.output).toContain("person-agent-ok");

        // Missing ~/.ssh/config causes no OpenSSH error on unregistered hosts.
        const emptyHome = realpathSync(mkdtempSync(join(socketParent, "empty-home-")));
        const missingConfig = await new Promise<{
          readonly code: number | null;
          readonly output: string;
        }>((done) => {
          const child = spawn("/bin/sh", ["-c", "ssh -G github.com"], {
            env: {
              PATH: `${access.binDirectory}:/usr/bin:/bin`,
              SSH_AUTH_SOCK: sshd.agentSocket,
              HOME: emptyHome,
            },
          });
          let output = "";
          child.stdout.on("data", (chunk: Buffer) => (output += chunk.toString()));
          child.stderr.on("data", (chunk: Buffer) => (output += chunk.toString()));
          child.on("close", (code) => done({ code, output }));
        });
        expect(missingConfig.code).toBe(0);
        expect(missingConfig.output).toContain("hostname github.com");

        // acquireProviderServerAccess opens full-access mode at full-access and skips plan.
        const openSpy = vi.fn(async (_root: string, _opts?: { readonly mode?: string }) => ({
          folder: access.folder,
          binDirectory: access.binDirectory,
          agentSocket: access.agentSocket,
          preservePersonAuthSock: true as const,
          close: async () => undefined,
        }));
        const acquiredFull = await Effect.runPromise(
          Effect.scoped(
            acquireProviderServerAccess(
              { open: openSpy },
              { root: "/project", executionPolicy: "full-access" },
            ),
          ),
        );
        expect(openSpy).toHaveBeenCalledWith("/project", { mode: "full-access" });
        expect(acquiredFull?.preservePersonAuthSock).toBe(true);
        const acquiredPlan = await Effect.runPromise(
          Effect.scoped(
            acquireProviderServerAccess(
              { open: openSpy },
              { root: "/project", executionPolicy: "plan" },
            ),
          ),
        );
        expect(acquiredPlan).toBeUndefined();
      } finally {
        await access.close();
      }
    }, 60_000);
  },
);
