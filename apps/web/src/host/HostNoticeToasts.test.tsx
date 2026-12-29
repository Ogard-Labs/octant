import type { AccessActivityPort } from "@octant/client-runtime/access-activity-client";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import {
  connectHub,
  connectStack,
  connectStatus,
  phoneAsks,
  signedInAs,
} from "../connect/connectHub.test-support";
import { SettingsDisplayMaskContext } from "../privacy/displayMask";
import type { OctantHostBridge } from "../shell/hostBridge";
import { HostNoticeToasts } from "./HostNoticeToasts";
import { HostFederationStackContext } from "./useHostFederationLifecycle";

function stack(
  port: AccessActivityPort,
  changeRevision: number,
  onReview: () => void,
  bridge?: Partial<OctantHostBridge>,
) {
  return (
    <HostFederationStackContext.Provider value={connectStack()}>
      <HostNoticeToasts
        bridge={bridge as OctantHostBridge | undefined}
        changeRevision={changeRevision}
        host={{ status: async () => await Promise.reject(new Error("offline")) }}
        onOpenConnect={() => undefined}
        onOpenConnectRoom={() => undefined}
        onOpenHost={() => undefined}
        onOpenThread={() => undefined}
        onReview={onReview}
        port={port}
        restartThreads={[]}
      />
    </HostFederationStackContext.Provider>
  );
}

function show(bridge: Partial<OctantHostBridge>) {
  const read = vi.fn(async () => new Response(null, { status: 404 }));
  render(stack({ baseUrl: "http://127.0.0.1:1", fetch: read }, 0, vi.fn(), bridge));
  return read;
}

describe("the window's host notices", () => {
  it("masks the latest access change title and dismisses the original notice", async () => {
    const notice = {
      kind: "provider-key-replaced",
      noticeId: "00000000-0000-4000-8000-000000000c02",
      at: "2026-11-22T20:01:00.000Z",
      actor: { kind: "agent", grantId: "00000000-0000-4000-8000-000000000e01", name: "Build bot" },
      providerInstanceId: "00000000-0000-4000-8000-000000000f01",
      providerName: "PrivateBox",
    };
    const fetch = vi.fn(async () => Response.json({ notices: [notice] }));
    const onReview = vi.fn();
    const toast = stack({ baseUrl: "http://127.0.0.1:1", fetch }, 0, onReview);
    const view = (enabled: boolean) => (
      <SettingsDisplayMaskContext value={{ enabled }}>{toast}</SettingsDisplayMaskContext>
    );
    const mounted = render(view(false));
    expect(
      await screen.findByText("The agent Build bot replaced the key for PrivateBox"),
    ).toBeVisible();
    mounted.rerender(view(true));
    expect(screen.getByText("An agent replaced the key for a provider")).toBeVisible();
    expect(mounted.container.innerHTML).not.toMatch(/Build bot|PrivateBox|00000000/);
    await userEvent.click(screen.getByRole("button", { name: "Review" }));
    expect(onReview).toHaveBeenCalledOnce();
    await userEvent.click(screen.getByRole("button", { name: "Dismiss notification" }));
    expect(fetch).toHaveBeenCalledWith(
      expect.objectContaining({ pathname: "/api/change-notices/dismiss" }),
      expect.objectContaining({ body: JSON.stringify({ noticeId: notice.noticeId }) }),
    );
  });

  it("leaves numbering to Review when a second device becomes the newest actor", async () => {
    const first = {
      kind: "thread-level-raised",
      noticeId: "00000000-0000-4000-8000-000000000c01",
      at: "2026-11-22T20:00:00.000Z",
      actor: { kind: "device", deviceId: "00000000-0000-4000-8000-000000000b01", label: "Phone" },
      surface: "code",
      threadId: "private-thread",
      threadTitle: "Private review",
      from: "ask-first",
      to: "full-access",
    };
    const newest = {
      ...first,
      noticeId: "00000000-0000-4000-8000-000000000c02",
      actor: { ...first.actor, deviceId: "00000000-0000-4000-8000-000000000b02", label: "Tablet" },
      from: "plan",
    };
    const port = {
      baseUrl: "http://127.0.0.1:1",
      fetch: vi
        .fn()
        .mockResolvedValueOnce(Response.json({ notices: [first] }))
        .mockResolvedValueOnce(Response.json({ notices: [newest, first] })),
    };
    const view = (revision: number) => (
      <SettingsDisplayMaskContext value={{ enabled: true }}>
        {stack(port, revision, vi.fn())}
      </SettingsDisplayMaskContext>
    );
    const mounted = render(view(0));
    expect(
      await screen.findByText("A device raised a thread from Ask first to Full access"),
    ).toBeVisible();
    mounted.rerender(view(1));
    expect(
      await screen.findByText("A device raised a thread from Plan to Full access"),
    ).toBeVisible();
    expect(mounted.container.innerHTML).not.toMatch(
      /Phone|Tablet|Private review|00000000|Device [0-9]|Thread [0-9]/,
    );
  });

  const asking = () =>
    connectHub({
      status: connectStatus({
        signedIn: signedInAs(),
        asking: [phoneAsks(new Date().toISOString())],
      }),
    });

  it("ask in this computer's own window whether a new phone is the person's", async () => {
    const { hub } = asking();
    show(hub);
    expect(await screen.findByText("Accept a new iPhone or iPad?")).toBeVisible();
  });

  it("ask nothing in a window that only shows another computer", async () => {
    const { hub, operations } = asking();
    const read = show({ ...hub, managedInOctant: true });
    await waitFor(() => expect(read).toHaveBeenCalled());
    expect(operations).toEqual([]);
    expect(screen.queryByText("Accept a new iPhone or iPad?")).toBeNull();
  });
});
