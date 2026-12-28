import { describe, expect, it, vi } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import {
  hubAdministrationOf,
  type HubAdministrationOperation,
  type RemotePendingPairingRequest,
} from "../shell/hostBridge";
import { SettingsDisplayMaskContext } from "../privacy/displayMask";
import { HubSettingsSection, type HubSettingsSectionProps } from "./HubSettingsSection";

const NOW = Date.parse("2026-10-29T10:00:00.000Z");
const ticketId = "11111111-1111-4111-8111-111111111111";
const pendingRequest: RemotePendingPairingRequest = {
  kind: "pending",
  ticketId,
  hostId: "33333333-3333-4333-8333-333333333333",
  deviceLabel: "Work laptop",
  deviceKeyFingerprint: "a".repeat(64),
  origin: "https://100.64.0.2:13774",
  sourceClass: "tailscale",
  comparisonCode: "482913",
  claimedAt: "2026-10-29T10:00:00.000Z",
  expiresAt: "2026-10-29T10:05:00.000Z",
};

type Answer = { readonly status: number; readonly body: unknown };
type Answers = Partial<Record<HubAdministrationOperation, Answer | (() => Answer)>>;

function statusBody(options: {
  readonly enabled?: boolean;
  readonly members?: ReadonlyArray<Record<string, unknown>>;
  readonly spoke?: unknown;
}) {
  return {
    hub: {
      enabled: options.enabled ?? false,
      ...(options.members === undefined
        ? {}
        : { roster: { roster: { members: options.members } } }),
    },
    spoke: options.spoke ?? { membership: "none" },
  };
}

function harness(answers: Answers) {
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
  const pairing = {
    listRemotePairingRequests: vi.fn(async () => [pendingRequest]),
    approveRemotePairingRequest: vi.fn(async () => {
      throw new Error("not used");
    }),
    denyRemotePairingRequest: vi.fn(async () => ({ decision: "denied" as const })),
  } as unknown as HubSettingsSectionProps["pairing"];
  return { hub, pairing, calls };
}

function renderHub(answers: Answers) {
  const fixture = harness(answers);
  render(<HubSettingsSection hub={fixture.hub} pairing={fixture.pairing} />);
  return fixture;
}

describe("hubAdministrationOf", () => {
  it("offers no hub administration to a window without the loopback bridge", () => {
    expect(hubAdministrationOf(undefined)).toBeUndefined();
  });
});

describe("HubSettingsSection", () => {
  it("leaves standalone computers free of hub enrollment controls", async () => {
    const { calls } = renderHub({ status: { status: 200, body: statusBody({}) } });
    await waitFor(() => expect(calls.some((call) => call.operation === "status")).toBe(true));
    expect(screen.queryByRole("switch", { name: "Act as hub" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Make a join code" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Join the hub" })).not.toBeInTheDocument();
  });

  it("allows an existing hub to stop serving without offering a new enrollment", async () => {
    const user = userEvent.setup();
    const { calls } = renderHub({
      status: { status: 200, body: statusBody({ enabled: true, members: [] }) },
      disable: { status: 200, body: { status: "disabled" } },
    });
    await user.click(await screen.findByRole("switch", { name: "Act as hub" }));
    await waitFor(() => expect(calls.some((call) => call.operation === "disable")).toBe(true));
  });

  it("keeps pending decisions without offering new group invitations or inherited agent permissions", async () => {
    const user = userEvent.setup();
    const { pairing } = renderHub({
      status: { status: 200, body: statusBody({ enabled: true, members: [] }) },
    });
    await screen.findByRole("switch", { name: "Act as hub" });
    expect(screen.queryByRole("button", { name: "Make a join code" })).toBeNull();
    expect(screen.queryByRole("switch", { name: "Agents from other computers" })).toBeNull();
    expect(screen.getByText(/Review each pair in Connections/)).toBeVisible();
    const requests = await screen.findByRole("list", { name: "Join requests" });
    expect(within(requests).getByText("482913")).toBeVisible();
    await user.click(within(requests).getByRole("button", { name: "Deny Work laptop" }));
    expect(pairing.denyRemotePairingRequest).toHaveBeenCalledWith(ticketId, "user-denied");
  });

  it("asks before removing a member and removes only after the person confirms", async () => {
    const user = userEvent.setup();
    const { calls } = renderHub({
      status: {
        status: 200,
        body: statusBody({
          enabled: true,
          members: [
            { memberId: "m-1", name: "Mac mini", role: "hub", owner: true },
            { memberId: "m-2", name: "Work laptop", role: "spoke", owner: false },
          ],
        }),
      },
      remove: { status: 200, body: { status: "removed", sequence: 3 } },
    });
    await user.click(await screen.findByRole("button", { name: "Remove Work laptop" }));
    expect(screen.queryByRole("button", { name: "Remove Mac mini" })).toBeNull();
    expect(calls.some((call) => call.operation === "remove")).toBe(false);
    const dialog = await screen.findByRole("dialog", { name: "Remove Work laptop from this hub?" });
    await user.click(within(dialog).getByRole("button", { name: "Remove Work laptop" }));
    await waitFor(() =>
      expect(calls.find((call) => call.operation === "remove")?.body).toEqual({ memberId: "m-2" }),
    );
  });

  it("names the Projects a device the hub introduced may start threads in, only while Act is ticked", async () => {
    const user = userEvent.setup();
    const service = "40000000-0000-4000-8000-000000000001";
    const fixture = harness({
      status: { status: 200, body: linkedStatus({ items: ["roster", "act"] }) },
      grant: {
        status: 200,
        body: { status: "changed", grant: { items: ["roster", "act"], actProjects: [service] } },
      },
    });
    render(
      <HubSettingsSection
        hub={fixture.hub}
        pairing={fixture.pairing}
        projectNames={new Map([[service, "Service"]])}
      />,
    );
    const projects = await screen.findByRole("group", {
      name: "Projects a device the hub introduced may start threads in",
    });
    await user.click(within(projects).getByRole("checkbox", { name: "Service" }));
    await user.click(screen.getByRole("button", { name: "Save the grant" }));
    await waitFor(() =>
      expect(fixture.calls.find((call) => call.operation === "grant")?.body).toEqual({
        items: ["roster", "act"],
        actProjects: [service],
      }),
    );

    await user.click(screen.getByRole("checkbox", { name: /^Act/ }));
    expect(
      screen.queryByRole("group", {
        name: "Projects a device the hub introduced may start threads in",
      }),
    ).toBeNull();
  });

  it("on the hub, names this computer's Projects a member's window may work in and saves the ticked ones", async () => {
    const user = userEvent.setup();
    const service = "40000000-0000-4000-8000-000000000001";
    const site = "40000000-0000-4000-8000-000000000002";
    const fixture = harness({
      status: { status: 200, body: statusBody({ enabled: true, members: [] }) },
      "act-projects": { status: 200, body: { status: "changed", actProjects: [site] } },
    });
    render(
      <HubSettingsSection
        hub={fixture.hub}
        pairing={fixture.pairing}
        projectNames={
          new Map([
            [service, "Service"],
            [site, "Site"],
          ])
        }
      />,
    );
    const projects = await screen.findByRole("group", {
      name: "Projects a member's window may work in",
    });
    expect(within(projects).getByRole("checkbox", { name: "Service" })).not.toBeChecked();
    expect(screen.getByRole("button", { name: "Save the Projects" })).toBeDisabled();

    await user.click(within(projects).getByRole("checkbox", { name: "Site" }));
    await user.click(screen.getByRole("button", { name: "Save the Projects" }));

    await waitFor(() =>
      expect(fixture.calls.find((call) => call.operation === "act-projects")?.body).toEqual({
        actProjects: [site],
      }),
    );
    // A saved list reads as a success, not an alert.
    expect(
      await screen.findByText("Saved. A member's window may work only in the Projects you ticked."),
    ).toHaveAttribute("role", "status");
  });

  it("asks before leaving a hub and tells the person when the hub could not be told", async () => {
    const user = userEvent.setup();
    const { calls } = renderHub({
      status: {
        status: 200,
        body: statusBody({
          spoke: {
            membership: "member",
            hub: { memberId: "m-1", name: "Mac mini" },
            grant: { items: ["roster"], actProjects: [] },
          },
        }),
      },
      leave: { status: 200, body: { status: "left", hubNotified: false } },
    });
    expect(await screen.findByText("Mac mini")).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Leave the hub…" }));
    expect(calls.some((call) => call.operation === "leave")).toBe(false);
    await user.click(await screen.findByRole("button", { name: "Leave the hub" }));
    expect(await screen.findByText(/could not be reached/i)).toBeVisible();
  });

  it("lists every member of the hub it joined with its role and whether this computer accepted it", async () => {
    renderHub({
      status: {
        status: 200,
        body: statusBody({
          spoke: {
            membership: "member",
            hub: { memberId: "m-1", name: "Mac mini" },
            grant: { items: ["roster"], actProjects: [] },
            acceptedMemberIds: ["m-3"],
            roster: {
              roster: {
                members: [
                  { memberId: "m-1", name: "Mac mini", role: "hub", owner: true },
                  { memberId: "m-3", name: "Henrik's iPhone", role: "guest", owner: false },
                  { memberId: "m-4", name: "Old iPad", role: "guest", owner: false },
                ],
              },
            },
          },
        }),
      },
    });

    const members = await screen.findByRole("list", { name: "Members of this hub" });
    expect(within(members).getByText(/Henrik's iPhone/)).toBeVisible();
    const phone = within(members).getByText("Henrik's iPhone").closest("li");
    const tablet = within(members).getByText("Old iPad").closest("li");
    expect(phone).toHaveTextContent("guest · accepted here");
    expect(tablet).toHaveTextContent("guest · not accepted here");
    expect(within(members).queryByRole("button")).toBeNull();
  });

  it("keeps the Tailscale certificate off until the person reads the transparency note", async () => {
    const user = userEvent.setup();
    const { calls } = renderHub({
      status: { status: 200, body: statusBody({}) },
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
      status: { status: 200, body: statusBody({}) },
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
      status: { status: 200, body: statusBody({}) },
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
      status: { status: 200, body: statusBody({}) },
      "certificate-status": { status: 200, body: { enabled: false } },
      certificate: { status: 409, body: { status: "refused", kind } },
    });

    await user.click(await screen.findByRole("switch", { name: "Use a Tailscale certificate" }));
    await user.click(await screen.findByRole("button", { name: "Use the certificate" }));

    expect(await screen.findByText(sentence)).toBeVisible();
  });
});

const ALERT = "99999999-9999-4999-8999-999999999999";

const PHONE_CANDIDATE = {
  memberId: "m-2",
  name: "Henrik's iPhone",
  identityKeyFingerprint: "2".repeat(64),
  unlockKeyFingerprint: "4".repeat(64),
};

const STUDIO_HELD = {
  memberId: "m-3",
  name: "Studio",
  role: "spoke",
  identityKeyFingerprint: "3".repeat(64),
};

function linkedStatus(
  overrides: {
    readonly items?: ReadonlyArray<string>;
    readonly owners?: ReadonlyArray<Record<string, unknown>>;
    readonly ownerCandidates?: ReadonlyArray<Record<string, unknown>>;
    readonly ownerKeyMismatches?: ReadonlyArray<Record<string, unknown>>;
    readonly confirmNewMembers?: boolean;
    readonly heldMembers?: ReadonlyArray<Record<string, unknown>>;
    readonly alerts?: ReadonlyArray<Record<string, unknown>>;
  } = {},
) {
  return statusBody({
    spoke: {
      membership: "member",
      hub: { memberId: "m-1", name: "Mac mini" },
      grant: { items: overrides.items ?? ["roster", "owners"], actProjects: [] },
      acceptedMemberIds: [],
      roster: {
        roster: {
          members: [
            {
              memberId: "m-1",
              name: "Mac mini",
              role: "hub",
              owner: false,
              identityKeyFingerprint: "1".repeat(64),
            },
            {
              memberId: "m-2",
              name: "Henrik's iPhone",
              role: "guest",
              owner: true,
              identityKeyFingerprint: "2".repeat(64),
            },
            {
              memberId: "m-3",
              name: "Studio",
              role: "spoke",
              owner: false,
              identityKeyFingerprint: "3".repeat(64),
            },
          ],
        },
      },
      owners: overrides.owners ?? [],
      ownerCandidates: overrides.ownerCandidates ?? [],
      ownerKeyMismatches: overrides.ownerKeyMismatches ?? [],
      confirmNewMembers: overrides.confirmNewMembers ?? false,
      heldMembers: overrides.heldMembers ?? [],
      alerts: overrides.alerts ?? [],
    },
  });
}

describe("HubSettingsSection owner devices", () => {
  it("lists the owners this computer keeps by name and fingerprints, never keys", async () => {
    renderHub({
      status: {
        status: 200,
        body: linkedStatus({
          owners: [
            {
              memberId: "m-2",
              name: "Henrik's iPhone",
              identityKeyFingerprint: "2".repeat(64),
              unlockKeyFingerprint: "4".repeat(64),
            },
          ],
        }),
      },
    });

    const owners = await screen.findByRole("list", { name: "Owner devices" });
    expect(within(owners).getByText("Henrik's iPhone")).toBeVisible();
    expect(owners).toHaveTextContent("2".repeat(64));
    expect(owners).toHaveTextContent("4".repeat(64));
  });

  it("says an owner acts as the person with no unlock, and requires an unlock of one device from its own switch", async () => {
    const user = userEvent.setup();
    const { calls } = renderHub({
      status: {
        status: 200,
        body: linkedStatus({
          owners: [
            {
              memberId: "m-2",
              name: "Henrik's iPhone",
              identityKeyFingerprint: "2".repeat(64),
              unlockKeyFingerprint: "4".repeat(64),
            },
            {
              memberId: "m-4",
              name: "Old iPad",
              identityKeyFingerprint: "5".repeat(64),
              unlockKeyFingerprint: "6".repeat(64),
              requiresUnlock: true,
            },
          ],
        }),
      },
      "owners-unlock-requirement": { status: 200, body: { status: "changed", owners: [] } },
    });

    const owners = await screen.findByRole("list", { name: "Owner devices" });
    // The page ticks the grant's boxes one render after it draws them.
    expect(
      await screen.findByRole("checkbox", {
        name: "Owners · Let the owner devices you confirm act here as you, with no unlock unless you require one. Changing the owners or the hub always needs one.",
        checked: true,
      }),
    ).toBeVisible();
    expect(owners).toHaveTextContent(
      "Henrik's iPhone acts as you on this computer, with no unlock.",
    );
    expect(owners).toHaveTextContent("Old iPad unlocks for each action here");
    expect(owners).not.toHaveTextContent("desktop window");
    const phone = within(owners).getByRole("switch", {
      name: "Require an unlock on Henrik's iPhone",
    });
    expect(phone).not.toBeChecked();
    expect(
      within(owners).getByRole("switch", { name: "Require an unlock on Old iPad" }),
    ).toBeChecked();

    await user.click(phone);

    await waitFor(() =>
      expect(calls.find((call) => call.operation === "owners-unlock-requirement")?.body).toEqual({
        memberId: "m-2",
        required: true,
      }),
    );
  });

  it("says an owner computer's desktop window acts as you here too while this computer honors its note", async () => {
    renderHub({
      status: {
        status: 200,
        body: linkedStatus({
          owners: [
            {
              memberId: "m-3",
              name: "Studio",
              identityKeyFingerprint: "7".repeat(64),
              unlockKeyFingerprint: "8".repeat(64),
              windowActsAsPerson: true,
            },
          ],
        }),
      },
    });

    const owners = await screen.findByRole("list", { name: "Owner devices" });
    expect(owners).toHaveTextContent(
      "Studio acts as you on this computer, with no unlock. So does its desktop window.",
    );
  });

  it("adds an owner device the roster lists a key for only after the person confirms its name and both fingerprints, with no key to paste", async () => {
    const user = userEvent.setup();
    const { calls } = renderHub({
      status: { status: 200, body: linkedStatus({ ownerCandidates: [PHONE_CANDIDATE] }) },
      "owners-add": { status: 200, body: { status: "changed", owners: [] } },
    });

    const add = await screen.findByRole("button", { name: "Add Henrik's iPhone as an owner" });
    expect(screen.queryByLabelText("Unlock key from the device")).toBeNull();
    await user.click(add);
    const dialog = await screen.findByRole("dialog", {
      name: "Add Henrik's iPhone as an owner of this computer?",
    });
    expect(dialog).toHaveTextContent("Henrik's iPhone");
    expect(dialog).toHaveTextContent("2".repeat(64));
    expect(dialog).toHaveTextContent("4".repeat(64));
    // The unlock is a choice made for a device afterwards, so adding one never promises it,
    // except where the hub's own rules always need it.
    expect(dialog).toHaveTextContent(
      "An owner device can do here what you could do at this window, with no unlock unless you require one. Changing the owners or the hub always needs one.",
    );
    expect(calls.some((call) => call.operation === "owners-add")).toBe(false);
    await user.click(within(dialog).getByRole("button", { name: "Add Henrik's iPhone" }));

    await waitFor(() =>
      expect(calls.find((call) => call.operation === "owners-add")?.body).toEqual({
        owners: [
          {
            memberId: "m-2",
            identityKeyFingerprint: "2".repeat(64),
            unlockKeyFingerprint: "4".repeat(64),
          },
        ],
      }),
    );
  });

  it("lists a roster member that carries no unlock key nowhere an owner could be added", async () => {
    renderHub({ status: { status: 200, body: linkedStatus() } });

    await screen.findByRole("switch", { name: "Confirm new members" });

    expect(screen.queryByRole("button", { name: /as an owner/ })).toBeNull();
    expect(screen.queryByRole("list", { name: "Devices that could be owners" })).toBeNull();
  });

  it("says plainly that an owner's unlock key changed in the roster and that the key confirmed here is kept", async () => {
    renderHub({
      status: {
        status: 200,
        body: linkedStatus({
          owners: [
            {
              memberId: "m-2",
              name: "Henrik's iPhone",
              identityKeyFingerprint: "2".repeat(64),
              unlockKeyFingerprint: "4".repeat(64),
            },
          ],
          ownerKeyMismatches: [
            {
              memberId: "m-2",
              name: "Henrik's iPhone",
              heldUnlockKeyFingerprint: "4".repeat(64),
              rosterUnlockKeyFingerprint: "6".repeat(64),
            },
          ],
        }),
      },
    });

    const warning = await screen.findByRole("list", { name: "Owners whose unlock key changed" });

    expect(warning).toHaveTextContent("Henrik's iPhone's unlock key changed");
    expect(warning).toHaveTextContent("6".repeat(64));
    expect(warning).toHaveTextContent("keeps the key you confirmed");
  });

  it("says the roster lists a different device key when the host refuses a fingerprint mismatch", async () => {
    const user = userEvent.setup();
    renderHub({
      status: { status: 200, body: linkedStatus({ ownerCandidates: [PHONE_CANDIDATE] }) },
      "owners-add": { status: 409, body: { status: "refused", kind: "identity-mismatch" } },
    });

    await user.click(
      await screen.findByRole("button", { name: "Add Henrik's iPhone as an owner" }),
    );
    await user.click(await screen.findByRole("button", { name: "Add Henrik's iPhone" }));

    expect(await screen.findByText(/roster lists a different device key/i)).toBeVisible();
  });

  it("asks before removing an owner and removes only after the person confirms", async () => {
    const user = userEvent.setup();
    const { calls } = renderHub({
      status: {
        status: 200,
        body: linkedStatus({
          owners: [
            {
              memberId: "m-2",
              name: "Henrik's iPhone",
              identityKeyFingerprint: "2".repeat(64),
              unlockKeyFingerprint: "4".repeat(64),
            },
          ],
        }),
      },
      "owners-remove": { status: 200, body: { status: "changed", owners: [] } },
    });

    await user.click(
      await screen.findByRole("button", { name: "Remove Henrik's iPhone as an owner" }),
    );
    expect(calls.some((call) => call.operation === "owners-remove")).toBe(false);
    await user.click(await screen.findByRole("button", { name: "Remove Henrik's iPhone" }));

    await waitFor(() =>
      expect(calls.find((call) => call.operation === "owners-remove")?.body).toEqual({
        memberId: "m-2",
      }),
    );
  });

  it("offers no owner list when the hub grant leaves Owners off", async () => {
    renderHub({
      status: {
        status: 200,
        body: linkedStatus({ items: ["roster"], ownerCandidates: [PHONE_CANDIDATE] }),
      },
    });

    expect(await screen.findByText(/Owners item is off in the hub grant/i)).toBeVisible();
    expect(screen.queryByRole("list", { name: "Devices that could be owners" })).toBeNull();
  });

  it("lists the hub's own owners on the hub and offers the members its roster lists a key for", async () => {
    renderHub({
      status: {
        status: 200,
        body: {
          hub: {
            enabled: true,
            roster: {
              roster: {
                members: [
                  {
                    memberId: "m-1",
                    name: "Mac mini",
                    role: "hub",
                    owner: false,
                    identityKeyFingerprint: "1".repeat(64),
                  },
                  {
                    memberId: "m-3",
                    name: "Studio",
                    role: "spoke",
                    owner: false,
                    identityKeyFingerprint: "3".repeat(64),
                  },
                ],
              },
            },
            owners: [
              {
                memberId: "m-9",
                name: "Phone",
                identityKeyFingerprint: "9".repeat(64),
                unlockKeyFingerprint: "8".repeat(64),
              },
            ],
            ownerCandidates: [
              {
                memberId: "m-3",
                name: "Studio",
                identityKeyFingerprint: "3".repeat(64),
                unlockKeyFingerprint: "7".repeat(64),
              },
            ],
          },
          spoke: { membership: "none" },
        },
      },
    });

    const owners = await screen.findByRole("list", { name: "Owner devices" });
    expect(within(owners).getByText("Phone")).toBeVisible();
    const candidates = screen.getByRole("list", { name: "Devices that could be owners" });
    expect(within(candidates).getByText("Studio")).toBeVisible();
    expect(within(candidates).queryByText("Mac mini")).toBeNull();
  });
});

describe("HubSettingsSection owner unlock before a paired merge", () => {
  it("turns it on from the window, beside the owner devices, and reports it", async () => {
    const user = userEvent.setup();
    const { calls } = renderHub({
      status: { status: 200, body: linkedStatus() },
      "paired-merge-unlock": { status: 200, body: { status: "changed", enabled: true } },
    });

    const toggle = await screen.findByRole("switch", {
      name: "Owner unlock before a phone or browser merges",
    });
    expect(toggle).not.toBeChecked();
    // The host refuses a hub-introduced device's merge before it reads this switch.
    expect(
      screen.getByText(
        "A device that only the hub introduced can't merge here yet, so this changes nothing.",
      ),
    ).toBeVisible();
    await user.click(
      screen.getByLabelText("More about Owner unlock before a phone or browser merges"),
    );
    expect(
      await screen.findByText(
        "This window, a device paired here at Full access and an owner device you don't require an unlock of merge without one. No other device can merge here.",
      ),
    ).toBeVisible();
    await user.click(toggle);

    await waitFor(() =>
      expect(calls.find((call) => call.operation === "paired-merge-unlock")?.body).toEqual({
        enabled: true,
      }),
    );
    expect(
      await screen.findByText(
        "Owner unlock before a phone or browser merges is on. It changes nothing for now: a device that only the hub introduced can't merge here yet, and one paired here at Full access merges without an unlock.",
      ),
    ).toBeVisible();
  });

  it("says who can merge after turning it off, not that any phone or browser can", async () => {
    const user = userEvent.setup();
    const { calls } = renderHub({
      status: { status: 200, body: { ...linkedStatus(), pairedMergeUnlock: true } },
      "paired-merge-unlock": { status: 200, body: { status: "changed", enabled: false } },
    });

    const toggle = await screen.findByRole("switch", {
      name: "Owner unlock before a phone or browser merges",
    });
    expect(toggle).toBeChecked();
    await user.click(toggle);

    await waitFor(() =>
      expect(calls.find((call) => call.operation === "paired-merge-unlock")?.body).toEqual({
        enabled: false,
      }),
    );
    expect(
      await screen.findByText(
        "Owner unlock before a phone or browser merges is off. It changes nothing for now: a device that only the hub introduced can't merge here yet, and one paired here at Full access merges without an unlock.",
      ),
    ).toBeVisible();
  });

  it("asks for an owner unlock per approval answer when the window turns it on, and says what changed", async () => {
    const user = userEvent.setup();
    const { calls } = renderHub({
      status: { status: 200, body: linkedStatus() },
      "owner-approval-answer-unlock": { status: 200, body: { status: "changed", enabled: true } },
    });

    const toggle = await screen.findByRole("switch", {
      name: "Owner unlock for each approval answer",
    });
    expect(toggle).not.toBeChecked();
    // Only the owner routes read this switch: a device that may answer in the thread never asks.
    expect(
      screen.getByText(
        "Asks an owner device you require an unlock of to unlock for each Allow once or Deny.",
      ),
    ).toBeVisible();
    await user.click(screen.getByLabelText("More about Owner unlock for each approval answer"));
    expect(
      await screen.findByText(
        "Off, one unlock covers the file and Shell approvals it answers here for five minutes. An owner device you don't require an unlock of can answer without one either way, and so can any device that may answer in the thread itself.",
      ),
    ).toBeVisible();
    await user.click(toggle);

    await waitFor(() =>
      expect(calls.find((call) => call.operation === "owner-approval-answer-unlock")?.body).toEqual(
        { enabled: true },
      ),
    );
    expect(
      await screen.findByText(
        "An owner device you require an unlock of now unlocks for each approval answer.",
      ),
    ).toBeVisible();
  });

  it("shows the per-answer unlock as on when the host reports it", async () => {
    renderHub({
      status: { status: 200, body: { ...linkedStatus(), ownerApprovalAnswerUnlock: true } },
    });

    expect(
      await screen.findByRole("switch", { name: "Owner unlock for each approval answer" }),
    ).toBeChecked();
  });

  it("is not offered where the hub grant leaves owners out", async () => {
    renderHub({ status: { status: 200, body: linkedStatus({ items: ["roster"] }) } });

    await screen.findByRole("switch", { name: "Confirm new members" });

    expect(
      screen.queryByRole("switch", { name: "Owner unlock before a phone or browser merges" }),
    ).toBeNull();
  });
});

describe("HubSettingsSection new members", () => {
  it("turns Confirm new members on from the window and reports it", async () => {
    const user = userEvent.setup();
    const { calls } = renderHub({
      status: { status: 200, body: linkedStatus() },
      "confirm-new-members": { status: 200, body: { status: "changed", enabled: true } },
    });

    const toggle = await screen.findByRole("switch", { name: "Confirm new members" });
    expect(toggle).not.toBeChecked();
    // Off, a new member is a full member at once, so the row says what turning it on does.
    expect(
      screen.getByText("Lets a new member see only status until you confirm it."),
    ).toBeVisible();
    await user.click(toggle);

    await waitFor(() =>
      expect(calls.find((call) => call.operation === "confirm-new-members")?.body).toEqual({
        enabled: true,
      }),
    );
    expect(await screen.findByText("Confirm new members is on.")).toBeVisible();
  });

  it("keeps a new member's label through reordering and confirms or dismisses the original alert", async () => {
    const user = userEvent.setup();
    const other = { ...STUDIO_HELD, memberId: "m-4", name: "Desk", alertId: "other-alert" };
    const alerts = [other, { ...STUDIO_HELD, alertId: ALERT, privateAddress: "100.101.102.104" }];
    const { hub, pairing, calls } = harness({
      status: () => ({
        status: 200,
        body: linkedStatus({ heldMembers: [STUDIO_HELD], alerts: [...alerts] }),
      }),
      "confirm-member": { status: 200, body: { status: "confirmed", memberId: "m-3" } },
      "alert-dismiss": { status: 200, body: { status: "dismissed", alertId: ALERT } },
    });
    const view = (enabled: boolean) => (
      <SettingsDisplayMaskContext value={{ enabled }}>
        <HubSettingsSection hub={hub} pairing={pairing} />
      </SettingsDisplayMaskContext>
    );
    const mounted = render(view(true));
    const list = await screen.findByRole("list", { name: "New member alerts" });
    const waiting = screen.getByRole("list", { name: "Members waiting for confirmation" });
    expect(within(waiting).getByRole("button", { name: "Confirm Member 2" })).toBeVisible();
    const identities = /Studio|Desk joined|100\.101|3{64}|other-alert/;
    expect(mounted.container.innerHTML).not.toMatch(identities);
    alerts.reverse();
    await user.click(within(list).getByRole("button", { name: "Confirm Member 2 from the alert" }));
    expect(calls.find((call) => call.operation === "confirm-member")?.body).toEqual({
      memberId: "m-3",
    });
    await waitFor(() =>
      expect(list.querySelector("li")).toHaveTextContent("Member 2 joined the hub"),
    );
    expect(mounted.container.innerHTML).not.toMatch(identities);
    await user.click(
      within(list).getByRole("button", { name: "Dismiss the alert about Member 2" }),
    );
    expect(calls.find((call) => call.operation === "alert-dismiss")?.body).toEqual({
      alertId: ALERT,
    });
    mounted.rerender(view(false));
    expect(await screen.findByText("Dismissed the alert about Studio.")).toBeVisible();
    expect(list).toHaveTextContent("100.101.102.104");
    mounted.rerender(view(true));
    expect(mounted.container.innerHTML).not.toMatch(identities);
  });

  it("masks the hub roster and an open removal confirmation with the same alert identity", async () => {
    const user = userEvent.setup();
    const { hub, pairing, calls } = harness({
      status: {
        status: 200,
        body: {
          hub: {
            enabled: true,
            roster: { roster: { members: [{ ...STUDIO_HELD, owner: false }] } },
            alerts: [{ ...STUDIO_HELD, alertId: ALERT, privateAddress: "100.101.102.104" }],
          },
          spoke: { membership: "none" },
        },
      },
      remove: { status: 200, body: { status: "removed" } },
    });
    const view = (enabled: boolean) => (
      <SettingsDisplayMaskContext value={{ enabled }}>
        <HubSettingsSection hub={hub} pairing={pairing} />
      </SettingsDisplayMaskContext>
    );
    const mounted = render(view(false));
    await user.click(await screen.findByRole("button", { name: "Remove Studio" }));
    mounted.rerender(view(true));
    expect(screen.getByText("Member 1 joined the hub")).toBeVisible();
    expect(screen.getByRole("dialog", { name: "Remove Member 1 from this hub?" })).toBeVisible();
    expect(document.body.innerHTML).not.toMatch(/Studio|100\.101|3{64}/);
    await user.click(
      within(screen.getByRole("dialog")).getByRole("button", { name: "Remove Member 1" }),
    );
    await waitFor(() =>
      expect(calls.find((call) => call.operation === "remove")?.body).toEqual({ memberId: "m-3" }),
    );
    expect(document.body.innerHTML).not.toMatch(/Studio|100\.101|3{64}/);
  });

  it("confirms a member this computer holds status-only", async () => {
    const user = userEvent.setup();
    const { calls } = renderHub({
      status: {
        status: 200,
        body: linkedStatus({ confirmNewMembers: true, heldMembers: [STUDIO_HELD] }),
      },
      "confirm-member": { status: 200, body: { status: "confirmed", memberId: "m-3" } },
    });

    const waiting = await screen.findByRole("list", { name: "Members waiting for confirmation" });
    await user.click(within(waiting).getByRole("button", { name: "Confirm Studio" }));

    await waitFor(() =>
      expect(calls.find((call) => call.operation === "confirm-member")?.body).toEqual({
        memberId: "m-3",
      }),
    );
    expect(await screen.findByText("Confirmed Studio.")).toBeVisible();
  });

  it("shows an alert with Dismiss and Remove, and Confirm only for a member held status-only", async () => {
    const user = userEvent.setup();
    const { calls } = renderHub({
      status: {
        status: 200,
        body: linkedStatus({
          heldMembers: [STUDIO_HELD],
          alerts: [
            {
              alertId: ALERT,
              memberId: "m-3",
              name: "Studio",
              role: "spoke",
              identityKeyFingerprint: "3".repeat(64),
            },
            {
              alertId: "99999999-9999-4999-8999-999999999998",
              memberId: "m-4",
              name: "Old iPad",
              role: "guest",
              identityKeyFingerprint: "5".repeat(64),
            },
          ],
        }),
      },
      "alert-dismiss": { status: 200, body: { status: "dismissed", alertId: ALERT } },
      "alert-remove": { status: 200, body: { status: "removed", alertId: ALERT } },
    });

    const alerts = await screen.findByRole("list", { name: "New member alerts" });
    expect(
      within(alerts).getByRole("button", { name: "Confirm Studio from the alert" }),
    ).toBeVisible();
    expect(
      within(alerts).queryByRole("button", { name: "Confirm Old iPad from the alert" }),
    ).toBeNull();
    await user.click(
      within(alerts).getByRole("button", { name: "Dismiss the alert about Studio" }),
    );
    await waitFor(() =>
      expect(calls.find((call) => call.operation === "alert-dismiss")?.body).toEqual({
        alertId: ALERT,
      }),
    );
    await user.click(
      within(alerts).getByRole("button", { name: "Remove Studio from this computer" }),
    );
    await waitFor(() =>
      expect(calls.find((call) => call.operation === "alert-remove")?.body).toEqual({
        alertId: ALERT,
      }),
    );
  });

  it("says plainly when the host no longer has the alert", async () => {
    const user = userEvent.setup();
    renderHub({
      status: {
        status: 200,
        body: linkedStatus({
          alerts: [
            {
              alertId: ALERT,
              memberId: "m-3",
              name: "Studio",
              role: "spoke",
              identityKeyFingerprint: "3".repeat(64),
            },
          ],
        }),
      },
      "alert-dismiss": { status: 409, body: { status: "refused", kind: "no-such-alert" } },
    });

    await user.click(await screen.findByRole("button", { name: "Dismiss the alert about Studio" }));

    expect(await screen.findByText("That alert is already gone.")).toBeVisible();
  });

  it("shows new-member alerts in the hub window with address, role, Remove, and Dismiss", async () => {
    const user = userEvent.setup();
    const { calls } = renderHub({
      status: {
        status: 200,
        body: {
          hub: {
            enabled: true,
            roster: {
              roster: {
                members: [
                  { memberId: "m-hub", name: "Mac mini", role: "hub", owner: false },
                  { memberId: "m-spoke", name: "Laptop", role: "spoke", owner: false },
                ],
                standbyOrder: [],
              },
            },
            alerts: [
              {
                alertId: ALERT,
                memberId: "m-spoke",
                name: "Laptop",
                role: "spoke",
                identityKeyFingerprint: "3".repeat(64),
                privateAddress: "100.101.102.104",
              },
            ],
            owners: [],
            ownerCandidates: [],
          },
          spoke: { membership: "none" },
        },
      },
      "alert-dismiss": { status: 200, body: { status: "dismissed", alertId: ALERT } },
      "alert-remove": { status: 200, body: { status: "removed", alertId: ALERT } },
    });

    const alerts = await screen.findByRole("list", { name: "New member alerts" });
    expect(within(alerts).getByText("Laptop joined the hub")).toBeVisible();
    expect(within(alerts).getByText(/100\.101\.102\.104 · spoke/)).toBeVisible();

    await user.click(
      within(alerts).getByRole("button", { name: "Dismiss the alert about Laptop" }),
    );
    await waitFor(() =>
      expect(calls.find((call) => call.operation === "alert-dismiss")?.body).toEqual({
        alertId: ALERT,
      }),
    );
    await user.click(within(alerts).getByRole("button", { name: "Remove Laptop from this hub" }));
    await waitFor(() =>
      expect(calls.find((call) => call.operation === "alert-remove")?.body).toEqual({
        alertId: ALERT,
      }),
    );
  });
});

describe("HubSettingsSection failover", () => {
  const hubBody = (standbyOrder: ReadonlyArray<string>) => ({
    hub: {
      enabled: true,
      roster: {
        roster: {
          standbyOrder,
          members: [
            { memberId: "m-1", name: "Mac mini", role: "hub", owner: false },
            {
              memberId: "m-2",
              name: "Laptop",
              role: standbyOrder.includes("m-2") ? "standby-hub" : "spoke",
              owner: false,
            },
            { memberId: "m-3", name: "Studio", role: "spoke", owner: false },
          ],
        },
      },
    },
    spoke: { membership: "none" },
  });

  const standbySpoke = (extra: Record<string, unknown>) => ({
    hub: { enabled: false },
    spoke: {
      membership: "member",
      hub: { memberId: "m-1", name: "Mac mini" },
      grant: { items: ["roster", "standby"], actProjects: [] },
      acceptedMemberIds: [],
      roster: { roster: { members: [] } },
      namedStandby: true,
      rosterSignedBy: "hub",
      ...extra,
    },
  });

  it("allows clearing a former standby order without naming replacements", async () => {
    const user = userEvent.setup();
    const { calls } = renderHub({
      status: { status: 200, body: hubBody(["m-2"]) },
      "standby-order": { status: 200, body: { status: "ordered" } },
    });
    expect(await screen.findByText(/Earlier standby order.*Laptop/)).toBeVisible();
    expect(screen.queryByRole("button", { name: /Name Studio a standby/ })).toBeNull();
    await user.click(screen.getByRole("button", { name: "Clear standby order" }));
    await waitFor(() =>
      expect(calls.find((c) => c.operation === "standby-order")?.body).toEqual({ memberIds: [] }),
    );
  });

  it("shows a standby that is standing in and what it changed", async () => {
    renderHub({
      status: {
        status: 200,
        body: standbySpoke({ standIn: { startedAt: NOW, baseSequence: 3, added: 1, removed: 2 } }),
      },
    });

    expect(await screen.findByText("Standing in for the hub")).toBeVisible();
    expect(screen.getByText(/added 1 and removed 2/)).toBeVisible();
  });

  it.each([true, false])(
    "offers no promotion when former standby status is %s",
    async (namedStandby) => {
      renderHub({ status: { status: 200, body: standbySpoke({ namedStandby }) } });

      await screen.findByText("Joined");
      expect(
        screen.queryByRole("button", { name: "Make this computer the hub…" }),
      ).not.toBeInTheDocument();
    },
  );
});

describe("HubSettingsSection wake service", () => {
  const hubWithWake = (wake: unknown) => ({
    hub: {
      enabled: true,
      roster: {
        roster: {
          standbyOrder: [],
          members: [
            { memberId: "m-1", name: "Mac mini", role: "hub", owner: false },
            { memberId: "m-2", name: "Laptop", role: "spoke", owner: false },
          ],
        },
      },
    },
    spoke: { membership: "none" },
    wake,
  });
  const joinedSpoke = (wake: unknown) => ({
    hub: { enabled: false },
    spoke: {
      membership: "member",
      hub: { memberId: "m-1", name: "Mac mini" },
      grant: { items: ["roster", "wake"], actProjects: [] },
      acceptedMemberIds: [],
      roster: { roster: { members: [] } },
      namedStandby: false,
      rosterSignedBy: "hub",
    },
    wake,
  });

  it("is off until the window turns it on, and then says so", async () => {
    const user = userEvent.setup();
    const { calls } = renderHub({
      status: {
        status: 200,
        body: hubWithWake({
          hub: { enabled: false, spokes: [] },
          spoke: { sharing: false, reported: 0 },
        }),
      },
      wake: { status: 200, body: { status: "changed", enabled: true } },
    });

    const toggle = await screen.findByRole("switch", { name: "Wake service" });
    expect(toggle).not.toBeChecked();
    expect(calls.some((call) => call.operation === "wake")).toBe(false);
    await user.click(toggle);

    await waitFor(() =>
      expect(calls.find((call) => call.operation === "wake")?.body).toEqual({ enabled: true }),
    );
    expect(await screen.findByText(/Wake service is on/)).toBeVisible();
  });

  it("shows each spoke's upcoming wakes and how the last one went", async () => {
    renderHub({
      status: {
        status: 200,
        body: hubWithWake({
          hub: {
            enabled: true,
            spokes: [
              { memberId: "m-2", upcoming: 2, lastResult: { at: NOW, result: "unreachable" } },
            ],
          },
          spoke: { sharing: false, reported: 0 },
        }),
      },
    });

    const list = await screen.findByRole("list", { name: "Spokes the hub wakes" });
    expect(within(list).getByText("Laptop")).toBeVisible();
    expect(
      within(list).getByText("2 wakes ahead · last the computer could not be reached"),
    ).toBeVisible();
  });

  it("says plainly when the server refused the switch", async () => {
    const user = userEvent.setup();
    renderHub({
      status: {
        status: 200,
        body: hubWithWake({
          hub: { enabled: false, spokes: [] },
          spoke: { sharing: false, reported: 0 },
        }),
      },
      wake: { status: 409, body: { status: "refused", kind: "hub-role-off" } },
    });

    await user.click(await screen.findByRole("switch", { name: "Wake service" }));

    expect(await screen.findByText("The hub role is off.")).toBeVisible();
  });

  it("lets a spoke's window enter the optional hardware address", async () => {
    const user = userEvent.setup();
    const { calls } = renderHub({
      status: {
        status: 200,
        body: joinedSpoke({
          hub: { enabled: false, spokes: [] },
          spoke: { sharing: true, reported: 1 },
        }),
      },
      "wake-hardware-address": { status: 200, body: { status: "changed" } },
    });

    const field = await screen.findByRole("textbox", {
      name: "Hardware address for Wake-on-LAN (optional)",
    });
    expect(field).toHaveValue("");
    const save = screen.getByRole("button", { name: "Save the address" });
    expect(save).toBeDisabled();
    await user.type(field, "aa:bb:cc:00:11:22");
    await user.click(save);

    await waitFor(() =>
      expect(calls.find((call) => call.operation === "wake-hardware-address")?.body).toEqual({
        address: "aa:bb:cc:00:11:22",
      }),
    );
    expect(await screen.findByText("Hardware address saved on this computer.")).toBeVisible();
  });

  it("shows the address the spoke holds and says when the server refuses a bad one", async () => {
    const user = userEvent.setup();
    renderHub({
      status: {
        status: 200,
        body: joinedSpoke({
          hub: { enabled: false, spokes: [] },
          spoke: { sharing: true, reported: 0, hardwareAddress: "aa:bb:cc:00:11:22" },
        }),
      },
      "wake-hardware-address": {
        status: 409,
        body: { status: "refused", kind: "invalid-address" },
      },
    });

    const field = await screen.findByRole("textbox", {
      name: "Hardware address for Wake-on-LAN (optional)",
    });
    expect(field).toHaveValue("aa:bb:cc:00:11:22");
    await user.type(field, "x");
    await user.click(screen.getByRole("button", { name: "Save the address" }));

    expect(await screen.findByText(/not a hardware address/)).toBeVisible();
  });
});

describe("HubSettingsSection offers", () => {
  const OFFER = "55555555-5555-4555-8555-555555555555";
  const hubWithOffers = (provision: unknown) => ({
    hub: {
      enabled: true,
      roster: {
        roster: {
          standbyOrder: [],
          members: [
            { memberId: "m-1", name: "Mac mini", role: "hub", owner: false },
            { memberId: "m-2", name: "Laptop", role: "spoke", owner: false },
          ],
        },
      },
    },
    spoke: { membership: "none" },
    provision,
  });
  const spokeProvision = (spoke: Record<string, unknown>) => ({
    ...linkedStatus({ items: ["roster", "provision"] }),
    provision: { hub: { enabled: false, offers: [] }, spoke },
  });

  it("is off until the window turns it on, and then says so", async () => {
    const user = userEvent.setup();
    const { calls } = renderHub({
      status: {
        status: 200,
        body: hubWithOffers({
          hub: { enabled: false, offers: [] },
          spoke: { offering: false, autoApply: [], proposals: [] },
        }),
      },
      provision: { status: 200, body: { status: "changed", enabled: true } },
    });

    const toggle = await screen.findByRole("switch", { name: "Offers" });
    expect(toggle).not.toBeChecked();
    expect(calls.some((call) => call.operation === "provision")).toBe(false);
    await user.click(toggle);

    await waitFor(() =>
      expect(calls.find((call) => call.operation === "provision")?.body).toEqual({ enabled: true }),
    );
    expect(await screen.findByText(/Offers are on/)).toBeVisible();
  });

  it("offers a channel, and lists each offer with how each spoke took it", async () => {
    const user = userEvent.setup();
    const { calls } = renderHub({
      status: {
        status: 200,
        body: hubWithOffers({
          hub: {
            enabled: true,
            offers: [
              {
                offerId: OFFER,
                kind: "plugin",
                deliveries: [{ memberId: "m-2", result: "refused", reason: "kind-unsupported" }],
              },
            ],
          },
          spoke: { offering: false, autoApply: [], proposals: [] },
        }),
      },
      "provision-offer": { status: 200, body: { status: "offered", offerId: OFFER, delivered: 1 } },
    });

    const list = await screen.findByRole("list", { name: "Offers the hub holds" });
    expect(within(list).getByText("plugin")).toBeVisible();
    expect(within(list).getByText("Laptop did not take it")).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Offer the preview update channel" }));

    await waitFor(() =>
      expect(calls.find((call) => call.operation === "provision-offer")?.body).toEqual({
        offer: { kind: "update-channel", channel: "preview" },
      }),
    );
  });

  it("allows a spoke to dismiss old plugin offers and apply supported proposals", async () => {
    const user = userEvent.setup();
    const { calls } = renderHub({
      status: {
        status: 200,
        body: spokeProvision({
          offering: true,
          autoApply: ["plugin"],
          proposals: [
            {
              offerId: OFFER,
              offer: { kind: "agent-profile", displayName: "Reviewer" },
              expiresAt: "2026-11-05T00:00:00.000Z",
            },
            {
              offerId: "77777777-7777-4777-8777-777777777777",
              offer: { kind: "plugin", catalogId: "octant", entryId: "review-helper" },
              expiresAt: "2026-11-05T00:00:00.000Z",
            },
            {
              offerId: "66666666-6666-4666-8666-666666666666",
              offer: { kind: "routine", displayName: "Morning review" },
              expiresAt: "2026-11-05T00:00:00.000Z",
            },
          ],
        }),
      },
      "provision-apply": { status: 200, body: { status: "applied" } },
    });

    const list = await screen.findByRole("list", { name: "Proposals from the hub" });
    expect(
      within(list).getByText("The plugin “review-helper” is no longer available."),
    ).toBeVisible();
    expect(screen.queryByRole("switch", { name: /Plugin install/ })).not.toBeInTheDocument();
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

  it("switches applying on arrival per kind, with none for a routine or an endpoint", async () => {
    const user = userEvent.setup();
    const { calls } = renderHub({
      status: {
        status: 200,
        body: spokeProvision({ offering: true, autoApply: [], proposals: [] }),
      },
      "provision-auto-apply": { status: 200, body: { status: "changed" } },
    });

    const toggle = await screen.findByRole("switch", {
      name: "Agent profile (no secrets)",
    });
    expect(toggle).not.toBeChecked();
    expect(
      screen.getAllByRole("switch").map((entry) => entry.getAttribute("aria-label") ?? ""),
    ).not.toContain("Routine");
    await user.click(toggle);

    await waitFor(() =>
      expect(calls.find((call) => call.operation === "provision-auto-apply")?.body).toEqual({
        kind: "agent-profile",
        enabled: true,
      }),
    );
  });

  it("shows a spoke that did not tick Provision no proposals at all", async () => {
    renderHub({
      status: {
        status: 200,
        body: spokeProvision({ offering: false, autoApply: [], proposals: [] }),
      },
    });

    await screen.findByText("Existing membership");
    expect(screen.queryByRole("list", { name: "Proposals from the hub" })).toBeNull();
    expect(screen.queryByText("Offers from the hub")).toBeNull();
  });
});

describe("HubSettingsSection answers", () => {
  const REQUEST = "77777777-7777-4777-8777-777777777777";
  /** A computer that sends setup offers and has accepted a sign-in it has not finished. */
  const STATUS: Answer = {
    status: 200,
    body: {
      hub: { enabled: false },
      spoke: { membership: "none" },
      provision: {
        hub: { enabled: false, offers: [] },
        direct: { enabled: true, offers: [] },
        targets: [{ memberId: "box", name: "Devbox" }],
        spoke: { offering: false, autoApply: [], proposals: [] },
      },
      signIn: {
        hub: [],
        targets: [],
        spoke: {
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

describe("HubSettingsSection push sender", () => {
  const hubWithPush = (push: unknown) => ({
    hub: {
      enabled: true,
      roster: {
        roster: {
          standbyOrder: [],
          members: [
            { memberId: "m-1", name: "Mac mini", role: "hub", owner: false },
            { memberId: "m-2", name: "Laptop", role: "spoke", owner: false },
          ],
        },
      },
    },
    spoke: { membership: "none" },
    push,
  });

  it("is off until the window turns it on, and then says so", async () => {
    const user = userEvent.setup();
    const { calls } = renderHub({
      status: {
        status: 200,
        body: hubWithPush({ hub: { enabled: false, spokes: [] }, spoke: { handing: false } }),
      },
      push: { status: 200, body: { status: "changed", enabled: true } },
    });

    const toggle = await screen.findByRole("switch", { name: "Push sender" });
    expect(toggle).not.toBeChecked();
    expect(calls.some((call) => call.operation === "push")).toBe(false);
    await user.click(toggle);

    await waitFor(() =>
      expect(calls.find((call) => call.operation === "push")?.body).toEqual({ enabled: true }),
    );
    expect(await screen.findByText(/Push sender is on/)).toBeVisible();
  });

  it("shows each spoke's forward counts and how the last one went", async () => {
    renderHub({
      status: {
        status: 200,
        body: hubWithPush({
          hub: {
            enabled: true,
            spokes: [
              {
                memberId: "m-2",
                forwarded: 4,
                refused: 1,
                lastResult: { at: NOW, result: "refused" },
              },
            ],
          },
          spoke: { handing: false },
        }),
      },
    });

    const list = await screen.findByRole("list", { name: "Spokes the hub forwards for" });
    expect(within(list).getByText("Laptop")).toBeVisible();
    expect(
      within(list).getByText("4 forwarded · 1 refused · last the hub refused it"),
    ).toBeVisible();
  });

  it("says plainly when the server refused the switch", async () => {
    const user = userEvent.setup();
    renderHub({
      status: {
        status: 200,
        body: hubWithPush({ hub: { enabled: false, spokes: [] }, spoke: { handing: false } }),
      },
      push: { status: 409, body: { status: "refused", kind: "hub-role-off" } },
    });

    await user.click(await screen.findByRole("switch", { name: "Push sender" }));

    expect(await screen.findByText("The hub role is off.")).toBeVisible();
  });
});

describe("HubSettingsSection sign-in requests", () => {
  const REQUEST = "77777777-7777-4777-8777-777777777777";
  const hubWithSignIn = (hub: unknown) => ({
    hub: {
      enabled: true,
      roster: {
        roster: {
          standbyOrder: [],
          members: [
            { memberId: "m-1", name: "Mac mini", role: "hub", owner: false },
            { memberId: "m-2", name: "Laptop", role: "spoke", owner: false },
            { memberId: "m-3", name: "Phone", role: "guest", owner: false },
          ],
        },
      },
    },
    spoke: { membership: "none" },
    signIn: { hub, spoke: { accepting: false, requests: [] } },
  });
  const spokeSignIn = (spoke: Record<string, unknown>) => ({
    ...linkedStatus({ items: ["roster", "sign-in"] }),
    signIn: { hub: [], spoke },
  });

  it("addresses direct offers to one computer and lets this computer decide what to apply", async () => {
    const user = userEvent.setup();
    const { calls } = renderHub({
      status: {
        status: 200,
        body: {
          hub: { enabled: false },
          spoke: { membership: "none" },
          provision: {
            hub: { enabled: false, offers: [] },
            direct: { enabled: true, offers: [] },
            targets: [{ memberId: "box", name: "Devbox" }],
            spoke: {
              direct: true,
              offering: false,
              autoApply: [],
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

  it("shows the computer asking and allows a separate direct request without a group", async () => {
    const user = userEvent.setup();
    const { calls } = renderHub({
      status: {
        status: 200,
        body: {
          hub: { enabled: false },
          spoke: { membership: "none" },
          signIn: {
            hub: [],
            targets: [{ memberId: "box", name: "Devbox" }],
            spoke: {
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
    expect(screen.queryByText("Act as hub")).toBeNull();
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
  it("asks one spoke to sign in to one account kind, and shows the one word that comes back", async () => {
    const user = userEvent.setup();
    const { calls } = renderHub({
      status: {
        status: 200,
        body: hubWithSignIn([
          { memberId: "m-2", requestId: REQUEST, kind: "claude-subscription", result: "declined" },
        ]),
      },
      "sign-in-ask": { status: 200, body: { status: "asked", requestId: REQUEST } },
    });

    expect(await screen.findByText(/Claude account: declined/)).toBeVisible();
    // A guest runs no agents and has no account to sign in.
    expect(screen.queryByRole("button", { name: "Ask Phone to sign in" })).toBeNull();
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

  it("says plainly why a spoke did not take the request", async () => {
    const user = userEvent.setup();
    renderHub({
      status: { status: 200, body: hubWithSignIn([]) },
      "sign-in-ask": { status: 409, body: { status: "refused", kind: "sign-in-not-granted" } },
    });

    await user.click(await screen.findByRole("button", { name: "Ask Laptop to sign in" }));
    await user.click(
      screen.getByRole("button", { name: "Ask Laptop to sign in to its Claude account" }),
    );

    expect(await screen.findByText(/did not allow sign-in requests/)).toBeVisible();
  });

  it("shows a spoke the request with Accept and Decline, and no command until it accepts", async () => {
    const user = userEvent.setup();
    const { calls } = renderHub({
      status: {
        status: 200,
        body: spokeSignIn({
          accepting: true,
          requests: [
            {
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

    const list = await screen.findByRole("list", { name: "Sign-in requests from the hub" });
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
        body: spokeSignIn({
          accepting: true,
          requests: [
            {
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

    const list = await screen.findByRole("list", { name: "Sign-in requests from the hub" });
    expect(within(list).getByText(/run codex login/)).toBeVisible();
    await user.click(within(list).getByRole("button", { name: "Check sign-in" }));

    await waitFor(() =>
      expect(calls.find((call) => call.operation === "sign-in-check")?.body).toEqual({
        requestId: REQUEST,
      }),
    );
    expect(await screen.findByText(/Not signed in yet/)).toBeVisible();
  });

  it("shows a spoke that did not tick Sign-in no requests at all", async () => {
    renderHub({
      status: {
        status: 200,
        body: {
          ...linkedStatus({ items: ["roster"] }),
          signIn: { hub: [], spoke: { accepting: false, requests: [] } },
        },
      },
    });

    await screen.findByText("Existing membership");
    expect(screen.queryByText("Sign-in requests from the hub")).toBeNull();
  });
});
