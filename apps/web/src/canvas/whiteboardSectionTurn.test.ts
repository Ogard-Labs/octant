import { onboardingWorkshopWhiteboardExample } from "@octant/domain";
import { describe, expect, it } from "vitest";
import { whiteboardSectionPrompt } from "./whiteboardSectionTurn";

describe("turning a whiteboard section into another kind", () => {
  const base = {
    title: "Onboarding",
    canvasId: "canvas-1",
    sequence: 7,
    block: onboardingWorkshopWhiteboardExample(),
  } as const;

  it("names the Canvas version, the section, and its notes top to bottom", () => {
    const prompt = whiteboardSectionPrompt({ ...base, sectionId: "stalls", into: "outline" });

    expect(prompt).toContain('Revise the artifact "Onboarding" (canvasId canvas-1, version 7).');
    expect(prompt).toContain(
      'Turn the section "Where people stall" of the whiteboard onboarding-workshop',
    );
    expect(prompt).toContain("rich-text block");
    expect(prompt).toContain(
      'Its notes, top to bottom: "Setup asks for a Project before showing anything"; "Nobody finds the import button"; "An empty artifact looks broken".',
    );
    expect(prompt).toContain("keep the whiteboard and every other block as they are");
  });

  it("lists only the connections inside the section", () => {
    const next = whiteboardSectionPrompt({ ...base, sectionId: "next", into: "diagram" });
    expect(next).toContain("diagram block");
    expect(next).not.toContain("Its connections");

    const ideas = whiteboardSectionPrompt({ ...base, sectionId: "ideas", into: "deck" });
    // The answers come from another section, so none of them is listed here.
    expect(ideas).not.toContain("answers");
  });

  it("says a section holds no notes rather than inviting invented ones", () => {
    const block = onboardingWorkshopWhiteboardExample();
    const empty = {
      ...block,
      sections: [
        ...(block.sections ?? []),
        { sectionId: "later", label: "Later", x: 2000, y: 0, width: 200, height: 200 },
      ],
    } as unknown as typeof block;
    const prompt = whiteboardSectionPrompt({
      ...base,
      block: empty,
      sectionId: "later",
      into: "outline",
    });
    expect(prompt).toContain("The section holds no notes yet");
  });
});
