import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { decodeProjectHooks } from "@octant/contracts";
import { decodeProjectId } from "@octant/contracts/projects";
import { ProjectHooksSection } from "./ProjectHooksSection";

afterEach(cleanup);

const PROJECT_ID = decodeProjectId("80000000-0000-4000-8000-000000000001");

it("saves a completed hook and refuses to save an incomplete command", () => {
  const onSave = vi.fn(async () => true);
  render(<ProjectHooksSection mode="work" saved={undefined} disabled={false} onSave={onSave} />);
  const save = screen.getByRole("button", { name: "Save hooks" });
  fireEvent.click(screen.getByRole("button", { name: "Add hook" }));
  fireEvent.change(screen.getByRole("textbox", { name: "Name" }), { target: { value: "Check" } });
  expect(save).toBeDisabled();
  fireEvent.change(screen.getByRole("textbox", { name: "Command" }), {
    target: { value: "bun run lint" },
  });
  fireEvent.click(save);
  expect(onSave).toHaveBeenCalledWith([
    expect.objectContaining({
      name: "Check",
      event: "after-turn",
      enabled: true,
      action: { kind: "command", command: "bun run lint", timeoutSeconds: 60 },
      onFailure: "report",
    }),
  ]);
});

it("shows a repository's prompt hook in full and adds it turned off until the person saves it", async () => {
  const onSave = vi.fn(async () => true);
  const execute = vi.fn(async () => ({
    kind: "project-action-suggestions" as const,
    projectId: PROJECT_ID,
    suggestions: [],
    repository: {
      status: "found" as const,
      digest: "a".repeat(64),
      actions: [],
      hooks: [
        {
          name: "Review",
          event: "after-turn" as const,
          action: { kind: "prompt" as const, text: "Read the whole diff and list risks." },
          onFailure: "report" as const,
        },
        {
          name: "Typecheck",
          event: "before-commit" as const,
          action: { kind: "command" as const, command: "bun run typecheck", timeoutSeconds: 600 },
          onFailure: "block-commit" as const,
        },
      ],
    },
  }));
  render(
    <ProjectHooksSection
      mode="code"
      saved={undefined}
      disabled={false}
      onSave={onSave}
      repository={{ client: { execute }, projectId: PROJECT_ID }}
    />,
  );

  const group = await screen.findByRole("group", { name: "From the repository" });
  expect(group).toHaveTextContent("Read the whole diff and list risks.");
  expect(group).toHaveTextContent("Before an Octant commit · Block the commit on failure");
  expect(onSave).not.toHaveBeenCalled();

  fireEvent.click(screen.getByRole("button", { name: "Use Review" }));
  expect(onSave).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Save hooks" }));
  expect(onSave).toHaveBeenCalledWith([
    expect.objectContaining({ name: "Review", enabled: false }),
  ]);
});

it("does not offer a repository hook that is already saved and tolerates repeated names", async () => {
  const review = {
    name: "Review",
    event: "after-turn" as const,
    action: { kind: "prompt" as const, text: "Read the whole diff." },
    onFailure: "report" as const,
  };
  const execute = vi.fn(async () => ({
    kind: "project-action-suggestions" as const,
    projectId: PROJECT_ID,
    suggestions: [],
    repository: {
      status: "found" as const,
      digest: "a".repeat(64),
      actions: [],
      hooks: [
        review,
        { ...review, action: { kind: "prompt" as const, text: "Check the tests." } },
        { ...review, name: "Saved", action: { kind: "prompt" as const, text: "Already here." } },
      ],
    },
  }));
  const consoleError = vi.spyOn(console, "error").mockImplementation(() => undefined);
  render(
    <ProjectHooksSection
      mode="code"
      saved={decodeProjectHooks([
        {
          id: "81000000-0000-4000-8000-000000000009",
          name: "Saved",
          enabled: true,
          event: "after-turn",
          action: { kind: "prompt", text: "Already here." },
          onFailure: "report",
        },
      ])}
      disabled={false}
      onSave={vi.fn(async () => true)}
      repository={{ client: { execute }, projectId: PROJECT_ID }}
    />,
  );

  await screen.findByRole("group", { name: "From the repository" });
  expect(screen.getAllByRole("button", { name: "Use Review" })).toHaveLength(2);
  expect(screen.queryByRole("button", { name: "Use Saved" })).toBeNull();
  expect(consoleError).not.toHaveBeenCalled();
  consoleError.mockRestore();
});

it("does not offer a folder Project the repository's before-commit hook it could not save", async () => {
  const execute = vi.fn(async () => ({
    kind: "project-action-suggestions" as const,
    projectId: PROJECT_ID,
    suggestions: [],
    repository: {
      status: "found" as const,
      digest: "a".repeat(64),
      actions: [],
      hooks: [
        {
          name: "Review",
          event: "after-turn" as const,
          action: { kind: "prompt" as const, text: "Read the whole diff." },
          onFailure: "report" as const,
        },
        {
          name: "Typecheck",
          event: "before-commit" as const,
          action: { kind: "command" as const, command: "bun run typecheck", timeoutSeconds: 600 },
          onFailure: "block-commit" as const,
        },
      ],
    },
  }));
  render(
    <ProjectHooksSection
      mode="work"
      saved={undefined}
      disabled={false}
      onSave={vi.fn(async () => true)}
      repository={{ client: { execute }, projectId: PROJECT_ID }}
    />,
  );

  await screen.findByRole("group", { name: "From the repository" });
  expect(screen.getByRole("button", { name: "Use Review" })).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Use Typecheck" })).toBeNull();
});
