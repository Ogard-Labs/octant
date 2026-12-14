import { usePersonalMove } from "./usePersonalMove";
import type { MovedThreadReference } from "@octant/contracts";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { ThreadMoveComputerCard } from "./ThreadMoveComputerCard";

const remote = vi.hoisted(() => ({ ready: false, origin: "https://devbox.example:8443" }));
vi.mock("../../host/useHostFederationLifecycle", () => ({
  useHostFederationStack: () => ({
    transports: {
      remoteTransportFor: (hostId: string) => (remote.ready ? { hostId } : undefined),
      get: (hostId: string) => ({ hostId, kind: "remote", origin: remote.origin }),
    },
  }),
}));

const THREAD: MovedThreadReference = {
  mode: "code",
  threadId: "77777777-7777-4777-8777-777777777777",
};

describe("Computer card in Environment", () => {
  it("shows this computer's name with the badge and offers read-only Share with visitor", async () => {
    const hubRequest = vi.fn(async () => ({
      status: 200,
      body: { visitors: { spoke: { links: [], published: true } } },
    }));
    render(
      <ThreadMoveComputerCard
        hostName="Mac Studio"
        hubRequest={hubRequest}
        isThisComputer
        thread={THREAD}
        threadTitle="Fix the login page"
      />,
    );

    expect(screen.getByText("Mac Studio")).toBeTruthy();
    expect(screen.getByText("This computer")).toBeTruthy();
    const shareButton = screen.getByRole("button", { name: "Share with visitor…" });
    await userEvent.click(shareButton);
    expect(await screen.findByRole("heading", { name: "Share with visitor" })).toBeTruthy();
  });

  it("shows only the computer name without Share with visitor for a thread on another computer", () => {
    const hubRequest = vi.fn(async () => ({ status: 200, body: {} }));
    render(
      <ThreadMoveComputerCard
        hostName="Office iMac"
        hubRequest={hubRequest}
        isThisComputer={false}
        thread={THREAD}
        threadTitle="Fix the login page"
      />,
    );

    expect(screen.getAllByText("Office iMac")).toHaveLength(1);
    expect(screen.queryByRole("button", { name: "Share with visitor…" })).toBeNull();
  });

  it("does not duplicate the This computer label when the host name is already This computer", () => {
    render(
      <ThreadMoveComputerCard
        hostName="This computer"
        isThisComputer
        thread={THREAD}
        threadTitle="Fix the login page"
      />,
    );

    expect(screen.getAllByText("This computer")).toHaveLength(1);
    expect(screen.getByRole("group", { name: "Computer" })).toBeVisible();
    expect(screen.queryByText("Computer")).toBeNull();
  });
});

it.each(["chat", "code", "work"] as const)(
  "reviews the %s destination before moving and offers only retry after release",
  async (mode) => {
    const destination = "88888888-8888-4888-8888-888888888888";
    const threadId = THREAD.threadId;
    const review = "b".repeat(64);
    const fetch = vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => {
      const request = JSON.parse(String(init?.body));
      expect(new Headers(init?.headers).get("x-octant-window-capability")).toBe("local-capability");
      if (request.kind === "inspect")
        return Response.json({
          status: "available",
          computers: [{ memberId: destination, name: "Devbox" }],
          ...(mode === "code" ? { previousComputer: destination } : {}),
        });
      if (request.kind === "preview")
        return Response.json({
          status: "preview",
          destination,
          name: "Devbox",
          provider: destination,
          providerName: "My provider",
          model: "example-model",
          turns: 4,
          bytes: 1280,
          ...(mode === "work"
            ? {
                work: {
                  source: {
                    nameDigest: "a".repeat(64),
                    bindingDigest: "b".repeat(64),
                    plan: false,
                  },
                  project: {
                    name: "Design",
                    projectId: threadId,
                    bindingRevisionId: destination,
                    version: 1,
                    providerVersion: 1,
                  },
                },
              }
            : {}),
          ...(mode === "code"
            ? {
                code: {
                  checkout: {
                    repository: "a".repeat(64),
                    head: "d".repeat(40),
                    branch: "feature/demo",
                    plan: false,
                  },
                  project: { name: "Site", projectId: threadId, bindingRevisionId: destination },
                },
              }
            : {}),
          review,
        });
      if (request.kind === "confirm") {
        expect(request).toEqual({ kind: "confirm", threadId, destination, review });
        return Response.json({ status: "pending", destination, name: "Devbox", canCancel: false });
      }
      return Response.json({
        status: "complete",
        destination,
        name: "Devbox",
        destinationThreadId: destination,
      });
    });
    vi.stubGlobal("fetch", fetch);
    function Computer() {
      const transfer = usePersonalMove(threadId, "http://127.0.0.1:1234", "local-capability");
      return (
        <ThreadMoveComputerCard
          hostName="Laptop"
          isThisComputer
          thread={{ ...THREAD, mode }}
          threadTitle="Release notes"
          transfer={transfer}
        />
      );
    }
    try {
      render(<Computer />);
      await userEvent.click(
        await screen.findByRole("button", {
          name: mode === "code" ? "Move back to Devbox…" : "Move to Devbox…",
        }),
      );
      expect(await screen.findByText(/My provider.*example-model/)).toBeVisible();
      if (mode === "work")
        expect(screen.getByText(/Design.*Work.*Strict on.*Ask first/)).toBeVisible();
      if (mode === "code")
        expect(screen.getByText(/Site.*feature\/demo at dddddddd/)).toBeVisible();
      expect(fetch).toHaveBeenCalledTimes(2);
      await userEvent.click(screen.getByRole("button", { name: "Move conversation" }));
      expect(await screen.findByText(/waiting for Devbox/i)).toBeVisible();
      expect(screen.queryByRole("button", { name: "Cancel move" })).toBeNull();
      await userEvent.click(screen.getByRole("button", { name: "Retry" }));
      expect(await screen.findByText(/moved to Devbox/i)).toBeVisible();
      expect(screen.queryByRole("button", { name: "Open there" })).toBeNull();
    } finally {
      vi.unstubAllGlobals();
    }
  },
);

it("rechecks the computer before opening its authenticated Chat link and passes no credentials", async () => {
  const destination = "88888888-8888-4888-8888-888888888888";
  const open = vi.fn();
  vi.stubGlobal("open", open);
  remote.ready = true;
  try {
    render(
      <ThreadMoveComputerCard
        hostName="Laptop"
        isThisComputer
        thread={{ ...THREAD, mode: "chat" }}
        threadTitle="Release notes"
        transfer={{
          result: {
            status: "complete",
            name: "Devbox",
            destination,
            destinationThreadId: THREAD.threadId,
          },
          busy: false,
          uncertain: false,
          notice: "Moved to Devbox.",
          run: async () => {},
        }}
      />,
    );
    const button = screen.getByRole("button", { name: "Open there" });
    await userEvent.click(button);
    expect(open).toHaveBeenCalledExactlyOnceWith(
      remote.origin + "/?continueMode=chat&continueThread=" + THREAD.threadId,
      "_blank",
      "noopener,noreferrer",
    );
    remote.ready = false;
    await userEvent.click(button);
    expect(open).toHaveBeenCalledTimes(1);
  } finally {
    remote.ready = false;
    vi.unstubAllGlobals();
  }
});
