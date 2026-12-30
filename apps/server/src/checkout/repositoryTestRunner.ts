import {
  MAX_REPOSITORY_TEST_ARTIFACT_BYTES,
  MAX_REPOSITORY_TEST_OUTPUT_BYTES,
  decodeCodeRepositoryTestDefinition,
  decodeCodeRepositoryTestRun,
  type CodeCheckoutId,
  type CodeRepositoryTestArtifact,
  type CodeRepositoryTestDefinition,
  type CodeRepositoryTestOutput,
  type CodeRepositoryTestRun,
  type CodeRepositoryTestWait,
  type ThreadId,
  type ProviderExecutionPolicy,
} from "@octant/contracts";
import { realpath as nodeRealpath } from "node:fs/promises";
import { isAbsolute, relative, resolve, sep } from "node:path";

export interface RepositoryTestProcessResult {
  readonly termination: "exited" | "cancelled" | "timed-out" | "unavailable";
  readonly exitCode: number | null;
  readonly stdout: Uint8Array;
  readonly stderr: Uint8Array;
  readonly parserFailed: boolean;
  readonly cleanupUncertain: boolean;
  /** The process's output was cut off before it reached the runner, as a server's connection bounds it. */
  readonly outputTruncated?: boolean;
  /**
   * Set on an `unavailable` result whose process had started: it may have
   * exited with any status, and none was read. Absent, it never started.
   */
  readonly launched?: true;
}

export interface RepositoryTestRunnerOptions {
  readonly realpath?: (path: string) => Promise<string>;
  readonly execute: (
    input: {
      readonly argv: ReadonlyArray<string>;
      readonly cwd: string;
      readonly environment: Readonly<Record<string, string>>;
      readonly timeoutMs: number;
      /** The thread's resolved Strict value, passed on a host without Octant's sandbox. */
      readonly strict?: boolean;
      readonly onWaiting?: (waitingFor: CodeRepositoryTestWait | undefined) => void;
    },
    signal?: AbortSignal,
  ) => Promise<RepositoryTestProcessResult>;
  readonly readArtifact: (input: {
    readonly checkoutRoot: string;
    readonly relativePath: string;
    readonly maximumBytes: number;
  }) => Promise<Uint8Array | undefined>;
  readonly now: () => string;
  readonly newId: () => string;
}

export interface RepositoryTestRunInput {
  readonly runId?: string;
  readonly signal?: AbortSignal;
  readonly definition: CodeRepositoryTestDefinition;
  readonly threadId: ThreadId;
  readonly checkoutId: CodeCheckoutId;
  readonly checkoutRevision: string;
  readonly executionPolicy: ProviderExecutionPolicy;
  readonly checkoutRoot: string;
  /**
   * The Project's extra folders. A definition whose working directory is
   * absolute runs in the extra folder holding it, as that folder's own root.
   */
  readonly extraFolders?: ReadonlyArray<string>;
  readonly environment: Readonly<Record<string, string | undefined>>;
  /** The thread's resolved Strict value, passed on a host without Octant's sandbox. */
  readonly strict?: boolean;
  /** Told what holds the run before its command starts, and `undefined` when it starts. */
  readonly onWaiting?: (waitingFor: CodeRepositoryTestWait | undefined) => void;
}

export class RepositoryTestRunner {
  readonly #options: RepositoryTestRunnerOptions;

  constructor(options: RepositoryTestRunnerOptions) {
    this.#options = options;
  }

  async run(input: RepositoryTestRunInput): Promise<CodeRepositoryTestRun> {
    const definition = decodeCodeRepositoryTestDefinition(input.definition);
    const startedAt = this.#options.now();
    const environment = selectedEnvironment(definition.environmentRefs, input.environment);
    let result: RepositoryTestProcessResult;
    const placed = placeWorkingDirectory(definition.cwd, input);
    try {
      if (placed === undefined) throw new Error("Repository test working directory is unplaced.");
      const cwd = await privateWorkingDirectory(
        placed.root,
        placed.cwd,
        this.#options.realpath ?? nodeRealpath,
      );
      // A stop can arrive while resolving the checkout or its working directory.
      result = input.signal?.aborted
        ? { ...unavailableProcessResult(), termination: "cancelled" }
        : await this.#options.execute(
            {
              argv: definition.argv,
              cwd,
              environment,
              timeoutMs: definition.timeoutMs,
              ...(input.strict === undefined ? {} : { strict: input.strict }),
              ...(input.onWaiting === undefined ? {} : { onWaiting: input.onWaiting }),
            },
            input.signal,
          );
    } catch {
      result = unavailableProcessResult();
    }
    const output = boundedOutput(
      result.stdout,
      result.stderr,
      Object.values(environment).filter((value) => value.length > 0),
    );
    const artifacts = input.signal?.aborted
      ? []
      : await retainedArtifacts(
          definition.artifactPaths,
          placed?.root ?? input.checkoutRoot,
          this.#options.readArtifact,
        );
    const concerns = concernsFor(result, output, artifacts);
    return decodeCodeRepositoryTestRun({
      id: input.runId ?? this.#options.newId(),
      definition,
      threadId: input.threadId,
      checkoutId: input.checkoutId,
      checkoutRevision: input.checkoutRevision,
      executionPolicy: input.executionPolicy,
      startedAt,
      completedAt: this.#options.now(),
      exitCode: result.exitCode,
      termination: result.termination,
      stdout: output.stdout,
      stderr: output.stderr,
      artifacts,
      verdict: verdictFor(result, concerns),
      concerns,
    });
  }
}

/** The root a run's paths are relative to, and its working directory inside it. */
function placeWorkingDirectory(
  cwd: string,
  input: Pick<RepositoryTestRunInput, "checkoutRoot" | "extraFolders">,
): { readonly root: string; readonly cwd: string } | undefined {
  if (!cwd.startsWith("/")) return { root: input.checkoutRoot, cwd };
  for (const folder of input.extraFolders ?? []) {
    const base = folder.replace(/\/+$/, "");
    if (cwd === base) return { root: folder, cwd: "." };
    if (cwd.startsWith(`${base}/`)) return { root: folder, cwd: cwd.slice(base.length + 1) };
  }
  return undefined;
}

function selectedEnvironment(
  references: ReadonlyArray<string>,
  environment: Readonly<Record<string, string | undefined>>,
): Readonly<Record<string, string>> {
  return Object.fromEntries(
    references.flatMap((reference) =>
      typeof environment[reference] === "string" ? [[reference, environment[reference]]] : [],
    ),
  );
}

async function privateWorkingDirectory(
  root: string,
  cwd: string,
  realpath: (path: string) => Promise<string>,
): Promise<string> {
  const canonicalRoot = await realpath(root);
  const canonicalWorkingDirectory = await realpath(resolve(canonicalRoot, cwd));
  const fromRoot = relative(canonicalRoot, canonicalWorkingDirectory);
  if (fromRoot === ".." || fromRoot.startsWith(`..${sep}`) || isAbsolute(fromRoot))
    throw new Error("Repository test working directory is outside the checkout.");
  return canonicalWorkingDirectory;
}

function unavailableProcessResult(): RepositoryTestProcessResult {
  return {
    termination: "unavailable",
    exitCode: null,
    stdout: new Uint8Array(),
    stderr: new Uint8Array(),
    parserFailed: false,
    cleanupUncertain: false,
  };
}

function boundedOutput(
  stdout: Uint8Array,
  stderr: Uint8Array,
  secrets: ReadonlyArray<string>,
): {
  readonly stdout: CodeRepositoryTestOutput;
  readonly stderr: CodeRepositoryTestOutput;
  readonly parserFailed: boolean;
} {
  const first = retainOutput(stdout, MAX_REPOSITORY_TEST_OUTPUT_BYTES, secrets);
  const second = retainOutput(
    stderr,
    MAX_REPOSITORY_TEST_OUTPUT_BYTES - first.output.byteLength,
    secrets,
  );
  return {
    stdout: first.output,
    stderr: second.output,
    parserFailed: first.parserFailed || second.parserFailed,
  };
}

function retainOutput(
  bytes: Uint8Array,
  maximumBytes: number,
  secrets: ReadonlyArray<string>,
): { readonly output: CodeRepositoryTestOutput; readonly parserFailed: boolean } {
  let decoded: string;
  try {
    decoded = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return { output: { text: "", byteLength: 0, truncated: true }, parserFailed: true };
  }
  for (const secret of secrets) decoded = decoded.replaceAll(secret, "[REDACTED]");
  const encoded = Buffer.from(decoded, "utf8");
  let end = Math.min(encoded.byteLength, Math.max(0, maximumBytes));
  while (end > 0 && end < encoded.byteLength && ((encoded[end] ?? 0) & 0xc0) === 0x80) end -= 1;
  const text = encoded.subarray(0, end).toString("utf8");
  return {
    output: {
      text,
      byteLength: end,
      truncated: end !== encoded.byteLength,
    },
    parserFailed: false,
  };
}

async function retainedArtifacts(
  paths: ReadonlyArray<string>,
  checkoutRoot: string,
  readArtifact: RepositoryTestRunnerOptions["readArtifact"],
): Promise<ReadonlyArray<CodeRepositoryTestArtifact>> {
  let remaining = MAX_REPOSITORY_TEST_ARTIFACT_BYTES;
  const artifacts: CodeRepositoryTestArtifact[] = [];
  for (const path of paths) {
    let bytes: Uint8Array | undefined;
    try {
      bytes = await readArtifact({ checkoutRoot, relativePath: path, maximumBytes: remaining + 1 });
    } catch {
      artifacts.push({ path, byteLength: 0, status: "unavailable" });
      continue;
    }
    if (bytes === undefined) {
      artifacts.push({ path, byteLength: 0, status: "missing" });
      continue;
    }
    const retained = Math.min(bytes.byteLength, remaining);
    remaining -= retained;
    artifacts.push({
      path,
      byteLength: retained,
      status: retained === bytes.byteLength ? "retained" : "truncated",
    });
  }
  return artifacts;
}

function concernsFor(
  result: RepositoryTestProcessResult,
  output: {
    readonly stdout: CodeRepositoryTestOutput;
    readonly stderr: CodeRepositoryTestOutput;
    readonly parserFailed: boolean;
  },
  artifacts: ReadonlyArray<CodeRepositoryTestArtifact>,
): Array<CodeRepositoryTestRun["concerns"][number]> {
  const concerns: Array<CodeRepositoryTestRun["concerns"][number]> = [];
  if (output.stdout.truncated || output.stderr.truncated || result.outputTruncated === true) {
    concerns.push("output-truncated");
  }
  if (artifacts.some(({ status }) => status === "truncated")) concerns.push("artifact-truncated");
  if (artifacts.some(({ status }) => status === "missing")) concerns.push("missing-artifact");
  if (artifacts.some(({ status }) => status === "unavailable")) {
    concerns.push("artifact-read-unavailable");
  }
  if (result.termination === "timed-out") concerns.push("timeout");
  if (result.parserFailed || output.parserFailed) concerns.push("parser-failed");
  if (result.cleanupUncertain) concerns.push("cleanup-uncertain");
  return concerns;
}

function verdictFor(
  result: RepositoryTestProcessResult,
  concerns: ReadonlyArray<CodeRepositoryTestRun["concerns"][number]>,
): CodeRepositoryTestRun["verdict"] {
  if (result.termination === "unavailable") return "unavailable";
  if (result.termination === "cancelled") return "cancelled";
  if (concerns.length > 0 || result.termination === "timed-out") return "inconclusive";
  return result.exitCode === 0 ? "passed" : "failed";
}
