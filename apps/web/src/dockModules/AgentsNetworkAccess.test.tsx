import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Schema } from "effect";
import { ToolEgressThreadView } from "@octant/contracts";
import { describe, expect, it, vi } from "vitest";
import { AgentsNetworkAccess } from "./AgentsNetworkAccess";

const THREAD = "6f1c2a52-8d0e-4c55-9c1f-0c9d1b8e7a10";

function threadView(proposals: number, rules: number) {
  return Schema.decodeUnknownSync(ToolEgressThreadView)({
    threadId: THREAD,
    projectId: "1b2c3d4e-5f60-4a1b-8c2d-3e4f5a6b7c8d",
    enforced: true,
    learnMode: true,
    threadTainted: false,
    projectGrant: "allowed",
    threadRules: Array.from({ length: rules }, (_, index) => ({
      ruleId: `2b2c3d4e-5f60-4a1b-8c2d-3e4f5a6b7c${String(index).padStart(2, "0")}`,
      scope: "thread",
      host: `registry${String(index)}.example.com`,
      port: 443,
      expiresAt: new Date(Date.now() + 3_600_000).toISOString(),
      grantedAt: new Date().toISOString(),
      grantedBy: "local-window",
    })),
    projectRules: [],
    proposals: Array.from({ length: proposals }, (_, index) => ({
      proposalId: `3b2c3d4e-5f60-4a1b-8c2d-3e4f5a6b7c${String(index).padStart(2, "0")}`,
      host: `cdn${String(index)}.example.com`,
      port: 443,
      reason: "no-rule",
      attempts: 1,
      raisedAt: new Date().toISOString(),
      threadTainted: false,
    })),
  });
}

describe("the Agents panel's network access row", () => {
  it("says a host waits for an answer and opens the thread's rules in a dialog", async () => {
    const user = userEvent.setup();
    const view = threadView(1, 2);
    const client = { egress: vi.fn(async () => view), egressCommand: vi.fn() };
    render(<AgentsNetworkAccess client={client} refreshIntervalMs={60_000} threadId={THREAD} />);
    const row = await screen.findByRole("button", { name: /Network access/ });
    expect(row).toHaveTextContent("1 host waits for your answer");
    await user.click(row);
    const dialog = await screen.findByRole("dialog", { name: "Network access" });
    expect(await within(dialog).findByText("cdn0.example.com")).toBeVisible();
    // The one answer stands in the shared footer, as the solid answer.
    const done = within(dialog).getByRole("button", { name: "Done" });
    expect(done.closest(".octant-dialog__actions")).not.toBeNull();
    expect(done).toHaveAttribute("data-variant", "solid");
    await user.click(done);
    expect(screen.queryByRole("dialog", { name: "Network access" })).toBeNull();
  });

  it("counts the allowed hosts when nothing waits", async () => {
    const view = threadView(0, 2);
    const client = { egress: vi.fn(async () => view), egressCommand: vi.fn() };
    render(<AgentsNetworkAccess client={client} refreshIntervalMs={60_000} threadId={THREAD} />);
    expect(await screen.findByRole("button", { name: /Network access/ })).toHaveTextContent(
      "2 hosts allowed",
    );
  });
});
