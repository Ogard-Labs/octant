import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { CodeReviewFinding } from "@octant/contracts/code-operations";
import { describe, expect, it, vi } from "vitest";
import { CodeReviewPane, PullRequestConversation } from "./CodeReviewPane";
import { checkoutThreadClient, ids, scope } from "./CodeDeliveryPane.test-fixtures";

describe("PullRequestConversation", () => {
  it("renders observed reviews and comments read-only with no mutation controls", () => {
    render(
      <PullRequestConversation
        comments={[{ author: "octocat", body: "Ready for review." }]}
        reviews={[
          { author: "reviewer", state: "changes-requested", body: "Tighten the guardrail." },
        ]}
      />,
    );
    expect(screen.getByText("reviewer")).toBeVisible();
    expect(screen.getByText("Changes requested")).toBeVisible();
    expect(screen.getByText("Tighten the guardrail.")).toBeVisible();
    expect(screen.getByText("Ready for review.")).toBeVisible();
    expect(
      screen.getByText(/approving, requesting changes, and commenting stay on GitHub/i),
    ).toBeVisible();
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });

  it("labels stale reviews and comments and reports empty sections", () => {
    render(<PullRequestConversation comments={[]} reviews={[]} staleComments staleReviews />);
    expect(screen.getByText("No reviews observed.")).toBeVisible();
    expect(screen.getByText("No comments observed.")).toBeVisible();
    expect(
      screen
        .getAllByRole("note")
        .filter((node) => /could not be refreshed/i.test(node.textContent ?? "")),
    ).toHaveLength(2);
  });
});

describe("CodeReviewPane", () => {
  it("creates durable local findings against exact file evidence", async () => {
    const client = checkoutThreadClient();
    render(
      <CodeReviewPane
        client={client}
        createFindingId={() => ids.finding as never}
        createOperationId={() => ids.operation as never}
        executionPolicy="full-access"
        findings={[]}
        scope={scope}
        target={{
          fileDigest: "d".repeat(64),
          fileId: ids.file as never,
          line: 14,
          path: "src/changed.ts" as never,
        }}
      />,
    );
    fireEvent.change(screen.getByLabelText(/^Comment on /), {
      target: { value: "Handle the failure before continuing." },
    });
    fireEvent.click(screen.getByRole("button", { name: "Add comment" }));

    await waitFor(() =>
      expect(client.executeOperation).toHaveBeenCalledWith(
        expect.objectContaining({
          kind: "create-review-finding",
          path: "src/changed.ts",
          location: { kind: "line", line: 14 },
        }),
      ),
    );
    expect(screen.queryByText(/No local findings/i)).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /publish|approve|merge/i }),
    ).not.toBeInTheDocument();
  });

  it("keeps local note resolution available in Plan without granting execution", () => {
    render(
      <CodeReviewPane
        client={checkoutThreadClient()}
        createFindingId={() => ids.finding as never}
        createOperationId={() => ids.operation as never}
        executionPolicy="plan"
        findings={[finding()]}
        scope={scope}
      />,
    );
    expect(screen.getByText("Handle the failure")).toBeVisible();
    expect(screen.getByRole("button", { name: "Resolve" })).toBeVisible();
    expect(screen.queryByRole("button", { name: /approve|merge|send/i })).not.toBeInTheDocument();
  });

  it("renders an actionable local-review command failure", async () => {
    const client = checkoutThreadClient();
    (client.executeOperation as ReturnType<typeof vi.fn>).mockRejectedValue(new Error("offline"));
    render(
      <CodeReviewPane
        client={client}
        createFindingId={() => ids.finding as never}
        createOperationId={() => ids.operation as never}
        executionPolicy="full-access"
        findings={[]}
        scope={scope}
        target={{
          fileDigest: "d".repeat(64),
          fileId: ids.file as never,
          line: 14,
          path: "src/changed.ts" as never,
        }}
      />,
    );
    fireEvent.change(screen.getByLabelText(/^Comment on /), {
      target: { value: "Handle the failure." },
    });
    fireEvent.click(screen.getByRole("button", { name: "Add comment" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(/did not save/i);
  });

  it("adopts returned finding state without duplicating refreshed findings", async () => {
    const client = checkoutThreadClient();
    const resolved = { ...finding(), state: "resolved", version: 2 } as never;
    (client.executeOperation as ReturnType<typeof vi.fn>).mockResolvedValue({
      kind: "review-finding-state",
      operationId: ids.operation,
      finding: resolved,
    });
    const { rerender } = render(
      <CodeReviewPane
        client={client}
        createFindingId={() => ids.finding as never}
        createOperationId={() => ids.operation as never}
        executionPolicy="full-access"
        findings={[finding()]}
        scope={scope}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Resolve" }));
    expect(await screen.findByText("Resolved")).toBeVisible();
    expect(screen.getByText("None open")).toBeVisible();

    rerender(
      <CodeReviewPane
        client={client}
        createFindingId={() => ids.finding as never}
        createOperationId={() => ids.operation as never}
        executionPolicy="full-access"
        findings={[resolved]}
        scope={scope}
      />,
    );
    expect(screen.getAllByText("Handle the failure")).toHaveLength(1);
  });
});

function finding(): CodeReviewFinding {
  const now = "2026-07-21T12:00:00.000Z" as never;
  return {
    id: ids.finding,
    threadId: ids.thread,
    checkoutId: ids.checkout,
    fileId: ids.file,
    path: "src/changed.ts",
    fileDigest: "d".repeat(64),
    location: { kind: "line", line: 14 },
    severity: "warning",
    author: { kind: "local-user", actorId: "local-user" },
    provenance: { kind: "manual" },
    summary: "Handle the failure",
    state: "open",
    version: 1,
    createdAt: now,
    updatedAt: now,
  } as never;
}

describe("the comment form on a picked line", () => {
  it("opens under the line with the keyboard before the host has recorded it", async () => {
    const host = document.body.appendChild(document.createElement("div"));
    const opener = document.body.appendChild(document.createElement("button"));
    opener.focus();
    const onCloseComment = vi.fn();
    render(
      <CodeReviewPane
        client={checkoutThreadClient()}
        comment={{ path: "src/changed.ts", side: "modified", line: 14 }}
        commentHost={host}
        createFindingId={() => ids.finding as never}
        createOperationId={() => ids.operation as never}
        executionPolicy="full-access"
        findings={[]}
        onCloseComment={onCloseComment}
        scope={scope}
      />,
    );
    const field = screen.getByRole("textbox", { name: "Comment on src/changed.ts, line 14" });
    expect(host).toContainElement(field);
    expect(field).toHaveFocus();
    fireEvent.change(field, { target: { value: "Handle the failure." } });
    // Nothing can be added until the host has its own record of the line.
    expect(screen.getByRole("button", { name: "Add comment" })).toBeDisabled();
    fireEvent.keyDown(field, { key: "Escape" });
    expect(onCloseComment).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onCloseComment).toHaveBeenCalled();
    expect(opener).toHaveFocus();
    host.remove();
    opener.remove();
  });
});
