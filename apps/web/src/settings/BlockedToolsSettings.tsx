import type { BlockedToolsClient } from "@octant/client-runtime/blocked-tools-client";
import {
  decodeBlockedToolsCommand,
  type BlockableToolProvider,
  type BlockedToolsCommand,
  type BlockedToolsSettings as BlockedToolsSnapshot,
} from "@octant/contracts/blocked-tools";
import { useCallback, useEffect, useId, useState } from "react";
import { OctantAlert } from "../ui/base/OctantAlert";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantFieldError } from "../ui/base/OctantField";
import { OctantInput } from "../ui/base/OctantInput";
import { OctantSelectField } from "../ui/base/OctantSelect";
import {
  SettingAnchor,
  SettingRow,
  SettingsAddField,
  SettingsCompactRow,
  SettingsSection,
  SettingsState,
} from "./primitives";

export interface BlockedToolsSettingsProps {
  /** Absent where the host publishes no list, such as a paired device. */
  readonly client: BlockedToolsClient | undefined;
  readonly focusedSetting?: string | undefined;
}

const PROVIDERS: ReadonlyArray<BlockableToolProvider> = [
  "claude",
  "codex",
  "opencode",
  "pi",
  "oh-my-pi",
  "octant-harness",
];

const PRODUCT: Readonly<Record<BlockableToolProvider, string>> = {
  claude: "Claude Code",
  codex: "Codex",
  opencode: "OpenCode",
  pi: "Pi",
  "oh-my-pi": "Oh My Pi",
  "octant-harness": "Octant Harness",
};

/** An example of each provider's own tool names, shown as the field's placeholder. */
const EXAMPLE: Readonly<Record<BlockableToolProvider, string>> = {
  claude: "WebFetch",
  codex: "shell",
  opencode: "webfetch",
  pi: "bash",
  "oh-my-pi": "bash",
  "octant-harness": "bash",
};

/** What the section says the list does, in the person's words. */
export const BLOCKED_TOOLS_FACT =
  "The provider you choose cannot use a tool you block, whatever access a thread has. A change applies the next time it starts in a thread.";

/**
 * Settings › Permissions › Blocked tools. Empty until the person adds a tool;
 * each block and unblock is journaled. A provider is offered only where
 * Octant can keep a named tool from its runtime, and a name that provider
 * cannot block is refused when it is added.
 */
export function BlockedToolsSettings(props: BlockedToolsSettingsProps) {
  const { client } = props;
  const ids = useId();
  const [settings, setSettings] = useState<BlockedToolsSnapshot>();
  const [loadFailed, setLoadFailed] = useState(false);
  const [provider, setProvider] = useState<BlockableToolProvider>("claude");
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  // A refused name is said under its own field; any other refusal (an
  // unblock, a stale list) is the section's notice.
  const [problem, setProblem] = useState<{ readonly text: string; readonly field: boolean }>();

  const load = useCallback(async () => {
    if (client === undefined) return;
    try {
      setSettings(await client.settings());
      setLoadFailed(false);
    } catch {
      setLoadFailed(true);
    }
  }, [client]);

  useEffect(() => {
    void load();
  }, [load]);

  async function send(
    candidate: BlockableToolProvider,
    tool: string,
    blocked: boolean,
  ): Promise<boolean> {
    if (client === undefined || settings === undefined) return false;
    const field = blocked;
    let command: BlockedToolsCommand;
    try {
      command = decodeBlockedToolsCommand({
        kind: "set-provider-tool-blocked",
        provider: candidate,
        tool,
        blocked,
        expectedVersion: settings.version,
      });
    } catch {
      setProblem({
        text: "As the provider names it. For a tool from an MCP server, type the server's name, two underscores and the tool's name.",
        field,
      });
      return false;
    }
    setBusy(true);
    setProblem(undefined);
    try {
      const result = await client.change(command);
      if (result.kind === "blocked-tools-settings") {
        setSettings(result.settings);
        return true;
      }
      setProblem({ text: result.message, field: field && result.reason !== "stale-version" });
      if (result.reason === "stale-version") await load();
      return false;
    } catch {
      setProblem({ text: "Blocked tools could not be changed.", field: false });
      return false;
    } finally {
      setBusy(false);
    }
  }

  // A host without the harness's own list cannot block its tools.
  const harnessTools = settings?.harnessTools;
  const providers = PROVIDERS.filter((id) => id !== "octant-harness" || harnessTools !== undefined);
  const blockedTools: ReadonlyArray<{
    readonly provider: BlockableToolProvider;
    readonly tool: string;
  }> = [
    ...(settings?.tools ?? []),
    ...(harnessTools ?? []).map((tool) => ({ provider: "octant-harness" as const, tool })),
  ];
  const block = () => {
    const tool = draft.trim();
    if (tool === "") return;
    void send(provider, tool, true).then((added) => {
      if (added) setDraft("");
    });
  };
  const body =
    client === undefined ? (
      <SettingsState kind="empty">
        Blocked tools are set on the computer running Octant.
      </SettingsState>
    ) : settings === undefined ? (
      <SettingsState kind={loadFailed ? "error" : "loading"}>
        {loadFailed
          ? "Blocked tools could not be read from this computer."
          : "Reading blocked tools…"}
      </SettingsState>
    ) : (
      <>
        <div className="setgroup">
          {blockedTools.length === 0 ? (
            <SettingAnchor
              focused={props.focusedSetting === "blocked-tools"}
              settingId="blocked-tools"
            >
              <SettingsState kind="empty">No tools are blocked.</SettingsState>
            </SettingAnchor>
          ) : (
            blockedTools.map((entry, index) => (
              <SettingsCompactRow
                focused={props.focusedSetting === "blocked-tools" && index === 0}
                key={`${entry.provider}:${entry.tool}`}
                label={entry.tool}
                labelWraps
                meta={`${PRODUCT[entry.provider]} · Blocked`}
                settingId="blocked-tools"
              >
                <OctantButton
                  aria-label={`Unblock ${entry.tool} for ${PRODUCT[entry.provider]}`}
                  disabled={busy}
                  onClick={() => void send(entry.provider, entry.tool, false)}
                  size="sm"
                  type="button"
                  variant="secondary"
                >
                  Unblock
                </OctantButton>
              </SettingsCompactRow>
            ))
          )}
          <SettingRow
            description="As the provider names it."
            more={`For a tool from an MCP server, type the server's name, two underscores and the tool's name, such as github__create_issue. Codex can block only shell, view_image, web_search and tools from MCP servers.${
              harnessTools === undefined
                ? ""
                : " Octant Harness can block only its own tools, which also have switches on its page."
            }`}
            htmlFor={`${ids}-tool`}
            label="Block a tool"
            scope="host"
            settingId="blocked-tools-add"
          >
            {/* The tool's name, its provider and Block are one line at the
                row's end, so the title keeps its sentence beside them. */}
            <SettingsAddField
              addDisabled={busy || draft.trim() === ""}
              addLabel="Block"
              onAdd={block}
              error={
                problem?.field === true ? (
                  <OctantFieldError id={`${ids}-error`}>{problem.text}</OctantFieldError>
                ) : undefined
              }
            >
              <OctantInput
                aria-describedby={problem?.field === true ? `${ids}-error` : undefined}
                aria-invalid={problem?.field === true}
                aria-label="Tool to block"
                disabled={busy}
                id={`${ids}-tool`}
                onChange={(event) => {
                  setDraft(event.currentTarget.value);
                  // The line goes as soon as the person changes what it was about.
                  if (problem?.field === true) setProblem(undefined);
                }}
                onKeyDown={(event) => {
                  if (event.key !== "Enter") return;
                  event.preventDefault();
                  block();
                }}
                placeholder={EXAMPLE[provider]}
                type="text"
                value={draft}
              />
              <OctantSelectField
                aria-label="Provider"
                disabled={busy}
                id={`${ids}-provider`}
                onValueChange={(value) => {
                  const next = providers.find((id) => id === value);
                  if (next !== undefined) setProvider(next);
                }}
                options={providers.map((id) => ({ id, label: PRODUCT[id] }))}
                value={provider}
              />
            </SettingsAddField>
          </SettingRow>
        </div>
        <div className="settings-feedback-slot" aria-live="polite">
          {problem === undefined || problem.field ? null : (
            <OctantAlert tone="danger">{problem.text}</OctantAlert>
          )}
        </div>
      </>
    );

  return (
    <SettingsSection description={BLOCKED_TOOLS_FACT} title="Blocked tools">
      {body}
    </SettingsSection>
  );
}
