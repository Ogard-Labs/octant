import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { CanvasVersionHistoryPanel, ReviseCanvasDraft } from "./CanvasRevisionPanel";

const entries = [
  {
    versionId: "22222222-2222-4222-8222-222222222222",
    sequence: 1,
    schemaVersion: 1,
    title: "Quarterly summary",
    createdAt: "2026-08-01T21:00:00.000Z",
    createdBy: { kind: "local-user", actorId: "88888888-8888-4888-8888-888888888888" },
    providerInstanceId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
    modelId: "octant-test-model",
  },
  {
    versionId: "33333333-3333-4333-8333-333333333333",
    sequence: 2,
    schemaVersion: 1,
    title: "Quarterly summary",
    createdAt: "2026-08-01T21:01:00.000Z",
    createdBy: { kind: "local-user", actorId: "88888888-8888-4888-8888-888888888888" },
    providerInstanceId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
    modelId: "octant-revise-model",
    promptSummary: "Add a summary section",
  },
] as const;

describe("Canvas revision UI", () => {
  it("submits a bounded revise prompt", async () => {
    const user = userEvent.setup();
    const onRevise = vi.fn(async () => true);
    render(
      <ReviseCanvasDraft
        expectedSequence={1}
        requestBase={{
          canvasId: "11111111-1111-4111-8111-111111111111" as never,
          hostId: "local" as never,
          mode: "chat",
          workspace: { kind: "chat-virtual", projectId: null },
          originThreadId: "99999999-9999-4999-8999-999999999999" as never,
          actor: { kind: "local-user", actorId: "88888888-8888-4888-8888-888888888888" as never },
          providerInstanceId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa" as never,
          modelId: "octant-test-model" as never,
          requestedAuthority: {
            filesystem: false,
            shell: false,
            git: false,
            network: false,
            tools: true,
            subagents: false,
            executionPolicy: "plan",
            permissionPersistence: "current-session",
          },
        }}
        onRevise={onRevise}
      />,
    );
    await user.type(screen.getByLabelText("Revision prompt"), "Add a summary section");
    await user.click(screen.getByTestId("canvas-revise-submit"));
    expect(onRevise).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: "canvas-revise",
        prompt: "Add a summary section",
        expectedSequence: 1,
      }),
    );
  });

  it.each([
    {
      outcome: "held for review",
      suggested: { changes: 2, replaced: false },
      says: "The agent's revision is held for your review above the artifact.",
    },
    {
      outcome: "taking back the earlier suggestion",
      suggested: { changes: 0, replaced: true },
      says: "The revision changed nothing, so the agent's earlier suggestion was withdrawn.",
    },
    {
      outcome: "leaving nothing to review",
      suggested: { changes: 0, replaced: false },
      says: "The revision changed nothing, so nothing waits for your review.",
    },
  ])("says when the Canvas held the agent's revision: $outcome", async ({ suggested, says }) => {
    const user = userEvent.setup();
    render(
      <ReviseCanvasDraft
        expectedSequence={1}
        requestBase={{
          canvasId: "11111111-1111-4111-8111-111111111111" as never,
          hostId: "local" as never,
          mode: "chat",
          workspace: { kind: "chat-virtual", projectId: null },
          originThreadId: "99999999-9999-4999-8999-999999999999" as never,
          actor: { kind: "agent", actorId: "88888888-8888-4888-8888-888888888888" as never },
          providerInstanceId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa" as never,
          modelId: "octant-test-model" as never,
          requestedAuthority: {
            filesystem: false,
            shell: false,
            git: false,
            network: false,
            tools: true,
            subagents: false,
            executionPolicy: "plan",
            permissionPersistence: "current-session",
          },
        }}
        onRevise={async () => ({
          suggestionId: "44444444-4444-4444-8444-444444444444" as never,
          canvasId: "11111111-1111-4111-8111-111111111111" as never,
          baseVersionId: "55555555-5555-4555-8555-555555555555" as never,
          baseSequence: 1 as never,
          ...suggested,
        })}
      />,
    );
    await user.type(screen.getByLabelText("Revision prompt"), "Shorten the intro");
    await user.click(screen.getByTestId("canvas-revise-submit"));
    expect(await screen.findByText(says)).toBeInTheDocument();
    expect(screen.getByLabelText("Revision prompt")).toHaveValue("");
  });

  it("reads as a dialog: a title, the field's own error line, and Cancel beside Revise", async () => {
    const user = userEvent.setup();
    const onRevise = vi.fn(async () => true);
    const onCancel = vi.fn();
    render(
      <ReviseCanvasDraft
        expectedSequence={1}
        onCancel={onCancel}
        onRevise={onRevise}
        requestBase={{} as never}
      />,
    );
    expect(screen.getByRole("heading", { level: 2, name: "Refine artifact" })).toHaveClass(
      "octant-dialog__title",
    );
    // The line under the title says what the empty box is for.
    expect(screen.getByText("Say what to change in this artifact.")).toHaveClass(
      "octant-dialog__description",
    );
    const field = screen.getByLabelText("Revision prompt");
    // Nothing to send: the field says so on its own line, and nothing is sent.
    await user.click(screen.getByRole("button", { name: "Revise" }));
    expect(onRevise).not.toHaveBeenCalled();
    expect(field).toHaveAttribute("aria-invalid", "true");
    expect(screen.getByRole("alert")).toHaveTextContent("Enter a refinement prompt.");
    // The line goes as soon as there is something to send.
    await user.type(field, "Shorter");
    expect(screen.queryByRole("alert")).toBeNull();
    expect(field).not.toHaveAttribute("aria-invalid");
    // The answers stand in the shared footer: the quiet one first.
    const foot = screen.getByRole("button", { name: "Revise" }).closest(".octant-dialog__actions");
    expect(foot).toContainElement(screen.getByRole("button", { name: "Cancel" }));
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onCancel).toHaveBeenCalledOnce();
  });

  it("lists version history entries and selects a prior version", async () => {
    const user = userEvent.setup();
    const onSelect = vi.fn();
    render(
      <CanvasVersionHistoryPanel
        entries={entries as never}
        selectedVersionId="22222222-2222-4222-8222-222222222222"
        currentVersionId="33333333-3333-4333-8333-333333333333"
        onSelect={onSelect}
      />,
    );
    expect(screen.getByTestId("canvas-version-history")).toBeInTheDocument();
    expect(screen.getByText("Add a summary section")).toBeInTheDocument();
    // The newest stands first, and each says what happened and when.
    const rows = within(screen.getByTestId("canvas-version-history")).getAllByRole("listitem");
    expect(rows[0]).toHaveTextContent(/The agent changed it|You changed it/);
    expect(rows[0]).toHaveTextContent(/ago · Version 2 · Current/);
    expect(rows[1]).toHaveTextContent(/ago · Version 1$/);
    await user.click(screen.getByTestId("canvas-version-1"));
    expect(onSelect).toHaveBeenCalledWith("22222222-2222-4222-8222-222222222222");
  });

  it("puts what can be done with a version at its row's end, under its own name", async () => {
    const user = userEvent.setup();
    const onRestore = vi.fn();
    const onShowChange = vi.fn();
    render(
      <CanvasVersionHistoryPanel
        entries={entries as never}
        selectedVersionId="33333333-3333-4333-8333-333333333333"
        currentVersionId="33333333-3333-4333-8333-333333333333"
        onRestore={onRestore}
        onSelect={vi.fn()}
        onShowChange={onShowChange}
      />,
    );
    await user.click(screen.getByRole("button", { name: "Show what changed in version 2" }));
    expect(onShowChange).toHaveBeenCalledWith("33333333-3333-4333-8333-333333333333");
    // The version already current offers no way back to itself.
    expect(screen.queryByRole("button", { name: "Go back to version 2" })).toBeNull();
    await user.click(screen.getByRole("button", { name: "Go back to version 1" }));
    expect(onRestore).toHaveBeenCalledWith({
      targetVersionId: "22222222-2222-4222-8222-222222222222",
      scope: { kind: "whole-version" },
    });
  });
});
