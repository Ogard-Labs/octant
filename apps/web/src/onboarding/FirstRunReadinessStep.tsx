import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import { useState, type ReactNode } from "react";
import { FirstRunOption } from "./FirstRunOption";
import { Check } from "../ui/icons";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantSwitch } from "../ui/base/OctantSwitch";
import type { FirstRunHandoff, FirstRunHandoffSetupTarget } from "./firstRunHandoffModel";

export interface FirstRunReadinessStepProps {
  readonly handoff: FirstRunHandoff;
  readonly prompt: string | undefined;
  readonly onChoosePrompt: (prompt: string | undefined) => void;
  readonly options: ReactNode;
  /** The access new threads start with, the last row of what a thread needs. */
  readonly access: ReactNode;
  readonly onChange: (target: "project" | "model") => void;
  readonly children: ReactNode;
  readonly computerUse: ReactNode;
  /** Signing in to Octant Connect, its own section where this window may; absent hides it. */
  readonly connect?: ReactNode;
  /** Moving Octant's data folder, offered where this window may; absent hides it. */
  readonly dataFolder?: ReactNode;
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

function taskSuggestions(handoff: FirstRunHandoff) {
  if (handoff.mode === THREAD_ROUTE.folder)
    return [
      {
        label: "Explore the folder",
        prompt: "Summarize what is in this folder and explain which documents to read first.",
      },
      {
        label: "Find open questions",
        prompt: "Read the project notes and list open questions. Link each one to its source.",
      },
      {
        label: "Plan next steps",
        prompt:
          "Use the files in this folder to draft a short plan with priorities and dependencies.",
      },
    ];
  return [
    {
      label: "Map the codebase",
      prompt:
        "Map this codebase. Show the main entry points, how the parts fit together and which files to read first.",
    },
    {
      label: "Find test commands",
      prompt:
        "Read the project docs and configuration. Show how to run a focused test and the full suite without running either.",
    },
    handoff.project?.gitRemoteObserved
      ? {
          label: "Review recent changes",
          prompt:
            "Review this repository’s recent commits. Summarize what changed and point out any gaps in the tests.",
        }
      : {
          label: "Check setup",
          prompt:
            "Check the project’s setup instructions against its configuration. Flag missing steps without changing files.",
        },
  ];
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
 * dialog footer. This step explains what the thread still needs.
 */
export function FirstRunReadinessStep(props: FirstRunReadinessStepProps) {
  const heading = readinessHeading(props.handoff.facts);
  const [memoryOpen, setMemoryOpen] = useState(false);
  return (
    <div className="first-run__step">
      <p className="first-run__intro">
        {props.handoff.ready
          ? "Start with a draft. Nothing is sent until you press Send."
          : "Your first thread needs these to get an answer. You can also set them up later."}
      </p>

      <section
        aria-label={heading}
        className="settings-card-section settings-card-section--open first-run__facts"
      >
        <h2>{heading}</h2>
        <ul className="setgroup first-run__providers" role="list">
          {props.handoff.facts.map((fact) => {
            // A ready model already names its provider.
            if (fact.id === "provider" && props.handoff.model) return null;
            return (
              <li className="setrow" data-state={fact.ready ? "ready" : "missing"} key={fact.id}>
                <span className="setrow-label">{fact.label}</span>
                <p className="setrow-hint">{fact.detail}</p>
                <div className="setrow-control">
                  {fact.ready && fact.id !== "provider" ? (
                    <OctantButton
                      aria-label={`Change ${fact.label}`}
                      onClick={() => props.onChange(fact.id === "project" ? "project" : "model")}
                      type="button"
                      variant="secondary"
                    >
                      Change
                    </OctantButton>
                  ) : fact.ready ? null : (
                    <OctantButton
                      aria-label={`Set up ${fact.label}`}
                      onClick={() => props.onSetup(FACT_TARGET[fact.id])}
                      type="button"
                      variant="secondary"
                    >
                      Set up
                    </OctantButton>
                  )}
                </div>
              </li>
            );
          })}
          {props.access}
          {props.handoff.ready && props.handoff.project ? (
            <li>
              <FirstRunOption
                label={props.prompt ? "First message selected" : "Choose a first message"}
              >
                <div
                  className="first-run__choices"
                  role="group"
                  aria-label={`First message for ${props.handoff.project.name}`}
                >
                  <p className="first-run__caveat">
                    Start with a draft for {props.handoff.project.name}. Select again to clear it.
                  </p>
                  <div className="first-run__button-row">
                    {taskSuggestions(props.handoff).map(({ label, prompt }) => (
                      <OctantButton
                        key={label}
                        aria-pressed={props.prompt === prompt}
                        type="button"
                        variant="secondary"
                        onClick={() =>
                          props.onChoosePrompt(props.prompt === prompt ? undefined : prompt)
                        }
                      >
                        {props.prompt === prompt ? <Check aria-hidden="true" size={16} /> : null}
                        {label}
                      </OctantButton>
                    ))}
                  </div>
                  <p role="status">{props.prompt}</p>
                </div>
              </FirstRunOption>
            </li>
          ) : null}
        </ul>
      </section>

      {/* The update question comes before the optional folds: it is the one
          answer on this step a person must see, so it stays in view at first
          paint while the folds below may scroll. */}
      {props.updateChecks === undefined ? null : (
        <section aria-label="Updates" className="settings-card-section settings-card-section--open">
          <h2>Updates</h2>
          <ul className="setgroup first-run__providers" role="list">
            <li className="setrow">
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

      {props.connect}

      <section
        aria-label="Optional setup"
        className="settings-card-section settings-card-section--open first-run__options"
      >
        <h2>Optional setup</h2>
        <div className="setgroup">
          {props.computerUse}
          {props.options}
          {props.dataFolder}
          {props.sessionImport}
          <FirstRunOption
            label={props.children === null ? "Memory" : "Memory and capabilities"}
            open={memoryOpen}
            onOpenChange={setMemoryOpen}
          >
            <p className="first-run__caveat" role="note">
              {FIRST_RUN_MEMORY_NOTICE}
            </p>
            {memoryOpen ? props.children : null}
          </FirstRunOption>
        </div>
      </section>
    </div>
  );
}
