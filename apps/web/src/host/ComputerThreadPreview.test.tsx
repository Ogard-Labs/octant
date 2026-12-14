import { decodeComputerLinkCommand, decodeComputerLinkInventory } from "@octant/contracts";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { ComputerThreadPreview } from "./ComputerThreadPreview";

const peer = decodeComputerLinkInventory({
  endpoint: {
    id: "10000000-0000-4000-8000-000000000011",
    name: "Studio",
    origin: "https://192.168.0.22",
    pin: "a".repeat(64),
    fingerprint: "b".repeat(64),
  },
  projects: [],
  links: [],
}).endpoint;

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

it("only follows a selected worker while visible, shows inert text and clears it when the grant ends", async () => {
  if (!peer) throw new Error("Missing computer.");
  vi.useFakeTimers();
  const visibility = vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
  const pass = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
  const reference =
    "30000000-0000-4000-8000-000000000010@20000000-0000-4000-8000-000000000010@" + peer.id;
  const title = "Run billing tests";
  const occurredAt = "2026-10-01T10:00:00.000Z";
  const text = "<a href='https://example.org'>Details</a>";
  let message = text;
  let available = true;
  const request = vi.fn(async (_operation: string, body?: unknown) => {
    const command = decodeComputerLinkCommand(body);
    if (!available) return { status: 401, body: {} };
    if (command.kind === "list-threads")
      return {
        status: 200,
        body: {
          threads: [
            {
              reference,
              title,
              kind: "worker",
              state: "working",
              stateChangedAt: occurredAt,
              projectTitle: "Billing",
            },
          ],
          truncated: false,
        },
      };
    return {
      status: 200,
      body: {
        title,
        reference,
        state: "waiting-for-person",
        transcript: [
          { role: "user", text: "Worker instructions", occurredAt },
          { role: "assistant", text: message, occurredAt },
        ],
        truncated: true,
      },
    };
  });
  render(
    <ComputerThreadPreview hub={{ hubAdministrationRequest: request }} peer={peer} version={4} />,
  );
  await pass(60_000);
  expect(request).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Preview threads on Studio" }));
  await pass(0);
  const target = { id: peer.id, expectedVersion: 4 };
  expect(request).toHaveBeenCalledExactlyOnceWith("computer-links", {
    ...target,
    kind: "list-threads",
  });
  expect(screen.getByText(/Worker/)).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Follow " + title }));
  await pass(0);
  expect(request).toHaveBeenLastCalledWith("computer-links", {
    ...target,
    kind: "read-thread",
    reference,
  });
  expect(screen.getByText(text)).toBeInTheDocument();
  expect(screen.queryByRole("link")).not.toBeInTheDocument();
  expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
  expect(screen.getByText(/Pair directly with Studio/)).toBeInTheDocument();
  expect(screen.getByText(/Recent messages only/)).toBeInTheDocument();
  expect(screen.getByText(/Waiting for you/)).toBeInTheDocument();
  expect(screen.getByText(/Prompt ·/)).toBeInTheDocument();
  const log = screen.getByRole("log");
  Object.defineProperties(log, {
    scrollHeight: { value: 600 },
    clientHeight: { value: 200 },
  });
  message = "Second message";
  await pass(5_000);
  expect(log.scrollTop).toBe(400);
  fireEvent.scroll(log, { target: { scrollTop: 20 } });
  message = "Third message";
  await pass(5_000);
  expect(log.scrollTop).toBe(20);
  expect(screen.getByText(message)).toBeInTheDocument();
  const before = request.mock.calls.length;
  visibility.mockReturnValue("hidden");
  act(() => void document.dispatchEvent(new Event("visibilitychange")));
  await pass(60_000);
  expect(request).toHaveBeenCalledTimes(before);
  available = false;
  visibility.mockReturnValue("visible");
  act(() => void document.dispatchEvent(new Event("visibilitychange")));
  await pass(0);
  expect(screen.queryByText(message)).not.toBeInTheDocument();
  expect(screen.getByText(/Preview unavailable/)).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Close preview on Studio" }));
  await pass(60_000);
  expect(request).toHaveBeenCalledTimes(before + 1);
});
