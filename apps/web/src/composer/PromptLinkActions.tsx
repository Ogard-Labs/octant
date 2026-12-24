import { useContext, useState } from "react";
import { copyText } from "../transcript/TurnActionMenu";
import { Link } from "../ui/icons";
import { useRegisterComposerMenuAction } from "./ComposerMenuActions";
import { useComposerNoticeSink } from "./ComposerNotice";
import type { PromptLinkInput } from "./promptLink";
import { PromptLinkScopeContext } from "./promptLinkProjects";
import type { ComposerStashBinding } from "./useComposerStash";

/** Whether this window is Octant Nightly, whose links open Nightly. */
export function isNightlyWindow(): boolean {
  return globalThis.window?.octantHost?.applicationIdentity?.flavor === "nightly";
}

/**
 * Copy prompt link and Copy prompt link with Project and model, in every
 * composer's + menu. Only the words travel; in a thread's composer the
 * Project, provider and model are the thread's.
 */
export function usePromptLinkActions(binding: ComposerStashBinding): {
  readonly alone: ReturnType<typeof action>;
  readonly withProject: ReturnType<typeof action>;
} {
  const { projects, instances } = useContext(PromptLinkScopeContext);
  // Why the last Copy made no link, and for which words: the notice leaves
  // once the words change.
  const [refused, setRefused] = useState<{ readonly words: string; readonly text: string }>();
  const { location } = binding.target;
  const mode = location.mode;
  const words = binding.draft.text;
  const nightly = isNightlyWindow();
  const project =
    location.projectId === null
      ? undefined
      : projects.find((candidate) => String(candidate.id) === location.projectId);
  const instanceId = binding.link?.providerInstanceId;
  const provider =
    instanceId === undefined
      ? undefined
      : instances?.find((instance) => String(instance.id) === String(instanceId))?.driverKind;
  const alone: PromptLinkInput = { mode, words, nightly };
  const withProject: PromptLinkInput = {
    mode,
    words,
    nightly,
    ...(location.projectId === null
      ? {}
      : {
          project: {
            id: location.projectId,
            connectedRepository: project?.type === "code" ? project.connectedRepository : undefined,
          },
        }),
    provider,
    model: binding.link?.modelId,
  };
  // The link is built when it is copied, so the builder and the
  // hidden-character policy load with the first copy, not with every composer.
  const copy = async (input: PromptLinkInput) => {
    const refuse = (text: string) => setRefused({ words: input.words, text });
    let built: Awaited<typeof import("./promptLink")>;
    try {
      built = await import("./promptLink");
    } catch {
      // A window left open across an update may no longer have the file.
      return refuse("Reload this window to copy a prompt link.");
    }
    const result = built.buildPromptLink(input);
    if (result.status === "too-long") return refuse("This prompt is too long for a link.");
    // Words of only hidden characters pass the cheap check that enables Copy.
    if (result.status === "empty") return refuse("This prompt has only hidden characters.");
    setRefused(undefined);
    void copyText(result.url);
  };
  function action(label: string, input: PromptLinkInput) {
    return {
      about: "draft" as const,
      label,
      icon: <Link size={16} />,
      disabled: input.words.trim().length === 0,
      onSelect: () => void copy(input),
    };
  }
  const aloneAction = action("Copy prompt link", alone);
  const withProjectAction = action("Copy prompt link with Project and model", withProject);
  useRegisterComposerMenuAction("composer-prompt-link", aloneAction);
  useRegisterComposerMenuAction("composer-prompt-link-with-project", withProjectAction);
  useComposerNoticeSink(
    "composer-prompt-link",
    refused !== undefined && refused.words === words
      ? {
          key: "composer-prompt-link",
          text: refused.text,
          tone: "warning",
        }
      : undefined,
  );
  return { alone: aloneAction, withProject: withProjectAction };
}
