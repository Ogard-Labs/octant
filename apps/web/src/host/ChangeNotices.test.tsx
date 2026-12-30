import type { AccessActivityClient } from "@octant/client-runtime/access-activity-client";
import type { ChangeNotice } from "@octant/contracts/access-activity";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { SettingsDisplayMaskContext } from "../privacy/displayMask";
import { ChangeNotices } from "./ChangeNotices";

const raised = {
  kind: "thread-level-raised",
  noticeId: "00000000-0000-4000-8000-000000000c01",
  at: "2026-11-22T20:00:00.000Z",
  actor: { kind: "device", deviceId: "00000000-0000-4000-8000-000000000b02", label: "Ada's phone" },
  surface: "code",
  threadId: "00000000-0000-4000-8000-000000000d01",
  threadTitle: "Fix login",
  from: "ask-first",
  to: "full-access",
} as const satisfies ChangeNotice;

const replaced = {
  kind: "provider-key-replaced",
  noticeId: "00000000-0000-4000-8000-000000000c02",
  at: "2026-11-22T20:01:00.000Z",
  actor: { kind: "agent", grantId: "00000000-0000-4000-8000-000000000e01", name: "Build bot" },
  providerInstanceId: "00000000-0000-4000-8000-000000000f01",
  providerName: "Anthropic",
} as const satisfies ChangeNotice;

function client(notices: ReadonlyArray<ChangeNotice>) {
  const acted: Array<readonly [string, string]> = [];
  const value: AccessActivityClient = {
    readActivity: vi.fn(async () => ({ entries: [] })),
    readNotices: vi.fn(async () => ({ notices })),
    act: vi.fn(async (action: "dismiss" | "undo" | "revoke", noticeId: string) => {
      acted.push([action, noticeId]);
      return action === "undo"
        ? {
            status: "refused" as const,
            message: "This thread's level changed again since, so Undo would not put it back.",
          }
        : { status: "done" as const };
    }),
  };
  return { value, acted };
}

describe("change notices", () => {
  it("masks row text, accessible names and an open confirmation while revoking the original device", async () => {
    const other = {
      ...raised,
      noticeId: "other-notice",
      actor: { ...raised.actor, deviceId: "other-device" },
      threadId: "other-thread",
      threadTitle: "Ada's phone 192.0.2.1",
    };
    const notices = [raised, other];
    const before = JSON.stringify(notices);
    const { value, acted } = client(notices);
    const local = { revokeDevice: vi.fn(), endAgentGrant: vi.fn() };
    const view = (enabled: boolean, revision = 0) => (
      <SettingsDisplayMaskContext value={{ enabled }}>
        <ChangeNotices changeRevision={revision} client={value} localActions={local} />
      </SettingsDisplayMaskContext>
    );
    const mounted = render(view(true));
    const description = "Device 2 raised “Thread 2” from Ask first to Full access";
    expect(await screen.findByText(description)).toBeVisible();
    expect(screen.getByRole("button", { name: `Dismiss: ${description}` })).toBeVisible();
    const privateDetails = /Ada|Fix login|192\.0|other-|00000000/;
    expect(document.body.innerHTML).not.toMatch(privateDetails);
    await userEvent.click(screen.getByRole("button", { name: /^Revoke Device 2/ }));
    expect(screen.getByRole("dialog", { name: "Revoke Device 2?" })).toBeVisible();
    mounted.rerender(view(false));
    expect(screen.getByRole("dialog", { name: "Revoke Ada's phone?" })).toBeVisible();
    vi.mocked(value.readNotices).mockResolvedValue({ notices: notices.toReversed() });
    mounted.rerender(view(true, 1));
    await waitFor(() =>
      expect(mounted.container.querySelector("li")).toHaveTextContent(description),
    );
    expect(screen.getByRole("dialog", { name: "Revoke Device 2?" })).toBeVisible();
    expect(document.body.innerHTML).not.toMatch(privateDetails);
    expect(local.revokeDevice).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole("button", { name: "Revoke device" }));
    expect(local.revokeDevice).toHaveBeenCalledWith(other.actor.deviceId);
    expect(acted).toEqual([["dismiss", other.noticeId]]);
    expect(JSON.stringify(notices)).toBe(before);
  });

  it("keeps grant and provider names private through refused Undo, dismissal and ending access", async () => {
    const added = {
      ...replaced,
      kind: "provider-key-added",
      noticeId: "added-notice",
      actor: { ...replaced.actor, grantId: "other-grant" },
      providerInstanceId: "other-provider",
      keyId: "default",
    } as const;
    const { value, acted } = client([replaced, added]);
    const local = {
      undoAccessChangeNotice: vi
        .fn()
        .mockRejectedValue(new Error("Build bot failed on PrivateBox")),
      endAgentGrant: vi.fn(),
      revokeDevice: vi.fn(),
    };
    const view = (enabled: boolean) => (
      <SettingsDisplayMaskContext value={{ enabled }}>
        <ChangeNotices client={value} localActions={local} />
      </SettingsDisplayMaskContext>
    );
    const mounted = render(view(true));
    const description = "Agent 1 replaced the key for Provider 1";
    expect(await screen.findByText(description)).toBeVisible();
    expect(screen.getByText("Agent 2 added a key for Provider 2")).toBeVisible();
    await userEvent.click(screen.getByRole("button", { name: "Undo" }));
    expect(local.undoAccessChangeNotice).toHaveBeenCalledWith(added.noticeId);
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "That action could not be completed.",
    );
    mounted.rerender(view(false));
    expect(screen.getByRole("alert")).toHaveTextContent("Build bot failed on PrivateBox");
    mounted.rerender(view(true));
    const privateDetails = /PrivateBox|Build bot|Anthropic|other-|00000000/;
    expect(document.body.innerHTML).not.toMatch(privateDetails);
    await userEvent.click(screen.getByRole("button", { name: `Dismiss: ${description}` }));
    await userEvent.click(screen.getByRole("button", { name: /^End Agent 2's access/ }));
    expect(screen.getByRole("dialog", { name: "End Agent 2's access?" })).toBeVisible();
    expect(document.body.innerHTML).not.toMatch(privateDetails);
    await userEvent.click(screen.getByRole("button", { name: "End access" }));
    expect(local.endAgentGrant).toHaveBeenCalledWith(added.actor.grantId);
    expect(acted).toEqual([
      ["dismiss", replaced.noticeId],
      ["dismiss", added.noticeId],
    ]);
  });

  it("names who raised a thread, offers Undo and revoking that device, and says why Undo was refused", async () => {
    const { value, acted } = client([raised]);
    render(<ChangeNotices client={value} />);
    expect(
      await screen.findByText("Ada's phone raised “Fix login” from Ask first to Full access"),
    ).toBeTruthy();

    await userEvent.click(screen.getByRole("button", { name: "Undo" }));
    expect(acted).toEqual([["undo", raised.noticeId]]);
    expect((await screen.findByRole("alert")).textContent).toContain("changed again since");

    await userEvent.click(screen.getByRole("button", { name: "Revoke Ada's phone…" }));
    expect(acted).toEqual([["undo", raised.noticeId]]);
    await userEvent.click(screen.getByRole("button", { name: "Revoke device" }));
    await waitFor(() => expect(acted.at(-1)).toEqual(["revoke", raised.noticeId]));
  });

  it("asks before revoking, and keeping it leaves the device paired", async () => {
    const { value, acted } = client([raised]);
    render(<ChangeNotices client={value} />);
    expect(await screen.findByText(/raised “Fix login”/)).toBeTruthy();

    await userEvent.click(screen.getByRole("button", { name: "Revoke Ada's phone…" }));
    expect(screen.getByText("Revoke Ada's phone?")).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByText("Revoke Ada's phone?")).toBeNull();
    expect(acted).toEqual([]);
    expect(screen.getByRole("button", { name: "Revoke Ada's phone…" })).toBeTruthy();
  });

  it("offers no Undo for a replaced key and says the earlier key is not kept", async () => {
    const { value } = client([replaced]);
    render(<ChangeNotices client={value} />);
    expect(
      await screen.findByText("The agent Build bot replaced the key for Anthropic"),
    ).toBeTruthy();
    expect(screen.getByText(/No Undo: the earlier key is not kept/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Undo" })).toBeNull();
    expect(screen.getByRole("button", { name: "End Build bot's access…" })).toBeTruthy();
  });

  it("from a window, undoes an added key by its notice and revokes the device through this computer's own controls", async () => {
    const keyId = "00000000-0000-4000-8000-000000000a11";
    const added: ChangeNotice = {
      kind: "provider-key-added",
      noticeId: "00000000-0000-4000-8000-000000000c03",
      at: "2026-11-22T20:02:00.000Z",
      actor: raised.actor,
      providerInstanceId: "00000000-0000-4000-8000-000000000f01",
      providerName: "Anthropic",
      keyId,
    };
    const { value, acted } = client([added]);
    const local = {
      undoAccessChangeNotice: vi.fn(async () => undefined),
      revokeDevice: vi.fn(async () => undefined),
      endAgentGrant: vi.fn(async () => undefined),
    };
    render(<ChangeNotices client={value} localActions={local} />);
    expect(await screen.findByText("Ada's phone added a key for Anthropic")).toBeTruthy();

    await userEvent.click(screen.getByRole("button", { name: "Undo" }));
    // The host's own Undo is asked with the notice id alone: no key id, no
    // ordinary removal, and no dismissal — its journal records both.
    await waitFor(() => expect(local.undoAccessChangeNotice).toHaveBeenCalledWith(added.noticeId));
    expect(local.undoAccessChangeNotice).toHaveBeenCalledTimes(1);
    await userEvent.click(screen.getByRole("button", { name: "Revoke Ada's phone…" }));
    await userEvent.click(screen.getByRole("button", { name: "Revoke device" }));
    await waitFor(() =>
      expect(local.revokeDevice).toHaveBeenCalledWith(
        raised.actor.kind === "device" ? raised.actor.deviceId : "",
      ),
    );
    // Only the revoke's dismissal goes through the notice routes.
    expect(acted).toEqual([["dismiss", added.noticeId]]);
  });

  it("shows the refusal and leaves the notice when a window's Undo is refused", async () => {
    const added: ChangeNotice = {
      kind: "provider-key-added",
      noticeId: "00000000-0000-4000-8000-000000000c04",
      at: "2026-11-22T20:03:00.000Z",
      actor: raised.actor,
      providerInstanceId: "00000000-0000-4000-8000-000000000f01",
      providerName: "Anthropic",
      keyId: "00000000-0000-4000-8000-000000000a12",
    };
    const { value, acted } = client([added]);
    const local = {
      undoAccessChangeNotice: vi.fn(async () => {
        throw new Error("That notice is gone or was already handled.");
      }),
      revokeDevice: vi.fn(async () => undefined),
      endAgentGrant: vi.fn(async () => undefined),
    };
    render(<ChangeNotices client={value} localActions={local} />);
    expect(await screen.findByText("Ada's phone added a key for Anthropic")).toBeTruthy();

    await userEvent.click(screen.getByRole("button", { name: "Undo" }));
    expect(await screen.findByText("That notice is gone or was already handled.")).toBeTruthy();
    // The refusal dismissed nothing: no route action ran at all.
    expect(acted).toEqual([]);
  });

  it("tells once that a group ended, names the devices that went, and offers only Dismiss", async () => {
    const ended = {
      kind: "group-ended",
      noticeId: "00000000-0000-4000-8000-000000000c09",
      at: "2026-12-30T08:00:00.000Z",
      devices: ["Ada's tablet", "Study"],
      deviceCount: 3,
      entranceClosed: true,
    } as const satisfies ChangeNotice;
    const { value, acted } = client([ended]);
    const view = (enabled: boolean) => (
      <SettingsDisplayMaskContext value={{ enabled }}>
        <ChangeNotices client={value} />
      </SettingsDisplayMaskContext>
    );
    const mounted = render(view(false));

    expect(await screen.findByText("This computer’s group has ended")).toBeVisible();
    const row = screen.getByRole("listitem");
    expect(row).toHaveTextContent("The group had let in Ada's tablet, Study and 1 more.");
    expect(row).toHaveTextContent("The public entrance is now off.");
    expect(screen.getAllByRole("button")).toHaveLength(1);

    mounted.rerender(view(true));
    expect(row).toHaveTextContent("The group had let in 3 devices.");
    expect(row).not.toHaveTextContent("Ada");

    await userEvent.click(
      screen.getByRole("button", { name: "Dismiss: This computer’s group has ended" }),
    );
    await waitFor(() => expect(acted).toEqual([["dismiss", ended.noticeId]]));
  });
});
