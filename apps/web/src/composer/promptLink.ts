import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import type { ThreadRoute } from "@octant/contracts/thread-route";
import { cleanLinkedPrompt } from "@octant/domain/linked-prompt-policy";
import type { ConnectedGitHubRepository } from "@octant/contracts/projects";

/**
 * The longest link Octant writes. It matches the bound the desktop app takes
 * a link at (its launch argument bound), so every link Octant copies opens.
 */
export const MAX_PROMPT_LINK_LENGTH = 16_384;

export interface PromptLinkInput {
  readonly mode: ThreadRoute;
  readonly words: string;
  readonly nightly: boolean;
  /** Present for the link with Project and model. */
  readonly project?:
    | {
        readonly id: string;
        readonly connectedRepository?: ConnectedGitHubRepository | undefined;
      }
    | undefined;
  /** The provider's kind, as `ProviderInstance.driverKind` spells it. */
  readonly provider?: string | undefined;
  readonly model?: string | undefined;
}

export type PromptLinkResult =
  | { readonly status: "built"; readonly url: string }
  | { readonly status: "empty" }
  | { readonly status: "too-long" };

/**
 * A New thread link with the composer's words. Only the words travel: images,
 * Create from and thread chips stay behind. The Project is written as its
 * repository when it has one, so the link opens on another computer, and as
 * its id otherwise. A model is written only beside its provider.
 */
export function buildPromptLink(input: PromptLinkInput): PromptLinkResult {
  const words = cleanLinkedPrompt(input.words).text;
  if (words.trim().length === 0) return { status: "empty" };
  const query = new URLSearchParams();
  const repository = input.project?.connectedRepository;
  if (input.project !== undefined) {
    if (repository !== undefined && input.mode === THREAD_ROUTE.checkout) {
      query.set("repo", `${repository.owner}/${repository.repository}`);
    } else {
      query.set("projectId", input.project.id);
    }
  }
  query.set("prompt", words);
  if (input.provider !== undefined) {
    query.set("provider", input.provider);
    if (input.model !== undefined) query.set("model", input.model);
  }
  const scheme = input.nightly ? "octant-nightly" : "octant";
  const url = `${scheme}://${input.mode}/new?${query.toString().replaceAll("+", "%20")}`;
  return url.length > MAX_PROMPT_LINK_LENGTH ? { status: "too-long" } : { status: "built", url };
}
