import type { HostPlatform } from "@octant/contracts/host";
import { thisComputerName } from "../platform";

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

export function buildFirstRunSteps(
  hostPlatform: HostPlatform | undefined,
  modelAvailable: boolean,
): ReadonlyArray<FirstRunSection> {
  const sections: FirstRunSection[] = [
    { id: "first-thread", title: "First thread", summary: "Review your starting choices." },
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
  return sections;
}
