/**
 * The GitHub host a Project's issue, read and link calls use. A Project whose
 * repository resolves uses its host, and one whose remotes name no host but
 * github.com uses github.com. Any other Project is signed out: nothing is read
 * or written for it, least of all on github.com, where a same-named repository
 * is someone else's. A host is named only when it is a GitHub host (a pasted
 * issue address on a recognised host nobody signed in to); a Project's remote
 * may name GitLab or a look-alike that nobody should be told to sign in to.
 */
export type ProjectForgeHost =
  | { readonly status: "host"; readonly host: string }
  | { readonly status: "signed-out"; readonly host?: string };

/** The line a person or agent reads when a Project's host is signed out. */
export function signedOutRemediation(host: string | undefined): string {
  return host === undefined
    ? "No GitHub sign-in reaches this Project's remote. If it is on GitHub Enterprise, run gh auth login --hostname with its address."
    : `Not signed in to ${host}. Run gh auth login --hostname ${host}.`;
}
