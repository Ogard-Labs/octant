import type { ArtifactLibraryImageEntry } from "@octant/contracts/artifact-library";
import type { ProjectId } from "@octant/contracts/projects";
import type { PickerGroup } from "@octant/domain";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  CanvasGeneratorDialog,
  type CanvasGeneratorProject,
  type CanvasGeneratorRequest,
} from "./CanvasGeneratorDialog";

// The select has its own tests; here it stands in as a native select, labelled by its id.
vi.mock("../ui/base/OctantSelect", () => ({
  OctantSelectField: (props: {
    readonly id?: string;
    readonly value: string;
    readonly disabled?: boolean;
    readonly onValueChange: (value: string) => void;
    readonly options: ReadonlyArray<{ readonly id: string; readonly label: string }>;
  }) => (
    <select
      disabled={props.disabled}
      id={props.id}
      onChange={(event) => props.onValueChange(event.currentTarget.value)}
      value={props.value}
    >
      {props.options.map((option) => (
        <option key={option.id} value={option.id}>
          {option.label}
        </option>
      ))}
    </select>
  ),
}));

// The picker has its own tests; here it stands in as one button that picks a second model.
vi.mock("../providers/ComposerModelPicker", () => ({
  ComposerModelPicker: (props: {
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
    expect(dialog).toHaveAccessibleDescription(/An agent makes it in a new thread/);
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
      place: { kind: "folderless" },
      pictures: [],
    });
    expect(screen.queryByLabelText("Where")).toBeNull();
    expect(screen.queryByText("References")).toBeNull();
  });

  it("keeps the description when Escape closes it, apart for a look and a template", async () => {
    const onClose = vi.fn();
    const dialog = (initialKind: "look" | "deck") => (
      <CanvasGeneratorDialog
        groups={groups}
        initialKind={initialKind}
        onClose={onClose}
        onStart={vi.fn(async () => undefined)}
      />
    );
    const first = render(dialog("look"));
    await userEvent.type(screen.getByLabelText("Describe it"), "Warm, with a serif");
    await userEvent.keyboard("{Escape}");
    expect(onClose).toHaveBeenCalledOnce();
    first.unmount();

    const template = render(dialog("deck"));
    expect(screen.getByLabelText("Describe it")).toHaveValue("");
    template.unmount();

    const again = render(dialog("look"));
    expect(screen.getByLabelText("Describe it")).toHaveValue("Warm, with a serif");
    await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
    again.unmount();
    render(dialog("look"));
    expect(screen.getByLabelText("Describe it")).toHaveValue("");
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
    expect(screen.getByRole("note")).toHaveTextContent("No model here can make artifacts");
    expect(screen.getByRole("button", { name: "Start" })).toBeDisabled();
  });

  describe("in the current Project", () => {
    const projectId = "90000000-0000-4000-8000-000000000001" as ProjectId;
    const project: CanvasGeneratorProject = {
      mode: "code",
      projectId,
      name: "Atlas",
      groups: [
        {
          instance: { id: "p" },
          sections: [{ models: [{ model: { id: "project-model" }, toolCapable: true }] }],
        },
      ] as unknown as ReadonlyArray<PickerGroup>,
    };

    it("opens there by default, with that Project's models and the pictures named in it", async () => {
      const onStart = vi.fn(async () => undefined);
      render(
        <CanvasGeneratorDialog
          groups={groups}
          initialKind="look"
          onClose={vi.fn()}
          onStart={onStart}
          project={project}
        />,
      );
      expect(screen.getByLabelText("Where")).toHaveValue("project");
      expect(screen.getByRole("button", { name: "Model that makes it" })).toHaveTextContent(
        "project-model",
      );
      const path = screen.getByRole("textbox", { name: "Picture in this Project" });
      await userEvent.type(path, "../outside.png");
      await userEvent.click(screen.getByRole("button", { name: "Add" }));
      expect(screen.getByRole("note")).toHaveTextContent("stays inside the Project");
      await userEvent.clear(path);
      await userEvent.type(path, "brand/moodboard.png{Enter}");
      const chosen = screen.getByRole("list", { name: "Chosen references" });
      expect(within(chosen).getByText("brand/moodboard.png")).toBeInTheDocument();
      await userEvent.click(screen.getByRole("button", { name: "Open the thread" }));
      await waitFor(() => expect(onStart).toHaveBeenCalledOnce());
      expect(onStart).toHaveBeenCalledWith(
        expect.objectContaining({
          place: { kind: "project", mode: "code", projectId },
          selection: { providerInstanceId: "p", modelId: "project-model" },
          prompt: expect.stringContaining("`brand/moodboard.png`"),
          pictures: [],
        }),
      );
    });

    it("keeps the pictures named in a Project for that Project alone", async () => {
      const other = {
        ...project,
        projectId: "90000000-0000-4000-8000-000000000002" as ProjectId,
        name: "Harbor",
      };
      const dialog = (shown: CanvasGeneratorProject) => (
        <CanvasGeneratorDialog
          groups={groups}
          initialKind="look"
          onClose={vi.fn()}
          onStart={vi.fn(async () => undefined)}
          project={shown}
        />
      );
      const first = render(dialog(project));
      await userEvent.type(
        screen.getByRole("textbox", { name: "Picture in this Project" }),
        "assets/logo.png{Enter}",
      );
      first.unmount();
      const second = render(dialog(other));
      expect(screen.queryByText("assets/logo.png")).toBeNull();
      second.unmount();
      render(dialog(project));
      expect(screen.getByText("assets/logo.png")).toBeInTheDocument();
      await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
    });

    it("can start in Chat instead, with Chat's models, and leaves the Project's pictures out", async () => {
      const onStart = vi.fn(async () => undefined);
      render(
        <CanvasGeneratorDialog
          groups={groups}
          initialKind="look"
          onClose={vi.fn()}
          onStart={onStart}
          project={project}
        />,
      );
      await userEvent.type(
        screen.getByRole("textbox", { name: "Picture in this Project" }),
        "brand/moodboard.png{Enter}",
      );
      await userEvent.selectOptions(screen.getByLabelText("Where"), "folderless");
      expect(screen.getByRole("button", { name: "Model that makes it" })).toHaveTextContent(
        "first",
      );
      expect(screen.queryByRole("textbox", { name: "Picture in this Project" })).toBeNull();
      await userEvent.click(screen.getByRole("button", { name: "Start" }));
      await waitFor(() => expect(onStart).toHaveBeenCalledOnce());
      expect(onStart).toHaveBeenCalledWith(
        expect.objectContaining({
          place: { kind: "folderless" },
          selection: { providerInstanceId: "a", modelId: "first" },
          prompt: expect.not.stringContaining("References:"),
        }),
      );
    });
  });

  describe("with generated pictures", () => {
    const entries = [
      {
        jobId: "job-1",
        attachmentId: "picture-1",
        prompt: "Ink-blue moodboard",
        projectName: "Atlas",
        mime: "image/png",
      },
      { jobId: "job-2", attachmentId: "picture-2", mime: "image/jpeg" },
    ] as unknown as ReadonlyArray<ArtifactLibraryImageEntry>;

    beforeEach(() => {
      vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:reference");
      vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => undefined);
    });
    afterEach(() => {
      vi.restoreAllMocks();
    });

    it("sends the pictures the person chose with the first message", async () => {
      const onStart = vi.fn(async (_request: CanvasGeneratorRequest) => undefined);
      const read = vi.fn(async () => new Blob(["png"], { type: "image/png" }));
      render(
        <CanvasGeneratorDialog
          groups={groups}
          initialKind="look"
          onClose={vi.fn()}
          onStart={onStart}
          pictures={{ list: async () => entries, read }}
        />,
      );
      await userEvent.click(screen.getByRole("button", { name: "Add a generated picture…" }));
      const offered = await screen.findByRole("list", { name: "Your generated pictures" });
      expect(within(offered).getByText("Atlas")).toBeInTheDocument();
      // Each choice shows the picture itself, not only the words it was asked with.
      await waitFor(() => expect(offered.querySelectorAll("img")).toHaveLength(entries.length));
      await userEvent.click(within(offered).getByRole("button", { name: /Ink-blue moodboard/ }));
      await waitFor(() => expect(read).toHaveBeenCalledWith(entries[0]));
      const chosen = await screen.findByRole("list", { name: "Chosen references" });
      expect(within(chosen).getByText("Ink-blue moodboard")).toBeInTheDocument();
      expect(within(offered).getByRole("button", { name: /Ink-blue moodboard/ })).toBeDisabled();
      await userEvent.click(screen.getByRole("button", { name: "Start" }));
      await waitFor(() => expect(onStart).toHaveBeenCalledOnce());
      const request = onStart.mock.calls[0]?.[0];
      if (request === undefined) throw new Error("The thread did not start.");
      expect(request.prompt).toContain("References: the picture attached to this message.");
      expect(request.pictures).toHaveLength(1);
      expect(request.pictures[0]?.name).toBe("reference-1.png");
      expect(request.pictures[0]?.type).toBe("image/png");
    });

    it("lets a picture go again, and holds the start while the model cannot read pictures", async () => {
      const blind = [
        {
          instance: { id: "a" },
          sections: [
            {
              models: [{ model: { id: "first", inputModalities: ["text"] }, toolCapable: true }],
            },
          ],
        },
      ] as unknown as ReadonlyArray<PickerGroup>;
      render(
        <CanvasGeneratorDialog
          groups={blind}
          initialKind="look"
          onClose={vi.fn()}
          onStart={vi.fn(async () => undefined)}
          pictures={{ list: async () => entries, read: async () => new Blob(["png"]) }}
        />,
      );
      await userEvent.click(screen.getByRole("button", { name: "Add a generated picture…" }));
      await userEvent.click(await screen.findByRole("button", { name: /Generated picture/ }));
      expect(await screen.findByRole("note")).toHaveTextContent("does not read pictures");
      expect(screen.getByRole("button", { name: "Start" })).toBeDisabled();
      await userEvent.click(screen.getByRole("button", { name: "Remove Generated picture" }));
      expect(screen.queryByRole("note")).toBeNull();
      expect(screen.getByRole("button", { name: "Start" })).toBeEnabled();
    });

    it("says when the pictures could not be read", async () => {
      render(
        <CanvasGeneratorDialog
          groups={groups}
          initialKind="look"
          onClose={vi.fn()}
          onStart={vi.fn(async () => undefined)}
          pictures={{
            list: async () => {
              throw new Error("offline");
            },
            read: async () => new Blob(),
          }}
        />,
      );
      await userEvent.click(screen.getByRole("button", { name: "Add a generated picture…" }));
      expect(await screen.findByText("Your pictures could not be read.")).toBeInTheDocument();
    });
  });
});
