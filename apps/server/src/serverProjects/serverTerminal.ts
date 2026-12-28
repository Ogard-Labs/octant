import { homedir } from "node:os";
import {
  MAX_TERMINAL_INPUT_BYTES,
  spawnHostPty,
  type PtyProcess,
  type TerminalProcessHandle,
} from "../checkout/terminalProcessPort";
import {
  serverRemoteCommand,
  type ServerAddress,
  type ServerConnection,
  type ServerLoginCommand,
  type ServerLoginRefusal,
} from "./serverConnection";

/**
 * A terminal in a server Project: an interactive login on the server, in the
 * Project's folder, through the same connection rules as every other call.
 * Canonical: docs/design/server-projects.md § Threads.
 *
 * The pseudo-terminal on this host runs only `ssh`; the person's shell runs
 * on the server. When the connection drops, ssh exits and the terminal ends
 * with it; nothing restarts it here.
 */

export type ServerTerminalLogin = ServerLoginCommand;

const CLOSE_GRACE_MS = 2_000;

/** Why no terminal may log in to the server now, such as its machine being suspended. */
export type ServerTerminalRefusal = ServerLoginRefusal;

/** Raised when a prepared server terminal login refuses before spawning `ssh`. */
export class ServerTerminalRefusalError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ServerTerminalRefusalError";
  }
}

/**
 * The ssh login that opens the person's own shell in `folder` on the server,
 * or the host's refusal, checked before anything is launched: a terminal
 * spawns ssh itself, so the refusal a call gets must be checked here too.
 */
export function serverTerminalLogin(
  connection: Pick<ServerConnection, "loginCommand" | "refusal">,
  server: ServerAddress,
  folder: string,
): ServerTerminalLogin | ServerTerminalRefusal {
  const refusal = connection.refusal(server);
  if (refusal !== undefined) return { kind: "refused", message: refusal };
  return connection.loginCommand(
    server,
    // `sh` runs this whatever the login shell is, then the person's own shell
    // replaces it: `${...}` and `&&` are not fish or csh syntax.
    serverRemoteCommand(`cd -- "$1" && exec "\${SHELL:-/bin/sh}" -l`, [folder]),
  );
}

export async function startServerTerminal(
  login: ServerTerminalLogin,
  geometry: {
    readonly columns: number;
    readonly rows: number;
    readonly admit?: (() => boolean) | undefined;
  },
  spawn: (
    command: string,
    args: readonly string[],
    options: Parameters<typeof spawnHostPty>[2],
  ) => PtyProcess = spawnHostPty,
): Promise<TerminalProcessHandle> {
  let command = login.command;
  let args = login.args;
  let loginEnvironment = login.environment;
  let closeAgent: (() => Promise<void>) | undefined;
  if (login.prepare !== undefined) {
    const prepared = await login.prepare();
    if ("kind" in prepared) {
      throw new ServerTerminalRefusalError(prepared.message);
    }
    if (geometry.admit !== undefined && !geometry.admit()) {
      await prepared.close().catch(() => undefined);
      throw new Error("Terminal authority changed before launch.");
    }
    command = prepared.command;
    args = prepared.args;
    loginEnvironment = prepared.environment;
    closeAgent = prepared.close;
  }
  let agentClosed: Promise<void> | undefined;
  const releaseAgent = (): Promise<void> => {
    agentClosed ??= (closeAgent?.() ?? Promise.resolve()).catch(() => undefined);
    return agentClosed;
  };
  const environment: Record<string, string> = { TERM: "xterm-256color" };
  for (const [name, value] of Object.entries(loginEnvironment)) {
    if (value !== undefined) environment[name] = value;
  }
  let pty: PtyProcess;
  try {
    pty = spawn(command, args, {
      name: "xterm-256color",
      cwd: homedir(),
      env: environment,
      cols: geometry.columns,
      rows: geometry.rows,
    });
  } catch (error) {
    await releaseAgent();
    throw error;
  }
  let exited = false;
  const exit = new Promise<void>((resolve) => {
    pty.onExit(() => {
      exited = true;
      void releaseAgent();
      resolve();
    });
  });
  return {
    write: (data) => {
      if (Buffer.byteLength(data, "utf8") > MAX_TERMINAL_INPUT_BYTES) {
        throw new Error("Terminal input is too large.");
      }
      pty.write(data);
    },
    resize: (columns, rows) => pty.resize(columns, rows),
    onData: (listener) => {
      const disposable = pty.onData(listener);
      return () => disposable.dispose();
    },
    onExit: (listener) => {
      const disposable = pty.onExit(listener);
      return () => disposable.dispose();
    },
    pause: () => pty.pause(),
    resume: () => pty.resume(),
    close: async () => {
      try {
        if (exited) return;
        try {
          process.kill(pty.pid, "SIGTERM");
        } catch {
          return;
        }
        const ended = await Promise.race([
          exit.then(() => true),
          new Promise<boolean>((resolve) => setTimeout(() => resolve(false), CLOSE_GRACE_MS)),
        ]);
        if (!ended) {
          try {
            process.kill(pty.pid, "SIGKILL");
          } catch {
            // Already gone.
          }
        }
      } finally {
        await releaseAgent();
      }
    },
  };
}
