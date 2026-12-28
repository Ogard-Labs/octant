import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import { realpath, stat } from "node:fs/promises";
import type { CanonicalProjectBinding, ProjectType } from "@octant/contracts";

type BoundProjectType = Exclude<ProjectType, typeof THREAD_ROUTE.text>;
interface DirectoryStat {
  isDirectory(): boolean;
}

export interface ProjectRootDependencies {
  readonly realpath: (path: string) => Promise<string>;
  readonly stat: (path: string) => Promise<DirectoryStat>;
}

export class ProjectRootError extends Error {
  readonly category = "unavailable" as const;

  constructor() {
    super("The selected Project root is unavailable.");
    this.name = "ProjectRootError";
  }
}

const liveDependencies: ProjectRootDependencies = { realpath, stat };

export class ProjectRootPort {
  readonly #dependencies: ProjectRootDependencies;

  constructor(dependencies: ProjectRootDependencies = liveDependencies) {
    this.#dependencies = dependencies;
  }

  async validate(
    _projectType: BoundProjectType,
    candidate: string,
    signal?: AbortSignal,
  ): Promise<CanonicalProjectBinding> {
    try {
      signal?.throwIfAborted();
      const canonicalRoot = await this.#dependencies.realpath(candidate);
      signal?.throwIfAborted();
      const details = await this.#dependencies.stat(canonicalRoot);
      signal?.throwIfAborted();
      if (!details.isDirectory()) throw new ProjectRootError();
      return { canonicalRoot };
    } catch {
      throw new ProjectRootError();
    }
  }
}
