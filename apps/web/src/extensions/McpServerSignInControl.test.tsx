import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { McpServerSignInView } from "@octant/contracts/extension-rpc";
import { describe, expect, it, vi } from "vitest";
import { McpServerSignInControl } from "./McpServerSignInControl";
import { createExtensionClient } from "@octant/client-runtime/extension-client";

const extensionId = "44000000-0000-4000-8000-000000000002";
const componentId = "mcp-docs";

/** A poll that answers only when the test has read what was on screen before it. */
function heldPoll() {
  const held = Promise.withResolvers<McpServerSignInView>();
  return {
    answer: held.promise,
    signedIn: () => held.resolve({ kind: "signed-in", issuer: "auth.example" }),
  };
}

describe("Sign in to a hosted server", () => {
  it("says one sign-in reaches every agent that can carry Octant's tools", async () => {
    render(
      <McpServerSignInControl
        client={{
          mcpServerSignIn: vi.fn(async () => ({ kind: "signed-out" }) as const),
        }}
        extensionId={extensionId}
        componentId={componentId}
        disabled={false}
      />,
    );
    expect(await screen.findByText("Not signed in")).toBeInTheDocument();
    expect(
      screen.getByText(/One sign-in here reaches every agent that can carry Octant's tools/),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/No token is written into those agents' own files/),
    ).toBeInTheDocument();
  });

  it("offers only explicit cleanup retry for an unconfirmed completed sign-out", async () => {
    const user = userEvent.setup();
    const pending = {
      kind: "sign-out-pending",
      message: "Restore the broker, then finish signing out.",
    } as const;
    const mcpServerSignIn = vi.fn(async (request: { kind: string }) =>
      request.kind === "sign-out" ? ({ kind: "signed-out" } as const) : pending,
    );
    render(
      <McpServerSignInControl
        client={{ mcpServerSignIn: mcpServerSignIn as never }}
        extensionId={extensionId}
        componentId={componentId}
        disabled={false}
      />,
    );
    await screen.findByRole("button", { name: "Finish signing out" });
    expect(screen.queryByRole("button", { name: "Sign in" })).toBeNull();
    await user.click(screen.getByRole("button", { name: "Finish signing out" }));
    await screen.findByRole("button", { name: "Sign in" });
    expect(mcpServerSignIn.mock.calls.map(([request]) => request.kind)).toEqual([
      "status",
      "sign-out",
    ]);
  });

  it("keeps completed-grant cleanup retry after the real client deadline and ignores late success", async () => {
    const held = Promise.withResolvers<Response>();
    let signOuts = 0;
    const client = createExtensionClient({
      baseUrl: "http://127.0.0.1:9",
      windowCapability: "synthetic-window",
      fetch: async (_url, init) => {
        const request = JSON.parse(String(init?.body));
        return request.kind === "status"
          ? Response.json({ kind: "signed-in", issuer: "fixture.example" })
          : ++signOuts === 1
            ? held.promise
            : Response.json({ kind: "signed-out" });
      },
    });
    render(
      <McpServerSignInControl
        client={client}
        componentId={componentId}
        extensionId={extensionId}
        disabled={false}
      />,
    );
    const button = await screen.findByRole("button", { name: "Sign out" });
    vi.useFakeTimers();
    try {
      fireEvent.click(button);
      await act(async () => {
        await vi.advanceTimersByTimeAsync(30_001);
      });
      expect(screen.getByRole("button", { name: "Finish signing out" })).toBeEnabled();
      expect(screen.queryByRole("button", { name: "Sign in" })).not.toBeInTheDocument();
      await act(async () => {
        held.resolve(Response.json({ kind: "signed-out" }));
        await held.promise;
      });
      expect(screen.getByRole("button", { name: "Finish signing out" })).toBeEnabled();
      fireEvent.click(screen.getByRole("button", { name: "Finish signing out" }));
      await act(async () => {
        await Promise.resolve();
      });
      expect(screen.getByText("Not signed in")).toBeInTheDocument();
      expect(signOuts).toBe(2);
    } finally {
      held.resolve(Response.json({ kind: "signed-out" }));
      vi.useRealTimers();
    }
  });

  it("does not schedule a poll into the generation of an interactive cancellation", async () => {
    vi.useFakeTimers();
    const cancel = Promise.withResolvers<McpServerSignInView>();
    const poll = Promise.withResolvers<McpServerSignInView>();
    const awaiting: McpServerSignInView = {
      kind: "awaiting-consent",
      attemptId: "55000000-0000-4000-8000-000000000001",
      authorizationUrl: "https://auth.example/authorize",
      expiresAt: "2026-11-02T01:00:00.000Z" as never,
    };
    const mcpServerSignIn = vi.fn(async (request: { kind: string }) =>
      request.kind === "status"
        ? awaiting
        : request.kind === "poll"
          ? poll.promise
          : cancel.promise,
    );
    try {
      render(
        <McpServerSignInControl
          client={{ mcpServerSignIn: mcpServerSignIn as never }}
          componentId={componentId}
          extensionId={extensionId}
          disabled={false}
          pollIntervalMs={50}
        />,
      );
      await act(async () => {
        await Promise.resolve();
      });
      fireEvent.click(screen.getByRole("button", { name: "Cancel sign-in" }));
      await act(async () => {
        await vi.advanceTimersByTimeAsync(51);
      });
      await act(async () => {
        cancel.resolve({ kind: "signed-out" });
        await cancel.promise;
      });
      expect(screen.getByText("Not signed in")).toBeInTheDocument();
      await act(async () => {
        poll.resolve({ kind: "signed-in", issuer: "reordered.example" });
        await poll.promise;
      });
      expect(screen.queryByText("Signed in through reordered.example")).not.toBeInTheDocument();
      expect(screen.getByText("Not signed in")).toBeInTheDocument();
      expect(mcpServerSignIn.mock.calls.some(([request]) => request.kind === "poll")).toBe(false);
    } finally {
      await act(async () => {
        cancel.resolve({ kind: "signed-out" });
        poll.resolve(awaiting);
        await Promise.all([cancel.promise, poll.promise]);
      });
      vi.useRealTimers();
    }
  });

  it("recovers a never-settling host Cancel through the real client deadline and ignores its late response", async () => {
    const held = Promise.withResolvers<Response>();
    let cancellations = 0;
    const awaiting = {
      kind: "awaiting-consent",
      attemptId: "55000000-0000-4000-8000-000000000001",
      authorizationUrl: "https://auth.example/authorize",
      expiresAt: "2026-11-02T01:00:00.000Z",
    };
    const client = createExtensionClient({
      baseUrl: "http://127.0.0.1:9",
      windowCapability: "synthetic-window",
      fetch: async (_url, init) => {
        const request = JSON.parse(String(init?.body));
        return request.kind === "status"
          ? Response.json(awaiting)
          : ++cancellations === 1
            ? held.promise
            : Response.json({ kind: "signed-out" });
      },
    });
    render(
      <McpServerSignInControl
        client={client}
        componentId={componentId}
        extensionId={extensionId}
        disabled={false}
        pollIntervalMs={60_000}
      />,
    );
    const cancel = await screen.findByRole("button", { name: "Cancel sign-in" });
    vi.useFakeTimers();
    try {
      fireEvent.click(cancel);
      expect(cancel).toBeDisabled();
      await act(async () => {
        await vi.advanceTimersByTimeAsync(30_001);
      });
      expect(screen.getByRole("button", { name: "Cancel sign-in" })).toBeEnabled();
      expect(screen.getByText(/cancellation is not confirmed/i)).toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "Sign in" })).not.toBeInTheDocument();
      await act(async () => {
        held.resolve(Response.json({ kind: "signed-in", issuer: "late.example" }));
        await held.promise;
      });
      expect(screen.queryByText("Signed in through late.example")).not.toBeInTheDocument();
      await act(async () => {
        fireEvent.click(screen.getByRole("button", { name: "Cancel sign-in" }));
      });
      expect(screen.getByText("Not signed in")).toBeInTheDocument();
      expect(cancellations).toBe(2);
    } finally {
      held.resolve(Response.json({ kind: "signed-out" }));
      vi.useRealTimers();
    }
  });
  it("checks an unavailable pending status without starting another consent flow", async () => {
    const user = userEvent.setup();
    let reads = 0;
    const mcpServerSignIn = vi.fn(async () =>
      reads++ === 0
        ? {
            kind: "status-unavailable",
            message: "Restore the broker, then check sign-in or cancel.",
          }
        : { kind: "signed-in", issuer: "auth.example" },
    );
    render(
      <McpServerSignInControl
        client={{ mcpServerSignIn: mcpServerSignIn as never }}
        componentId={componentId}
        extensionId={extensionId}
        disabled={false}
      />,
    );
    await user.click(await screen.findByRole("button", { name: "Check sign-in" }));
    expect(await screen.findByText("Signed in through auth.example")).toBeInTheDocument();
    expect(mcpServerSignIn.mock.calls).toHaveLength(2);
  });
  it("keeps Cancel enabled during a held background poll and ignores the late poll after cancellation", async () => {
    const user = userEvent.setup();
    const held = Promise.withResolvers<McpServerSignInView>();
    const awaiting: McpServerSignInView = {
      kind: "awaiting-consent",
      attemptId: "55000000-0000-4000-8000-000000000001",
      authorizationUrl: "https://auth.example/authorize",
      expiresAt: "2026-11-02T01:00:00.000Z" as never,
    };
    const mcpServerSignIn = vi.fn(async (request: { kind: string }) =>
      request.kind === "status"
        ? awaiting
        : request.kind === "poll"
          ? held.promise
          : { kind: "signed-out" },
    );
    render(
      <McpServerSignInControl
        client={{ mcpServerSignIn: mcpServerSignIn as never }}
        componentId={componentId}
        extensionId={extensionId}
        disabled={false}
        pollIntervalMs={1}
      />,
    );
    try {
      await waitFor(() =>
        expect(mcpServerSignIn.mock.calls.some(([request]) => request.kind === "poll")).toBe(true),
      );
      expect(screen.getByRole("button", { name: "Cancel sign-in" })).toBeEnabled();
      await user.click(screen.getByRole("button", { name: "Cancel sign-in" }));
      expect(await screen.findByText("Not signed in")).toBeInTheDocument();
      await act(async () => {
        held.resolve({ kind: "signed-in", issuer: "late.example" });
        await held.promise;
      });
      expect(screen.queryByText("Signed in through late.example")).not.toBeInTheDocument();
      expect(screen.getByText("Not signed in")).toBeInTheDocument();
    } finally {
      await act(async () => {
        held.resolve(awaiting);
        await held.promise;
      });
    }
  });
  it("offers explicit cancellation and keeps an unavailable cancellation retry separate from new consent", async () => {
    const user = userEvent.setup();
    const views: McpServerSignInView[] = [
      {
        kind: "awaiting-consent",
        attemptId: "55000000-0000-4000-8000-000000000001",
        authorizationUrl: "https://auth.example/authorize",
        expiresAt: "2026-11-02T01:00:00.000Z" as never,
      },
      { kind: "cancel-pending", message: "Cancellation is not confirmed. Try again." },
      { kind: "signed-out" },
    ];
    const mcpServerSignIn = vi.fn(async () => views.shift() ?? { kind: "signed-out" });
    render(
      <McpServerSignInControl
        client={{ mcpServerSignIn: mcpServerSignIn as never }}
        componentId={componentId}
        extensionId={extensionId}
        disabled={false}
        pollIntervalMs={60_000}
      />,
    );
    await user.click(await screen.findByRole("button", { name: "Cancel sign-in" }));
    expect(
      await screen.findByText("Cancellation is not confirmed. Try again."),
    ).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Sign in" })).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Open the sign-in page" })).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Cancel sign-in" }));
    expect(await screen.findByText("Not signed in")).toBeInTheDocument();
    expect(mcpServerSignIn.mock.calls.slice(1)).toEqual([
      [{ kind: "sign-out", extensionId, componentId }],
      [{ kind: "sign-out", extensionId, componentId }],
    ]);
  });
  it("starts a sign-in, links to the page, keeps asking until it is done, and offers Sign out", async () => {
    const user = userEvent.setup();
    const views: McpServerSignInView[] = [
      { kind: "signed-out" },
      {
        kind: "awaiting-consent",
        attemptId: "55000000-0000-4000-8000-000000000001",
        authorizationUrl: "https://auth.example/authorize?x=1",
        expiresAt: "2026-10-20T12:10:00.000Z" as never,
      },
    ];
    const { answer, signedIn } = heldPoll();
    const mcpServerSignIn = vi.fn(async (request: { kind: string }) =>
      request.kind === "poll" ? answer : (views.shift() ?? { kind: "signed-out" }),
    );
    render(
      <McpServerSignInControl
        client={{ mcpServerSignIn: mcpServerSignIn as never }}
        componentId={componentId}
        disabled={false}
        extensionId={extensionId}
        pollIntervalMs={10}
      />,
    );
    expect(await screen.findByText("Not signed in")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Sign in" }));
    expect(await screen.findByRole("link", { name: "Open the sign-in page" })).toHaveAttribute(
      "href",
      "https://auth.example/authorize?x=1",
    );
    signedIn();
    expect(await screen.findByText("Signed in through auth.example")).toBeInTheDocument();
    expect(mcpServerSignIn).toHaveBeenNthCalledWith(3, {
      kind: "poll",
      extensionId,
      componentId,
      attemptId: "55000000-0000-4000-8000-000000000001",
    });
    await user.click(screen.getByRole("button", { name: "Sign out" }));
    expect(await screen.findByText("Not signed in")).toBeInTheDocument();
    expect(mcpServerSignIn).toHaveBeenLastCalledWith({
      kind: "sign-out",
      extensionId,
      componentId,
    });
  });

  it("shows nothing for a command server and the host's refusal for one that cannot register", async () => {
    const { container } = render(
      <McpServerSignInControl
        client={{ mcpServerSignIn: async () => ({ kind: "not-applicable" }) }}
        componentId={componentId}
        disabled={false}
        extensionId={extensionId}
      />,
    );
    await waitFor(() => expect(container).toBeEmptyDOMElement());

    render(
      <McpServerSignInControl
        client={{
          mcpServerSignIn: async () => ({
            kind: "refused",
            reason: "client-registration-unavailable",
            message: "This server's sign-in needs a client id Octant cannot register for itself.",
          }),
        }}
        componentId={componentId}
        disabled={false}
        extensionId={extensionId}
      />,
    );
    expect(
      await screen.findByText(
        "This server's sign-in needs a client id Octant cannot register for itself.",
      ),
    ).toBeInTheDocument();
  });

  it("shows the issuer host, user code, and verification link for a device-code sign-in and polls until signed in", async () => {
    const user = userEvent.setup();
    const views: McpServerSignInView[] = [
      { kind: "signed-out" },
      {
        kind: "awaiting-device-code",
        attemptId: "55000000-0000-4000-8000-000000000008",
        issuerHost: "auth.example",
        verificationUri: "https://auth.example/device",
        verificationUriComplete: "https://auth.example/device?user_code=WXYZ-1234",
        userCode: "WXYZ-1234",
        expiresAt: "2026-11-20T12:10:00.000Z" as never,
      },
    ];
    const { answer, signedIn } = heldPoll();
    const mcpServerSignIn = vi.fn(async (request: { kind: string }) =>
      request.kind === "poll" ? answer : views.shift(),
    );
    render(
      <McpServerSignInControl
        client={{ mcpServerSignIn: mcpServerSignIn as never }}
        componentId={componentId}
        disabled={false}
        extensionId={extensionId}
        pollIntervalMs={10}
      />,
    );
    await user.click(await screen.findByRole("button", { name: "Sign in" }));
    expect(await screen.findByText("WXYZ-1234")).toBeInTheDocument();
    expect(screen.getByText(/Confirm this code at auth\.example/)).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: "Open verification page (https://auth.example/device)" }),
    ).toHaveAttribute("href", "https://auth.example/device?user_code=WXYZ-1234");
    signedIn();
    expect(await screen.findByText("Signed in through auth.example")).toBeInTheDocument();
  });

  it("lets a paired device paste the callback address for a relayable attempt, surfaces retry feedback, and finishes sign-in", async () => {
    const user = userEvent.setup();
    const attemptId = "55000000-0000-4000-8000-000000000009";
    const mcpServerSignIn = vi.fn(async (request: { kind: string }) =>
      request.kind === "status"
        ? { kind: "signed-out" as const }
        : {
            kind: "awaiting-consent" as const,
            attemptId,
            flow: "relay" as const,
            relayable: true,
            authorizationUrl: "https://auth.example/authorize?state=abc",
            expiresAt: "2026-11-20T12:10:00.000Z" as never,
          },
    );
    const relayResults = [
      {
        kind: "retry" as const,
        remainingAttempts: 2 as const,
        message: "That callback address did not match this sign-in attempt.",
      },
      { kind: "signed-in" as const, issuer: "auth.example" },
    ];
    const relayMcpServerSignIn = vi.fn(
      async () => relayResults.shift() ?? { kind: "signed-in" as const, issuer: "auth.example" },
    );
    render(
      <McpServerSignInControl
        client={{
          mcpServerSignIn: mcpServerSignIn as never,
          relayMcpServerSignIn: relayMcpServerSignIn as never,
        }}
        componentId={componentId}
        disabled={false}
        extensionId={extensionId}
        pollIntervalMs={60_000}
      />,
    );
    await user.click(await screen.findByRole("button", { name: "Sign in" }));
    const input = await screen.findByLabelText("Callback address");
    // It carries the sign-in's code, so Settings never keeps it as unsaved text.
    expect(input).toHaveAttribute("data-secret");
    await user.type(input, "http://127.0.0.1:43125/oauth/callback?code=bad&state=wrong");
    await user.click(screen.getByRole("button", { name: "Finish sign-in" }));
    expect(
      await screen.findByText("That callback address did not match this sign-in attempt."),
    ).toBeInTheDocument();
    expect(input).toHaveValue("");

    await user.type(input, "http://127.0.0.1:43125/oauth/callback?code=good&state=abc");
    await user.click(screen.getByRole("button", { name: "Finish sign-in" }));
    expect(await screen.findByText("Signed in through auth.example")).toBeInTheDocument();
    expect(relayMcpServerSignIn).toHaveBeenNthCalledWith(2, {
      attemptId,
      callbackUrl: "http://127.0.0.1:43125/oauth/callback?code=good&state=abc",
    });
  });

  it("resumes polling after a relay retry response and after a lost relay transport error", async () => {
    const user = userEvent.setup();
    const attemptId = "55000000-0000-4000-8000-000000000010";
    const awaiting: McpServerSignInView = {
      kind: "awaiting-consent",
      attemptId,
      flow: "relay",
      relayable: true,
      authorizationUrl: "https://auth.example/authorize?state=abc",
      expiresAt: "2026-11-20T12:10:00.000Z" as never,
    };

    // Case 1: retry response resumes polling and observes expiry.
    let retrySubmitted = false;
    const retrySignIn = vi.fn(async (request: { kind: string }) => {
      if (request.kind === "status") return { kind: "signed-out" as const };
      if (request.kind === "begin") return awaiting;
      return retrySubmitted
        ? {
            kind: "refused" as const,
            reason: "timeout" as const,
            message: "The sign-in page was not completed in time.",
          }
        : awaiting;
    });
    const retryRelay = vi.fn(async () => {
      retrySubmitted = true;
      return {
        kind: "retry" as const,
        remainingAttempts: 2 as const,
        message: "That callback address did not match this sign-in attempt.",
      };
    });
    const first = render(
      <McpServerSignInControl
        client={{
          mcpServerSignIn: retrySignIn as never,
          relayMcpServerSignIn: retryRelay as never,
        }}
        componentId={componentId}
        disabled={false}
        extensionId={extensionId}
        pollIntervalMs={15}
      />,
    );
    await user.click(await screen.findByRole("button", { name: "Sign in" }));
    await user.type(
      await screen.findByLabelText("Callback address"),
      "http://127.0.0.1:43125/oauth/callback?code=bad&state=wrong",
    );
    await user.click(screen.getByRole("button", { name: "Finish sign-in" }));
    expect(
      await screen.findByText("The sign-in page was not completed in time."),
    ).toBeInTheDocument();
    first.unmount();

    // Case 2: thrown/lost relay transport error resumes polling and discovers signed-in completion.
    let lostSubmitted = false;
    const lostSignIn = vi.fn(async (request: { kind: string }) => {
      if (request.kind === "status") return { kind: "signed-out" as const };
      if (request.kind === "begin") return awaiting;
      return lostSubmitted ? { kind: "signed-in" as const, issuer: "auth.example" } : awaiting;
    });
    const lostRelay = vi.fn(async () => {
      lostSubmitted = true;
      throw new Error("connection lost");
    });
    render(
      <McpServerSignInControl
        client={{
          mcpServerSignIn: lostSignIn as never,
          relayMcpServerSignIn: lostRelay as never,
        }}
        componentId={componentId}
        disabled={false}
        extensionId={extensionId}
        pollIntervalMs={15}
      />,
    );
    await user.click(await screen.findByRole("button", { name: "Sign in" }));
    await user.type(
      await screen.findByLabelText("Callback address"),
      "http://127.0.0.1:43125/oauth/callback?code=good&state=abc",
    );
    await user.click(screen.getByRole("button", { name: "Finish sign-in" }));
    expect(await screen.findByText("Signed in through auth.example")).toBeInTheDocument();
  });

  it("omits the Requested permission line when a registered connector declares no fixed scopes", async () => {
    const mcpServerSignIn = vi.fn(async () => ({ kind: "signed-out" as const }));
    render(
      <McpServerSignInControl
        client={{ mcpServerSignIn: mcpServerSignIn as never }}
        componentId={componentId}
        disabled={false}
        extensionId={extensionId}
        registration={{
          guideUrl: "https://developers.hubspot.com/docs/apps",
          requestedScopes: [],
          permissionNotice: "Can read and write CRM data allowed by your HubSpot permissions.",
        }}
      />,
    );
    expect(await screen.findByText("Not signed in")).toBeInTheDocument();
    expect(screen.queryByText(/Requested permission:/)).not.toBeInTheDocument();
    expect(
      screen.getByText("Can read and write CRM data allowed by your HubSpot permissions."),
    ).toBeVisible();
  });

  it("shows both read-write and read-only scopes when a connector offers both sign-in modes", async () => {
    const mcpServerSignIn = vi.fn(async () => ({ kind: "signed-out" as const }));
    render(
      <McpServerSignInControl
        client={{ mcpServerSignIn: mcpServerSignIn as never }}
        componentId={componentId}
        disabled={false}
        extensionId={extensionId}
        googleWriteLabel="Read mail, create drafts and send"
        registration={{
          guideUrl: "https://developers.google.com/workspace/guides/configure-mcp-servers",
          requestedScopes: ["https://www.googleapis.com/auth/gmail.readonly"],
          writeRequestedScopes: [
            "https://www.googleapis.com/auth/gmail.readonly",
            "https://www.googleapis.com/auth/gmail.compose",
          ],
          permissionNotice:
            "Google requires a Cloud project and an OAuth client for an AI agent. Choose read-write or read-only access when signing in.",
        }}
      />,
    );
    expect(
      await screen.findByText(
        "Read-write permission: https://www.googleapis.com/auth/gmail.readonly, https://www.googleapis.com/auth/gmail.compose",
      ),
    ).toBeVisible();
    expect(
      screen.getByText("Read-only permission: https://www.googleapis.com/auth/gmail.readonly"),
    ).toBeVisible();
    expect(screen.queryByText(/^Requested permission:/)).not.toBeInTheDocument();
  });
});
