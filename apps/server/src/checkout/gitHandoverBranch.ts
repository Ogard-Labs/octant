import { createHash } from "node:crypto";
import { devNull } from "node:os";
import type { MovedFile } from "@octant/contracts/thread-move-requests";
import { createHostGitEnvironment } from "../gitEnvironmentPort";
import { runBoundedGit } from "./boundedGit";
import { moveEnvironment, moveFileTrees } from "./moveWorkingChanges";

export const handoverDigest = (value: string) => createHash("sha256").update(value).digest("hex");
export const handoverBranch = (id: string) => "octant/handover/" + id.slice(0, 24);
const message = "Octant handover\n\n";
const oid = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/;

async function git(
  root: string,
  args: readonly string[],
  env: NodeJS.ProcessEnv = moveEnvironment(),
) {
  const result = await runBoundedGit({
    executable: "git",
    args: ["--no-pager", "-c", "core.hooksPath=" + devNull, "-C", root, ...args],
    env,
    signal: AbortSignal.timeout(60_000),
    timeoutMs: 60_000,
  });
  if (!result.timedOut && result.exitCode === 0) return result.stdout.trim();
}

export async function handoverOrigin(root: string) {
  const origin = await git(root, [
    "config",
    "--local",
    "--no-includes",
    "--get-all",
    "remote.origin.url",
  ]);
  if (
    origin &&
    origin.length <= 1024 &&
    /^(?:https:\/\/|ssh:\/\/(?:git@)?|git@)[\w.-]+[/:][\w./-]+$/.test(origin)
  )
    return origin;
}

// Resolve rewrites and push URLs with the same identity used for the network operation.
// A private checkout with a different publication remote needs a new review.
async function network(root: string, origin: string, push: boolean) {
  const env = {
    ...createHostGitEnvironment(process.env),
    GIT_ALLOW_PROTOCOL: "ssh:https",
    GIT_NO_REPLACE_OBJECTS: "1",
  };
  if (
    (await git(root, ["remote", "get-url", "--all", "origin"], env)) !== origin ||
    (push && (await git(root, ["remote", "get-url", "--push", "--all", "origin"], env)) !== origin)
  )
    return;
  return env;
}

export async function publishHandover(input: {
  readonly root: string;
  readonly origin: string;
  readonly branch: string;
  readonly head: string;
  readonly files: readonly MovedFile[];
  readonly note: string;
  readonly current: () => boolean;
  readonly name: string;
  readonly email: string;
  readonly date: string;
}) {
  const { root, origin, branch, head, files, current } = input;
  const ref = "refs/heads/" + branch;
  const env = await network(root, origin, true);
  if (!env || !current()) return;
  // Publishing an unchecked chain of local commits would include unreviewed files.
  const advertised = await git(root, ["ls-remote", "--heads", origin], env);
  if (!advertised?.split("\n").some((row) => row.startsWith(head + "\trefs/heads/")) || !current())
    return;
  const tree = files.length
    ? (await moveFileTrees(root, head, files)).worktree
    : await git(root, ["rev-parse", head + "^{tree}"]);
  if (!tree || !oid.test(tree) || !current()) return;
  const commit = await git(root, ["commit-tree", tree, "-p", head, "-m", message + input.note], {
    ...moveEnvironment(),
    GIT_AUTHOR_NAME: input.name,
    GIT_COMMITTER_NAME: input.name,
    GIT_AUTHOR_EMAIL: input.email,
    GIT_COMMITTER_EMAIL: input.email,
    GIT_AUTHOR_DATE: input.date,
    GIT_COMMITTER_DATE: input.date,
  });
  if (!commit || !oid.test(commit) || !current()) return;
  const existing = await git(root, ["rev-parse", "--verify", "--quiet", ref]);
  if (
    existing !== commit &&
    (existing ||
      !current() ||
      (await git(root, ["update-ref", ref, commit, "0".repeat(head.length)])) === undefined)
  )
    return;
  const remote = advertised.split("\n").find((row) => row.endsWith("\t" + ref));
  if (remote) return { commit, pushed: remote === commit + "\t" + ref };
  const pushed =
    current() &&
    (await git(
      root,
      [
        "-c",
        "push.followTags=false",
        "push",
        "--porcelain",
        "--recurse-submodules=no",
        origin,
        commit + ":" + ref,
      ],
      env,
    )) !== undefined;
  return { commit, pushed };
}

export async function fetchHandover(
  root: string,
  origin: string,
  branch: string,
  commit: string,
  current: () => boolean,
) {
  const env = await network(root, origin, false);
  const ref = "refs/heads/" + branch;
  if (
    !env ||
    !current() ||
    (await git(root, ["ls-remote", "--heads", origin, ref], env)) !== commit + "\t" + ref ||
    !current()
  )
    return;
  // Fetch only the pinned object. Do not update any existing branch or FETCH_HEAD.
  if (
    (await git(
      root,
      ["fetch", "--no-tags", "--no-recurse-submodules", "--no-write-fetch-head", origin, commit],
      env,
    )) === undefined ||
    !current()
  )
    return;
  const body = await git(root, ["show", "--no-patch", "--format=%B", commit]);
  if (body?.startsWith(message)) return body.slice(message.length);
}

export async function handoverIdentity(
  root: string,
  profile?: { readonly displayName?: string | undefined; readonly email?: string | undefined },
) {
  const env = createHostGitEnvironment(process.env);
  const name = (await git(root, ["config", "--get", "user.name"], env)) || profile?.displayName;
  const email = (await git(root, ["config", "--get", "user.email"], env)) || profile?.email;
  if (name && email && !/[\r\n<>]/.test(name + email)) return { name, email };
}
