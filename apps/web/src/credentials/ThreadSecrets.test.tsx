import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { AskStack } from "../ui/base/OctantApprovalCard";
import { ThreadSecretResults, ThreadSecrets } from "./threadSecretSurfaces";

const card = {
  id: "00000000-0000-4000-8000-000000000001",
  threadId: "thread",
  name: "DEPLOY_TOKEN",
  label: "Deploy token",
  kind: "token",
  reason: "Publish the preview build.",
  delivery: "file",
  fields: [{ name: "DEPLOY_TOKEN", label: "Deploy token", secret: true }],
  lifetimes: ["this-turn", "24-hours"],
  defaultLifetime: "24-hours",
  sources: ["pasted"],
  remembered: [],
  state: "pending",
};

// Its first load on a busy runner takes longer than a query waits.
beforeAll(async () => {
  await import("./ThreadSecrets");
});
afterEach(() => vi.unstubAllGlobals());

function host(reply: (init: RequestInit | undefined) => unknown) {
  const fetch = vi.fn(async (_url: string, init?: RequestInit) => Response.json(reply(init)));
  vi.stubGlobal("fetch", fetch);
  return fetch;
}

describe("secret requests in a thread", () => {
  it("shows the host's cards and sends the answer to the host alone, with the window's capability", async () => {
    const user = userEvent.setup();
    const fetch = host((init) =>
      init?.method === "POST" ? { status: "accepted" } : { requests: [card], active: [] },
    );
    render(
      <ThreadSecrets
        threadId="thread"
        serverUrl="http://127.0.0.1:1"
        windowCapability="capability"
      />,
    );
    await user.type(
      await screen.findByLabelText("Deploy token", { selector: "input" }),
      "private-token{Enter}",
    );
    await waitFor(() =>
      expect(fetch.mock.calls.some(([, init]) => init?.method === "POST")).toBe(true),
    );
    const [url, init] = fetch.mock.calls.find(([, sent]) => sent?.method === "POST") ?? [];
    expect(url).toBe("http://127.0.0.1:1/api/thread-secrets");
    expect(init?.headers).toMatchObject({ "x-octant-window-capability": "capability" });
    expect(JSON.parse(String(init?.body))).toEqual({
      kind: "answer",
      threadId: "thread",
      answer: {
        id: card.id,
        action: "save",
        lifetime: "24-hours",
        fields: [{ name: "DEPLOY_TOKEN", source: "pasted", value: "private-token" }],
      },
    });
  });

  it("stands a waiting request above the composer and leaves an answered one in the conversation as a quiet row", async () => {
    const saved = {
      ...card,
      id: "00000000-0000-4000-8000-000000000003",
      name: "BUILD_TOKEN",
      label: "Build token",
      fields: [{ name: "BUILD_TOKEN", label: "Build token", secret: true }],
      state: "saved",
    };
    host(() => ({ requests: [saved, card], active: [] }));
    const place = {
      threadId: "thread",
      serverUrl: "http://127.0.0.1:1",
      windowCapability: "capability",
    };
    render(
      <>
        <section aria-label="Conversation">
          <ThreadSecretResults {...place} />
        </section>
        <AskStack>
          <ThreadSecrets {...place} />
        </AskStack>
      </>,
    );
    const stack = screen.getByRole("group", { name: "Waiting on you" });
    const conversation = screen.getByRole("region", { name: "Conversation" });
    expect(await within(stack).findByRole("form", { name: "Deploy token" })).toHaveTextContent(
      /^Sign-in/,
    );
    expect(within(stack).queryByText(/Build token/)).not.toBeInTheDocument();
    expect(await within(conversation).findByRole("status")).toHaveTextContent(
      "Build token · Saved securely",
    );
    expect(within(conversation).queryByRole("form")).not.toBeInTheDocument();
  });

  it("says in the waiting card, once, that the host is being reached again", async () => {
    let reachable = true;
    const saved = { ...card, id: "00000000-0000-4000-8000-000000000003", state: "declined" };
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        if (reachable) return Response.json({ requests: [saved, card], active: [] });
        return new Response(null, { status: 503 });
      }),
    );
    const place = {
      threadId: "thread",
      serverUrl: "http://127.0.0.1:1",
      windowCapability: "capability",
    };
    render(
      <>
        <ThreadSecretResults {...place} />
        <ThreadSecrets {...place} />
      </>,
    );
    const form = await screen.findByRole("form", { name: "Deploy token" });
    reachable = false;
    await waitFor(
      () =>
        expect(within(form).getByRole("status")).toHaveTextContent(
          "Octant is reconnecting to this computer.",
        ),
      { timeout: 3_000 },
    );
    expect(screen.getAllByText("Octant is reconnecting to this computer.")).toHaveLength(1);
  });

  it("offers no 1Password source on a paired browser's secret card", async () => {
    const user = userEvent.setup();
    const fetch = host(() => ({ requests: [card], active: [] }));
    // What the host sends a device: a linked store's sources and names are left off.
    const remembered = { id: "00000000-0000-4000-8000-000000000002", name: "DEPLOY_TOKEN" };
    const session = vi.fn(async () =>
      Response.json({
        requests: [
          {
            ...card,
            sources: ["pasted", "remembered"],
            remembered: [{ ...remembered, source: "pasted" }],
          },
        ],
        active: [],
      }),
    );
    render(
      <ThreadSecrets threadId="thread" paired={{ baseUrl: "http://127.0.0.1", fetch: session }} />,
    );
    await user.click(
      await screen.findByRole("combobox", { name: "Where Deploy token comes from" }),
    );
    const options = (await screen.findAllByRole("option")).map((option) => option.textContent);
    expect(options).toEqual(["Enter here", "Remembered"]);
    await user.click(screen.getByRole("option", { name: "Enter here" }));
    expect(screen.queryByRole("button", { name: /Pick a 1Password item/ })).toBeNull();
    // Only the device's own path is asked, never this window's host.
    expect(fetch).not.toHaveBeenCalled();
    expect(session).toHaveBeenCalledWith(
      "http://127.0.0.1/api/thread-secrets/paired",
      expect.objectContaining({ method: "POST" }),
    );
  });

  it.each(["https://evil.test", "http://evil.test", undefined])(
    "asks no other computer (%s)",
    async (serverUrl) => {
      const fetch = host(() => ({ requests: [card], active: [] }));
      render(
        <ThreadSecrets threadId="thread" serverUrl={serverUrl} windowCapability="capability" />,
      );
      await new Promise((resolve) => setTimeout(resolve, 20));
      expect(fetch).not.toHaveBeenCalled();
      expect(screen.queryByText("Deploy token")).not.toBeInTheDocument();
    },
  );

  it("keeps what was typed when the host took nothing, and clears it when that is not known", async () => {
    const user = userEvent.setup();
    let status = 413;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init?: RequestInit) =>
        init?.method === "POST"
          ? Response.json({ status: "invalid" }, { status })
          : Response.json({ requests: [card], active: [] }),
      ),
    );
    render(
      <ThreadSecrets
        threadId="thread"
        serverUrl="http://127.0.0.1:1"
        windowCapability="capability"
      />,
    );
    const input = await screen.findByLabelText("Deploy token", { selector: "input" });
    await user.type(input, "private-token{Enter}");
    expect(await screen.findByText(/could not send it/)).toBeInTheDocument();
    expect(input).toHaveValue("private-token");
    status = 503;
    await user.type(input, "{Enter}");
    expect(await screen.findByText(/result is not known/)).toBeInTheDocument();
    expect(input).toHaveValue("");
  });

  it("asks the host less often while it does not answer, and not at all in a hidden window", async () => {
    vi.useFakeTimers();
    const visibility = vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
    try {
      const fetch = vi.fn(async () => new Response(null, { status: 503 }));
      vi.stubGlobal("fetch", fetch);
      render(
        <ThreadSecrets
          threadId="thread"
          serverUrl="http://127.0.0.1:1"
          windowCapability="capability"
        />,
      );
      await vi.advanceTimersByTimeAsync(60_000);
      const calls = fetch.mock.calls.length;
      expect(calls).toBeGreaterThan(3);
      expect(calls).toBeLessThan(10);
      visibility.mockReturnValue("hidden");
      await vi.advanceTimersByTimeAsync(60_000);
      expect(fetch.mock.calls.length).toBe(calls);
    } finally {
      vi.useRealTimers();
      visibility.mockRestore();
    }
  });

  it("shows nothing for an answer it cannot read", async () => {
    const fetch = host(() => ({ requests: [{ ...card, value: "private" }], active: [] }));
    render(
      <ThreadSecrets
        threadId="thread"
        serverUrl="http://127.0.0.1:1"
        windowCapability="capability"
      />,
    );
    await waitFor(() => expect(fetch).toHaveBeenCalled());
    expect(screen.queryByText("Deploy token")).not.toBeInTheDocument();
  });
});
