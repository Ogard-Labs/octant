import type { GithubClient } from "@octant/client-runtime/github-client";
import type { GithubCloneClient } from "@octant/client-runtime/github-clone-client";
import type {
  GithubAuthenticationSnapshot,
  GithubCatalogueUnavailable,
  GithubProfileRef,
  GithubRepositoryRow,
} from "@octant/contracts";
import { decideGithubCatalogueRead } from "@octant/domain";
import { loadGithubRepositories } from "../code/githubRepositoriesReadAhead";
import { describeGithubRemediation } from "../github/githubRemediation";

const DEFAULT_GITHUB_HOST = "github.com";

export interface RepositoryCatalogueCapability {
  /** True when this host can list repositories for the connected GitHub account. */
  readonly readable: boolean;
  /** One sentence naming why listing is unavailable when `readable` is false. */
  readonly unavailableSentence?: string;
}

const UNAVAILABLE_SENTENCES: Readonly<Record<GithubCatalogueUnavailable["reason"], string>> = {
  unauthorized: "Sign in to GitHub to see your repositories.",
  "scope-limited": "Your GitHub account does not grant repository listing.",
  "rate-limited": "GitHub reported a rate limit. Try again later.",
  "insecure-storage":
    "Open Settings → Integrations, remove the insecure GitHub credential, then set up GitHub again.",
  "external-token": "An ambient GitHub token blocks repository listing.",
  "invalid-cursor": "GitHub repositories could not be listed right now.",
  unavailable: "GitHub repositories are unavailable on this computer.",
};

function unavailableSentenceFor(
  reason: GithubCatalogueUnavailable["reason"],
  remediation?: string,
): string {
  if (remediation !== undefined) return describeGithubRemediation(remediation);
  return UNAVAILABLE_SENTENCES[reason];
}

/**
 * Whether this window can list repositories from the connected GitHub
 * account, derived from the same authentication snapshot the shell already
 * holds without making another request.
 */
export function repositoryCatalogueCardCapability(
  snapshot: GithubAuthenticationSnapshot | undefined,
): RepositoryCatalogueCapability {
  if (snapshot === undefined) return { readable: false };
  const decision = decideGithubCatalogueRead({
    capability: "repository-catalogue",
    snapshot,
  });
  if (decision.decision === "allow") return { readable: true };
  return {
    readable: false,
    unavailableSentence: unavailableSentenceFor(decision.reason, decision.remediation),
  };
}

/**
 * Case-insensitive `host/owner/name` identity used to match repositories
 * across GitHub's catalogue, Code Projects, and completed clone operations.
 */
export function normalizeRepositoryKey(input: {
  readonly host?: string | undefined;
  readonly owner: string;
  readonly name: string;
}): string {
  const host = (input.host ?? DEFAULT_GITHUB_HOST).toLowerCase();
  return `${host}/${input.owner.toLowerCase()}/${input.name.toLowerCase()}`;
}

export type YourRepositoriesReadResult =
  | {
      readonly status: "ready";
      readonly rows: ReadonlyArray<GithubRepositoryRow>;
      readonly completedCloneKeys: ReadonlySet<string>;
    }
  | {
      readonly status: "unavailable";
      readonly sentence: string;
    }
  | {
      readonly status: "failed";
    };

function pushedAtMs(row: GithubRepositoryRow): number | undefined {
  if (row.pushedAt === undefined) return undefined;
  const parsed = Date.parse(row.pushedAt);
  return Number.isFinite(parsed) ? parsed : undefined;
}

/**
 * Merge repositories across one or more connected profiles newest-activity-first
 * using `pushedAt`, falling back to upstream order when absent.
 */
export function mergeRepositoriesNewestFirst(
  entries: ReadonlyArray<GithubRepositoryRow>,
): ReadonlyArray<GithubRepositoryRow> {
  const byKey = new Map<string, { readonly row: GithubRepositoryRow; readonly index: number }>();
  for (const [index, row] of entries.entries()) {
    const key = normalizeRepositoryKey(row);
    const existing = byKey.get(key);
    if (existing === undefined) {
      byKey.set(key, { row, index });
      continue;
    }
    const existingMs = pushedAtMs(existing.row);
    const candidateMs = pushedAtMs(row);
    if (candidateMs !== undefined && (existingMs === undefined || candidateMs > existingMs)) {
      byKey.set(key, { row, index: existing.index });
    }
  }
  return [...byKey.values()]
    .toSorted((left, right) => {
      const leftMs = pushedAtMs(left.row);
      const rightMs = pushedAtMs(right.row);
      if (leftMs !== undefined && rightMs !== undefined) {
        if (rightMs !== leftMs) return rightMs - leftMs;
        return left.index - right.index;
      }
      if (leftMs !== undefined) return -1;
      if (rightMs !== undefined) return 1;
      return left.index - right.index;
    })
    .map((entry) => entry.row);
}

/**
 * Exclude repositories already on this computer: active Code Projects whose
 * `connectedRepository` matches host/owner/name (case-insensitive), plus
 * completed managed clone operations when available.
 */
export function filterRepositoriesNotOnComputer(
  rows: ReadonlyArray<GithubRepositoryRow>,
  localRepositoryKeys: ReadonlySet<string>,
  completedCloneKeys: ReadonlySet<string>,
): ReadonlyArray<GithubRepositoryRow> {
  return rows.filter((row) => {
    const key = normalizeRepositoryKey(row);
    return !localRepositoryKeys.has(key) && !completedCloneKeys.has(key);
  });
}

async function readCompletedCloneKeys(
  cloneClient: GithubCloneClient | undefined,
): Promise<ReadonlySet<string>> {
  if (cloneClient === undefined) return new Set();
  try {
    const listed = await cloneClient.listOperations();
    const keys = new Set<string>();
    for (const entry of listed.operations) {
      if (entry.operation.state !== "completed") continue;
      const { repository } = entry.operation;
      keys.add(
        normalizeRepositoryKey({
          host: repository.host,
          owner: repository.owner,
          name: repository.name,
        }),
      );
    }
    return keys;
  } catch {
    return new Set();
  }
}

async function resolveReadyProfiles(
  client: GithubClient,
): Promise<ReadonlyArray<GithubProfileRef>> {
  if (typeof client.listProfiles !== "function") return [];
  try {
    const result = await client.listProfiles();
    if (result.status !== "ready") return [];
    return result.profiles
      .filter((profile) => profile.state === "ready")
      .map((profile) => ({ host: profile.host, login: profile.login }));
  } catch {
    return [];
  }
}

function tagProfile(row: GithubRepositoryRow, profile: GithubProfileRef): GithubRepositoryRow {
  return {
    ...row,
    host: row.host ?? profile.host,
    accountLogin: row.accountLogin ?? profile.login,
  };
}

/**
 * Reads the first page of repositories across all ready connected GitHub
 * profiles using Octant's existing repository catalogue endpoint (zero new
 * GitHub API calls or scopes), alongside completed local clone operations.
 */
export async function readYourRepositories(input: {
  readonly client: GithubClient;
  readonly cloneClient?: GithubCloneClient | undefined;
  readonly refresh?: boolean;
}): Promise<YourRepositoriesReadResult> {
  const { client, cloneClient, refresh = false } = input;
  const [profiles, completedCloneKeys] = await Promise.all([
    resolveReadyProfiles(client),
    readCompletedCloneKeys(cloneClient),
  ]);

  if (profiles.length > 1) {
    const settled = await Promise.allSettled(
      profiles.map(async (profile) => ({
        profile,
        response: await loadGithubRepositories(client, {
          profile,
          ...(refresh ? { refresh: true } : {}),
        }),
      })),
    );
    const collected: Array<GithubRepositoryRow> = [];
    let succeeded = 0;
    let unavailableCount = 0;
    let firstUnavailable: string | undefined;
    for (const entry of settled) {
      if (entry.status !== "fulfilled") continue;
      const { profile, response } = entry.value;
      if (response.kind === "repositories") {
        succeeded += 1;
        for (const row of response.page.rows) {
          collected.push(tagProfile(row, profile));
        }
      } else if (response.kind === "unavailable") {
        unavailableCount += 1;
        firstUnavailable ??= unavailableSentenceFor(response.reason, response.remediation);
      }
    }
    if (succeeded === 0) {
      if (unavailableCount === profiles.length && firstUnavailable !== undefined) {
        return { status: "unavailable", sentence: firstUnavailable };
      }
      return { status: "failed" };
    }
    return {
      status: "ready",
      rows: mergeRepositoriesNewestFirst(collected),
      completedCloneKeys,
    };
  }

  const singleProfile = profiles[0];
  try {
    const response = await loadGithubRepositories(client, {
      ...(singleProfile === undefined ? {} : { profile: singleProfile }),
      ...(refresh ? { refresh: true } : {}),
    });
    if (response.kind === "unavailable") {
      return {
        status: "unavailable",
        sentence: unavailableSentenceFor(response.reason, response.remediation),
      };
    }
    if (response.kind !== "repositories") return { status: "failed" };
    const tagged =
      singleProfile === undefined
        ? response.page.rows
        : response.page.rows.map((row) => tagProfile(row, singleProfile));
    return {
      status: "ready",
      rows: mergeRepositoriesNewestFirst(tagged),
      completedCloneKeys,
    };
  } catch {
    return { status: "failed" };
  }
}
