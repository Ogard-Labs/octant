import {
  decodeOctantInstructionsResult,
  type OctantInstructionsCommand,
  type OctantInstructionsResult,
  type OctantInstructionsView,
} from "@octant/contracts/octant-instructions";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import {
  INSTRUCTIONS_READ_ONLY_NOTE,
  INSTRUCTIONS_SECRET_WARNING,
  ORCHESTRATION_PURPOSE,
  OctantInstructionsSettings,
  PROJECT_INSTRUCTIONS_PURPOSE,
  ProjectInstructionsSettings,
  YOUR_INSTRUCTIONS_PURPOSE,
} from "./OctantInstructionsSettings";

function view(overrides: Partial<OctantInstructionsView> = {}): OctantInstructionsView {
  return {
    kind: "octant-instructions",
    instructions: "Use Work for research.",
    orchestration: "",
    version: 3,
    orchestrationVersion: 7,
    canChange: true,
    ...overrides,
  };
}

function fakeClient(
  initial: OctantInstructionsView,
  answer: (instructions: string) => OctantInstructionsResult = (instructions) =>
    view({ instructions, version: 4 }),
) {
  const change = vi.fn(async (command: OctantInstructionsCommand) =>
    answer("instructions" in command ? command.instructions : ""),
  );
  return {
    change,
    client: {
      read: vi.fn(async () => initial),
      readHarness: vi.fn(async () => initial),
      readProject: vi.fn(async () => initial),
      change,
    },
  };
}

/** The page over a host that holds a text saved for text threads until it is removed. */
function SavedTextPage(props: {
  readonly client: ReturnType<typeof fakeClient>["client"];
  readonly onRemove: () => Promise<boolean>;
}) {
  const [held, setHeld] = useState(true);
  const onRemove = async () => {
    const removed = await props.onRemove();
    if (removed) setHeld(false);
    return removed;
  };
  return (
    <OctantInstructionsSettings
      client={props.client}
      savedForTextThreads={held ? { text: "Keep answers short.", onRemove } : undefined}
    />
  );
}

/** Matches an accessible description that holds `text` anywhere. */
function containing(text: string): RegExp {
  return new RegExp(text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
}

describe("Your instructions in Settings", () => {
  it("heads each text with who reads it, so the coordinator one is not under every thread", async () => {
    const { client } = fakeClient(view());
    render(<OctantInstructionsSettings client={client} />);

    const all = await screen.findByRole("region", { name: "For every thread" });
    const coordinators = screen.getByRole("region", { name: "For coordinators" });
    expect(all).toContainElement(screen.getByRole("textbox", { name: "Your instructions" }));
    expect(all).not.toContainElement(screen.getByRole("textbox", { name: "Orchestration" }));
    expect(coordinators).toContainElement(screen.getByRole("textbox", { name: "Orchestration" }));
  });

  it("shows what the text is for, its count and limit, and saves the whole text against the version read", async () => {
    const user = userEvent.setup();
    const { client, change } = fakeClient(view());
    render(<OctantInstructionsSettings client={client} />);

    const field = await screen.findByRole("textbox", { name: "Your instructions" });
    expect(screen.getByText(YOUR_INSTRUCTIONS_PURPOSE)).toBeVisible();
    expect(screen.getByText("22 / 8,000 characters")).toBeVisible();
    const [save] = screen.getAllByRole("button", { name: "Save" });
    if (save === undefined) throw new Error("Expected a Save button.");
    expect(save).toBeDisabled();

    await user.clear(field);
    await user.type(field, "Plan in Code.");
    expect(screen.getByText("13 / 8,000 characters")).toBeVisible();
    await user.click(save);

    expect(change).toHaveBeenCalledWith({
      kind: "change-person-instructions",
      expectedVersion: 3,
      instructions: "Plan in Code.",
    });
    expect((await screen.findAllByRole("button", { name: "Save" }))[0]).toBeDisabled();
  });

  it("adds a text that stayed behind only when asked, and then removes the old copy", async () => {
    const user = userEvent.setup();
    const { client, change } = fakeClient(view());
    const onRemove = vi.fn(async () => true);
    render(<SavedTextPage client={client} onRemove={onRemove} />);

    const saved = await screen.findByRole("textbox", { name: "Saved for text conversations" });
    expect(saved).toHaveValue("Keep answers short.");
    expect(saved).toHaveAttribute("readonly");
    await user.click(screen.getByRole("button", { name: "Add to your instructions" }));

    expect(change).toHaveBeenCalledWith({
      kind: "change-person-instructions",
      expectedVersion: 3,
      instructions: "Use Work for research.\n\nKeep answers short.",
    });
    await waitFor(() =>
      expect(
        screen.queryByRole("textbox", { name: "Saved for text conversations" }),
      ).not.toBeInTheDocument(),
    );
    expect(onRemove).toHaveBeenCalledOnce();
  });

  it("keeps the old copy to remove when only adding it worked, and never adds it twice", async () => {
    const user = userEvent.setup();
    const { client, change } = fakeClient(view());
    const onRemove = vi.fn(async () => true).mockResolvedValueOnce(false);
    render(<SavedTextPage client={client} onRemove={onRemove} />);

    await user.click(await screen.findByRole("button", { name: "Add to your instructions" }));
    expect(
      await screen.findByText("It was added, but this copy could not be removed. Try again."),
    ).toBeVisible();
    expect(
      screen.queryByRole("button", { name: "Add to your instructions" }),
    ).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Remove" }));
    await waitFor(() =>
      expect(
        screen.queryByRole("textbox", { name: "Saved for text conversations" }),
      ).not.toBeInTheDocument(),
    );
    expect(change).toHaveBeenCalledOnce();
  });

  it("leaves the old copy alone when adding it was refused", async () => {
    const user = userEvent.setup();
    const { client } = fakeClient(view(), () => ({
      kind: "octant-instructions-refused",
      reason: "stale-version",
      message: "Your instructions changed elsewhere.",
    }));
    const onRemove = vi.fn(async () => true);
    render(<SavedTextPage client={client} onRemove={onRemove} />);

    await user.click(await screen.findByRole("button", { name: "Add to your instructions" }));
    expect(await screen.findByText("Your instructions changed elsewhere.")).toBeVisible();
    expect(screen.getByRole("button", { name: "Add to your instructions" })).toBeEnabled();
    expect(onRemove).not.toHaveBeenCalled();
  });

  it("takes no typing while it adds, and removes the copy the page shows by then", async () => {
    const user = userEvent.setup();
    const { client, change } = fakeClient(view());
    let answer: (result: OctantInstructionsResult) => void = () => undefined;
    change.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          answer = resolve;
        }),
    );
    const before = vi.fn(async () => true);
    const after = vi.fn(async () => true);
    const page = (onRemove: () => Promise<boolean>) => (
      <OctantInstructionsSettings
        client={client}
        savedForTextThreads={{ text: "Keep answers short.", onRemove }}
      />
    );
    const { rerender } = render(page(before));

    await user.click(await screen.findByRole("button", { name: "Add to your instructions" }));
    const field = screen.getByRole("textbox", { name: "Your instructions" });
    await user.type(field, " More.");
    expect(field).toHaveValue("Use Work for research.");

    rerender(page(after));
    const joined = "Use Work for research.\n\nKeep answers short.";
    answer(view({ instructions: joined, version: 4 }));
    await waitFor(() => expect(after).toHaveBeenCalledOnce());
    expect(before).not.toHaveBeenCalled();
    expect(field).toHaveValue(joined);
    await waitFor(() => expect(field).not.toHaveAttribute("readonly"));
  });

  it("waits with adding while your instructions hold changes that are not saved", async () => {
    const user = userEvent.setup();
    const { client } = fakeClient(view());
    render(<SavedTextPage client={client} onRemove={async () => true} />);

    const add = await screen.findByRole("button", { name: "Add to your instructions" });
    expect(add).toBeEnabled();
    await user.type(screen.getByRole("textbox", { name: "Your instructions" }), " More.");
    expect(add).toBeDisabled();
    expect(add).toHaveAccessibleDescription("Save your changes above first.");

    await user.click(screen.getAllByRole("button", { name: "Save" })[0] as HTMLElement);
    await waitFor(() => expect(add).toBeEnabled());
  });

  it("removes the text that stayed behind, and says when the host did not", async () => {
    const user = userEvent.setup();
    const { client, change } = fakeClient(view());
    const onRemove = vi.fn(async () => false);
    render(
      <OctantInstructionsSettings
        client={client}
        savedForTextThreads={{ text: "Keep answers short.", onRemove }}
      />,
    );

    await user.click(await screen.findByRole("button", { name: "Remove" }));
    expect(onRemove).toHaveBeenCalledOnce();
    expect(await screen.findByText("It could not be removed. Try again.")).toBeVisible();
    expect(change).not.toHaveBeenCalled();
  });

  it("says how much room is missing before the text that stayed behind can be added", async () => {
    const { client } = fakeClient(view({ instructions: "a".repeat(7_990) }));
    render(
      <OctantInstructionsSettings
        client={client}
        savedForTextThreads={{ text: "Keep answers short.", onRemove: async () => true }}
      />,
    );

    expect(await screen.findByRole("button", { name: "Add to your instructions" })).toBeDisabled();
    expect(
      screen.getByText("Too long to add. Take out 11 characters from your instructions first."),
    ).toBeVisible();
  });

  it("offers the text that stayed behind only where your instructions can be changed", async () => {
    const { client } = fakeClient(view({ canChange: false }));
    render(
      <OctantInstructionsSettings
        client={client}
        savedForTextThreads={{ text: "Keep answers short.", onRemove: async () => true }}
      />,
    );

    await screen.findByRole("textbox", { name: "Your instructions" });
    expect(
      screen.queryByRole("textbox", { name: "Saved for text conversations" }),
    ).not.toBeInTheDocument();
  });

  it("offers Orchestration under Your instructions, with its 4,000 character limit, and saves it on its own", async () => {
    const user = userEvent.setup();
    const { client, change } = fakeClient(view(), () =>
      view({ orchestration: "Start a worker for each failing test.", orchestrationVersion: 8 }),
    );
    render(<OctantInstructionsSettings client={client} />);

    const field = await screen.findByRole("textbox", { name: "Orchestration" });
    expect(screen.getByText(ORCHESTRATION_PURPOSE)).toBeVisible();
    expect(screen.getByText("0 / 4,000 characters")).toBeVisible();
    await user.type(field, "Start a worker for each failing test.");
    const saves = screen.getAllByRole("button", { name: "Save" });
    expect(saves[0]).toBeDisabled();
    await user.click(saves[1] as HTMLElement);

    expect(change).toHaveBeenCalledWith({
      kind: "change-orchestration-instructions",
      expectedVersion: 7,
      orchestration: "Start a worker for each failing test.",
    });
  });

  it("refuses to save a text past its limit", async () => {
    const user = userEvent.setup();
    const { client } = fakeClient(view({ instructions: "a".repeat(8_000) }));
    render(<OctantInstructionsSettings client={client} />);

    const field = await screen.findByRole("textbox", { name: "Your instructions" });
    await user.type(field, "b");

    expect(screen.getByText("8,001 / 8,000 characters")).toBeVisible();
    expect(screen.getByText("Too long to save. Take out 1 character.")).toBeVisible();
    expect(field).toHaveAccessibleDescription(/Take out 1 character/);
    expect(field).toHaveAttribute("aria-invalid", "true");
    expect(screen.getAllByRole("button", { name: "Save" })[0]).toBeDisabled();
  });

  it("describes the field by its purpose, its warnings, and its count", async () => {
    const user = userEvent.setup();
    const { client } = fakeClient(view({ instructions: "" }));
    render(<OctantInstructionsSettings client={client} />);

    const field = await screen.findByRole("textbox", { name: "Your instructions" });
    await user.type(field, "api_key=sk-live-1234");

    expect(field).toHaveAccessibleDescription(containing(YOUR_INSTRUCTIONS_PURPOSE));
    expect(field).toHaveAccessibleDescription(containing(INSTRUCTIONS_SECRET_WARNING));
    expect(field).toHaveAccessibleDescription(containing("20 / 8,000 characters"));
  });

  it("warns when the text looks like it holds a key", async () => {
    const user = userEvent.setup();
    const { client } = fakeClient(view({ instructions: "" }));
    render(<OctantInstructionsSettings client={client} />);

    const field = await screen.findByRole("textbox", { name: "Your instructions" });
    expect(screen.queryByText(INSTRUCTIONS_SECRET_WARNING)).toBeNull();
    await user.type(field, "api_key=sk-live-1234");
    expect(screen.getByRole("alert")).toHaveTextContent(INSTRUCTIONS_SECRET_WARNING);
  });

  it("shows the text read-only, with no Save, where the window cannot change it", async () => {
    const { client } = fakeClient(view({ canChange: false }));
    render(<OctantInstructionsSettings client={client} />);

    const field = await screen.findByRole("textbox", { name: "Your instructions" });
    expect(field).toHaveAttribute("readonly");
    expect(field).toHaveValue("Use Work for research.");
    expect(screen.queryByRole("button", { name: "Save" })).toBeNull();
    expect(screen.getAllByText(INSTRUCTIONS_READ_ONLY_NOTE)).toHaveLength(2);
    expect(field).toHaveAccessibleDescription(containing(INSTRUCTIONS_READ_ONLY_NOTE));
    expect(screen.getByRole("textbox", { name: "Orchestration" })).toHaveAttribute("readonly");
  });

  it("shows an example in an empty field, never as text to count or save", async () => {
    const { client } = fakeClient(view({ instructions: "" }));
    const { unmount } = render(<OctantInstructionsSettings client={client} />);
    for (const name of ["Your instructions", "Orchestration"]) {
      const field = await screen.findByRole("textbox", { name });
      expect(field).toHaveAttribute("placeholder", expect.stringMatching(/^For example:\n/));
      expect(field).toHaveValue("");
    }
    expect(screen.getByText("0 / 8,000 characters")).toBeVisible();
    for (const save of screen.getAllByRole("button", { name: "Save" })) expect(save).toBeDisabled();
    unmount();

    // Where nobody can write, an example would read as the field's own text.
    const closed = fakeClient(view({ instructions: "", canChange: false }));
    render(<OctantInstructionsSettings client={closed.client} />);
    expect(await screen.findByRole("textbox", { name: "Your instructions" })).not.toHaveAttribute(
      "placeholder",
    );
  });

  it("keeps the unsaved draft after a stale refusal and saves it against the version reread", async () => {
    const user = userEvent.setup();
    const { client, change } = fakeClient(view(), () => ({
      kind: "octant-instructions-refused",
      reason: "stale-version",
      message: "Your instructions changed since you opened them. Reload and try again.",
    }));
    client.read
      .mockResolvedValueOnce(view())
      .mockResolvedValueOnce(view({ instructions: "Use Code for fixes.", version: 5 }));
    render(<OctantInstructionsSettings client={client} />);

    const field = await screen.findByRole("textbox", { name: "Your instructions" });
    await user.type(field, " Always.");
    const [saveYours] = screen.getAllByRole("button", { name: "Save" });
    if (saveYours === undefined) throw new Error("Expected a Save button.");
    await user.click(saveYours);

    expect(await screen.findByRole("alert")).toHaveTextContent("changed since you opened them");
    expect(field).toHaveAccessibleDescription(containing("changed since you opened them"));
    expect(client.read).toHaveBeenCalledTimes(2);
    expect(field).toHaveValue("Use Work for research. Always.");
    await waitFor(() => expect(saveYours).toBeEnabled());

    change.mockResolvedValueOnce(
      view({ instructions: "Use Work for research. Always.", version: 6 }),
    );
    await user.click(saveYours);
    expect(change).toHaveBeenLastCalledWith({
      kind: "change-person-instructions",
      expectedVersion: 5,
      instructions: "Use Work for research. Always.",
    });
  });

  it("takes the host's text when the person has not typed over it", async () => {
    const { client } = fakeClient(view());
    client.read
      .mockResolvedValueOnce(view())
      .mockResolvedValueOnce(view({ instructions: "Use Code for fixes.", version: 5 }));
    const { rerender } = render(<OctantInstructionsSettings client={client} />);
    const field = await screen.findByRole("textbox", { name: "Your instructions" });
    expect(field).toHaveValue("Use Work for research.");

    rerender(<OctantInstructionsSettings client={{ ...client }} />);

    await waitFor(() => expect(field).toHaveValue("Use Code for fixes."));
  });
});

describe("Project instructions in a Project's settings", () => {
  const projectId = "11111111-1111-4111-8111-111111111111";
  const projectView = (instructions: string, canChange = true) =>
    decodeOctantInstructionsResult({
      kind: "project-instructions",
      projectId,
      instructions,
      version: 1,
      canChange,
    });

  function projectClient(instructions: string, canChange = true) {
    const change = vi.fn(async (command: OctantInstructionsCommand) =>
      projectView("instructions" in command ? command.instructions : "", canChange),
    );
    return {
      change,
      client: {
        read: vi.fn(async () => view()),
        readHarness: vi.fn(async () => view()),
        readProject: vi.fn(async () => projectView(instructions, canChange)),
        change,
      },
    };
  }

  it("shows the Project's text with its 4,000 character limit and saves it on the Project", async () => {
    const user = userEvent.setup();
    const { client, change } = projectClient("Ship from main only.");
    render(<ProjectInstructionsSettings client={client} projectId={projectId} />);

    const field = await screen.findByRole("textbox", { name: "Project instructions" });
    expect(screen.getByText(PROJECT_INSTRUCTIONS_PURPOSE)).toBeVisible();
    expect(screen.getByText("20 / 4,000 characters")).toBeVisible();
    await user.type(field, " Always.");
    await user.click(screen.getByRole("button", { name: "Save" }));

    expect(client.readProject).toHaveBeenCalledWith(projectId);
    expect(change).toHaveBeenCalledWith({
      kind: "change-project-instructions",
      projectId,
      expectedVersion: 1,
      instructions: "Ship from main only. Always.",
    });
  });

  it("shows an example in an empty Project's field, and none once the Project is archived", async () => {
    const { client } = projectClient("");
    const { rerender } = render(
      <ProjectInstructionsSettings client={client} projectId={projectId} />,
    );
    const field = await screen.findByRole("textbox", { name: "Project instructions" });
    expect(field).toHaveAttribute("placeholder", expect.stringMatching(/^For example:\n/));
    rerender(<ProjectInstructionsSettings client={client} projectId={projectId} readOnly />);
    expect(field).not.toHaveAttribute("placeholder");
  });

  it("keeps the refusal and the draft after a stale save of a Project's text", async () => {
    const user = userEvent.setup();
    const { client, change } = projectClient("Ship from main only.");
    change.mockResolvedValueOnce(
      decodeOctantInstructionsResult({
        kind: "octant-instructions-refused",
        reason: "stale-version",
        message: "This Project's instructions changed since you opened them. Reload and try again.",
      }),
    );
    render(<ProjectInstructionsSettings client={client} projectId={projectId} />);

    const field = await screen.findByRole("textbox", { name: "Project instructions" });
    await user.type(field, " Always.");
    await user.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => expect(client.readProject).toHaveBeenCalledTimes(2));
    expect(await screen.findByRole("alert")).toHaveTextContent("changed since you opened them");
    expect(field).toHaveValue("Ship from main only. Always.");
  });

  it("shows an archived Project's text read-only", async () => {
    const { client } = projectClient("Ship from main only.");
    render(<ProjectInstructionsSettings client={client} projectId={projectId} readOnly />);

    expect(await screen.findByRole("textbox", { name: "Project instructions" })).toHaveAttribute(
      "readonly",
    );
    expect(screen.queryByRole("button", { name: "Save" })).toBeNull();
  });
});
