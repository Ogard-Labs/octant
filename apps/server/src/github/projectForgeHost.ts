/**
 * The GitHub host a Project's issue, read and link calls use. A Project whose
 * repository resolves uses its host, and one whose remotes name no host but
 * github.com uses github.com. A Project whose remote names a host nobody is
 * signed in to is signed out: nothing is read or written for it, least of all
 * on github.com, where a same-named repository is someone else's.
 */
export type ProjectForgeHost =
  | { readonly status: "host"; readonly host: string }
  | { readonly status: "signed-out"; readonly host?: string };

/** The line a person or agent reads when a Project's host is signed out. */
export function signedOutRemediation(host: string | undefined): string {
  return host === undefined
    ? "This Project's GitHub host is not signed in. Run gh auth login --hostname HOST for the host its remote names."
    : `Not signed in to ${host}. Run gh auth login --hostname ${host}.`;
}
