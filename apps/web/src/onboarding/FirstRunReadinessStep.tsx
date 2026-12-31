import type { ReactNode } from "react";
import { ProviderGlyph } from "../providers/ProviderGlyph";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantSwitch } from "../ui/base/OctantSwitch";
import { Folder, Monitor, Plug, RefreshCw, SquarePen } from "../ui/icons";
import { FirstRunMessage, type FirstRunMessageProps } from "./FirstRunMessage";
import { FirstRunRow } from "./FirstRunRow";
import type { FirstRunHandoff, FirstRunHandoffSetupTarget } from "./firstRunHandoffModel";

export interface FirstRunReadinessStepProps {
  readonly handoff: FirstRunHandoff;
  readonly message: Omit<FirstRunMessageProps, "handoff">;
  /** The access new threads start with, the last row of what a thread needs. */
  readonly access: ReactNode;
  readonly onChange: (target: "project" | "model") => void;
  readonly onSetup: (target: FirstRunHandoffSetupTarget) => void;
  /** Signing in to Octant Connect, where this window may; absent hides its row. */
  readonly onConnect?: (() => void) | undefined;
  /**
   * The one first-run question about updates. Absent in a window that updates
   * nothing, such as a browser reaching a host it does not install.
   */
  readonly updateChecks?:
    | { readonly allowed: boolean; readonly onChange: (allowed: boolean) => void }
    | undefined;
}

const FACT_TARGET: Record<FirstRunHandoff["facts"][number]["id"], FirstRunHandoffSetupTarget> = {
  provider: "providers",
  project: "project",
  model: "providers",
};

const FACT_NOUN: Record<FirstRunHandoff["facts"][number]["id"], string> = {
  provider: "a provider",
  project: "a Project",
  model: "a model",
};

const FACT_ICON = { provider: Plug, project: Folder, model: SquarePen } as const;

/**
 * Names the missing facts, so a host with nothing set up never reads as "Ready
 * to start" above rows that still ask for something.
 */
function readinessHeading(facts: FirstRunHandoff["facts"]): string {
  const missing = facts.filter((fact) => !fact.ready).map((fact) => FACT_NOUN[fact.id]);
  const [first, second, third] = missing;
  if (first === undefined) return "Ready to start";
  if (second === undefined) return `Needs ${first}`;
  if (third === undefined) return `Needs ${first} and ${second}`;
  return `Needs ${first}, ${second}, and ${third}`;
}

/**
 * The end of first run: what the first thread starts with, and its message.
 *
 * Provider, Project, and a mode-valid model are reported separately so a clean
 * host cannot look ready, and so a missing prerequisite opens exactly the
 * surface that still has to be answered. The primary action lives in the
 * dialog footer.
 */
export function FirstRunReadinessStep(props: FirstRunReadinessStepProps) {
  const { handoff } = props;
  return (
    <div className="first-run__step">
      <div className="first-run__intro">
        <p>
          {handoff.ready
            ? "Start with a draft. Nothing is sent until you press Send."
            : `${readinessHeading(handoff.facts)}. You can also set this up later.`}
        </p>
      </div>

      <ul aria-label={readinessHeading(handoff.facts)} className="first-run__rows" role="list">
        {handoff.facts.map((fact) => {
          // A ready model already names its provider.
          if (fact.id === "provider" && handoff.model) return null;
          const Icon = FACT_ICON[fact.id];
          const model = fact.id === "model" ? handoff.model : undefined;
          return (
            <FirstRunRow
              data-state={fact.ready ? "ready" : "missing"}
              icon={
                model === undefined ? (
                  <Icon size={16} />
                ) : (
                  <ProviderGlyph
                    displayName={model.provider.name}
                    driverKind={model.provider.driverKind}
                    size={18}
                  />
                )
              }
              key={fact.id}
              name={model?.name ?? (fact.ready && fact.id === "project" ? fact.detail : fact.label)}
              note={
                model === undefined
                  ? fact.ready && fact.id === "project"
                    ? handoff.project === undefined
                      ? "Octant creates a private folder when you send"
                      : "The folder your agent works in"
                    : fact.detail
                  : model.provider.name
              }
              quiet={!fact.ready}
              control={
                fact.ready && fact.id === "provider" ? undefined : fact.ready ? (
                  <OctantButton
                    aria-label={`Change ${fact.label}`}
                    onClick={() => props.onChange(fact.id === "project" ? "project" : "model")}
                    type="button"
                    variant="secondary"
                  >
                    Change
                  </OctantButton>
                ) : (
                  <OctantButton
                    aria-label={`Set up ${fact.label}`}
                    onClick={() => props.onSetup(FACT_TARGET[fact.id])}
                    type="button"
                    variant="secondary"
                  >
                    Set up
                  </OctantButton>
                )
              }
            />
          );
        })}
        {props.access}
        {props.updateChecks === undefined ? null : (
          <FirstRunRow
            icon={<RefreshCw size={16} />}
            name="May Octant check for updates?"
            note="Checks send only the version, platform and architecture. You choose when to install and relaunch. Change automatic checks in Settings."
            control={
              <OctantSwitch
                checked={props.updateChecks.allowed}
                label="Check for updates automatically"
                onCheckedChange={props.updateChecks.onChange}
              />
            }
          />
        )}
        {props.onConnect === undefined ? null : (
          <FirstRunRow
            icon={<Monitor size={16} />}
            name="Your other devices"
            note="Octant Connect lets your computers and phone reach each other"
            control={
              <OctantButton
                aria-label="Set up Octant Connect"
                onClick={props.onConnect}
                type="button"
                variant="secondary"
              >
                Set up
              </OctantButton>
            }
          />
        )}
      </ul>

      {handoff.ready ? <FirstRunMessage {...props.message} handoff={handoff} /> : null}
    </div>
  );
}
