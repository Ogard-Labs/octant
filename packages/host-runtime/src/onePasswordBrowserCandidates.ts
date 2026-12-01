import type { CommandOutcome, CommandRunner } from "./linkedSecretStores";
import { MAX_ONE_PASSWORD_LIST_BYTES, plainLabel } from "./onePasswordBrowse";
import { savedWebsiteOrigins, type BrowserCredentialItemPin } from "./onePasswordBrowserMetadata";

/** A page's list stops here and says more exist. */
export const MAX_BROWSER_CANDIDATES = 20;
/** More accounts than a person signs in to on one computer. */
const MAX_ACCOUNTS = 8;
/** One listing holds every Login item of an account, about eight thousand of them. */
const MAX_LOGIN_LIST_BYTES = 4 * MAX_ONE_PASSWORD_LIST_BYTES;
const ID = /^[a-z0-9]{26}$/i;
const LOCKED_TEXT = /not signed in|sign in|signed out|locked|unlock|authoriz|authenticat/i;

export interface BrowserCandidate {
  readonly item: BrowserCredentialItemPin;
  readonly accountName: string;
  readonly vaultName: string;
  readonly title: string;
}

export type BrowserCandidates =
  | {
      readonly status: "listed";
      readonly candidates: ReadonlyArray<BrowserCandidate>;
      readonly truncated: boolean;
    }
  | { readonly status: "locked" | "unavailable" };

/**
 * The Login items whose saved websites include one exact HTTPS origin, across
 * the accounts the tool is signed in to. Each account is listed once, so no
 * item is read one by one. A listing holds every item's user name and saved
 * websites: only the ids, the account's, vault's and item's names are kept,
 * and only for items saved for this origin; the rest goes no further than
 * this function. An item a review would refuse (an address that is not plain
 * HTTPS, more than eight addresses) is left out rather than offered.
 */
export async function listOnePasswordBrowserCandidates(
  origin: string,
  options: {
    readonly executable: string;
    readonly run: CommandRunner;
    readonly env: NodeJS.ProcessEnv;
    readonly timeoutMs: number;
  },
): Promise<BrowserCandidates> {
  if (!isExactHttpsOrigin(origin)) return { status: "unavailable" };
  // Connect and service-account authority are not the person's own accounts.
  if (
    options.env.OP_SERVICE_ACCOUNT_TOKEN !== undefined ||
    options.env.OP_CONNECT_HOST !== undefined ||
    options.env.OP_CONNECT_TOKEN !== undefined
  )
    return { status: "unavailable" };
  const env = Object.fromEntries(
    Object.entries(options.env).filter(
      ([name]) =>
        name !== "OP_ACCOUNT" && name !== "OP_INCLUDE_ARCHIVE" && !name.startsWith("OCTANT_"),
    ),
  );
  const list = async (
    args: ReadonlyArray<string>,
    maxOutputBytes = MAX_ONE_PASSWORD_LIST_BYTES,
  ): Promise<{ readonly status: "read"; readonly value: unknown } | Failure> => {
    let outcome: CommandOutcome;
    try {
      outcome = await options.run(options.executable, args, {
        timeoutMs: options.timeoutMs,
        env,
        maxOutputBytes,
      });
    } catch {
      return { status: "unavailable" };
    }
    if (outcome.kind !== "exited") return { status: "unavailable" };
    // Only the wording is read, and it is dropped here.
    if (outcome.exitCode !== 0)
      return { status: LOCKED_TEXT.test(outcome.stderr) ? "locked" : "unavailable" };
    try {
      // The tool prints nothing at all for an empty list.
      return {
        status: "read",
        value: outcome.stdout.trim() === "" ? [] : (JSON.parse(outcome.stdout) as unknown),
      };
    } catch {
      return { status: "unavailable" };
    }
  };

  const listed = await list(["account", "list", "--format", "json"]);
  if (listed.status !== "read") return listed;
  if (!Array.isArray(listed.value)) return { status: "unavailable" };
  const accountIds = [
    ...new Set(
      listed.value.flatMap((row) =>
        isRecord(row) && typeof row.account_uuid === "string" && ID.test(row.account_uuid)
          ? [row.account_uuid]
          : [],
      ),
    ),
  ];
  const candidates: BrowserCandidate[] = [];
  let truncated = accountIds.length > MAX_ACCOUNTS;
  for (const accountId of accountIds.slice(0, MAX_ACCOUNTS)) {
    const account = await list(["account", "get", "--account", accountId, "--format", "json"]);
    if (account.status !== "read") return account;
    const accountName = isRecord(account.value) ? plainLabel(account.value.name) : undefined;
    if (accountName === undefined) return { status: "unavailable" };
    const items = await list(
      ["item", "list", "--categories", "Login", "--account", accountId, "--format", "json"],
      MAX_LOGIN_LIST_BYTES,
    );
    if (items.status !== "read") return items;
    if (!Array.isArray(items.value)) return { status: "unavailable" };
    for (const row of items.value) {
      const candidate = isRecord(row) ? candidateOf(row, accountId, accountName) : undefined;
      if (candidate === undefined || !savedWebsiteOrigins(row.urls)?.includes(origin)) continue;
      if (candidates.length === MAX_BROWSER_CANDIDATES) {
        truncated = true;
        break;
      }
      candidates.push(candidate);
    }
    if (candidates.length === MAX_BROWSER_CANDIDATES && truncated) break;
  }
  return { status: "listed", candidates, truncated };
}

type Failure = { readonly status: "locked" | "unavailable" };

function candidateOf(
  row: Readonly<Record<string, unknown>>,
  accountId: string,
  accountName: string,
): BrowserCandidate | undefined {
  const vault = row.vault;
  if (
    row.category !== "LOGIN" ||
    typeof row.id !== "string" ||
    !ID.test(row.id) ||
    !isRecord(vault) ||
    typeof vault.id !== "string" ||
    !ID.test(vault.id)
  )
    return undefined;
  const vaultName = plainLabel(vault.name);
  const title = plainLabel(row.title);
  if (vaultName === undefined || title === undefined) return undefined;
  return {
    item: { store: "onepassword", accountId, vaultId: vault.id, itemId: row.id },
    accountName,
    vaultName,
    title,
  };
}

/** Whether the value is an origin alone: HTTPS, a host and a port, and nothing after. */
export function isExactHttpsOrigin(value: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === "https:" && url.origin === value && value.length <= 2048;
  } catch {
    return false;
  }
}

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
