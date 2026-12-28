import {
  MAX_FOLDER_TURN_WRITTEN_PATHS,
  type FolderTurnWrittenFiles,
} from "@octant/contracts/folder-turns";
import { canonicalizeWorkRelativePath, WorkConfinementRejected } from "@octant/domain";
import { liveWorkFileWatchPort, type WorkFileWatchPort } from "./workFileWatchPort";

/**
 * Entries whose churn is never the work. These are the same names the folder
 * listing refuses to show, so a turn is never recorded as having written a file
 * the panel does not display.
 */
function isHiddenName(name: string): boolean {
  return name.startsWith(".");
}

export interface FolderTurnObservation {
  /** Stop watching and report what changed while the turn ran. */
  finish(): FolderTurnWrittenFiles | undefined;
  /** Keep watching until the post-run comparison has also returned. */
  finishQuietly(before: string, signal: AbortSignal): Promise<FolderTurnWrittenFiles | undefined>;
}

export interface FolderTurnFileObserverOptions {
  readonly watchPort?: WorkFileWatchPort;
  readonly maxPaths?: number;
}

/**
 * What changed in a folder Project's bound folder while one turn ran.
 *
 * Work runs the provider inside the bound folder under a project-root-confined
 * posture and the provider writes with its own tools. Those writes bypass the
 * mutation service. A watcher sees changes from every process, so the record
 * says "changed while this ran" without attributing the edits to a writer.
 *
 * Every name arrives from the filesystem and is therefore untrusted. A name the
 * confined relative-path contract refuses is dropped and marks the record
 * truncated rather than being normalized into a path a later read would resolve
 * somewhere else. The record carries identity only. Every surface acting on
 * it re-reads through the listing, which applies its own confinement every time.
 *
 * A watcher the host drops mid-turn marks the record truncated. The changes
 * made while nothing was watching are already lost, and reporting the paths
 * seen before the drop as though they were all of them would be a lie the
 * surface could not detect.
 */
export class FolderTurnFileObserver {
  readonly #watchPort: WorkFileWatchPort;
  readonly #maxPaths: number;

  constructor(options: FolderTurnFileObserverOptions = {}) {
    this.#watchPort = options.watchPort ?? liveWorkFileWatchPort;
    this.#maxPaths = options.maxPaths ?? MAX_FOLDER_TURN_WRITTEN_PATHS;
  }

  async snapshot(
    canonicalRoot: string,
    extraFolders: readonly string[],
    signal: AbortSignal,
  ): Promise<string | undefined> {
    try {
      return await this.#watchPort.snapshot?.([canonicalRoot, ...extraFolders], signal);
    } catch {
      return undefined;
    }
  }

  /**
   * Start watching `canonicalRoot` and each of the Project's extra folders. A
   * change in an extra folder is recorded by its absolute path, which is how
   * every Work surface names a file there; a change in the main folder keeps
   * its relative path. The caller finishes the observation when the turn
   * settles; an observation holds one subscription per folder, which the host
   * releases when the process does.
   */
  observe(canonicalRoot: string, extraFolders: ReadonlyArray<string> = []): FolderTurnObservation {
    const observed = new Set<string>();
    let truncated = false;
    let ignoredChange = false;
    let finished = false;

    const watchFolder = (folder: string, prefix: string | undefined) =>
      this.#watchPort.watch(
        folder,
        (relativePath) => {
          if (finished) return;
          if (relativePath === undefined) {
            truncated = true;
            return;
          }
          const accepted = acceptedPath(relativePath);
          if (accepted === "ignored") {
            ignoredChange = true;
            return;
          }
          if (accepted === undefined) {
            truncated = true;
            return;
          }
          const named = prefix === undefined ? accepted : `${prefix}/${accepted}`;
          if (observed.size >= this.#maxPaths && !observed.has(named)) {
            truncated = true;
            return;
          }
          observed.add(named);
        },
        () => {
          truncated = true;
        },
      );
    const subscriptions = [
      watchFolder(canonicalRoot, undefined),
      ...extraFolders.map((folder) => watchFolder(folder, folder)),
    ];

    const finish = (verified: boolean) => {
      if (finished) return undefined;
      finished = true;
      for (const subscription of subscriptions) subscription.close();
      // Hidden paths never reach the transcript, but seeing one rules out
      // a confident empty observation for a quiet routine.
      if (observed.size === 0 && !truncated && (!verified || ignoredChange)) return undefined;
      return {
        paths: [...observed].sort().slice(0, this.#maxPaths),
        truncated,
      };
    };
    return {
      finish: () => finish(false),
      finishQuietly: async (before, signal) => {
        if (finished || signal.aborted || ignoredChange || truncated || observed.size > 0)
          return finish(false);
        const after = await this.snapshot(canonicalRoot, extraFolders, signal);
        return finish(!signal.aborted && after !== undefined && before === after);
      },
    };
  }
}

/**
 * Decide what one host-reported name means to the record.
 *
 * `"ignored"` is a name no Work surface shows, `undefined` is a name the
 * confined relative-path contract refuses — which marks the record truncated
 * rather than being normalized — and a string is the path as a later read may
 * ask for it.
 */
function acceptedPath(relativePath: string): string | "ignored" | undefined {
  const normalized = relativePath.replace(/\/+$/, "");
  if (normalized === "") return "ignored";
  const segments = normalized.split("/");
  // Traversal is refused before the hidden check, not by it. `..` starts with a
  // dot, so testing for hidden names first would quietly discard an escape
  // attempt as ordinary platform churn instead of marking the record
  // incomplete — the one outcome that must never look like nothing happened.
  if (segments.some((segment) => segment === "." || segment === "..")) return undefined;
  if (segments.some((segment) => isHiddenName(segment))) return "ignored";
  try {
    return canonicalizeWorkRelativePath(normalized);
  } catch (error) {
    if (error instanceof WorkConfinementRejected) return undefined;
    return undefined;
  }
}
