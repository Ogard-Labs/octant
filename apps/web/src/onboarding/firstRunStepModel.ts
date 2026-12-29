import type { HostPlatform } from "@octant/contracts/host";
import { thisComputerName } from "../platform";
import type { FirstRunHandoffFact } from "./firstRunHandoffModel";

export type FirstRunStepId = "first-thread" | "providers" | "project" | "model";

interface FirstRunSection {
  readonly id: FirstRunStepId;
  readonly title: string;
  readonly summary: string;
}

/** The initial probe can finish after the dialog opens. Leave an explicit
 * destination alone unless its model list has disappeared. */
export function firstRunStep(
  selected: FirstRunStepId | undefined,
  modelAvailable: boolean,
): FirstRunStepId {
  if (selected === "model" && !modelAvailable) return "providers";
  return selected ?? (modelAvailable ? "first-thread" : "providers");
}

/** In the order they are taken: what a first thread needs, then the thread. */
export function buildFirstRunSteps(
  hostPlatform: HostPlatform | undefined,
  modelAvailable: boolean,
): ReadonlyArray<FirstRunSection> {
  const sections: FirstRunSection[] = [
    {
      id: "providers",
      title: "Providers",
      summary: `What ${thisComputerName(hostPlatform)} can actually reach.`,
    },
    { id: "project", title: "Project", summary: "Choose or import a folder." },
  ];
  if (modelAvailable) {
    sections.push({ id: "model", title: "Model", summary: "Choose a starting model." });
  }
  sections.push({
    id: "first-thread",
    title: "First thread",
    summary: "Review your starting choices.",
  });
  return sections;
}

/** The steps whose answer a first thread can already use, which the rail ticks.
 * First thread is where they lead, so it is never ticked itself. */
export function readyFirstRunSteps(
  facts: ReadonlyArray<Pick<FirstRunHandoffFact, "id" | "ready">>,
): ReadonlySet<FirstRunStepId> {
  return new Set(
    facts
      .filter((fact) => fact.ready)
      .map((fact) => (fact.id === "provider" ? "providers" : fact.id)),
  );
}
