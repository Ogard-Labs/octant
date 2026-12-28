// @vitest-environment jsdom
import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { MobileRemoteTransport } from "@octant/client-runtime";
import { ThemeProvider } from "../../design-system/theme";
import { VisitorShareSheet } from "./VisitorShareSheet";

const copied = vi.hoisted(() => vi.fn(async (_text: string) => true));
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
vi.mock("expo-clipboard", () => ({ setStringAsync: copied }));
vi.mock("../ui/Icon", () => ({ Icon: () => null }));
vi.mock("../ui/BottomSheet", () => ({
  BottomSheet: (props: { children: ReactNode; visible: boolean }) =>
    props.visible ? props.children : null,
}));
vi.mock("../../design-system", async () => ({
  ...(await import("../../design-system/theme")),
  ...(await import("../../design-system/tokens")),
}));

const thread = { mode: "chat", threadId: "40000000-0000-4000-8000-000000000001" } as const;
const linkId = "a".repeat(22);
const url = "https://visit.example/v/x#secret";
let container: HTMLDivElement;
let root: Root;

const settle = () => act(async () => void (await new Promise((r) => setTimeout(r, 0))));
const render = async (
  respond: (path: string, body: Record<string, unknown>) => unknown,
  visible = true,
) => {
  const transport: MobileRemoteTransport = {
    hostId: "host",
    authenticatedFetch: async (request) => {
      const answer = respond(request.path, JSON.parse(String(request.body ?? "{}")));
      return answer instanceof Response ? answer : Response.json(answer);
    },
  };
  await act(async () =>
    root.render(
      createElement(ThemeProvider, {
        preference: "light",
        children: createElement(VisitorShareSheet, {
          visible,
          onClose: () => undefined,
          host: "Studio Mac",
          title: "Can we ship?",
          thread,
          transport,
        }),
      }),
    ),
  );
  await settle();
};
const control = (id: string) => container.querySelector<HTMLElement>(`[data-testid="${id}"]`);
const press = async (id: string) => {
  expect(control(id), id).not.toBeNull();
  await act(async () => control(id)?.click());
  await settle();
};

beforeEach(() => {
  copied.mockClear();
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
});

describe("sharing a thread with a visitor from the phone", () => {
  it("makes a link that ends when chosen, copies it, and stops it", async () => {
    let links: unknown[] = [];
    const lifetimes: unknown[] = [];
    await render((path, body) => {
      if (path.endsWith("/share")) {
        lifetimes.push(body["lifetimeMs"]);
        links = [{ linkId, scope: "read", expiresAt: 1_800_000_000_000, opened: true }];
        return { status: "shared", linkId, url, expiresAt: 1_800_000_000_000, published: false };
      }
      if (path.endsWith("/stop")) {
        links = [];
        return { status: "stopped" };
      }
      return { setup: "ready", published: true, links };
    });
    expect(container.textContent).toContain("read-only link to “Can we ship”");
    expect(container.textContent).toContain("The thread stays on Studio Mac.");
    expect(container.textContent).toContain("until it expires or you stop sharing");
    expect(container.textContent).toContain("Nothing is shared with a visitor.");
    await press("mobile-visitor-hour");
    await press("mobile-visitor-make");
    expect(lifetimes).toEqual([3_600_000]);
    expect(control("mobile-visitor-url")?.textContent).toBe(url);
    expect(container.textContent).toContain("Studio Mac tries again shortly");
    await press("mobile-visitor-copy");
    expect(copied).toHaveBeenCalledWith(url);
    expect(container.textContent).toContain("· opened");
    await press(`mobile-visitor-stop-${linkId}`);
    expect(control("mobile-visitor-url")).toBeNull();
    expect(container.textContent).toContain("Stopped sharing.");
    expect(container.textContent).toContain("Nothing is shared with a visitor.");
  });

  it.each([
    ["no-hub", "no public entrance"],
    ["not-allowed", "Visitor links are off"],
  ])("says what is missing and makes no link while the setup is %s", async (setup, words) => {
    await render(() => ({ setup, published: true, links: [] }));
    expect(control(`mobile-visitor-${setup}`)?.textContent).toContain(words);
    expect(control("mobile-visitor-make")).toBeNull();
  });

  it("offers only the path while the public address is unknown", async () => {
    await render((path) =>
      path.endsWith("/share")
        ? { status: "shared", linkId, url: "/v/x#secret", expiresAt: 1, published: true }
        : { setup: "no-address", published: true, links: [] },
    );
    await press("mobile-visitor-make");
    expect(control("mobile-visitor-copy")?.textContent).toBe("Copy path");
    expect(control("mobile-visitor-share")).toBeNull();
  });

  it("asks for an update on an older computer and says when the phone may not share", async () => {
    await render(() => new Response("", { status: 404 }));
    expect(container.textContent).toContain("Update Octant on Studio Mac");
    expect(control("mobile-visitor-make")).toBeNull();
    await act(async () => root.unmount());
    root = createRoot(container);
    await render(() => new Response("", { status: 403 }));
    expect(container.textContent).toContain("doesn’t let this phone share threads");
  });

  it("does not repeat a link whose answer was lost", async () => {
    let made = 0;
    await render((path) => {
      if (!path.endsWith("/share")) return { setup: "ready", published: true, links: [] };
      made += 1;
      return new Response("", { status: 500 });
    });
    await press("mobile-visitor-make");
    expect(made).toBe(1);
    expect(control("mobile-visitor-notice")?.textContent).toContain("Couldn’t confirm the link");
  });
});
