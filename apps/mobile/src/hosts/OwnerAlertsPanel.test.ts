// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import type {
  OwnerActionResult,
  OwnerAlertReading,
  OwnerSpoke,
  RemoteDeviceKeyStore,
} from "@octant/client-runtime";
import { ThemeProvider } from "../../design-system/theme";
import { fonts } from "../../design-system/tokens";
import type { GuestHubState, GuestHubStore } from "./hubGuestFlow";
import type { OwnerComputer } from "./ownerFlow";
import type { PhoneUnlockKey } from "./ownerUnlockKey";
import { OwnerAlertsPanel } from "./OwnerAlertsPanel";

const ownerMocks = vi.hoisted(() => {
  Object.assign(globalThis, { __DEV__: true, IS_REACT_ACT_ENVIRONMENT: true });
  return {
    computers: [] as ReadonlyArray<OwnerComputer>,
    alertReading: { rows: [], unanswered: [] } as OwnerAlertReading,
    ownerComputersOf: vi.fn(async () => ownerMocks.computers),
    readOwnerAlerts: vi.fn(async () => ownerMocks.alertReading),
    readOwnerDevices: vi.fn(async () => ({ computers: [], unanswered: [], refused: [] })),
  };
});

vi.mock("react-native", () => vi.importActual("react-native-web"));
vi.mock("../../design-system", async () => ({
  ...(await import("../../design-system/theme")),
  ...(await import("../../design-system/tokens")),
}));
vi.mock("@octant/client-runtime", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@octant/client-runtime")>()),
  readOwnerAlerts: (...args: unknown[]) => ownerMocks.readOwnerAlerts(...(args as [])),
  readOwnerDevices: (...args: unknown[]) => ownerMocks.readOwnerDevices(...(args as [])),
}));
vi.mock("./ownerFlow", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./ownerFlow")>()),
  ownerComputersOf: (...args: unknown[]) => ownerMocks.ownerComputersOf(...(args as [])),
}));

const roots: Root[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) act(() => root.unmount());
  document.body.replaceChildren();
  ownerMocks.computers = [];
  ownerMocks.alertReading = { rows: [], unanswered: [] };
  ownerMocks.ownerComputersOf.mockClear();
  ownerMocks.readOwnerAlerts.mockClear();
  ownerMocks.readOwnerDevices.mockClear();
});

const refused = async (): Promise<OwnerActionResult> => ({
  status: "refused",
  kind: "unsupported",
});

function stubClient(): OwnerComputer["client"] {
  return {
    alerts: refused,
    heldMembers: refused,
    dismissAlert: refused,
    removeFromAlert: refused,
    setConfirmNewMembers: refused,
    confirmNewMember: refused,
    readApprovals: refused,
    answerApproval: refused,
    readPostures: refused,
    changePosture: refused,
    listOwnerDevices: refused,
    setOwnerUnlockRequirement: refused,
    readThreadWake: refused,
    setThreadWake: refused,
    heldMoves: refused,
    confirmMove: refused,
    issueMoveTicket: refused,
  } as unknown as OwnerComputer["client"];
}

function ownerState(): GuestHubState {
  return {
    record: {
      schemaVersion: 1,
      hubName: "Home Hub",
      selfMemberId: "member-phone",
      deviceKeyId: "key-1",
      roster: {
        schemaVersion: 1,
        hubId: "hub-1",
        generation: 1,
        members: [],
        signatures: [],
      },
    } as unknown as GuestHubState["record"],
    deviceLabel: "Octant Mobile",
    spokes: [],
    notAccepted: [],
    owner: true,
  };
}

async function flush() {
  await act(async () => {
    await Promise.resolve();
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

describe("OwnerAlertsPanel", () => {
  it("reveals all four owner panels immediately when refreshKey updates after joining a hub as owner", async () => {
    let stored: GuestHubState | undefined;
    const guestHubStore: GuestHubStore = {
      load: vi.fn(async () => stored),
      save: vi.fn(async () => undefined),
      clear: vi.fn(async () => undefined),
    };
    const deviceKeyStore = {} as RemoteDeviceKeyStore;
    const unlockKey = {} as PhoneUnlockKey;

    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);
    roots.push(root);

    const renderPanel = (refreshKey?: string | number) => {
      act(() => {
        root.render(
          createElement(ThemeProvider, {
            preference: "light",
            children: createElement(OwnerAlertsPanel, {
              guestHubStore,
              deviceKeyStore,
              unlockKey,
              ...(refreshKey === undefined ? {} : { refreshKey }),
            }),
          }),
        );
      });
    };

    renderPanel("0:0");
    await flush();
    expect(host.querySelector('[data-testid="mobile-owner-alerts"]')).toBeNull();

    // Phone joins a hub as owner while Settings remains mounted underneath.
    stored = ownerState();
    const client = stubClient();
    ownerMocks.computers = [
      { memberId: "hub-1", name: "Home Hub", role: "hub", client },
      { memberId: "spoke-1", name: "Studio Mac", role: "spoke", client },
    ];
    ownerMocks.alertReading = {
      rows: [
        {
          spoke: { memberId: "spoke-1", name: "Studio Mac", client } as OwnerSpoke,
          member: {
            memberId: "50000000-0000-4000-8000-000000000099",
            name: "New Laptop",
            identityKeyFingerprint: "abcdef1234567890",
          },
          held: true,
        } as unknown as OwnerAlertReading["rows"][number],
      ],
      unanswered: [],
    };

    renderPanel("1:1");
    await flush();

    expect(host.querySelector('[data-testid="mobile-owner-devices"]')).not.toBeNull();
    expect(host.querySelector('[data-testid="mobile-owner-code-recovery"]')).not.toBeNull();
    expect(host.querySelector('[data-testid="mobile-owner-approval-recovery"]')).not.toBeNull();
    expect(host.textContent).toContain("Owner alerts");
    const alertCard = host.querySelector('[data-testid="mobile-owner-alert"]');
    expect(alertCard?.textContent).toContain("New Laptop joined Studio Mac");
    const fingerprint = [...(alertCard?.querySelectorAll("*") ?? [])].find(
      (element) => element.textContent === "abcdef1234567890",
    );
    expect(
      fingerprint instanceof HTMLElement ? window.getComputedStyle(fingerprint).fontFamily : "",
    ).toContain(fonts.mono);
  });

  it("omits the Owner alerts heading and help copy when there are no spokes", async () => {
    const guestHubStore: GuestHubStore = {
      load: vi.fn(async () => ownerState()),
      save: vi.fn(async () => undefined),
      clear: vi.fn(async () => undefined),
    };
    const client = stubClient();
    // Hub-only computer: OwnerDevicesPanel shows, but spokes is empty.
    ownerMocks.computers = [{ memberId: "hub-1", name: "Home Hub", role: "hub", client }];

    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);
    roots.push(root);

    act(() => {
      root.render(
        createElement(ThemeProvider, {
          preference: "light",
          children: createElement(OwnerAlertsPanel, {
            guestHubStore,
            deviceKeyStore: {} as RemoteDeviceKeyStore,
            unlockKey: {} as PhoneUnlockKey,
          }),
        }),
      );
    });
    await flush();

    expect(host.querySelector('[data-testid="mobile-owner-devices"]')).not.toBeNull();
    expect(host.querySelector('[data-testid="mobile-owner-code-recovery"]')).toBeNull();
    expect(host.querySelector('[data-testid="mobile-owner-approval-recovery"]')).toBeNull();
    expect(host.textContent).not.toContain("Owner alerts");
    expect(host.textContent).not.toContain("A computer raises an alert");
  });

  it("shows Owner alerts raised by the hub itself even before any spoke is listed", async () => {
    const guestHubStore: GuestHubStore = {
      load: vi.fn(async () => ownerState()),
      save: vi.fn(async () => undefined),
      clear: vi.fn(async () => undefined),
    };
    const client = stubClient();
    ownerMocks.computers = [{ memberId: "hub-1", name: "Home Hub", role: "hub", client }];
    ownerMocks.alertReading = {
      rows: [
        {
          spoke: { memberId: "hub-1", name: "Home Hub" },
          member: {
            memberId: "00000000-0000-4000-8000-0000000000b2" as never,
            name: "Standby Mini",
            role: "standby-hub",
            identityKeyFingerprint: "fedcba0987654321",
          },
          alert: {
            alertId: "00000000-0000-4000-8000-0000000000a2" as never,
            memberId: "00000000-0000-4000-8000-0000000000b2" as never,
            name: "Standby Mini",
            role: "standby-hub",
            identityKeyFingerprint: "fedcba0987654321",
            raisedAt: "2026-12-12T10:00:00.000Z" as never,
          },
          held: false,
        },
      ],
      unanswered: [],
    };

    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);
    roots.push(root);

    act(() => {
      root.render(
        createElement(ThemeProvider, {
          preference: "light",
          children: createElement(OwnerAlertsPanel, {
            guestHubStore,
            deviceKeyStore: {} as RemoteDeviceKeyStore,
            unlockKey: {} as PhoneUnlockKey,
          }),
        }),
      );
    });
    await flush();

    expect(ownerMocks.readOwnerAlerts).toHaveBeenCalledWith([
      expect.objectContaining({ memberId: "hub-1", name: "Home Hub", role: "hub" }),
    ]);
    expect(host.textContent).toContain("Owner alerts");
    expect(host.textContent).toContain("Standby Mini joined Home Hub");
  });
});
