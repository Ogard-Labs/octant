import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { CredentialRequestCard as Card } from "@octant/contracts/credential-request";
import { writeHideAccountIdentities } from "../privacy/hideAccountIdentities";
import { AskStack } from "../ui/base/OctantApprovalCard";
import { CredentialRequestCard } from "./CredentialRequestCard";
import { CredentialRequestResults, CredentialRequests } from "./CredentialRequests";
import { OnePasswordThreadAction } from "./OnePasswordThreadAction";

const card: Card = {
  id: "00000000-0000-4000-8000-000000000001",
  threadId: "thread",
  label: "Linear API token",
  reason: "Check that this token can access your Linear account.",
  consumer: "Linear",
  destination: "https://api.linear.app",
  actionLabel: "Check access",
  state: "pending",
};
describe("credential card", () => {
  it("asks as a sign-in, with where it goes and Decline before its action, which comes last in the accent", () => {
    render(<CredentialRequestCard card={card} answer={async () => true} />);
    const form = screen.getByRole("form", { name: "Linear API token" });
    expect(form).toHaveTextContent(/^Sign-in/);
    expect(within(form).getByText("https://api.linear.app · One use")).toBeInTheDocument();
    const answers = Array.from(form.querySelectorAll("[data-ask-answer]"));
    expect(
      answers.map((button) => [button.textContent, button.getAttribute("data-variant")]),
    ).toEqual([
      ["Decline", "secondary"],
      ["Check access", "ask"],
    ]);
  });
  it("submits from the keyboard once and clears the masked input", async () => {
    const user = userEvent.setup();
    const answer = vi.fn(async () => true);
    render(<CredentialRequestCard card={card} answer={answer} />);
    const input = screen.getByLabelText("Linear API token", { selector: "input" });
    expect(input).toHaveAttribute("type", "password");
    await user.type(input, "private-token{Enter}");
    await waitFor(() => expect(answer).toHaveBeenCalledTimes(1));
    expect(answer).toHaveBeenCalledWith({ id: card.id, action: "allow", secret: "private-token" });
    expect(input).toHaveValue("");
    expect(screen.queryByText("private-token")).not.toBeInTheDocument();
  });
  it("declines without sending the draft secret", async () => {
    const user = userEvent.setup();
    const answer = vi.fn(async () => true);
    render(<CredentialRequestCard card={card} answer={answer} />);
    await user.type(
      screen.getByLabelText("Linear API token", { selector: "input" }),
      "private-token",
    );
    await user.click(screen.getByRole("button", { name: "Decline" }));
    expect(answer).toHaveBeenCalledWith({ id: card.id, action: "decline" });
  });
  it("does not replay an uncertain submission and collapses when the host settles it", async () => {
    const user = userEvent.setup();
    const answer = vi.fn(async () => {
      throw new Error("private-token");
    });
    const view = render(<CredentialRequestCard card={card} answer={answer} />);
    await user.type(
      screen.getByLabelText("Linear API token", { selector: "input" }),
      "private-token",
    );
    await user.click(screen.getByRole("button", { name: "Check access" }));
    expect(await screen.findByRole("alert")).not.toHaveTextContent("private-token");
    expect(answer).toHaveBeenCalledTimes(1);
    view.rerender(<CredentialRequestCard card={{ ...card, state: "used" }} answer={answer} />);
    expect(
      screen.queryByLabelText("Linear API token", { selector: "input" }),
    ).not.toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent("Token not saved");
  });
  it("lets the person reveal a token and masks it again on submission", async () => {
    const user = userEvent.setup();
    render(<CredentialRequestCard card={card} answer={async () => true} />);
    const input = screen.getByLabelText("Linear API token", { selector: "input" });
    await user.type(input, "dummy-token");
    await user.click(screen.getByRole("button", { name: "Show token" }));
    expect(input).toHaveAttribute("type", "text");
    await user.click(screen.getByRole("button", { name: "Check access" }));
    expect(input).toHaveAttribute("type", "password");
    expect(input).toHaveValue("");
  });
  it("keeps an accepted submission disabled until the host publishes its outcome", async () => {
    const user = userEvent.setup();
    render(<CredentialRequestCard card={card} answer={async () => true} />);
    const input = screen.getByLabelText("Linear API token", { selector: "input" });
    await user.type(input, "dummy-token{Enter}");
    expect(input).toBeDisabled();
    expect(screen.getByRole("button", { name: "Check access" })).toBeDisabled();
    expect(screen.getByRole("status")).toHaveTextContent("Waiting for confirmation");
  });
});

it("submits a linked reference without sending the discarded manual token", async () => {
  const user = userEvent.setup();
  const answer = vi.fn(async () => true);
  render(<CredentialRequestCard card={card} answer={answer} />);
  await user.type(
    screen.getByLabelText("Linear API token", { selector: "input" }),
    "discarded-token",
  );
  await user.click(screen.getByRole("button", { name: "Use 1Password reference" }));
  await user.type(
    screen.getByLabelText("1Password field reference"),
    "op://Private/Linear/credential",
  );
  await user.click(screen.getByRole("button", { name: "Check access" }));
  expect(answer).toHaveBeenCalledWith({
    id: card.id,
    action: "allow-linked",
    store: "onepassword",
    reference: "op://Private/Linear/credential",
  });
  expect(answer).toHaveBeenCalledTimes(1);
  expect(screen.getByLabelText("1Password field reference")).toHaveValue("");
});
it("explains a locked store without showing a value or replaying the request", () => {
  const answer = vi.fn();
  render(
    <CredentialRequestCard
      card={{ ...card, state: "failed", failure: "locked" }}
      answer={answer}
    />,
  );
  expect(screen.getByRole("status")).toHaveTextContent("Unlock 1Password");
  expect(answer).not.toHaveBeenCalled();
});

it("explains an invalid managed token separately from locked and keeps rate-limit copy service-neutral", () => {
  const { rerender } = render(
    <CredentialRequestCard
      card={{ ...card, state: "failed", failure: "invalid-token" }}
      answer={vi.fn()}
    />,
  );
  expect(screen.getByRole("status")).toHaveTextContent("service account token was rejected");
  expect(screen.getByRole("status")).not.toHaveTextContent("Unlock 1Password");

  rerender(
    <CredentialRequestCard
      card={{ ...card, state: "failed", failure: "rate-limited" }}
      answer={vi.fn()}
    />,
  );
  expect(screen.getByRole("status")).toHaveTextContent("The request was rate-limited");
  expect(screen.getByRole("status")).not.toHaveTextContent("1Password");
});

describe("a thread's credential requests", () => {
  const place = { threadId: "thread", serverUrl: "http://127.0.0.1:1", windowCapability: "cap" };
  const used: Card = { ...card, id: "00000000-0000-4000-8000-000000000002", state: "used" };
  afterEach(() => vi.unstubAllGlobals());

  it("stands the waiting card above the composer and leaves what became of an answered one in the conversation", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => Response.json({ requests: [used, card] })),
    );
    render(
      <>
        <section aria-label="Conversation">
          <CredentialRequestResults {...place} />
        </section>
        <AskStack>
          <CredentialRequests {...place} />
        </AskStack>
      </>,
    );
    const stack = screen.getByRole("group", { name: "Waiting on you" });
    const conversation = screen.getByRole("region", { name: "Conversation" });
    expect(await within(stack).findByRole("form", { name: "Linear API token" })).toBeVisible();
    expect(within(stack).queryByRole("status")).not.toBeInTheDocument();
    expect(await within(conversation).findByRole("status")).toHaveTextContent("Token not saved");
    expect(within(conversation).queryByRole("form")).not.toBeInTheDocument();
  });

  it("asks this computer's host once for both, and offers no card while it cannot be reached", async () => {
    vi.useFakeTimers();
    try {
      let reachable = true;
      const fetch = vi.fn(async (_url: string, _init?: RequestInit) =>
        reachable ? Response.json({ requests: [used, card] }) : new Response(null, { status: 503 }),
      );
      vi.stubGlobal("fetch", fetch);
      render(
        <>
          <CredentialRequestResults {...place} />
          <CredentialRequests {...place} />
        </>,
      );
      await vi.advanceTimersByTimeAsync(2_500);
      // Once a second for the two of them, not twice.
      expect(fetch.mock.calls.map(([url, init]) => [url, init?.headers])).toEqual(
        Array.from({ length: 3 }, () => [
          "http://127.0.0.1:1/api/credential-requests?threadId=thread",
          { "x-octant-window-capability": "cap" },
        ]),
      );
      expect(screen.getByRole("form", { name: "Linear API token" })).toBeInTheDocument();
      reachable = false;
      await vi.advanceTimersByTimeAsync(1_000);
      expect(screen.queryByRole("form")).not.toBeInTheDocument();
      expect(screen.getByRole("status")).toHaveTextContent(
        "Credential request status is unavailable. Reconnecting…",
      );
    } finally {
      vi.useRealTimers();
    }
  });

  it("renders and submits one-use credential cards over a paired session port without a window capability header", async () => {
    const user = userEvent.setup();
    let settled = false;
    const pairedFetch = vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => {
      if (init?.method === "POST") {
        settled = true;
        return Response.json({ status: "accepted" });
      }
      return Response.json({ requests: [settled ? { ...card, state: "used" as const } : card] });
    });
    const paired = { baseUrl: "http://127.0.0.1", fetch: pairedFetch };
    render(
      <>
        <section aria-label="Conversation">
          <CredentialRequestResults threadId="paired-thread" paired={paired} />
        </section>
        <AskStack>
          <CredentialRequests threadId="paired-thread" paired={paired} />
        </AskStack>
      </>,
    );

    const stack = screen.getByRole("group", { name: "Waiting on you" });
    const form = await within(stack).findByRole("form", { name: "Linear API token" });
    const input = within(form).getByLabelText("Linear API token");
    await user.type(input, "paired-browser-secret");
    await user.click(within(form).getByRole("button", { name: "Check access" }));

    const conversation = screen.getByRole("region", { name: "Conversation" });
    expect(await within(conversation).findByRole("status")).toHaveTextContent("Token not saved");
    const postCall = pairedFetch.mock.calls.find(([, init]) => init?.method === "POST");
    expect(postCall?.[0]).toBe("http://127.0.0.1/api/credential-requests");
    expect(new Headers(postCall?.[1]?.headers).has("x-octant-window-capability")).toBe(false);
    expect(JSON.parse(String(postCall?.[1]?.body))).toEqual({
      id: card.id,
      action: "allow",
      secret: "paired-browser-secret",
    });
  });
});

describe("managed 1Password cards, Broadcast masking, and person-initiated thread actions", () => {
  afterEach(() => {
    writeHideAccountIdentities(false);
    vi.unstubAllGlobals();
  });

  const managedCard: Card = {
    ...card,
    hostLabel: "Office Studio Mac",
    managedBindings: [
      {
        bindingId: "00000000-0000-4000-8000-0000000000a1",
        displayName: "Work Linear",
        bindingRevision: "rev-1",
        hostLabel: "Office Studio Mac",
      },
      {
        bindingId: "00000000-0000-4000-8000-0000000000a2",
        displayName: "Personal Linear",
        bindingRevision: "rev-2",
        hostLabel: "Office Studio Mac",
      },
    ],
  };

  it("defaults to managed bindings, submits allow-managed for the chosen opaque account, and allows switching to manual or CLI", async () => {
    const user = userEvent.setup();
    const answer = vi.fn(async () => true);
    render(<CredentialRequestCard card={managedCard} answer={answer} />);

    expect(
      screen.getByText("https://api.linear.app · on Office Studio Mac · One use"),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Allow once" })).toBeEnabled();

    await user.click(screen.getByLabelText("Personal Linear"));
    await user.click(screen.getByRole("button", { name: "Allow once" }));

    expect(answer).toHaveBeenCalledWith({
      id: managedCard.id,
      action: "allow-managed",
      bindingId: "00000000-0000-4000-8000-0000000000a2",
      bindingRevision: "rev-2",
    });
  });

  it("does not silently switch accounts when a refreshed card drops or updates the selected binding", async () => {
    const user = userEvent.setup();
    const answer = vi.fn(async () => true);
    const { rerender } = render(<CredentialRequestCard card={managedCard} answer={answer} />);

    await user.click(screen.getByLabelText("Personal Linear"));
    expect(screen.getByRole("button", { name: "Allow once" })).toBeEnabled();

    // Refresh drops Personal Linear, leaving only Work Linear: must not silently select Work Linear.
    const onlyWork: Card = {
      ...managedCard,
      managedBindings: [managedCard.managedBindings![0]!],
    };
    rerender(<CredentialRequestCard card={onlyWork} answer={answer} />);
    expect(screen.getByRole("button", { name: "Allow once" })).toBeDisabled();
    expect(screen.getByLabelText("Work Linear")).not.toBeChecked();
    expect(
      screen.getByText(/selected account changed or is no longer available/i),
    ).toBeInTheDocument();

    // Explicitly selecting Work Linear re-enables Allow once.
    await user.click(screen.getByLabelText("Work Linear"));
    expect(screen.getByRole("button", { name: "Allow once" })).toBeEnabled();

    // Changing Work Linear's revision also requires fresh selection.
    const updatedRevision: Card = {
      ...managedCard,
      managedBindings: [{ ...managedCard.managedBindings![0]!, bindingRevision: "rev-99" }],
    };
    rerender(<CredentialRequestCard card={updatedRevision} answer={answer} />);
    expect(screen.getByRole("button", { name: "Allow once" })).toBeDisabled();
    expect(answer).not.toHaveBeenCalled();
  });

  it("blocks Enter on managed Allow once while preserving Space activation and manual-input Enter submit, and avoids duplicate title IDs", async () => {
    const user = userEvent.setup();
    const answer = vi.fn(async () => true);
    const { container } = render(<CredentialRequestCard card={managedCard} answer={answer} />);

    // Title ID appears once (on AskCardHead only).
    const form = screen.getByRole("form", { name: "Linear API token" });
    const titleId = form.getAttribute("aria-labelledby");
    expect(titleId).toBeTruthy();
    expect(container.querySelectorAll(`[id="${titleId}"]`)).toHaveLength(1);

    // Enter on focused Allow once must NOT submit managed approval; Space does.
    const allowButton = screen.getByRole("button", { name: "Allow once" });
    allowButton.focus();
    await user.keyboard("{Enter}");
    expect(answer).not.toHaveBeenCalled();

    // Enter on a managed radio input must also NOT submit the form.
    const radio = screen.getByLabelText("Work Linear");
    radio.focus();
    await user.keyboard("{Enter}");
    expect(answer).not.toHaveBeenCalled();

    allowButton.focus();
    await user.keyboard(" ");
    expect(answer).toHaveBeenCalledTimes(1);
    expect(answer).toHaveBeenCalledWith({
      id: managedCard.id,
      action: "allow-managed",
      bindingId: "00000000-0000-4000-8000-0000000000a1",
      bindingRevision: "rev-1",
    });

    // Written manual input still submits on Enter.
    const manualAnswer = vi.fn(async () => true);
    const manualView = render(<CredentialRequestCard card={card} answer={manualAnswer} />);
    const input = within(manualView.container).getByLabelText("Linear API token", {
      selector: "input",
    });
    await user.type(input, "manual-token{Enter}");
    expect(manualAnswer).toHaveBeenCalledWith({
      id: card.id,
      action: "allow",
      secret: "manual-token",
    });
  });

  it("preserves the selected managed account across a transient 503 reconnect and disables Allow once if that account disappears", async () => {
    vi.useFakeTimers();
    try {
      let phase: "both" | "offline" | "only-first" = "both";
      const onlyFirstCard: Card = {
        ...managedCard,
        managedBindings: [managedCard.managedBindings![0]!],
      };
      const fetchMock = vi.fn(async () => {
        if (phase === "offline") return new Response(null, { status: 503 });
        return Response.json({
          requests: [phase === "both" ? managedCard : onlyFirstCard],
        });
      });
      vi.stubGlobal("fetch", fetchMock);

      const placeReconnect = {
        threadId: "thread-reconnect-managed",
        serverUrl: "http://127.0.0.1:1",
        windowCapability: "cap",
      };
      render(
        <>
          <CredentialRequestResults {...placeReconnect} />
          <CredentialRequests {...placeReconnect} />
        </>,
      );

      await vi.advanceTimersByTimeAsync(100);
      expect(screen.getByLabelText("Personal Linear")).toBeInTheDocument();
      fireEvent.click(screen.getByLabelText("Personal Linear"));
      expect(screen.getByLabelText("Personal Linear")).toBeChecked();

      // Transient 503 hides the card while reconnecting.
      phase = "offline";
      await vi.advanceTimersByTimeAsync(1_000);
      expect(screen.queryByRole("form")).not.toBeInTheDocument();

      // Reconnect returns only Work Linear: must NOT silently switch to Work Linear or enable Allow once.
      phase = "only-first";
      await vi.advanceTimersByTimeAsync(1_000);
      expect(screen.getByRole("button", { name: "Allow once" })).toBeDisabled();
      expect(screen.getByLabelText("Work Linear")).not.toBeChecked();
      expect(
        screen.getByText(/selected account changed or is no longer available/i),
      ).toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });

  it("masks computer, destination, and account names while Broadcast mode is active", () => {
    writeHideAccountIdentities(true);
    render(<CredentialRequestCard card={managedCard} answer={async () => true} />);
    expect(document.body.textContent).not.toContain("Office Studio Mac");
    expect(document.body.textContent).not.toContain("Work Linear");
    expect(document.body.textContent).not.toContain("https://api.linear.app");
    expect(screen.getByText("Hidden destination · on this computer · One use")).toBeInTheDocument();
    expect(screen.getByLabelText("Connected account 1")).toBeInTheDocument();
  });

  it("fetches actions on demand and starts a card without a model turn", async () => {
    const user = userEvent.setup();
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes("/api/credential-requests/actions")) {
        return Response.json({
          available: true,
          hostLabel: "Office Studio Mac",
          operations: [
            {
              id: "linear-account-check",
              label: "Linear API token",
              reason: "Check Linear access",
              consumer: "Linear",
              destination: "https://api.linear.app",
              actionLabel: "Check access",
              readOnly: true,
              managedBindings: managedCard.managedBindings,
            },
          ],
        });
      }
      if (url.includes("/api/credential-requests/start") && init?.method === "POST") {
        return Response.json({ status: "started", card: managedCard });
      }
      return Response.json({ requests: [] });
    });
    vi.stubGlobal("fetch", fetchMock);

    render(
      <OnePasswordThreadAction
        threadId="thread-chat"
        threadRoute="chat"
        serverUrl="http://127.0.0.1:1"
        windowCapability="cap"
      />,
    );
    expect(fetchMock).not.toHaveBeenCalled();

    await user.click(screen.getByRole("button", { name: "1Password actions" }));
    const actionButton = await screen.findByRole("button", { name: "Linear API token" });
    expect(screen.getByText(/Work Linear, Personal Linear/)).toBeInTheDocument();

    await user.click(actionButton);
    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        "http://127.0.0.1:1/api/credential-requests/start",
        expect.objectContaining({
          method: "POST",
          body: JSON.stringify({
            threadId: "thread-chat",
            threadRoute: "chat",
            operationId: "linear-account-check",
          }),
        }),
      );
    });
    expect(
      screen.queryByRole("region", { name: "1Password actions menu" }),
    ).not.toBeInTheDocument();
  });
});
