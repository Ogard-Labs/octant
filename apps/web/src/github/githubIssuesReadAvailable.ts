import type { GithubClient } from "@octant/client-runtime/github-client";
import type { GithubAuthenticationSnapshot } from "@octant/contracts";

export function githubIssuesReadAvailable(snapshot: GithubAuthenticationSnapshot): boolean {
  return snapshot.capabilities.some(
    (capability) => capability.kind === "issues-read" && capability.available,
  );
}

/**
 * Device sign-in can finish after setup returns. Settings status reads and
 * commands must both update the Issues row, since the client identity does
 * not change when the account becomes ready or loses access.
 */
export function withGithubIssuesReadSync(
  client: GithubClient,
  onAvailable: (available: boolean) => void,
  onAuthority?: (authority: string | undefined) => void,
): GithubClient {
  let generation = 0;
  const observe = async (read: Promise<GithubAuthenticationSnapshot>) => {
    const operation = ++generation;
    const snapshot = await read;
    if (operation === generation) {
      const available = githubIssuesReadAvailable(snapshot);
      onAvailable(available);
      onAuthority?.(
        available && snapshot.account !== undefined
          ? JSON.stringify([
              snapshot.state,
              snapshot.account.login,
              [...snapshot.account.scopes].sort(),
              snapshot.capabilities.map(({ kind, available }) => [kind, available]).sort(),
            ])
          : undefined,
      );
    }
    return snapshot;
  };
  return {
    authenticationSnapshot: () => observe(client.authenticationSnapshot()),
    executeAuthenticationCommand: (command) =>
      observe(client.executeAuthenticationCommand(command)),
    readCatalogue: (request) => client.readCatalogue(request),
    recordRecentRepository: (command) => client.recordRecentRepository(command),
  };
}
