import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import type {
  AgentGrantClient,
  AgentSignInClient,
} from "@octant/client-runtime/agent-grant-client";
import {
  DEFAULT_AGENT_GRANT_LIMITS,
  decodeAgentGrant,
  decodeAgentOAuthSignInAnswer,
  type AgentGrantView,
  type AgentOAuthSignInAnswer,
} from "@octant/contracts";
import { AgentSignInApproval } from "./AgentSignInApproval";

const grantId = "63000000-0000-4000-8000-000000000001";
const requestId = "a".repeat(22);
const grant = decodeAgentGrant({
  grantId,
  scopeId: "63000000-0000-4000-8000-000000000003",
  name: "Home bot",
  scope: {
    projects: [],
    modes: ["chat"],
    highestLevel: "ask-first",
    threads: "own",
    tools: ["start_work"],
    limits: DEFAULT_AGENT_GRANT_LIMITS,
    direct: false,
  },
  state: "active",
  generation: 1,
  keys: [],
  createdAt: "2026-11-11T10:00:00.000Z",
  expiresAt: "2026-12-11T10:00:00.000Z",
});
const view: AgentGrantView = {
  grant,
  pendingClaims: [],
  directKey: false,
  threadsStarted: 0,
  turnsToday: 0,
};

const pending = (returnsToThisComputer: boolean): AgentOAuthSignInAnswer =>
  decodeAgentOAuthSignInAnswer({
    kind: "request",
    request: {
      requestId,
      clientName: "Claude Code",
      returnAddress: returnsToThisComputer
        ? "http://127.0.0.1:53124/callback"
        : "https://agent.example.org/callback",
      returnsToThisComputer,
      origin: "https://mac.tail1234.ts.net:8443",
      originKind: "tailscale",
      expiresAt: "2026-11-11T10:05:00.000Z",
    },
  });

function setup(first: AgentOAuthSignInAnswer, canApprove: boolean) {
  const redirect = decodeAgentOAuthSignInAnswer({
    kind: "redirect",
    url: "http://127.0.0.1:53124/callback?code=x",
  });
  const signIns: AgentSignInClient = {
    read: vi.fn(async () => first),
    deny: vi.fn(async () => redirect),
    approve: vi.fn(async () => redirect),
  };
  const grants: AgentGrantClient = {
    grants: async () => ({ kind: "grants", grants: [view] }),
    threads: async () => ({ threads: [] }),
    revoke: async () => ({ kind: "done" }),
    command: async () => ({ kind: "done" }),
  };
  const navigate = vi.fn();
  const onNewGrant = vi.fn();
  render(
    <AgentSignInApproval
      canApprove={canApprove}
      grants={grants}
      navigate={navigate}
      onNewGrant={onNewGrant}
      requestId={requestId}
      signIns={signIns}
    />,
  );
  return { signIns, navigate, onNewGrant };
}

describe("Sign in an app from a paired browser", () => {
  it("lets a browser at Full approve a sign-in for a chosen grant and follows the returned address", async () => {
    const { signIns, navigate } = setup(pending(true), true);
    expect(await screen.findByText(/calls itself Claude Code/)).toBeVisible();
    expect(screen.getByText(/http:\/\/127\.0\.0\.1:53124\/callback/)).toBeVisible();
    expect(screen.queryByText(/not on this computer/)).toBeNull();
    await userEvent.click(await screen.findByRole("button", { name: "Approve" }));
    await waitFor(() => expect(signIns.approve).toHaveBeenCalledWith(requestId, grantId));
    expect(navigate).toHaveBeenCalledWith("http://127.0.0.1:53124/callback?code=x");
  });

  it("lets a browser at Full deny a sign-in and offers a new grant", async () => {
    const { signIns, navigate, onNewGrant } = setup(pending(true), true);
    await userEvent.click(await screen.findByRole("button", { name: "Deny" }));
    await waitFor(() => expect(signIns.deny).toHaveBeenCalledWith(requestId));
    expect(navigate).toHaveBeenCalled();
    await userEvent.click(screen.getByRole("button", { name: "New grant…" }));
    expect(onNewGrant).toHaveBeenCalled();
  });

  it("marks a return address that is not on this computer", async () => {
    setup(pending(false), true);
    expect(await screen.findByText(/This address is not on this computer/)).toBeVisible();
  });

  it("offers a Read only browser nothing but Deny", async () => {
    const { signIns } = setup(pending(true), false);
    await screen.findByRole("button", { name: "Deny" });
    expect(screen.queryByRole("button", { name: "Approve" })).toBeNull();
    expect(screen.queryByRole("button", { name: "New grant…" })).toBeNull();
    expect(signIns.approve).not.toHaveBeenCalled();
  });

  it("says plainly when the sign-in expired or is unknown", async () => {
    setup(
      decodeAgentOAuthSignInAnswer({
        kind: "refused",
        reason: "not-found",
        message: "That sign-in has expired. Start it again in the app.",
      }),
      true,
    );
    expect(
      await screen.findByText("That sign-in has expired. Start it again in the app."),
    ).toBeVisible();
    expect(screen.queryByRole("button", { name: "Approve" })).toBeNull();
  });
});
