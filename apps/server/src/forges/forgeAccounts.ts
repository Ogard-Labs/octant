import { ForgeAccount, ForgeAccounts, type GithubProfileList } from "@octant/contracts";
import type { GitlabConnectionSnapshot } from "@octant/contracts/gitlab-connection";
import { Schema } from "effect";
import { redactHostSecrets } from "../process/secretRedaction";

export const FORGE_ACCOUNTS_PATH = "/api/code/forge-accounts";

export interface ForgeAccountSources {
  readonly github: {
    readonly isEffective: () => boolean;
    readonly profiles: (signal: AbortSignal) => Promise<GithubProfileList>;
  };
  readonly gitlab: {
    readonly isEffective: () => boolean;
    readonly snapshot: (signal: AbortSignal) => Promise<GitlabConnectionSnapshot>;
  };
}

const isAccount = Schema.is(ForgeAccount);
const decodeAccounts = Schema.decodeUnknownSync(ForgeAccounts, { onExcessProperty: "error" });

/** One unavailable forge must not hide the other one's review requests. */
export async function readForgeAccounts(
  { github, gitlab }: ForgeAccountSources,
  signal: AbortSignal,
): Promise<ForgeAccounts> {
  const [profiles, connection] = await Promise.all([
    github.isEffective() ? github.profiles(signal).catch(() => undefined) : undefined,
    gitlab.isEffective() ? gitlab.snapshot(signal).catch(() => undefined) : undefined,
  ]);
  const accounts: ForgeAccount[] = [];
  // The person can disable an integration while either read is in flight.
  if (profiles?.status === "ready" && github.isEffective()) {
    for (const { active, state, host, login } of profiles.profiles) {
      if (active && state === "ready") accounts.push({ forge: "github", host, login });
    }
  }
  if (connection && gitlab.isEffective()) {
    for (const row of connection.hosts) {
      if (row.state === "connected")
        accounts.push({ forge: "gitlab", host: row.host, login: row.login });
    }
  }
  return decodeAccounts(
    accounts.filter(
      (account) =>
        isAccount(account) &&
        redactHostSecrets(account.login) === account.login &&
        redactHostSecrets(account.host) === account.host,
    ),
  );
}
