import { decodeImageGenerationScopeId } from "@octant/contracts";
import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { TeachRepoDialog } from "./TeachRepoDialog";

describe("TeachRepoDialog", () => {
  it("offers Cancel as an outlined way out and proposes in solid ink", () => {
    render(
      <TeachRepoDialog
        client={vi.fn()}
        excerpt="The agent ran the tests twice."
        onClose={vi.fn()}
        scopeId={decodeImageGenerationScopeId("cc000000-0000-4000-8000-000000000001")}
        threadKind="code-thread"
      />,
    );
    const cancel = screen.getByRole("button", { name: "Cancel" });
    expect(cancel).toHaveAttribute("data-variant", "outline");
    const propose = screen.getByRole("button", { name: "Propose rule" });
    expect(propose).toHaveAttribute("data-variant", "default");
    expect(propose).toHaveClass("bg-(--oct-fg-strong)");
    expect(propose.className).not.toContain("bg-primary");
  });
});
