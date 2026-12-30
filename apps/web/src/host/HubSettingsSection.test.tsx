import { describe, expect, it, vi } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { hubAdministrationOf, type HubAdministrationOperation } from "../shell/hostBridge";
import { HubSettingsSection } from "./HubSettingsSection";

type Answer = { readonly status: number; readonly body: unknown };
type Answers = Partial<Record<HubAdministrationOperation, Answer | (() => Answer)>>;

const QUIET_PROVISION = {
  targets: [],
  sent: { enabled: false, offers: [] },
  received: { offering: false, proposals: [] },
};
const QUIET_SIGN_IN = { targets: [], sent: [], received: { accepting: false, requests: [] } };

/** What the status read answers: nothing asked either way unless a test says so. */
function statusBody(options: { readonly provision?: unknown; readonly signIn?: unknown } = {}) {
  return {
    provision: options.provision ?? QUIET_PROVISION,
    signIn: options.signIn ?? QUIET_SIGN_IN,
  };
}

function renderHub(answers: Answers) {
  const calls: Array<{ operation: HubAdministrationOperation; body: unknown }> = [];
  const hub = {
    hubAdministrationRequest: vi.fn(
      async (operation: HubAdministrationOperation, body?: unknown) => {
        calls.push({ operation, body });
        const answer = answers[operation];
        const value = typeof answer === "function" ? answer() : answer;
        return value ?? { status: 200, body: {} };
      },
    ),
  };
  render(<HubSettingsSection hub={hub} />);
  return { calls };
}

describe("hubAdministrationOf", () => {
  it("offers no hub administration to a window without the loopback bridge", () => {
    expect(hubAdministrationOf(undefined)).toBeUndefined();
  });
});

describe("HubSettingsSection", () => {
  it("shows nothing on a computer that is linked with no other", async () => {
    const { calls } = renderHub({ status: { status: 200, body: statusBody() } });
    await waitFor(() => expect(calls.some((call) => call.operation === "status")).toBe(true));
    expect(screen.queryByRole("heading")).not.toBeInTheDocument();
    expect(screen.queryByRole("switch")).not.toBeInTheDocument();
  });

  it("keeps the Tailscale certificate off until the person reads the transparency note", async () => {
    const user = userEvent.setup();
    const { calls } = renderHub({
      status: { status: 200, body: statusBody() },
      "certificate-status": {
        status: 200,
        body: { enabled: false, domain: "mini.tail1234.ts.net" },
      },
      certificate: { status: 200, body: { status: "enabled" } },
    });

    const toggle = await screen.findByRole("switch", { name: "Use a Tailscale certificate" });
    expect(screen.queryByText(/certificate-transparency logs/i)).toBeNull();

    // The switch asks first; leaving the question sends nothing.
    await user.click(toggle);
    expect(await screen.findByText(/certificate-transparency logs/i)).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(calls.filter((call) => call.operation === "certificate")).toEqual([]);

    await user.click(toggle);
    await user.click(await screen.findByRole("button", { name: "Use the certificate" }));

    await waitFor(() =>
      expect(calls.filter((call) => call.operation === "certificate").map((c) => c.body)).toEqual([
        { action: "enable", acknowledgedCertificateTransparency: true },
        { action: "renew" },
      ]),
    );
  });

  it("changes nothing when the switch is turned on and the question is left unconfirmed", async () => {
    const user = userEvent.setup();
    const { calls } = renderHub({
      status: { status: 200, body: statusBody() },
      "certificate-status": {
        status: 200,
        body: { enabled: false, domain: "mini.tail1234.ts.net" },
      },
      certificate: { status: 200, body: { status: "enabled" } },
    });

    const toggle = await screen.findByRole("switch", { name: "Use a Tailscale certificate" });
    const statusReads = calls.filter((call) => call.operation === "certificate-status").length;

    await user.click(toggle);
    expect(await screen.findByRole("button", { name: "Use the certificate" })).toBeVisible();
    await user.keyboard("{Escape}");
    await waitFor(() =>
      expect(screen.queryByRole("button", { name: "Use the certificate" })).toBeNull(),
    );

    await user.click(toggle);
    await user.click(await screen.findByRole("button", { name: "Cancel" }));
    await waitFor(() =>
      expect(screen.queryByRole("button", { name: "Use the certificate" })).toBeNull(),
    );

    expect(toggle).not.toBeChecked();
    expect(calls.filter((call) => call.operation === "certificate")).toEqual([]);
    expect(calls.filter((call) => call.operation === "certificate-status")).toHaveLength(
      statusReads,
    );
  });

  it("says why the host could not get the certificate", async () => {
    const user = userEvent.setup();
    renderHub({
      status: { status: 200, body: statusBody() },
      "certificate-status": { status: 200, body: { enabled: false } },
      certificate: { status: 409, body: { status: "refused", kind: "https-not-enabled" } },
    });

    await user.click(await screen.findByRole("switch", { name: "Use a Tailscale certificate" }));
    await user.click(await screen.findByRole("button", { name: "Use the certificate" }));

    expect(await screen.findByText(/HTTPS certificates are not turned on/i)).toBeVisible();
  });

  it.each([
    ["invalid-certificate", /did not check out/i],
    ["could-not-apply", /could not restart with that certificate/i],
  ])("says why the certificate was not installed (%s)", async (kind, sentence) => {
    const user = userEvent.setup();
    renderHub({
      status: { status: 200, body: statusBody() },
      "certificate-status": { status: 200, body: { enabled: false } },
      certificate: { status: 409, body: { status: "refused", kind } },
    });

    await user.click(await screen.findByRole("switch", { name: "Use a Tailscale certificate" }));
    await user.click(await screen.findByRole("button", { name: "Use the certificate" }));

    expect(await screen.findByText(sentence)).toBeVisible();
  });
});

describe("HubSettingsSection offers", () => {
  const OFFER = "55555555-5555-4555-8555-555555555555";
  const provisionReceived = (received: Record<string, unknown>) =>
    statusBody({ provision: { ...QUIET_PROVISION, received: { offering: true, ...received } } });

  it("dismisses old plugin offers and applies supported ones", async () => {
    const user = userEvent.setup();
    const { calls } = renderHub({
      status: {
        status: 200,
        body: provisionReceived({
          proposals: [
            {
              from: "Laptop",
              offerId: OFFER,
              offer: { kind: "agent-profile", displayName: "Reviewer" },
              expiresAt: "2026-11-05T00:00:00.000Z",
            },
            {
              from: "Laptop",
              offerId: "77777777-7777-4777-8777-777777777777",
              offer: { kind: "plugin", catalogId: "octant", entryId: "review-helper" },
              expiresAt: "2026-11-05T00:00:00.000Z",
            },
            {
              from: "Laptop",
              offerId: "66666666-6666-4666-8666-666666666666",
              offer: { kind: "routine", displayName: "Morning review" },
              expiresAt: "2026-11-05T00:00:00.000Z",
            },
          ],
        }),
      },
      "provision-apply": { status: 200, body: { status: "applied" } },
    });

    const list = await screen.findByRole("list", { name: "Incoming setup offers" });
    expect(
      within(list).getByText(/The plugin “review-helper” is no longer available\./),
    ).toBeVisible();
    expect(within(list).getAllByRole("button", { name: "Apply" })).toHaveLength(1);
    expect(within(list).getAllByRole("button", { name: "Dismiss" })).toHaveLength(3);
    await user.click(within(list).getByRole("button", { name: "Apply" }));

    await waitFor(() =>
      expect(calls.find((call) => call.operation === "provision-apply")?.body).toEqual({
        offerId: OFFER,
      }),
    );
    expect(await screen.findByText("Offer applied.")).toBeVisible();
  });
});

describe("HubSettingsSection answers", () => {
  const REQUEST = "77777777-7777-4777-8777-777777777777";
  /** A computer that sends setup offers and has accepted a sign-in it has not finished. */
  const STATUS: Answer = {
    status: 200,
    body: {
      provision: {
        sent: { enabled: true, offers: [] },
        targets: [{ memberId: "box", name: "Devbox" }],
        received: { offering: false, proposals: [] },
      },
      signIn: {
        sent: [],
        targets: [],
        received: {
          accepting: true,
          requests: [
            {
              from: "Home",
              requestId: REQUEST,
              state: "accepted",
              kind: "codex-subscription",
              expiresAt: "2026-12-14T18:00:00Z",
            },
          ],
        },
      },
    },
  };

  it("draws what worked as done, whatever its words begin with", async () => {
    const user = userEvent.setup();
    renderHub({
      status: STATUS,
      provision: { status: 200, body: { status: "changed", enabled: false } },
      "provision-offer": { status: 200, body: { status: "offered", delivered: 1 } },
      "sign-in-check": { status: 200, body: { status: "ended", outcome: "signed-in" } },
    });

    await user.click(await screen.findByRole("button", { name: "Offer preview to Devbox" }));
    expect(await screen.findByText("Offer received.")).toHaveClass("settings-state--success");
    await user.click(screen.getByRole("switch", { name: "Send setup offers" }));
    expect(await screen.findByText(/^Setup offers are off\./)).toHaveClass(
      "settings-state--success",
    );
    await user.click(screen.getByRole("button", { name: "Check sign-in" }));
    expect(await screen.findByText(/^Signed in\./)).toHaveClass("settings-state--success");
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("draws what was refused or did not arrive as a failure", async () => {
    const user = userEvent.setup();
    renderHub({
      status: STATUS,
      provision: { status: 409, body: { status: "refused" } },
      "provision-offer": { status: 200, body: { status: "offered", delivered: 0 } },
      "sign-in-check": { status: 200, body: { status: "ended", outcome: "failed" } },
    });

    await user.click(await screen.findByRole("switch", { name: "Send setup offers" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Octant could not turn off offers.");
    await user.click(screen.getByRole("button", { name: "Offer preview to Devbox" }));
    await waitFor(() =>
      expect(screen.getByRole("alert")).toHaveTextContent("Offer could not be delivered."),
    );
    await user.click(screen.getByRole("button", { name: "Check sign-in" }));
    await waitFor(() =>
      expect(screen.getByRole("alert")).toHaveTextContent("Octant could not read that sign-in."),
    );
  });

  it("draws a sign-in that is not finished yet as neither", async () => {
    const user = userEvent.setup();
    renderHub({
      status: STATUS,
      "sign-in-check": { status: 200, body: { status: "pending" } },
    });

    await user.click(await screen.findByRole("button", { name: "Check sign-in" }));
    const notice = (await screen.findByText(/^Not signed in yet\./)).closest('[role="status"]');
    expect(notice).toHaveAttribute("data-tone", "neutral");
    expect(notice).not.toHaveClass("settings-state--success");
    expect(screen.queryByRole("alert")).toBeNull();
  });
});

describe("HubSettingsSection sign-in requests", () => {
  const REQUEST = "77777777-7777-4777-8777-777777777777";
  const signInSent = (sent: unknown) =>
    statusBody({
      signIn: { ...QUIET_SIGN_IN, targets: [{ memberId: "m-2", name: "Laptop" }], sent },
    });
  const signInReceived = (received: Record<string, unknown>) =>
    statusBody({ signIn: { ...QUIET_SIGN_IN, received } });

  it("addresses direct offers to one computer and lets this computer decide what to apply", async () => {
    const user = userEvent.setup();
    const { calls } = renderHub({
      status: {
        status: 200,
        body: {
          provision: {
            sent: { enabled: true, offers: [] },
            targets: [{ memberId: "box", name: "Devbox" }],
            received: {
              offering: true,
              proposals: [
                {
                  from: "Laptop",
                  offerId: "proposal",
                  offer: { kind: "update-channel", channel: "stable" },
                  expiresAt: "2026-12-21",
                },
              ],
            },
          },
        },
      },
      "provision-offer": { status: 200, body: { status: "offered", delivered: 1 } },
      "provision-apply": { status: 200, body: { status: "applied" } },
      provision: { status: 200, body: { status: "changed", enabled: false } },
    });
    await user.click(await screen.findByRole("button", { name: "Offer preview to Devbox" }));
    expect(calls.find((c) => c.operation === "provision-offer")?.body).toEqual({
      computerId: "box",
      offer: { kind: "update-channel", channel: "preview" },
    });
    const list = screen.getByRole("list", { name: "Incoming setup offers" });
    expect(list).toHaveTextContent("Laptop");
    await user.click(within(list).getByRole("button", { name: "Apply" }));
    expect(calls.find((c) => c.operation === "provision-apply")?.body).toEqual({
      offerId: "proposal",
    });
    await user.click(screen.getByRole("switch", { name: "Send setup offers" }));
    expect(calls.find((c) => c.operation === "provision")?.body).toEqual({
      enabled: false,
      direct: true,
    });
  });

  it("shows the computer asking and allows a separate request the other way", async () => {
    const user = userEvent.setup();
    const { calls } = renderHub({
      status: {
        status: 200,
        body: {
          signIn: {
            sent: [],
            targets: [{ memberId: "box", name: "Devbox" }],
            received: {
              accepting: true,
              requests: [
                {
                  from: "Home",
                  requestId: REQUEST,
                  state: "asked",
                  kind: "codex-subscription",
                  expiresAt: "2026-12-14T18:00:00Z",
                },
              ],
            },
          },
        },
      },
      "sign-in-ask": { status: 200, body: { status: "asked", requestId: REQUEST } },
      "sign-in-decline": { status: 200, body: { status: "declined" } },
    });
    expect(await screen.findByText(/Home asks you to sign in/)).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Decline" }));
    await user.click(screen.getByRole("button", { name: "Ask Devbox to sign in" }));
    await user.click(
      screen.getByRole("button", { name: "Ask Devbox to sign in to its Codex account" }),
    );
    expect(calls.find((c) => c.operation === "sign-in-ask")?.body).toEqual({
      memberId: "box",
      kind: "codex-subscription",
    });
    expect(calls.find((c) => c.operation === "sign-in-decline")?.body).toEqual({
      requestId: REQUEST,
    });
  });
  it("asks one computer to sign in to one account kind, and shows the one word that comes back", async () => {
    const user = userEvent.setup();
    const { calls } = renderHub({
      status: {
        status: 200,
        body: signInSent([
          { memberId: "m-2", requestId: REQUEST, kind: "claude-subscription", result: "declined" },
        ]),
      },
      "sign-in-ask": { status: 200, body: { status: "asked", requestId: REQUEST } },
    });

    expect(await screen.findByText(/Claude account: declined/)).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Ask Laptop to sign in" }));
    await user.click(
      screen.getByRole("button", { name: "Ask Laptop to sign in to its Codex account" }),
    );

    await waitFor(() =>
      expect(calls.find((call) => call.operation === "sign-in-ask")?.body).toEqual({
        memberId: "m-2",
        kind: "codex-subscription",
      }),
    );
    expect(await screen.findByText(/finishes the sign-in on that computer/)).toBeVisible();
  });

  it("says plainly why a computer did not take the request", async () => {
    const user = userEvent.setup();
    renderHub({
      status: { status: 200, body: signInSent([]) },
      "sign-in-ask": { status: 409, body: { status: "refused", kind: "sign-in-not-granted" } },
    });

    await user.click(await screen.findByRole("button", { name: "Ask Laptop to sign in" }));
    await user.click(
      screen.getByRole("button", { name: "Ask Laptop to sign in to its Claude account" }),
    );

    expect(await screen.findByText(/did not allow sign-in requests/)).toBeVisible();
  });

  it("shows the request with Accept and Decline, and no command until it accepts", async () => {
    const user = userEvent.setup();
    const { calls } = renderHub({
      status: {
        status: 200,
        body: signInReceived({
          accepting: true,
          requests: [
            {
              from: "Home",
              requestId: REQUEST,
              kind: "claude-subscription",
              state: "asked",
              expiresAt: "2026-10-29T10:10:00.000Z",
            },
          ],
        }),
      },
      "sign-in-accept": { status: 200, body: { status: "accepted", guidance: "run it" } },
    });

    const list = await screen.findByRole("list", { name: "Incoming sign-in requests" });
    expect(within(list).getByText(/sign in to your Claude account on this computer/)).toBeVisible();
    expect(within(list).getByText(/Nothing starts until you accept/)).toBeVisible();
    expect(within(list).queryByText(/auth login/)).toBeNull();
    await user.click(within(list).getByRole("button", { name: "Accept" }));

    await waitFor(() =>
      expect(calls.find((call) => call.operation === "sign-in-accept")?.body).toEqual({
        requestId: REQUEST,
      }),
    );
  });

  it("shows the provider's own command and a check after accepting, and says when it is not signed in yet", async () => {
    const user = userEvent.setup();
    const { calls } = renderHub({
      status: {
        status: 200,
        body: signInReceived({
          accepting: true,
          requests: [
            {
              from: "Home",
              requestId: REQUEST,
              kind: "codex-subscription",
              state: "accepted",
              expiresAt: "2026-10-29T10:10:00.000Z",
              guidance: "Open a terminal on this computer and run codex login.",
            },
          ],
        }),
      },
      "sign-in-check": { status: 200, body: { status: "pending" } },
    });

    const list = await screen.findByRole("list", { name: "Incoming sign-in requests" });
    expect(within(list).getByText(/run codex login/)).toBeVisible();
    await user.click(within(list).getByRole("button", { name: "Check sign-in" }));

    await waitFor(() =>
      expect(calls.find((call) => call.operation === "sign-in-check")?.body).toEqual({
        requestId: REQUEST,
      }),
    );
    expect(await screen.findByText(/Not signed in yet/)).toBeVisible();
  });

  it("shows no requests where no link lets a computer ask", async () => {
    const { calls } = renderHub({ status: { status: 200, body: statusBody() } });

    await waitFor(() => expect(calls.some((call) => call.operation === "status")).toBe(true));
    expect(screen.queryByText("Incoming sign-in requests")).toBeNull();
  });
});
