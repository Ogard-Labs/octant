import type { AccessActivityPort } from "@octant/client-runtime/access-activity-client";
import { render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import {
  connectHub,
  connectStack,
  connectStatus,
  phoneAsks,
  signedInAs,
} from "../connect/connectHub.test-support";
import type { OctantHostBridge } from "../shell/hostBridge";
import { HostNoticeToasts } from "./HostNoticeToasts";
import { HostFederationStackContext } from "./useHostFederationLifecycle";

function show(bridge: Partial<OctantHostBridge>) {
  const read = vi.fn(async () => new Response(null, { status: 404 }));
  const port: AccessActivityPort = { baseUrl: "http://127.0.0.1:1", fetch: read };
  render(
    <HostFederationStackContext.Provider value={connectStack()}>
      <HostNoticeToasts
        bridge={bridge as OctantHostBridge}
        changeRevision={0}
        host={{ status: async () => await Promise.reject(new Error("offline")) }}
        onOpenConnect={() => undefined}
        onOpenHost={() => undefined}
        onOpenThread={() => undefined}
        onReview={() => undefined}
        port={port}
        restartThreads={[]}
      />
    </HostFederationStackContext.Provider>,
  );
  return read;
}

describe("the window's host notices", () => {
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
