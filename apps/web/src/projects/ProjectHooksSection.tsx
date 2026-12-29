import type { FolderBoundRoute } from "@octant/contracts/thread-route";
import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import { useEffect, useState } from "react";
import type { ProjectTerminalClient } from "@octant/client-runtime/project-terminal-client";
import type { ProjectRepositoryHook } from "@octant/contracts/project-repository-config";
import type { ProjectId } from "@octant/contracts/projects";
import {
  MAX_PROJECT_HOOKS,
  decodeProjectHookId,
  decodeProjectHooks,
  type ProjectHook,
  type ProjectHooks,
} from "@octant/contracts";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantCheckbox } from "../ui/base/OctantCheckbox";
import { OctantFieldError } from "../ui/base/OctantField";
import { OctantInput } from "../ui/base/OctantInput";
import { OctantSelectField } from "../ui/base/OctantSelect";
import { OctantTextarea } from "../ui/base/OctantTextarea";
import { Plus } from "../ui/icons";

const emptyCommand = { kind: "command", command: "", timeoutSeconds: 60 } as const;

export function ProjectHooksSection(props: {
  readonly mode: FolderBoundRoute;
  readonly saved: ProjectHooks | undefined;
  readonly disabled: boolean;
  readonly onSave: (hooks: ProjectHooks) => Promise<boolean>;
  /** Where to ask the host which hooks the repository suggests; the host answers none to a paired device. */
  readonly repository?: {
    readonly client: Pick<ProjectTerminalClient, "execute">;
    readonly projectId: ProjectId;
  };
}) {
  const [suggestedHooks, setSuggestedHooks] = useState<ReadonlyArray<ProjectRepositoryHook>>([]);
  const savedHooks = props.saved;
  // A hook adopted earlier would otherwise be offered again on every visit and
  // save as an identical duplicate under a fresh id.
  // A folder Project cannot save a before-commit hook, and one in the draft made the
  // whole save fail, so the repository's are offered to a checkout Project only.
  const offeredHooks = suggestedHooks.filter(
    (hook) =>
      (props.mode === THREAD_ROUTE.checkout || hook.event !== "before-commit") &&
      !(savedHooks ?? []).some(
        (other) =>
          other.name === hook.name &&
          other.event === hook.event &&
          other.onFailure === hook.onFailure &&
          JSON.stringify(other.action) === JSON.stringify(hook.action),
      ),
  );
  const askClient = props.repository?.client;
  const askProjectId = props.repository?.projectId;
  useEffect(() => {
    if (askClient === undefined || askProjectId === undefined) return undefined;
    const controller = new AbortController();
    askClient.execute({ kind: "suggest-actions", projectId: askProjectId }, controller.signal).then(
      (answer) => {
        if (controller.signal.aborted) return;
        setSuggestedHooks(
          answer.kind === "project-action-suggestions" && answer.repository?.status === "found"
            ? (answer.repository.hooks ?? [])
            : [],
        );
      },
      () => undefined,
    );
    return () => controller.abort();
  }, [askClient, askProjectId]);
  const savedKey = JSON.stringify(props.saved ?? []);
  const [source, setSource] = useState(savedKey);
  const [hooks, setHooks] = useState<ProjectHooks>(props.saved ?? []);
  const [saving, setSaving] = useState(false);
  const [saveFailed, setSaveFailed] = useState(false);
  if (source !== savedKey) {
    setSource(savedKey);
    setHooks(props.saved ?? []);
  }
  const disabled = saving || props.disabled;
  const changed = JSON.stringify(hooks) !== savedKey;
  const update = (id: string, patch: Partial<ProjectHook>) => {
    setHooks((list) => list.map((hook) => (hook.id === id ? { ...hook, ...patch } : hook)));
    setSaveFailed(false);
  };
  let valid: ProjectHooks | undefined;
  try {
    valid = decodeProjectHooks(hooks);
  } catch {
    // Incomplete fields can be edited before the list is saved.
  }
  const actions = [
    { id: "after-turn", label: "After a turn changes files" },
    ...(props.mode === THREAD_ROUTE.checkout
      ? [{ id: "before-commit", label: "Before an Octant commit" }]
      : []),
    { id: "manual", label: "Manual" },
  ];
  async function save(draft: ProjectHooks) {
    setSaving(true);
    try {
      setSaveFailed(!(await props.onSave(draft)));
    } catch {
      setSaveFailed(true);
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="project-provider-policy project-hooks">
      <p>
        A hook’s command runs without the network and cannot change files in this{" "}
        {props.mode === THREAD_ROUTE.checkout ? "Project’s checkout" : "Project’s folder"}. Threads
        with Plan access skip hooks.
        {props.mode === THREAD_ROUTE.checkout
          ? " Before-commit hooks run when you commit in Octant’s Git panel, not when you commit in a terminal."
          : ""}
      </p>
      {hooks.map((hook) => (
        <fieldset className="project-hooks__rule" key={hook.id} disabled={disabled}>
          <legend>{hook.name.trim() || "New hook"}</legend>
          <label>
            <span>Name</span>
            <OctantInput
              maxLength={80}
              value={hook.name}
              onChange={(event) => update(hook.id, { name: event.target.value })}
            />
          </label>
          <label>
            <span>When to run</span>
            <OctantSelectField
              aria-label="When to run"
              disabled={disabled}
              options={actions}
              value={hook.event}
              onValueChange={(event) => {
                if (event !== "after-turn" && event !== "before-commit" && event !== "manual")
                  return;
                update(hook.id, {
                  event,
                  onFailure: "report",
                  ...(event !== "after-turn" && hook.action.kind === "prompt"
                    ? { action: emptyCommand }
                    : {}),
                });
              }}
            />
          </label>
          {hook.event === "after-turn" ? (
            <label>
              <span>Action</span>
              <OctantSelectField
                aria-label="Action"
                disabled={disabled}
                options={[
                  { id: "command", label: "Run a command" },
                  { id: "prompt", label: "Send a prompt" },
                ]}
                value={hook.action.kind}
                onValueChange={(value) =>
                  update(hook.id, {
                    action: value === "prompt" ? { kind: "prompt", text: "" } : emptyCommand,
                    onFailure: "report",
                  })
                }
              />
            </label>
          ) : null}
          {hook.action.kind === "command" ? (
            <>
              <label>
                <span>Command</span>
                <OctantInput
                  maxLength={500}
                  value={hook.action.command}
                  onChange={({ target }) => {
                    if (hook.action.kind === "command")
                      update(hook.id, { action: { ...hook.action, command: target.value } });
                  }}
                />
              </label>
              <label>
                <span>Timeout in seconds</span>
                <OctantInput
                  type="number"
                  min={5}
                  max={600}
                  value={hook.action.timeoutSeconds}
                  onChange={({ target }) => {
                    if (hook.action.kind === "command")
                      update(hook.id, {
                        action: { ...hook.action, timeoutSeconds: Number(target.value) },
                      });
                  }}
                />
              </label>
              {hook.event === "manual" ? null : (
                <label>
                  <span>On failure</span>
                  <OctantSelectField
                    aria-label="On failure"
                    disabled={disabled}
                    options={[
                      { id: "report", label: "Report in the thread" },
                      hook.event === "before-commit"
                        ? { id: "block-commit", label: "Block the commit" }
                        : { id: "ask-agent-to-fix", label: "Ask the agent to fix" },
                    ]}
                    value={hook.onFailure}
                    onValueChange={(onFailure) => {
                      if (
                        onFailure === "report" ||
                        onFailure === "block-commit" ||
                        onFailure === "ask-agent-to-fix"
                      )
                        update(hook.id, { onFailure });
                    }}
                  />
                </label>
              )}
            </>
          ) : (
            <label>
              <span>Prompt</span>
              <OctantTextarea
                maxLength={2000}
                value={hook.action.text}
                onChange={(event) =>
                  update(hook.id, { action: { kind: "prompt", text: event.target.value } })
                }
              />
            </label>
          )}
          <label className="project-actions__preparation">
            <OctantCheckbox
              checked={hook.enabled}
              onChange={(event) => update(hook.id, { enabled: event.target.checked })}
            />
            <span>Enabled</span>
          </label>
          <OctantButton
            type="button"
            variant="ghost"
            aria-label={`Remove ${hook.name || "hook"}`}
            onClick={() => setHooks((list) => list.filter((other) => other.id !== hook.id))}
          >
            Remove
          </OctantButton>
        </fieldset>
      ))}
      {offeredHooks.length === 0 ? null : (
        <div
          className="project-actions__suggestions project-actions__repository"
          role="group"
          aria-label="From the repository"
        >
          <p className="project-provider-policy__hint">
            From the repository. A hook runs a command or sends a prompt on its own, so each is
            added turned off. Read it, turn it on and save.
          </p>
          {offeredHooks.map((hook, position) => (
            <div className="project-actions__suggestion" key={`${position}:${hook.name}`}>
              <OctantButton
                aria-label={`Use ${hook.name}`}
                disabled={disabled || hooks.length >= MAX_PROJECT_HOOKS}
                onClick={() => {
                  setHooks((list) => [
                    ...list,
                    { ...hook, id: decodeProjectHookId(crypto.randomUUID()), enabled: false },
                  ]);
                  setSuggestedHooks((list) => list.filter((other) => other !== hook));
                }}
                size="sm"
                type="button"
                variant="ghost"
              >
                <Plus aria-hidden="true" size={16} />
                {hook.name}
              </OctantButton>
              <span className="project-actions__source">
                {hook.event === "after-turn"
                  ? "After a turn changes files"
                  : hook.event === "before-commit"
                    ? "Before an Octant commit"
                    : "Manual"}
                {hook.onFailure === "block-commit"
                  ? " · Block the commit on failure"
                  : hook.onFailure === "ask-agent-to-fix"
                    ? " · Ask the agent to fix on failure"
                    : ""}
              </span>
              <pre>
                {hook.action.kind === "command"
                  ? `${hook.action.command} (${hook.action.timeoutSeconds} s)`
                  : hook.action.text}
              </pre>
            </div>
          ))}
        </div>
      )}
      {changed && valid === undefined ? (
        <OctantFieldError>
          Enter a name and a command or prompt for each hook. Command timeouts must be 5–600
          seconds.
        </OctantFieldError>
      ) : null}
      {saveFailed ? (
        <OctantFieldError>The Project hooks could not be saved.</OctantFieldError>
      ) : null}
      <div className="project-hooks__actions">
        <OctantButton
          type="button"
          variant="ghost"
          disabled={disabled || hooks.length >= MAX_PROJECT_HOOKS}
          onClick={() =>
            setHooks((list) => [
              ...list,
              {
                id: decodeProjectHookId(crypto.randomUUID()),
                name: "",
                event: "after-turn",
                enabled: true,
                action: emptyCommand,
                onFailure: "report",
              },
            ])
          }
        >
          Add hook
        </OctantButton>
        <OctantButton
          type="button"
          disabled={disabled || !changed || valid === undefined}
          onClick={() => {
            if (valid !== undefined) void save(valid);
          }}
        >
          Save hooks
        </OctantButton>
      </div>
    </div>
  );
}
