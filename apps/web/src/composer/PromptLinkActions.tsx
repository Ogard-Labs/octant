import { useContext, useState } from "react";
import { copyText } from "../transcript/TurnActionMenu";
import { Link } from "../ui/icons";
import { useRegisterComposerMenuAction } from "./ComposerMenuActions";
import { useComposerNoticeSink } from "./ComposerNotice";
import { buildPromptLink, type PromptLinkResult } from "./promptLink";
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
  const [tooLong, setTooLong] = useState(false);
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
  const alone = buildPromptLink({ mode, words, nightly });
  const withProject = buildPromptLink({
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
  });
  const copy = (result: PromptLinkResult) => {
    if (result.status === "too-long") setTooLong(true);
    else if (result.status === "built") {
      setTooLong(false);
      void copyText(result.url);
    }
  };
  function action(label: string, result: PromptLinkResult) {
    return {
      label,
      icon: <Link size={14} />,
      disabled: result.status === "empty",
      onSelect: () => copy(result),
    };
  }
  const aloneAction = action("Copy prompt link", alone);
  const withProjectAction = action("Copy prompt link with Project and model", withProject);
  useRegisterComposerMenuAction("composer-prompt-link", aloneAction);
  useRegisterComposerMenuAction("composer-prompt-link-with-project", withProjectAction);
  useComposerNoticeSink(
    "composer-prompt-link",
    tooLong && alone.status === "too-long"
      ? {
          key: "composer-prompt-link",
          text: "This prompt is too long for a link.",
          tone: "warning",
        }
      : undefined,
  );
  return { alone: aloneAction, withProject: withProjectAction };
}
