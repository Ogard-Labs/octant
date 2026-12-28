// @vitest-environment jsdom
import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { MobileRemoteTransport } from "@octant/client-runtime";
import type { PersonalMoveCommand } from "@octant/contracts/thread-move-requests";
import { ThemeProvider } from "../../design-system/theme";
import { createMobileMockScenario } from "../dev/mobileMockScenario";
import { useThreadMoveAndShare, type ThreadMoveAndShare } from "./useThreadMoveAndShare";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
vi.mock("expo-clipboard", () => ({ setStringAsync: async () => true }));
vi.mock("../ui/Icon", () => ({ Icon: () => null }));
vi.mock("../ui/BottomSheet", () => ({
  BottomSheet: (props: { children: ReactNode; visible: boolean }) =>
    props.visible ? props.children : null,
}));
vi.mock("../ui/ThemeSwitch", () => ({
  ThemeSwitch: (props: { testID: string; value: boolean; onValueChange: (on: boolean) => void }) =>
    createElement("button", {
      "data-testid": props.testID,
      onClick: () => props.onValueChange(!props.value),
    }),
}));
vi.mock("../surfaces/ThreadMoveRequestCards", () => ({ IncomingMoveCards: () => null }));
vi.mock("../../design-system", async () => ({
  ...(await import("../../design-system/theme")),
  ...(await import("../../design-system/tokens")),
}));

const STUDIO = "11111111-1111-4111-8111-111111111111";
const TRAVEL = "22222222-2222-4222-8222-222222222222";
const DEVBOX = "33333333-3333-4333-8333-333333333333";
const codeThread = { mode: "code", threadId: "60000000-0000-4000-8000-000000000001" } as const;
const chatThread = { mode: "chat", threadId: "40000000-0000-4000-8000-000000000001" } as const;

let container: HTMLDivElement;
let root: Root;
let current: ThreadMoveAndShare;
const commands: PersonalMoveCommand[] = [];
const onOpenThread = vi.fn();
const onOpenCanvas = vi.fn();

/** The demo's own computer, so its answers are the ones a person sees there. */
function sampleComputer(): MobileRemoteTransport {
  const sample = createMobileMockScenario("full").transports.find((t) => t.hostId === STUDIO)!;
  return {
    hostId: STUDIO,
    authenticatedFetch: (request) => {
      if (request.path === "/api/thread-move-requests/transfer")
        commands.push(JSON.parse(String(request.body)));
      return sample.authenticatedFetch(request);
    },
  };
}

function Harness(props: {
  readonly transport: MobileRemoteTransport | undefined;
  readonly thread: typeof codeThread | typeof chatThread;
  readonly destination?: MobileRemoteTransport | undefined;
}) {
  current = useThreadMoveAndShare({
    transport: props.transport,
    thread: props.thread,
    title: "Review loop",
    host: "Studio Mac",
    offlineDemo: false,
    connectedTo: (id) => (id === TRAVEL ? props.destination : undefined),
    onOpenThread,
    onOpenCanvas,
  });
  return current.sheets;
}

const settle = () => act(async () => void (await new Promise((r) => setTimeout(r, 0))));
const render = async (props: Parameters<typeof Harness>[0]) => {
  await act(async () =>
    root.render(
      createElement(ThemeProvider, {
        preference: "light",
        children: createElement(Harness, props),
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
const openSheet = async (id: string) => {
  await act(async () => current.actions.find((action) => action.testID === id)?.onPress());
  await settle();
};

beforeEach(() => {
  commands.length = 0;
  onOpenThread.mockReset();
  onOpenCanvas.mockReset();
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
});

describe("moving a thread from the phone", () => {
  it("offers nothing where the phone does not act as the computer's person", async () => {
    await render({ transport: undefined, thread: codeThread });
    expect(current).toMatchObject({ actions: [], heldReason: undefined, sheets: null });
    expect(commands).toEqual([]);
  });

  it("reviews, chooses a new file, moves and holds the thread until the computer settles it", async () => {
    await render({ transport: sampleComputer(), thread: codeThread });
    await openSheet("mobile-move-open");
    await press(`mobile-move-to-${TRAVEL}`);
    expect(container.textContent).toContain("Move to Travel MacBook?");
    expect(container.textContent).toContain("The original on Studio Mac becomes read-only.");
    expect(container.textContent).toContain("No sharing link is created.");
    expect(container.textContent).toContain("What stays on Studio Mac");
    expect(container.textContent).toContain("connect this phone to Travel MacBook");
    await press("mobile-move-file-scripts/try-review.ts");
    await press("mobile-move-confirm");
    expect(commands.at(-1)).toMatchObject({
      kind: "confirm",
      destination: TRAVEL,
      selectedUntracked: ["scripts/try-review.ts"],
    });
    expect(commands.at(-1)).not.toHaveProperty("continueCode");
    expect(control("mobile-move-pending")).not.toBeNull();
    expect(current.heldReason).toBeDefined();
    expect(current.notice?.label).toBe("Moving to Travel MacBook");
    await press("mobile-move-retry");
    expect(control("mobile-move-complete")?.textContent).toContain("Moved to Travel MacBook");
    expect(current).toMatchObject({ heldReason: "Continue this thread on Travel MacBook." });
    // Without a connection there, the phone says so and opens nothing.
    expect(control("mobile-move-open-there")).toBeNull();
  });

  it("gives the thread back when the move is cancelled", async () => {
    await render({ transport: sampleComputer(), thread: chatThread });
    await openSheet("mobile-move-open");
    await press(`mobile-move-to-${TRAVEL}`);
    await press("mobile-move-confirm");
    await press("mobile-move-cancel");
    expect(control(`mobile-move-to-${TRAVEL}`)).not.toBeNull();
    expect(current.heldReason).toBeUndefined();
  });

  it("reads a refusal in the computer's words and goes back to the choice", async () => {
    await render({ transport: sampleComputer(), thread: chatThread });
    await openSheet("mobile-move-open");
    await press(`mobile-move-to-${DEVBOX}`);
    expect(control("mobile-move-refused")?.textContent).toContain("move permissions");
    await press("mobile-move-back");
    expect(control(`mobile-move-to-${DEVBOX}`)).not.toBeNull();
  });

  it("sends one message straight to the new computer and opens the thread there", async () => {
    const sent: string[] = [];
    const destination: MobileRemoteTransport = {
      hostId: TRAVEL,
      authenticatedFetch: async (request) => {
        if (request.path === "/api/chat/commands") {
          sent.push(String(request.body));
          return Response.json({});
        }
        return Response.json({
          deviceId: "85000000-0000-4000-8000-000000000001",
          deviceLabel: "Phone",
          origin: "https://phone.octant.invalid",
          credentialGeneration: 1,
          createdAt: "2026-12-26T09:00:00.000Z",
          expiresAt: "2027-12-26T09:00:00.000Z",
          lastSeenAt: "2026-12-26T09:00:00.000Z",
          state: "active",
          actsAsHostPerson: true,
        });
      },
    };
    const next = { expectedVersion: 2, submissionId: "99999999-9999-4999-8999-999999999999" };
    const sample = sampleComputer();
    const transport: MobileRemoteTransport = {
      hostId: STUDIO,
      authenticatedFetch: async (request) => {
        const command = JSON.parse(String(request.body ?? "{}")) as PersonalMoveCommand;
        if (command.kind !== "confirm") return sample.authenticatedFetch(request);
        expect(command).toMatchObject({ continueChat: true });
        return Response.json({
          status: "complete",
          name: "Travel MacBook",
          destination: TRAVEL,
          destinationThreadId: chatThread.threadId,
          nextChat: next,
        });
      },
    };
    await render({ transport, thread: chatThread, destination });
    await openSheet("mobile-move-open");
    await press(`mobile-move-to-${TRAVEL}`);
    await press("mobile-move-continue-switch");
    const field = control("mobile-move-message") as HTMLTextAreaElement;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")?.set?.call(
        field,
        "Carry on.",
      );
      field.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await press("mobile-move-confirm");
    expect(sent.map((body) => JSON.parse(body))).toEqual([
      { kind: "send-chat-turn", threadId: chatThread.threadId, ...next, prompt: "Carry on." },
    ]);
    expect(container.textContent).toContain("accepted on Travel MacBook");
    await press("mobile-move-open-there");
    expect(onOpenThread).toHaveBeenCalledWith(
      expect.objectContaining({ hostId: TRAVEL, mode: "chat", threadId: chatThread.threadId }),
    );
  });

  it("asks for an update on an older computer and still leaves a request there", async () => {
    const requests: string[] = [];
    const transport: MobileRemoteTransport = {
      hostId: STUDIO,
      authenticatedFetch: async (request) => {
        requests.push(request.path);
        return request.path === "/api/thread-move-requests/commands"
          ? Response.json({ status: "answered" })
          : new Response("", { status: 404 });
      },
    };
    await render({ transport, thread: codeThread });
    expect(current.heldReason).toBeUndefined();
    await openSheet("mobile-move-open");
    expect(control("mobile-move-update-host")?.textContent).toContain(
      "Update Octant on Studio Mac",
    );
    await press("mobile-move-request");
    expect(requests).toContain("/api/thread-move-requests/commands");
    expect(container.textContent).toContain("Nothing has moved yet");
  });

  it("opens the private copy as a Canvas and publishes nothing", async () => {
    await render({ transport: sampleComputer(), thread: chatThread });
    await openSheet("mobile-share-as-link-open");
    expect(container.textContent).toContain("Nothing leaves Studio Mac until you share the copy.");
    expect(container.textContent).toContain("link shares only this snapshot");
    expect(container.textContent).toContain("set an expiry and optional password");
    await press("mobile-share-as-link-confirm");
    expect(onOpenCanvas).toHaveBeenCalledWith("88000000-0000-4000-8000-000000000001");
  });
});
