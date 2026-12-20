import type { PickerGroup } from "@octant/domain";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { CanvasGeneratorDialog } from "./CanvasGeneratorDialog";

// The picker has its own tests; here it stands in as one button that picks a second model.
vi.mock("../providers/ModelPicker", () => ({
  ModelPicker: (props: {
    readonly ariaLabel?: string;
    readonly selectedModelId?: string;
    readonly onSelect: (selection: { providerInstanceId: string; modelId: string }) => void;
  }) => (
    <button
      aria-label={props.ariaLabel}
      onClick={() => props.onSelect({ providerInstanceId: "b", modelId: "second" })}
      type="button"
    >
      {props.selectedModelId ?? "none"}
    </button>
  ),
}));

const groups = [
  {
    instance: { id: "a" },
    sections: [{ models: [{ model: { id: "first" }, toolCapable: true }] }],
  },
  {
    instance: { id: "b" },
    sections: [{ models: [{ model: { id: "second" }, toolCapable: true }] }],
  },
  {
    instance: { id: "c" },
    sections: [{ models: [{ model: { id: "talker" }, toolCapable: false }] }],
  },
] as unknown as ReadonlyArray<PickerGroup>;

describe("CanvasGeneratorDialog", () => {
  it("starts the thread with what to make, the description, and the chosen model", async () => {
    const onStart = vi.fn(async () => undefined);
    const onClose = vi.fn();
    render(
      <CanvasGeneratorDialog
        groups={groups}
        initialKind="look"
        onClose={onClose}
        onStart={onStart}
      />,
    );
    const dialog = screen.getByRole("dialog", { name: "New look" });
    // The dialog is named by a title a person can see, with what it does under it.
    expect(screen.getByRole("heading", { level: 2, name: "New look" })).toHaveClass(
      "octant-dialog__title",
    );
    expect(dialog).toHaveAccessibleDescription(/An agent makes it in a new Chat thread/);
    const model = screen.getByRole("button", { name: "Model that makes it" });
    expect(model).toHaveTextContent("first");
    await userEvent.click(model);
    await userEvent.type(screen.getByLabelText("Describe it"), "Calm, an ink-blue accent");
    await userEvent.click(screen.getByRole("button", { name: "Start" }));
    await waitFor(() => expect(onClose).toHaveBeenCalledOnce());
    expect(onStart).toHaveBeenCalledWith({
      kind: "look",
      title: "New look",
      prompt: expect.stringContaining("What I want: Calm, an ink-blue accent"),
      selection: { providerInstanceId: "b", modelId: "second" },
    });
  });

  it("says why the thread could not start, and stays open", async () => {
    const onClose = vi.fn();
    render(
      <CanvasGeneratorDialog
        groups={groups}
        initialKind="deck"
        onClose={onClose}
        onStart={vi.fn(async () => "The thread could not be created.")}
      />,
    );
    expect(screen.getByRole("dialog", { name: "New template" })).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Start" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("could not be created");
    expect(onClose).not.toHaveBeenCalled();
  });

  it("starts nothing when no model can use the Canvas tool", () => {
    render(
      <CanvasGeneratorDialog
        groups={groups.slice(2)}
        initialKind="look"
        onClose={vi.fn()}
        onStart={vi.fn(async () => undefined)}
      />,
    );
    expect(screen.getByRole("note")).toHaveTextContent("No model here can use the Canvas tool");
    expect(screen.getByRole("button", { name: "Start" })).toBeDisabled();
  });
});
