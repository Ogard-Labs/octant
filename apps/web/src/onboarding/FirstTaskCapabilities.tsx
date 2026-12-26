import { ComputerUseSetup, type ComputerUseSetupProps } from "../settings/ComputerUseSetup";
import { SettingsPageScope } from "../settings/primitives";
import { useComputerUseSetup, type ComputerBridge } from "../settings/useComputerUseSetup";
import type { AgentRunSettingsClient } from "@octant/client-runtime/agent-run-settings-client";
import type { PersonMemoryClient } from "@octant/client-runtime/person-memory-client";
import type { ComputerUseSettings, ComputerUseStatus } from "@octant/contracts/computer-use-plugin";
import type { AgentRunCreationPosture, SettingsDeepLink } from "@octant/contracts";
import { ChevronDown, Globe, Users, NotebookPen } from "../ui/icons";
import { FirstRunOption } from "./FirstRunOption";
import { useEffect, useState } from "react";
import { OctantButton } from "../ui/base/OctantButton";

export interface FirstTaskCapabilitiesProps {
  readonly browser: "supported" | "unsupported" | "unknown";
  readonly computerUse: ComputerUseSettings | undefined;
  readonly helpers: Pick<AgentRunSettingsClient, "current">;
  readonly memory: Pick<PersonMemoryClient, "read">;
  readonly bridge?: ComputerBridge;
  readonly onSettingsChange?: ComputerUseSetupProps["onSettingsChange"];
  readonly onOpenSettings?: (target: SettingsDeepLink) => void;
  readonly onDismiss: () => void;
}

function computerUseState(
  enabled: boolean | undefined,
  status: ComputerUseStatus | undefined,
  error: string | undefined,
) {
  if (status?.supported === false) return "Unavailable on this computer";
  if (enabled === false) return "Off";
  if (enabled === undefined) return "Not reported";
  if (status === undefined)
    return error ? "On · Desktop status unavailable" : "On · Checking desktop…";
  if (!status.enabled) return "On · Waiting for desktop";
  if (status.permissionsUnavailable) return "On · Couldn’t check permissions";
  if (!status.permissions.accessibility || !status.permissions.screenRecording)
    return "On · Permissions needed";
  if (status.driver === "unavailable" || status.driver === "failed")
    return "On · Driver unavailable";
  if (status.verification === "failed") return "On · Test needs attention";
  if (status.verification === "running") return "On · Testing…";
  if (status.verification === "passed" && status.driver === "ready") return "Verified working";
  return "On · Permissions granted · Not tested";
}

export function FirstRunComputerUse(
  props: Pick<
    FirstTaskCapabilitiesProps,
    "bridge" | "computerUse" | "onSettingsChange" | "onOpenSettings"
  >,
) {
  const { computerUse, bridge, onSettingsChange, onOpenSettings } = props;
  const setup = useComputerUseSetup(bridge, computerUse?.enabled ?? false);
  const [expanded, setExpanded] = useState(computerUse?.setupPending === true);
  // Keep Recheck after a failed status refresh, and Skip for now on a resumed
  // setup even if the native bridge isn't available after relaunch.
  const supported = setup.status?.supported === true;
  const canGuide =
    computerUse !== undefined &&
    onSettingsChange !== undefined &&
    (computerUse.setupPending === true ||
      (bridge?.requestComputerUsePermissions !== undefined &&
        (supported || (expanded && setup.status === undefined))));
  const status = (
    <span aria-label="Computer use status" role="status">
      {bridge?.getComputerUseStatus === undefined
        ? "Requires the desktop app on an Apple Silicon Mac"
        : computerUseState(computerUse?.enabled, setup.status, setup.error)}
    </span>
  );
  // Where there is a setup to walk through, Computer use is a fold of the
  // optional group like the others, its state at the row's end. Otherwise it
  // is the same row with nothing to open, so it draws no chevron.
  if (canGuide) {
    return (
      <FirstRunOption
        className="first-run__computer"
        label="Computer use"
        onOpenChange={setExpanded}
        open={expanded}
        state={status}
      >
        <div className="first-run__computer-guide">
          <SettingsPageScope.Provider value="host">
            <div className="setgroup">
              <ComputerUseSetup
                setup={setup}
                settings={computerUse}
                onSettingsChange={onSettingsChange}
                bridge={bridge}
              />
            </div>
          </SettingsPageScope.Provider>
        </div>
      </FirstRunOption>
    );
  }
  return (
    <section aria-label="Computer use" className="setfold first-run__optional first-run__computer">
      <div className="setfold__head first-run__computer-head">
        <span className="setfold__title">Computer use</span>
        <span className="setfold__state">{status}</span>
        {onOpenSettings === undefined || !supported ? null : (
          <OctantButton
            type="button"
            variant="link"
            aria-label="Review computer use settings"
            onClick={() =>
              onOpenSettings({ section: "computer-use", setting: "computer-use-enabled" })
            }
          >
            Settings
          </OctantButton>
        )}
      </div>
    </section>
  );
}

export function FirstTaskCapabilities(props: FirstTaskCapabilitiesProps) {
  const [expanded, setExpanded] = useState<string>();
  const [read, setRead] = useState<{
    readonly memory: FirstTaskCapabilitiesProps["memory"];
    readonly helpers: FirstTaskCapabilitiesProps["helpers"];
    readonly bridge: FirstTaskCapabilitiesProps["bridge"];
    readonly memoryEnabled: boolean | undefined;
    readonly helperPosture: AgentRunCreationPosture | undefined;
  }>();
  useEffect(() => {
    let active = true;
    const abort = new AbortController();
    void Promise.allSettled([props.memory.read(abort.signal), props.helpers.current()]).then(
      ([memory, helpers]) => {
        if (!active) return;
        setRead({
          memory: props.memory,
          helpers: props.helpers,
          bridge: props.bridge,
          memoryEnabled: memory.status === "fulfilled" ? memory.value.settings.enabled : undefined,
          helperPosture: helpers.status === "fulfilled" ? helpers.value.creationPosture : undefined,
        });
      },
    );
    return () => {
      active = false;
      abort.abort();
    };
  }, [props.memory, props.helpers, props.bridge]);
  const current =
    read?.memory === props.memory && read.helpers === props.helpers && read.bridge === props.bridge
      ? read
      : undefined;
  const capabilities = [
    {
      title: "Browser",
      Icon: Globe,
      state:
        props.browser === "supported"
          ? "Provider supports Browser tools"
          : props.browser === "unsupported"
            ? "Provider has no supported Browser transport"
            : "Not reported",
      description:
        "Read and interact with pages in the thread's isolated Browser. Site approvals still apply.",
      preview: "Read a page → Summarize the findings",
      settings: { section: "providers" },
      action: "Review Browser provider",
    },
    {
      title: "Agents",
      Icon: Users,
      state:
        current?.helperPosture === "automatic"
          ? "Automatic · Within this computer's limits"
          : current?.helperPosture === "off"
            ? "Off"
            : current?.helperPosture === "ask"
              ? "Ask first"
              : "Not reported",
      description:
        "The thread's agent can delegate bounded work when its provider and current policy allow it.",
      preview: "Main thread → Research agent → Findings",
      settings: { section: "orchestration", setting: "subagent-creation-posture" },
      action: "Review agent settings",
    },
    {
      title: "Person memory",
      Icon: NotebookPen,
      state:
        current?.memoryEnabled === true
          ? "On · Stored on this computer"
          : current?.memoryEnabled === false
            ? "Off"
            : "Not reported",
      description:
        "Carry preferences and earlier work into future threads. Review what is kept and which Projects are excluded.",
      preview: "A saved preference → A future thread",
      settings: { section: "memory", setting: "person-memory" },
      action: "Review memory settings",
    },
  ] as const;
  return (
    // The fold's own text, not a card: it opens inside a Settings group.
    <section aria-label="Explore capabilities" className="first-run__capabilities">
      <header className="grid gap-1">
        <h3 className="first-run__capability-title">Explore capabilities</h3>
        <p className="text-sm text-muted-foreground">
          Optional. These are current settings, not new permissions. You can start a thread without
          changing them.
        </p>
      </header>
      <div className="grid min-w-0 gap-3">
        {capabilities.map(({ title, Icon, state, description, preview, settings, action }) => (
          <section key={title} className="flex min-w-0 flex-col gap-2">
            <h4 className="first-run__capability-title">
              <OctantButton
                type="button"
                variant="ghost"
                size="sm"
                aria-expanded={expanded === title}
                onClick={() => setExpanded((current) => (current === title ? undefined : title))}
              >
                <Icon aria-hidden="true" size={16} />
                {title}
                <ChevronDown aria-hidden="true" size={12} />
              </OctantButton>
            </h4>
            <p aria-label={`${title} status`} className="text-xs text-muted-foreground">
              {state}
            </p>
            {expanded !== title ? null : (
              <>
                <p className="text-sm">{description}</p>
                <figure className="rounded-md border border-border p-2">
                  <div role="img" aria-label={`Static ${title} preview`} className="text-xs">
                    {preview}
                  </div>
                  <figcaption className="mt-2 text-xs text-muted-foreground">
                    Example only
                  </figcaption>
                </figure>
                {props.onOpenSettings === undefined ? null : (
                  <OctantButton
                    type="button"
                    size="sm"
                    variant="link"
                    onClick={() => props.onOpenSettings?.(settings)}
                  >
                    {action}
                  </OctantButton>
                )}
              </>
            )}
          </section>
        ))}
        <p className="text-xs text-muted-foreground">
          Nothing runs in these previews. Installation, package trust and thread access remain
          separate.
        </p>
        <OctantButton type="button" size="sm" variant="ghost" onClick={props.onDismiss}>
          Dismiss capability card
        </OctantButton>
      </div>
    </section>
  );
}
