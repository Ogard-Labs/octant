import {
  LOCAL_HOST_ID,
  decodeChatThreadId,
  decodeProjectId,
  decodeProviderInstanceId,
  decodeZenThreadCatalogEntry,
  decodeZenThreadCatalogRef,
} from "@octant/contracts";
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { HostPlatformContext } from "../platform";
import { ZenThreadPicker } from "./ZenThreadPicker";

const threadId = decodeChatThreadId("00000000-0000-4000-8000-000000000001");
const catalogRef = decodeZenThreadCatalogRef(`chat:${threadId}`);
const entry = decodeZenThreadCatalogEntry({
  catalogRef,
  hostId: LOCAL_HOST_ID,
  hostLabel: "This Mac",
  mode: "chat",
  projectId: decodeProjectId("00000000-0000-4000-8000-000000000002"),
  projectLabel: "AuroraDocs",
  threadId,
  title: "Release blocker",
  status: "active",
  recentActivityAt: "2026-07-28T12:00:00.000Z",
  providerInstanceId: decodeProviderInstanceId("00000000-0000-4000-8000-000000000003"),
  modelId: "model-local",
  sourceContext: {
    hostId: LOCAL_HOST_ID,
    mode: "chat",
    projectId: "00000000-0000-4000-8000-000000000002",
    threadKind: "chat",
    threadId,
  },
});

describe("ZenThreadPicker", () => {
  it("dates a thread in a way a person reads, and drops the provider instance id", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-07-28T15:00:00.000Z"));
    try {
      render(
        <ZenThreadPicker
          entries={[entry]}
          onPin={vi.fn()}
          onClose={vi.fn()}
          onQueryChange={vi.fn()}
          query=""
        />,
      );

      expect(screen.getByText("3h", { selector: "time" })).toHaveAttribute("title", "3h ago");
      // The stored ISO string and the instance UUID were the first two things
      // the reader met in Zen, and neither says anything they can act on.
      expect(screen.queryByText(/2026-07-28T12:00:00\.000Z/)).not.toBeInTheDocument();
      expect(screen.queryByText(/00000000-0000-4000-8000-000000000003/)).not.toBeInTheDocument();
      // The model that answers is named in words, with its id in the tooltip.
      expect(screen.getByText("Model Local")).toHaveAttribute("title", "model-local");
    } finally {
      vi.useRealTimers();
    }
  });

  it("shows source identity and pins the exact catalog reference", () => {
    const onPin = vi.fn();
    const onQueryChange = vi.fn();
    render(
      <ZenThreadPicker
        entries={[entry]}
        onPin={onPin}
        onClose={vi.fn()}
        onQueryChange={onQueryChange}
        query=""
      />,
    );

    expect(screen.getByText("Release blocker")).toBeInTheDocument();
    expect(screen.getByText(/^AuroraDocs ·/)).toBeInTheDocument();
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "release" } });
    fireEvent.click(screen.getByRole("button", { name: "Pin Release blocker" }));
    expect(onQueryChange).toHaveBeenCalledWith("release");
    expect(onPin).toHaveBeenCalledWith(catalogRef);
  });

  it("names a thread's lifecycle only when it is not active", () => {
    render(
      <ZenThreadPicker
        entries={[
          entry,
          {
            ...entry,
            catalogRef: decodeZenThreadCatalogRef(
              `chat:${decodeChatThreadId("00000000-0000-4000-8000-000000000009")}`,
            ),
            title: "Old plan",
            status: "archived",
          },
        ]}
        onPin={vi.fn()}
        onClose={vi.fn()}
        onQueryChange={vi.fn()}
        query=""
      />,
    );

    const places = screen.getAllByText(/^AuroraDocs ·/).map((line) => line.textContent);
    expect(places).toEqual(["AuroraDocs · Model Local", "AuroraDocs · Archived · Model Local"]);
    expect(screen.queryByText(/Active/)).not.toBeInTheDocument();
  });

  it("names the computer the listed threads are on", () => {
    const picker = (
      <ZenThreadPicker
        entries={[entry]}
        onPin={vi.fn()}
        onClose={vi.fn()}
        onQueryChange={vi.fn()}
        query=""
      />
    );
    const { unmount } = render(
      <HostPlatformContext.Provider value="linux">{picker}</HostPlatformContext.Provider>,
    );
    expect(
      screen.getByText(/Choose a thread on this computer to pin it to the desk/),
    ).toBeVisible();
    unmount();

    render(<HostPlatformContext.Provider value="darwin">{picker}</HostPlatformContext.Provider>);
    expect(screen.getByText(/Choose a thread on this Mac to pin it to the desk/)).toBeVisible();
  });
});
