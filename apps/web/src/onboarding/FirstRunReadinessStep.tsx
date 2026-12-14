import type { ReactNode } from "react";
import { OctantCollapsible } from "../ui/base/OctantCollapsible";
import { Check, CircleDashed } from "../ui/icons";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantSwitch } from "../ui/base/OctantSwitch";
import type { FirstRunHandoff, FirstRunHandoffSetupTarget } from "./firstRunHandoffModel";

export interface FirstRunReadinessStepProps {
  readonly handoff: FirstRunHandoff;
  readonly children: ReactNode;
  readonly resumeComputerUse: boolean;
  /** The optional step that brings in past provider sessions; absent hides it. */
  readonly sessionImport?: ReactNode;
  readonly onSetup: (target: FirstRunHandoffSetupTarget) => void;
  /**
   * The one first-run question about updates. Absent in a window that updates
   * nothing, such as a browser reaching a host it does not install.
   */
  readonly updateChecks?:
    | { readonly allowed: boolean; readonly onChange: (allowed: boolean) => void }
    | undefined;
}

/** Memory is optional; the capability card reports its current host setting. */
export const FIRST_RUN_MEMORY_NOTICE =
  "Octant can remember preferences and earlier work across threads and Projects. Review what it keeps and turn it on or off in Settings › Memory.";

const MODE_COPY: Record<FirstRunHandoff["mode"], string> = {
  work: "Work",
  code: "Code",
};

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

/**
 * Names the missing facts in the heading, so a host with nothing set up never
 * reads as "Ready to start" above three "Needed" rows.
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
 * The end of first run: three facts, one next action.
 *
 * Provider, Project, and a mode-valid model are reported separately so a clean
 * host cannot look ready, and so a missing prerequisite opens exactly the
 * surface that still has to be answered. The primary action lives in the
 * dialog footer; this step only states the facts and which mode they are for.
 */
export function FirstRunReadinessStep(props: FirstRunReadinessStepProps) {
  const heading = readinessHeading(props.handoff.facts);
  return (
    <div className="first-run__step">
      <p className="first-run__intro">
        {props.handoff.ready
          ? `Start with a ${MODE_COPY[props.handoff.mode]} draft. Nothing is sent until you press Send.`
          : "Skip setup to write a draft. You can finish setup before sending."}
      </p>

      <section aria-label={heading} className="settings-card-section settings-card-section--open">
        <h2>{heading}</h2>
        <ul className="setgroup first-run__providers" role="list">
          {props.handoff.facts.map((fact) => {
            const Icon = fact.ready ? Check : CircleDashed;
            return (
              <li
                className="setrow first-run__provider first-run__provider--with-glyph"
                data-state={fact.ready ? "ready" : "missing"}
                key={fact.id}
              >
                <span
                  aria-hidden="true"
                  className="first-run__provider-glyph first-run__provider-glyph--status"
                >
                  <Icon size={16} />
                </span>
                <span className="setrow-label">
                  {fact.ready ? (
                    fact.label
                  ) : (
                    <OctantButton
                      className="first-run__fact-action"
                      onClick={() => props.onSetup(FACT_TARGET[fact.id])}
                      type="button"
                      variant="link"
                    >
                      {fact.label}
                    </OctantButton>
                  )}
                </span>
                <p className="setrow-hint">{fact.detail}</p>
                <div className="setrow-control">
                  <span className="first-run__provider-state">
                    {fact.ready ? "Ready" : "Needed"}
                  </span>
                </div>
              </li>
            );
          })}
        </ul>
      </section>

      {props.updateChecks === undefined ? null : (
        <section aria-label="Updates" className="settings-card-section settings-card-section--open">
          <h2>Updates</h2>
          <ul className="setgroup first-run__providers" role="list">
            <li className="setrow first-run__provider">
              <span className="setrow-label">May Octant check for updates?</span>
              <p className="setrow-hint">
                Checks send only the version, platform and architecture. You choose when to install
                and relaunch. Change automatic checks in Settings.
              </p>
              <div className="setrow-control">
                <OctantSwitch
                  checked={props.updateChecks.allowed}
                  label="Check for updates automatically"
                  onCheckedChange={props.updateChecks.onChange}
                />
              </div>
            </li>
          </ul>
        </section>
      )}

      {props.sessionImport}

      <OctantCollapsible
        className="first-run__optional"
        open={props.resumeComputerUse}
        summary={props.children === null ? "Memory" : "Memory and optional capabilities"}
      >
        <p className="first-run__caveat" role="note">
          {FIRST_RUN_MEMORY_NOTICE}
        </p>
        {props.children}
      </OctantCollapsible>
    </div>
  );
}
