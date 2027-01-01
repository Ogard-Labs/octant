import type { BlockedToolsClient } from "@octant/client-runtime/blocked-tools-client";
import type { NativeHarnessToolName } from "@octant/contracts";
import {
  decodeBlockedToolsCommand,
  type BlockedToolsSettings,
} from "@octant/contracts/blocked-tools";
import { withheldHarnessTools } from "@octant/domain";
import { useCallback, useEffect, useState } from "react";
import { OctantAlert } from "../../ui/base/OctantAlert";
import { OctantSwitch } from "../../ui/base/OctantSwitch";
import { SettingAnchor, SettingsCompactRow, SettingsSection, SettingsState } from "../primitives";

/** What a person switches on or off as one thing, by the harness's own tool names. */
interface HarnessToolChoice {
  readonly label: string;
  /** What it is for and what goes with it, opened by the name. */
  readonly detail: string;
  readonly tools: readonly [NativeHarnessToolName, ...ReadonlyArray<NativeHarnessToolName>];
  /** Said while the part of it that runs commands went with Run commands. */
  readonly withoutCommands?: string;
}

const CHOICES: ReadonlyArray<HarnessToolChoice> = [
  {
    label: "Run commands",
    detail:
      "Runs shell commands in the thread's folder, as far as the thread's access lets it. Diagnostics and a goal's checks run commands too, so they stop with this one.",
    tools: ["bash"],
  },
  {
    label: "Change files",
    detail: "Edits files and writes new ones, as far as the thread's access lets it.",
    tools: ["edit", "write"],
  },
  {
    label: "Read web pages",
    detail: "Opens a public address and reads the page's text.",
    tools: ["web-fetch"],
  },
  {
    label: "Search the web",
    detail:
      "Searches with the service you chose under Integrations. Off also stops a model from using a web search of its own.",
    tools: ["web-search"],
  },
  {
    label: "Ask you questions",
    detail: "Stops to ask you something and waits for your answer.",
    tools: ["ask-user"],
  },
  {
    label: "Second opinion",
    detail: "Asks the Advisor's model a question while it works, which is one more request.",
    tools: ["second-opinion"],
  },
  {
    label: "Look up earlier messages",
    detail: "Reads back messages of the thread that no longer fit in the context window.",
    tools: ["journal-lookup"],
  },
  {
    label: "Skills",
    detail: "Lists the skills that are on for the thread and loads the one the work calls for.",
    tools: ["skill"],
  },
  {
    label: "Diagnostics",
    detail: "Runs the Project's own typecheck and lint, and reads the problems they find.",
    tools: ["diagnostics"],
    withoutCommands: "Off with Run commands",
  },
  {
    label: "Goal",
    detail: "Reads the thread's goal, writes down what finishes it, and checks each point.",
    tools: ["goal", "goal-check"],
    withoutCommands: "Checks are off with Run commands",
  },
  {
    label: "To-do list",
    detail: "Keeps the list of steps you see in the thread.",
    tools: ["todo-write"],
  },
];

const SWITCHED: ReadonlySet<string> = new Set(CHOICES.flatMap((choice) => choice.tools));

const HARNESS = "octant-harness";

/**
 * Octant Harness › Tools: what the harness may use, one switch per thing it
 * does. Each switch writes the same list as Settings › Permissions › Blocked
 * tools, where the tools stand by the harness's own names.
 */
export function HarnessTools(props: {
  /** Undefined where the tools can't be changed from this window. */
  readonly client: BlockedToolsClient | undefined;
  readonly focused: boolean;
}) {
  const { client } = props;
  const [settings, setSettings] = useState<BlockedToolsSettings>();
  const [loadFailed, setLoadFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string>();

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

  async function change(tools: ReadonlyArray<NativeHarnessToolName>, blocked: boolean) {
    if (client === undefined || settings === undefined) return;
    setBusy(true);
    setProblem(undefined);
    let { version } = settings;
    try {
      // The host takes one tool at a time, and each change moves its version on.
      for (const tool of tools) {
        const result = await client.change(
          decodeBlockedToolsCommand({
            kind: "set-provider-tool-blocked",
            provider: HARNESS,
            tool,
            blocked,
            expectedVersion: version,
          }),
        );
        if (result.kind === "blocked-tools-settings") {
          version = result.settings.version;
          setSettings(result.settings);
          continue;
        }
        setProblem(result.message);
        if (result.reason === "stale-version") await load();
        return;
      }
    } catch {
      setProblem("The tools could not be changed.");
    } finally {
      setBusy(false);
    }
  }

  const blockedNames = new Set(
    settings?.tools.filter((entry) => entry.provider === HARNESS).map((entry) => entry.tool),
  );
  const withheld = withheldHarnessTools([...blockedNames]);
  // The list takes any of the harness's tools, also the ones with no switch here.
  const elsewhere = [...blockedNames].filter((name) => !SWITCHED.has(name));
  return (
    <SettingsSection
      description="What Octant Harness may use. A change applies the next time it starts in a thread."
      title="Tools"
    >
      {client === undefined ? (
        <SettingsState kind="empty">Change these on the computer itself.</SettingsState>
      ) : settings === undefined ? (
        <SettingsState kind={loadFailed ? "error" : "loading"}>
          {loadFailed ? "The tools could not be read from this computer." : "Reading the tools…"}
        </SettingsState>
      ) : (
        <>
          <SettingAnchor className="setgroup" focused={props.focused} settingId="harness-tools">
            {CHOICES.map((choice) => {
              const blocked = choice.tools.filter((tool) => blockedNames.has(tool));
              const gone = choice.tools.filter((tool) => withheld.has(tool));
              const withCommands = blocked.length === 0 && gone.length > 0;
              const allGone = gone.length === choice.tools.length;
              const meta = withCommands
                ? choice.withoutCommands
                : blocked.length > 0 && blocked.length < choice.tools.length
                  ? `Partly off: ${blocked.join(", ")} is blocked`
                  : undefined;
              return (
                <SettingsCompactRow
                  detail={<p>{choice.detail}</p>}
                  key={choice.label}
                  label={choice.label}
                  {...(meta === undefined ? {} : { meta })}
                >
                  <OctantSwitch
                    checked={blocked.length === 0 && !allGone}
                    // What runs commands has no switch of its own to turn on
                    // while commands are off.
                    disabled={busy || (withCommands && allGone)}
                    label={choice.label}
                    onCheckedChange={(on) =>
                      void change(
                        on ? blocked : choice.tools.filter((tool) => !blockedNames.has(tool)),
                        !on,
                      )
                    }
                  />
                </SettingsCompactRow>
              );
            })}
          </SettingAnchor>
          <p className="settings-section-line">
            It needs to read and search files, so those have no switch here.
            {elsewhere.length === 0
              ? null
              : ` You blocked ${elsewhere.join(", ")} under Permissions › Blocked tools.`}
          </p>
          <div aria-live="polite" className="settings-feedback-slot">
            {problem === undefined ? null : <OctantAlert tone="danger">{problem}</OctantAlert>}
          </div>
        </>
      )}
    </SettingsSection>
  );
}
