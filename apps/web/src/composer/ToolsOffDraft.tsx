import { resolveDraftProviderSelection, type ModelPickerSelection } from "@octant/domain";
import { useContext, useRef, useState, useSyncExternalStore } from "react";
import { ProjectMark } from "../projects/ProjectMark";
import { ComposerModelPicker } from "../providers/ComposerModelPicker";
import { ModelToolVerificationContext } from "../providers/ModelToolVerificationContext";
import { firstSelectableProviderSelection } from "../providers/firstSelectableProviderSelection";
import { Lock } from "../ui/icons";
import { useArtifactCommandRequest } from "./artifactCommands";
import { ComposerInput } from "./ComposerInput";
import { ComposerMark } from "./ComposerMark";
import { useRegisterComposerMenuAction } from "./ComposerMenuActions";
import { ThreadComposer } from "./ThreadComposer";
import { WelcomeHeading } from "./WelcomeHeading";
import { useComposerSendKeys } from "./composerSendKey";
import { useDismissibleMessage } from "./useDismissibleMessage";
import { ToolsOffStartContext } from "./toolsOffStart";
import {
  NewTaskDraftsContext,
  NewTaskDraftScopeContext,
  useNewTaskPrompt,
  useNewTaskTypedScope,
  type NewTaskDrafts,
} from "./useNewTaskPrompt";

function hasContext(drafts: NewTaskDrafts, scope: string) {
  return (
    drafts.readImages(scope).length > 0 ||
    drafts.readCreateFrom(scope) !== undefined ||
    drafts.readMentionChips(scope).length > 0 ||
    drafts.readExtensionReceipts(scope).length > 0
  );
}
const emptySubscribe = () => () => {};
export function useToolsOffDraft(
  eligible: boolean,
  creating: boolean,
  preferred?: ModelPickerSelection,
) {
  const start = useContext(ToolsOffStartContext);
  const drafts = useContext(NewTaskDraftsContext);
  const scope = useContext(NewTaskDraftScopeContext);
  const state = useSyncExternalStore(drafts?.subscribe ?? emptySubscribe, () =>
    scope === undefined ? undefined : drafts?.readToolsOff(scope),
  );
  const [warning, setWarning] = useState<string>();
  if (!drafts || !scope || (!state && (!eligible || !start))) return {};
  const toggle = () => {
    if (state) {
      drafts.writeToolsOff(scope, undefined);
      return;
    }
    if (!start || !eligible) return;
    if (hasContext(drafts, scope)) {
      setWarning(
        "Remove attached files, sources, mentions and extensions before turning tools off.",
      );
      return;
    }
    setWarning(undefined);
    // No ordinary saved draft format can safely restore this access choice.
    drafts.discardRecovery(scope);
    const selection =
      resolveDraftProviderSelection(start.groups, preferred) ??
      (preferred === undefined ? firstSelectableProviderSelection(start.groups) : undefined);
    drafts.writeToolsOff(scope, selection ? { selection } : {});
  };
  return {
    control: <ToolsOffControl disabled={creating} off={state !== undefined} onToggle={toggle} />,
    warning,
    restricted: state && {
      state,
      start: eligible ? start : undefined,
      select: (selection: ModelPickerSelection) => drafts.writeToolsOff(scope, { selection }),
    },
  };
}

/**
 * Turn tools off, in the start composer's plus menu. While tools are off the
 * strip says so, and pressing that mark turns them on again.
 */
function ToolsOffControl(props: {
  readonly disabled: boolean;
  readonly off: boolean;
  readonly onToggle: () => void;
}) {
  useRegisterComposerMenuAction("composer-tools-off", {
    disabled: props.disabled,
    icon: <Lock size={16} />,
    label: props.off ? "Turn tools on" : "Turn tools off",
    onSelect: props.onToggle,
  });
  if (!props.off) return null;
  return (
    <ComposerMark
      disabled={props.disabled}
      icon={<Lock aria-hidden="true" size={16} />}
      label="Tools off, turn tools on"
      name="Tools off"
      onPress={props.onToggle}
      title="Only text is sent, without files or tools. Press to turn tools on."
    />
  );
}

export function ToolsOffDraftComposer(props: {
  readonly controls: ReturnType<typeof useToolsOffDraft>;
  readonly creating: boolean;
  readonly error?: string | undefined;
  readonly onCancel: () => void;
  readonly onOpenSettings?: (() => void) | undefined;
}) {
  const [prompt, setPrompt] = useNewTaskPrompt();
  const sendKeys = useComposerSendKeys();
  const submitting = useRef(false);
  const artifactRequest = useArtifactCommandRequest(useNewTaskTypedScope());
  const restricted = props.controls.restricted;
  if (!restricted) return null;
  const { state, start, select } = restricted;
  const groups = start?.groups ?? [];
  const selection = resolveDraftProviderSelection(groups, state.selection);
  const failure = useDismissibleMessage(props.error === "" ? undefined : props.error);
  const disabled = props.creating || !selection || !start || prompt.trim() === "";
  async function submit() {
    if (disabled || !start || !selection || submitting.current) return;
    submitting.current = true;
    failure.renew();
    try {
      await start.onCreate(artifactRequest(prompt.trim()), selection);
    } finally {
      submitting.current = false;
    }
  }
  return (
    <section className="draft-thread" aria-label="New thread">
      <div className="welcome">
        <div className="welcome__heading">
          <WelcomeHeading />
        </div>
        <div className="composer-stack">
          <ThreadComposer
            startAccount={selection?.providerInstanceId}
            startContext={
              <span className="composer-place">
                <ProjectMark name="No Project" />
                <span>No Project</span>
              </span>
            }
            notices={
              failure.message === undefined
                ? []
                : [
                    {
                      key: "tools-off",
                      tone: "danger",
                      text: failure.message,
                      onDismiss: failure.dismiss,
                    },
                  ]
            }
            input={
              <ComposerInput
                aria-label="First message"
                autoFocus
                className="composer-input"
                disabled={props.creating}
                placeholder="Ask a question…"
                value={prompt}
                onChange={(event) => setPrompt(event.target.value)}
                onKeyDown={(event) => {
                  if (event.nativeEvent.isComposing) return;
                  if (sendKeys.intentOf(event, prompt) !== undefined) {
                    event.preventDefault();
                    void submit();
                  } else if (event.key === "Escape") {
                    event.preventDefault();
                    props.onCancel();
                  }
                }}
              />
            }
            row={{
              extras: props.controls.control,
              model: (
                <ModelToolVerificationContext.Provider value={undefined}>
                  <ComposerModelPicker
                    ariaLabel="Provider and model"
                    disabled={props.creating}
                    menuSide="bottom"
                    groups={groups}
                    rememberChoice={false}
                    onSelect={select}
                    {...(props.onOpenSettings ? { onOpenSettings: props.onOpenSettings } : {})}
                    selectedModelId={state.selection?.modelId}
                    selectedProviderInstanceId={state.selection?.providerInstanceId}
                  />
                </ModelToolVerificationContext.Provider>
              ),
              actions: {
                kind: "send",
                send: { ariaLabel: "Create thread", disabled, onSend: () => void submit() },
              },
            }}
          />
        </div>
        <p className="code-home__project-setup" role="status">
          {!start
            ? "Tools off is unavailable on this computer. Turn tools on to start a thread."
            : !selection
              ? "You can write now. To send, choose a model from an API key account or from Ollama on this computer."
              : "This model receives the conversation text only. No files, browser, commands or connected tools."}
        </p>
      </div>
    </section>
  );
}
