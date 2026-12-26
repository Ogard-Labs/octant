import type {
  IntegrationActivityAccount,
  IntegrationActivityCard,
  IntegrationActivitySource,
  IntegrationHostPort,
} from "@octant/plugin-host/ports/integration";
import type { GithubAuthenticationSnapshot, GithubCapabilityKind } from "@octant/contracts";
import { decideGithubCatalogueRead } from "@octant/domain";
import { decodeActivityRecord, type ActivityRecord } from "@octant/contracts/code-home-activity";

/** Resolved host profile passed to the read-only activity observer port. */
export interface GithubActivityProfileTarget {
  readonly host: string;
  readonly login: string;
  readonly active: boolean;
}

/** One normalized delivery row returned by the read-only activity observer port. */
export type GithubActivityObservationRow =
  | Readonly<{
      kind: "prs-merged";
      number: number;
      title: string;
      mergedAt: string;
      mergedBy: string;
    }>
  | Readonly<{
      kind: "issues-closed";
      number: number;
      title: string;
      closedAt: string;
      closedBy: string;
    }>
  | Readonly<{
      kind: "releases-published";
      releaseId: number;
      tag: string;
      name: string;
      url: string;
      publishedAt: string;
      publishedBy: string;
    }>;

export type GithubActivityObservationResult =
  | Readonly<{
      status: "ready";
      rows: ReadonlyArray<GithubActivityObservationRow>;
    }>
  | Readonly<{
      status: "partial";
      rows: ReadonlyArray<GithubActivityObservationRow>;
      reason: "incomplete" | "repository-missing" | "read-failed";
    }>
  | Readonly<{ status: "unavailable"; reason: "rate-limited" | "read-failed" }>;

export type GithubActivityObserver = (input: {
  readonly owner: string;
  readonly name: string;
  readonly card: IntegrationActivityCard;
  readonly since: string | undefined;
  readonly until: string | undefined;
  readonly signal: AbortSignal;
  readonly profile?: GithubActivityProfileTarget;
}) => Promise<GithubActivityObservationResult>;

type ActivityDelivery = Exclude<ActivityRecord, { kind: "runs" }>;

/** The catalogue capability each card's read actually needs. */
const capabilityOf = (card: IntegrationActivityCard): GithubCapabilityKind =>
  card === "prs-merged"
    ? "pull-requests-read"
    : card === "issues-closed"
      ? "issues-read"
      : "repository-catalogue";

/**
 * The bundled GitHub integration's Code Home activity contribution. The
 * source is read-only: it reports the connection `gh` would run under and
 * answers one repository and range at a time with the signed-in person's own
 * validated delivery records. It observes nothing while the integration is
 * ineffective, and rechecks effectiveness after every await so rows gathered
 * before a mid-read disable never leave the source.
 */
export function contributeGithubActivity(
  host: Pick<IntegrationHostPort, "registerActivitySource">,
  ports: {
    readonly capabilitySnapshot: (signal: AbortSignal) => Promise<GithubAuthenticationSnapshot>;
    readonly effective: () => boolean;
    readonly observe: GithubActivityObserver | undefined;
    /** The active signed-in profile on a GitHub host other than github.com. */
    readonly hostProfile?: (
      host: string,
      signal: AbortSignal,
    ) => Promise<GithubActivityProfileTarget | undefined>;
    /**
     * The active profile on a host in state ready alone. Beside an exported
     * token, github.com's stored login must pass what it passes without one:
     * a login in plain-text storage is refused either way.
     */
    readonly readyProfile?: (
      host: string,
      signal: AbortSignal,
    ) => Promise<GithubActivityProfileTarget | undefined>;
  },
) {
  const account = async (
    card: IntegrationActivityCard,
    signal: AbortSignal,
  ): Promise<IntegrationActivityAccount> => {
    // The switch precedes every credential observation.
    if (!ports.effective() || signal.aborted) {
      return { status: "unavailable", reason: "not-connected" };
    }
    let snapshot: GithubAuthenticationSnapshot;
    try {
      snapshot = await ports.capabilitySnapshot(signal);
    } catch {
      return { status: "unavailable", reason: "read-failed" };
    }
    if (!ports.effective() || signal.aborted) {
      return { status: "unavailable", reason: "not-connected" };
    }
    // A disconnected or insecure account is a labeled non-connection; a live
    // account that cannot be observed is a read failure, never a connection
    // claim.
    if (snapshot.state === "external-token") {
      // An exported token (GH_TOKEN and its siblings) is never read, but it
      // hides none of gh's stored logins: Home's reads run gh without it, as
      // the github.com login gh holds. With none stored, nothing is read.
      let stored: GithubActivityProfileTarget | undefined;
      try {
        stored = await ports.readyProfile?.("github.com", signal);
      } catch {
        stored = undefined;
      }
      if (!ports.effective() || signal.aborted) {
        return { status: "unavailable", reason: "not-connected" };
      }
      return stored === undefined
        ? { status: "insecure-storage" }
        : { status: "connected", account: stored.login.toLowerCase() };
    }
    if (snapshot.state === "insecure-storage") return { status: "insecure-storage" };
    if (snapshot.state === "unauthorized") return { status: "disconnected" };
    if (snapshot.state === "unavailable") return { status: "unavailable", reason: "read-failed" };
    if (snapshot.state === "rate-limited") {
      return { status: "unavailable", reason: "rate-limited" };
    }
    const read = decideGithubCatalogueRead({
      capability: capabilityOf(card),
      snapshot: { state: snapshot.state, capabilities: snapshot.capabilities },
    });
    if (read.decision === "deny") {
      return {
        status: "unavailable",
        reason: read.reason === "rate-limited" ? "rate-limited" : "not-connected",
      };
    }
    const login = snapshot.account?.login.toLowerCase();
    if (login === undefined) return { status: "unavailable", reason: "not-connected" };
    return { status: "connected", account: login };
  };

  const hostAccount: NonNullable<IntegrationActivitySource["hostAccount"]> = async (
    host,
    signal,
  ) => {
    if (!ports.effective() || signal.aborted) return undefined;
    let profile: GithubActivityProfileTarget | undefined;
    try {
      profile = await ports.hostProfile?.(host.toLowerCase(), signal);
    } catch {
      return undefined;
    }
    if (!ports.effective() || signal.aborted) return undefined;
    return profile?.login.toLowerCase();
  };

  const readRepository: IntegrationActivitySource["readRepository"] = async (input) => {
    if (!ports.effective() || input.signal.aborted) {
      return { status: "unavailable", reason: "not-connected" };
    }
    if (ports.observe === undefined) return { status: "unavailable", reason: "not-checked" };
    // A repository on another GitHub host is read there, as the account gh
    // is signed in as on that host, and only that account's deliveries count.
    const host = input.host?.toLowerCase() ?? "github.com";
    let profile: GithubActivityProfileTarget | undefined;
    if (host !== "github.com") {
      try {
        profile = await ports.hostProfile?.(host, input.signal);
      } catch {
        profile = undefined;
      }
      // One Enterprise host without a sign-in is one repository Home cannot
      // read, not a lost GitHub connection: the read goes on for the others.
      // A sign-in that changed since the host asked is read as neither.
      if (profile === undefined || profile.login.toLowerCase() !== input.account) {
        return { status: "unavailable", reason: "read-failed" };
      }
      if (!ports.effective() || input.signal.aborted) {
        return { status: "unavailable", reason: "read-failed" };
      }
    }
    const account = profile === undefined ? input.account : profile.login.toLowerCase();
    const result = await ports.observe({
      owner: input.owner,
      name: input.name,
      card: input.card,
      since: input.since,
      until: input.until,
      signal: input.signal,
      ...(profile === undefined ? {} : { profile }),
    });
    // Rows gathered before a mid-read disable or abort never leave the source.
    if (!ports.effective() || input.signal.aborted) {
      return { status: "unavailable", reason: "read-failed" };
    }
    if (result.status === "unavailable") {
      return { status: "unavailable", reason: result.reason };
    }
    // A repository the account can no longer reach is access loss, whatever
    // rows the adapter happened to gather beside the reason.
    if (result.status === "partial" && result.reason === "repository-missing") {
      return { status: "repository-missing" };
    }
    const records: ActivityDelivery[] = [];
    const repositoryKey = `${input.owner.toLowerCase()}/${input.name.toLowerCase()}`;
    for (const row of result.rows) {
      // Only the signed-in person's own actions are their activity: an
      // observation by or about any other actor is not counted.
      const actor =
        row.kind === "prs-merged"
          ? row.mergedBy
          : row.kind === "issues-closed"
            ? row.closedBy
            : row.publishedBy;
      if (actor.toLowerCase() !== account) continue;
      const record = forgeRecordOf(row, repositoryKey, host);
      if (record !== undefined) records.push(record);
    }
    if (result.status === "ready") return { status: "ready", records };
    return {
      status: "partial",
      reason: result.reason === "incomplete" ? "incomplete" : "read-failed",
      records,
    };
  };

  return host.registerActivitySource?.({ account, hostAccount, readRepository });
}

/**
 * Normalizes one observed forge row into a validated activity record; the
 * identity matches the journal's own `[host/]owner/name#number` form so the same
 * delivery cannot count twice across sources. Releases key on their stable
 * numeric release id, not the mutable tag.
 */
function forgeRecordOf(
  row: GithubActivityObservationRow,
  repositoryKey: string,
  host: string,
): ActivityDelivery | undefined {
  const [repositoryOwner, repositoryName] = repositoryKey.split("/");
  if (repositoryOwner === undefined || repositoryName === undefined) return undefined;
  // GitHub omits fractional seconds; the contract's timestamp form needs them.
  const instant = (value: string): string => new Date(value).toISOString();
  // Runs are journal-local; a forged row is always a delivery record.
  // A host other than github.com leads the id, as it leads the journal's
  // identity for the same delivery; github.com ids keep their stored form.
  const idKey = host === "github.com" ? repositoryKey : `${host}/${repositoryKey}`;
  const deliver = (value: unknown): ActivityDelivery | undefined => {
    const record = decodeActivityRecord(value);
    return record.kind === "runs" ? undefined : record;
  };
  try {
    if (row.kind === "prs-merged") {
      return deliver({
        kind: "prs-merged",
        occurredAt: instant(row.mergedAt),
        id: `${idKey}#${row.number}`,
        label: row.title === "" ? `${repositoryKey}#${row.number}` : row.title,
        repositoryOwner,
        repositoryName,
        number: row.number,
        mergedBy: row.mergedBy,
        ...(host === "github.com" ? {} : { host }),
      });
    }
    if (row.kind === "issues-closed") {
      return deliver({
        kind: "issues-closed",
        occurredAt: instant(row.closedAt),
        id: `${idKey}#${row.number}`,
        label: row.title === "" ? `${repositoryKey}#${row.number}` : row.title,
        repositoryOwner,
        repositoryName,
        number: row.number,
        ...(host === "github.com" ? {} : { host }),
      });
    }
    if (!isCanonicalReleaseHref(row.url, repositoryKey, host)) return undefined;
    return deliver({
      kind: "releases-published",
      occurredAt: instant(row.publishedAt),
      id: `${idKey}/releases/${row.releaseId}`,
      label: row.name === "" ? row.tag : row.name,
      tag: row.tag,
      url: row.url,
    });
  } catch {
    return undefined;
  }
}

/**
 * A release link is trusted only when it is a canonical release tag URL on
 * the repository's own GitHub host: exact https host, no credentials,
 * and an `/{owner}/{repo}/releases/tag/…` path. Anything else — an
 * attacker-influenced or third-party URL — is dropped, never shown.
 */
function isCanonicalReleaseHref(url: string, repositoryKey: string, host: string): boolean {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }
  if (
    parsed.protocol !== "https:" ||
    parsed.host !== host ||
    parsed.username !== "" ||
    parsed.password !== ""
  ) {
    return false;
  }
  const prefix = `/${repositoryKey}/releases/tag/`;
  const path = parsed.pathname.toLowerCase();
  return path.startsWith(prefix) && path.length > prefix.length;
}
