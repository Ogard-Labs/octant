import { posix } from "node:path";
import {
  MAX_REPOSITORY_TEST_OUTPUT_BYTES,
  type CodeRepositoryTestDefinition,
} from "@octant/contracts";
import type { CodeOperationServerTestPort } from "../checkout/codeOperationService";
import {
  MAX_TEST_SOURCE_BYTES,
  OCTANT_TESTS_PATH,
  PACKAGE_JSON_PATH,
  RepositoryTestDiscoveryService,
} from "../checkout/repositoryTestDiscoveryService";
import {
  RepositoryTestRunner,
  type RepositoryTestProcessResult,
} from "../checkout/repositoryTestRunner";
import type { ServerCodeFiles } from "./serverCodeFiles";
import type { ServerAddress, ServerConnection } from "./serverConnection";

/**
 * The Tests panel on a server Project's folder. Canonical:
 * docs/design/server-projects.md § Panels.
 *
 * Discovery reads the folder's `package.json` and `.octant/tests.json`
 * through the file browser's reads, so the same containment and credential
 * guard apply. A run is the discovered argv, run on a terminal on the server
 * in the folder, so a cancelled or timed-out run is hung up with its
 * connection; Octant has no sandbox there, so the level's approval asked
 * before this runs is the guard. Every run is journaled as a command on the
 * server. A run that cannot reach the server is unavailable and runs nothing
 * on this host.
 */

/** Runs argv `$2…` in folder `$1`, with pagers off so nothing waits on the terminal. */
const RUN_SCRIPT = `cd -- "$1" || exit 126
shift
export PAGER=cat GIT_PAGER=cat TERM=dumb CI=1
exec "$@"`;

const HEAD_SCRIPT = `cd -- "$1" && git rev-parse --verify HEAD 2>/dev/null`;
const REALPATH_SCRIPT = `cd -- "$1" && pwd -P`;
const CALL_TIMEOUT_MS = 30_000;

export interface ServerRepositoryTestsOptions {
  readonly connection: Pick<ServerConnection, "run">;
  /** Read each call, so a server removed from the registry refuses the next one. */
  readonly server: () => (ServerAddress & { readonly serverId: string }) | undefined;
  readonly root: string;
  readonly files: Pick<ServerCodeFiles, "readText" | "read">;
  readonly record: (input: {
    readonly threadId: string;
    readonly serverId: string;
    readonly alias: string;
    readonly command: string;
    readonly status: "ran" | "timed-out" | "cancelled" | "unavailable";
    readonly exitCode?: number | undefined;
  }) => "recorded" | "unavailable";
  readonly now: () => string;
  readonly newId: () => string;
}

/** The tests a server folder's `package.json` and `.octant/tests.json` offer, read on the server. */
export async function discoverServerTests(
  files: Pick<ServerCodeFiles, "readText">,
  checkoutId: string,
  signal?: AbortSignal,
): Promise<ReadonlyArray<CodeRepositoryTestDefinition>> {
  const readJson = async (path: string): Promise<unknown> => {
    if (signal?.aborted) return undefined;
    const text = await files.readText(path, MAX_TEST_SOURCE_BYTES, signal);
    if (text === undefined) return undefined;
    try {
      return JSON.parse(text);
    } catch {
      return undefined;
    }
  };
  return discovery.fromSources(checkoutId, {
    packageJson: await readJson(PACKAGE_JSON_PATH),
    octantFile: await readJson(OCTANT_TESTS_PATH),
  });
}

const discovery = new RepositoryTestDiscoveryService();

export function createServerRepositoryTests(
  options: ServerRepositoryTestsOptions,
): CodeOperationServerTestPort {
  const call = async (script: string, args: ReadonlyArray<string>, signal?: AbortSignal) => {
    if (signal?.aborted) return undefined;
    const server = options.server();
    if (server === undefined) return undefined;
    const result = await options.connection.run(server, {
      script,
      args,
      timeoutMs: CALL_TIMEOUT_MS,
      maxOutputBytes: 64 * 1024,
      ...(signal === undefined ? {} : { signal }),
    });
    return result.status === "ran" && result.exitCode === 0
      ? result.output.toString("utf8").replace(/\n$/, "")
      : undefined;
  };
  const runOn = (threadId: string, signal: AbortSignal) =>
    new RepositoryTestRunner({
      realpath: async (path) => {
        const resolved = await call(REALPATH_SCRIPT, [path], signal);
        if (resolved === undefined || !posix.isAbsolute(resolved)) {
          throw new Error("The folder could not be resolved on the server.");
        }
        return resolved;
      },
      execute: async (input, signal) => {
        const server = options.server();
        if (server === undefined) return unavailable();
        const ran = await options.connection.run(server, {
          script: RUN_SCRIPT,
          args: [input.cwd, ...input.argv],
          terminal: true,
          timeoutMs: input.timeoutMs,
          maxOutputBytes: MAX_REPOSITORY_TEST_OUTPUT_BYTES,
          ...(signal === undefined ? {} : { signal }),
        });
        const status = ran.status === "unreachable" ? "unavailable" : ran.status;
        options.record({
          threadId,
          serverId: server.serverId,
          alias: server.alias,
          command: input.argv.join(" "),
          status,
          ...(ran.status === "ran" ? { exitCode: ran.exitCode } : {}),
        });
        if (ran.status === "unreachable") return unavailable();
        return {
          termination:
            ran.status === "ran"
              ? "exited"
              : ran.status === "timed-out"
                ? "timed-out"
                : "cancelled",
          exitCode: ran.status === "ran" ? ran.exitCode : null,
          stdout: new Uint8Array(ran.output),
          stderr: new Uint8Array(),
          parserFailed: false,
          cleanupUncertain: ran.status !== "ran",
          // The connection stops reading at the bound, so a cut-off run is
          // not complete evidence even when it exited zero.
          outputTruncated: ran.truncated,
        };
      },
      readArtifact: async (input) => {
        if (signal.aborted) return undefined;
        const read = await options.files.read({
          signal,
          path: posix.join(input.checkoutRoot, input.relativePath),
          maximumBytes: input.maximumBytes,
        });
        return read.status === "read" ? read.bytes : undefined;
      },
      now: options.now,
      newId: options.newId,
    });
  return {
    head: async (signal) => {
      const head = await call(HEAD_SCRIPT, [options.root], signal);
      return head !== undefined && /^[a-f0-9]{40}(?:[a-f0-9]{24})?$/.test(head) ? head : undefined;
    },
    discover: (input) => discoverServerTests(options.files, input.checkoutId, input.signal),
    run: (input) =>
      runOn(input.threadId, input.signal).run({
        ...input,
        checkoutRoot: options.root,
        // Nothing of this host's environment is carried to the server.
        environment: {},
      }),
  };
}

function unavailable(): RepositoryTestProcessResult {
  return {
    termination: "unavailable",
    exitCode: null,
    stdout: new Uint8Array(),
    stderr: new Uint8Array(),
    parserFailed: false,
    cleanupUncertain: false,
  };
}
