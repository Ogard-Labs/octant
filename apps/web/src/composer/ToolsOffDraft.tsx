import {
  resolveDraftProviderSelection,
  type ModelPickerSelection,
  type PickerGroup,
} from "@octant/domain";
import { resolveModelContextWindow } from "@octant/domain/model-context-window";
import { createContext, useContext, useRef, useState, useSyncExternalStore } from "react";
import { ComposerModelPicker } from "../providers/ComposerModelPicker";
import { ModelToolVerificationContext } from "../providers/ModelToolVerificationContext";
import { firstSelectableProviderSelection } from "../providers/firstSelectableProviderSelection";
import { OctantButton } from "../ui/base/OctantButton";
import { Lock } from "../ui/icons";
import { ComposerInput } from "./ComposerInput";
import { ComposerStartTray } from "./ComposerStartTray";
import { ThreadComposer } from "./ThreadComposer";
import { WelcomeHeading } from "./WelcomeHeading";
import { useComposerSendKeys } from "./composerSendKey";
import {
  NewTaskDraftsContext,
  NewTaskDraftScopeContext,
  useNewTaskPrompt,
  type NewTaskDrafts,
} from "./useNewTaskPrompt";

interface ToolsOffStart {
  readonly groups: ReadonlyArray<PickerGroup>;
  readonly onCreate: (prompt: string, selection: ModelPickerSelection) => Promise<boolean>;
}
export const ToolsOffStartContext = createContext<ToolsOffStart | undefined>(undefined);

// Picker hints only. The host checks the live catalog, credentials, endpoint
// and local window before creating the conversation and again on every send.
export function toolsOffGroups(groups: ReadonlyArray<PickerGroup>): ReadonlyArray<PickerGroup> {
  return groups.map((group) => {
    const { instance } = group;
    return {
      ...group,
      sections: group.sections.map((section) => ({
        ...section,
        models: section.models.map((picker) => {
          if (picker.unavailableReason !== undefined) return picker;
          const { model } = picker;
          const unavailable = (unavailableReason: string) => ({ ...picker, unavailableReason });
          if (
            instance.driverKind !== "ollama" &&
            instance.driverKind !== "openai-compatible" &&
            instance.driverKind !== "anthropic-compatible"
          ) {
            return unavailable("Tools off needs a direct API account or local Ollama.");
          }
          if (model.verification !== "verified" || !model.inputModalities.includes("text")) {
            return unavailable("Refresh the account to verify this text model.");
          }
          if (instance.driverKind === "ollama") {
            if (
              instance.configuration.baseUrl !== "http://127.0.0.1:11434" ||
              model.source !== "discovered" ||
              model.contextLimit === undefined ||
              (model.servedModelId !== undefined && model.servedModelId !== model.id) ||
              !/^[a-z0-9._-]+:[a-z0-9._-]+$/i.test(model.id) ||
              /cloud/i.test(model.id)
            ) {
              return unavailable("Choose a verified local Ollama model on the default endpoint.");
            }
          } else if (
            instance.configuration.authentication === "directory-oauth" ||
            instance.configuration.oauthDescriptorId !== undefined
          ) {
            return unavailable("Choose a direct API account for Tools off.");
          } else if (resolveModelContextWindow(model) === undefined) {
            return unavailable("Set a context window for this model first.");
          }
          return picker;
        }),
      })),
    };
  });
}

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
  const toggle = (
    <OctantButton
      type="button"
      variant="bare"
      className="composer-tray__item window-no-drag"
      aria-label="Tools off"
      aria-pressed={state !== undefined}
      disabled={creating}
      title={state ? "Return to the tool-enabled draft" : "Send only text, without files or tools"}
      onClick={() => {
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
      }}
    >
      <Lock aria-hidden="true" size={16} /> {state ? "Tools off" : "Turn tools off"}
    </OctantButton>
  );
  return {
    toggle,
    warning,
    restricted: state && {
      state,
      start: eligible ? start : undefined,
      select: (selection: ModelPickerSelection) => drafts.writeToolsOff(scope, { selection }),
    },
  };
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
  const restricted = props.controls.restricted;
  if (!restricted) return null;
  const { state, start, select } = restricted;
  const groups = start?.groups ?? [];
  const selection = resolveDraftProviderSelection(groups, state.selection);
  const disabled = props.creating || !selection || !start || prompt.trim() === "";
  async function submit() {
    if (disabled || !start || !selection || submitting.current) return;
    submitting.current = true;
    try {
      await start.onCreate(prompt.trim(), selection);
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
            startContext={
              <ComposerStartTray
                project={<span className="composer-tray__item">No project</span>}
                trailing={props.controls.toggle}
              />
            }
            notices={props.error ? [{ key: "tools-off", tone: "danger", text: props.error }] : []}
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
              trailing: (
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
            ? "Tools off is unavailable on this computer."
            : !selection
              ? "Choose a verified text model from a direct API account or local Ollama."
              : "This model receives the conversation text only. No files, browser, commands or connected tools."}
        </p>
      </div>
    </section>
  );
}
