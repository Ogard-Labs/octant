import type {
  IntegrationHostPort,
  IntegrationPullRequestMergeSource,
} from "@octant/plugin-host/ports/integration";

/** Contributes GitHub's one-PR read without receiving a thread, credentials or a command runner. */
export function contributeGithubPullRequestMerges(
  host: Pick<IntegrationHostPort, "registerPullRequestMergeSource">,
  ports: {
    readonly effective: () => boolean;
    readonly observe: IntegrationPullRequestMergeSource["read"] | undefined;
  },
) {
  return host.registerPullRequestMergeSource?.({
    read: async (input) => {
      if (!ports.effective() || input.signal.aborted || !ports.observe)
        return { status: "unavailable" };
      const observed = await ports.observe(input);
      return ports.effective() && !input.signal.aborted ? observed : { status: "unavailable" };
    },
  });
}
