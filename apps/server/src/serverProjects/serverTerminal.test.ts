import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { TerminalService } from "../checkout/terminalService";
import { ServerConnection } from "./serverConnection";
import {
  ServerTerminalRefusalError,
  serverTerminalLogin,
  startServerTerminal,
} from "./serverTerminal";
import {
  canRunThrowawaySshd,
  startThrowawaySshd,
  type ThrowawaySshd,
} from "./throwawaySshd.test-support";

describe("a terminal on a server the host refuses now", () => {
  it("is refused with the host's reason before any ssh login is made", () => {
    const connection = new ServerConnection({
      agentSocket: () => undefined,
      sshPath: "/nonexistent/ssh",
      refuses: () => "This machine is suspended; resume it first.",
    });
    const loginCommand = vi.spyOn(connection, "loginCommand");
    expect(
      serverTerminalLogin(connection, { alias: "m-1.machines.test", user: "octant" }, "/w"),
    ).toEqual({ kind: "refused", message: "This machine is suspended; resume it first." });
    expect(loginCommand).not.toHaveBeenCalled();
  });

  it("prepares a kept-key terminal login, passes its IdentityAgent to the PTY, and closes the key agent on exit", async () => {
    let exitListener: ((event: { readonly exitCode: number }) => void) | undefined;
    const spawned: Array<{ readonly command: string; readonly args: ReadonlyArray<string> }> = [];
    const close = vi.fn(async () => undefined);
    const handle = await startServerTerminal(
      {
        command: "ssh",
        args: ["-o", "IdentityAgent=none"],
        environment: {},
        prepare: async () => ({
          command: "ssh",
          args: ["-o", "IdentityAgent=/tmp/octant-ssh-key-1/agent", "--", "box"],
          environment: {},
          close,
        }),
      },
      { columns: 80, rows: 24 },
      (command, args) => {
        spawned.push({ command, args });
        return {
          pid: 999999,
          write: () => undefined,
          resize: () => undefined,
          pause: () => undefined,
          resume: () => undefined,
          onData: () => ({ dispose: () => undefined }),
          onExit: (listener) => {
            exitListener = listener;
            return { dispose: () => undefined };
          },
        };
      },
    );
    expect(spawned).toEqual([
      { command: "ssh", args: ["-o", "IdentityAgent=/tmp/octant-ssh-key-1/agent", "--", "box"] },
    ]);
    expect(close).not.toHaveBeenCalled();
    exitListener?.({ exitCode: 0 });
    await handle.close();
    expect(close).toHaveBeenCalledTimes(1);

    const spawnRefused = vi.fn();
    await expect(
      startServerTerminal(
        {
          command: "ssh",
          args: [],
          environment: {},
          prepare: async () => ({
            kind: "refused",
            message: "Octant holds no key for box.",
          }),
        },
        { columns: 80, rows: 24 },
        spawnRefused,
      ),
    ).rejects.toThrow(ServerTerminalRefusalError);
    expect(spawnRefused).not.toHaveBeenCalled();
  });
});

describe.skipIf(!canRunThrowawaySshd)("a terminal in a server Project", () => {
  let sshd: ThrowawaySshd;
  let connection: ServerConnection;
  let folder = "";

  beforeAll(async () => {
    sshd = await startThrowawaySshd();
    connection = new ServerConnection({
      agentSocket: () => sshd.agentSocket,
      configFile: sshd.configFile,
    });
    folder = join(sshd.root, "site");
    mkdirSync(folder);
  }, 30_000);

  afterAll(() => sshd?.stop());

  function service() {
    const localShells = { start: vi.fn() };
    return {
      localShells,
      terminals: new TerminalService({
        port: localShells as never,
        inheritedEnvironment: {},
        credentials: { resolve: async () => "never" },
      }),
    };
  }

  const login = () => {
    const opened = serverTerminalLogin(connection, { alias: sshd.alias, user: sshd.user }, folder);
    if ("kind" in opened) throw new Error(opened.message);
    return opened;
  };

  const text = (terminals: TerminalService, id: string) =>
    terminals.attach(id).transcript.chunks.join("");

  it("opens a login shell in the folder on the server, and starts no shell here", async () => {
    const { terminals, localShells } = service();
    await terminals.launch({
      terminalId: "server-terminal-1",
      shell: "/bin/sh",
      cwd: folder,
      stateScope: "server",
      columns: 100,
      rows: 30,
      credentialReferences: [],
      server: login(),
    });
    terminals.write("server-terminal-1", "pwd -P; echo done-$((40 + 2))\n");
    await vi.waitFor(() => expect(text(terminals, "server-terminal-1")).toContain("done-42"), {
      timeout: 15_000,
    });
    expect(text(terminals, "server-terminal-1")).toContain(folder);
    expect(localShells.start).not.toHaveBeenCalled();
    await terminals.terminate("server-terminal-1");
  }, 30_000);

  it("ends when the connection drops, and is not restarted", async () => {
    const { terminals } = service();
    await terminals.launch({
      terminalId: "server-terminal-2",
      shell: "/bin/sh",
      cwd: folder,
      stateScope: "server",
      columns: 100,
      rows: 30,
      credentialReferences: [],
      server: login(),
    });
    terminals.write("server-terminal-2", "echo ready-$((1 + 1))\n");
    await vi.waitFor(() => expect(text(terminals, "server-terminal-2")).toContain("ready-2"), {
      timeout: 15_000,
    });
    sshd.dropConnections();
    await vi.waitFor(() => expect(terminals.attach("server-terminal-2").status).toBe("exited"), {
      timeout: 15_000,
    });
  }, 30_000);

  it("carries no credential from this host to the server", async () => {
    const { terminals } = service();
    await expect(
      terminals.launch({
        terminalId: "server-terminal-3",
        shell: "/bin/sh",
        cwd: folder,
        stateScope: "server",
        columns: 100,
        rows: 30,
        credentialReferences: [{ environmentName: "TOKEN", reference: "token" }],
        server: login(),
      }),
    ).rejects.toThrow("no credentials");
  });
});
