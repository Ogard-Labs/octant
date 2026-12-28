// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import type { MobileRemoteTransport } from "@octant/client-runtime";
import { ThemeProvider } from "../../design-system/theme";
import { IncomingMoveCards, ThreadMoveRequestCards } from "./ThreadMoveRequestCards";

vi.mock("react-native", () => vi.importActual("react-native-web"));
vi.mock("expo-clipboard", () => ({ setStringAsync: async () => true }));
vi.mock("expo-blur", () => ({ BlurView: () => null }));
vi.mock("expo-local-authentication", () => ({}));
vi.mock("expo-haptics", () => ({}));
vi.mock("@expo/vector-icons", () => ({ Ionicons: () => null }));
vi.mock("../../design-system", async () => ({
  ...(await import("../../design-system/theme")),
  ...(await import("../../design-system/tokens")),
  ...(await import("../../design-system/GlassSurface")),
}));

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const thread = { mode: "work", threadId: "00000000-0000-4000-8000-000000000020" } as const;

async function shown(
  read: unknown,
  authenticator?: import("../security/BiometricGate").BiometricAuthenticator,
) {
  const sent: string[] = [];
  const authenticatedFetch: MobileRemoteTransport["authenticatedFetch"] = async (request) => {
    if (request.method === "GET") {
      return Response.json(sent.length === 0 ? read : authenticator ? [] : { status: "read" });
    }
    sent.push(String(request.body));
    return Response.json({ status: "answered" });
  };
  const node = document.createElement("div");
  document.body.append(node);
  const root = createRoot(node);
  await act(async () =>
    root.render(
      createElement(ThemeProvider, {
        preference: "light",
        children: authenticator
          ? createElement(IncomingMoveCards, {
              transport: { hostId: "studio", authenticatedFetch },
              authenticator,
            })
          : createElement(ThreadMoveRequestCards, {
              transport: { hostId: "studio", authenticatedFetch },
              thread,
            }),
      }),
    ),
  );
  const press = async (label: string) => {
    const button = node.querySelector<HTMLElement>(`[aria-label="${label}"]`);
    expect(button).not.toBeNull();
    await act(async () => button?.click());
  };
  return {
    node,
    sent,
    press,
    answers: () =>
      [...node.querySelectorAll('[role="button"]')].map((button) =>
        button.getAttribute("aria-label"),
      ),
    close: () => {
      act(() => root.unmount());
      node.remove();
    },
  };
}

it("names the exact transfer on the selected phone and sends approval only after unlocking", async () => {
  const requestId = crypto.randomUUID();
  const moves = [
    {
      requestId,
      source: "Laptop",
      destination: "Studio",
      threadId: thread.threadId,
      mode: "work",
      title: "Design",
      expiresAt: new Date(Date.now() + 300000).toISOString(),
    },
  ];
  const authenticate = vi.fn(async (): Promise<"confirmed" | "denied"> => "denied");
  const authenticator = { authenticate, hasDeviceCredential: async () => true };
  const card = await shown(moves, authenticator);
  expect(card.node.textContent).toContain("Laptop → Studio");
  expect(card.node.textContent).toContain("Design");
  expect(card.node.textContent).toContain("Thread 00000000 · Expires");
  expect(card.node.textContent).not.toContain("work ·");
  expect(card.answers()).toEqual(["Decline move", "Approve move"]);
  await card.press("Approve move");
  expect(card.sent).toEqual([]);
  authenticate.mockResolvedValue("confirmed");
  await card.press("Approve move");
  expect(card.sent.map((body) => JSON.parse(body))).toEqual([{ requestId, approve: true }]);
  card.close();
  const decline = await shown(moves, authenticator);
  await decline.press("Decline move");
  expect(decline.sent.map((body) => JSON.parse(body))).toEqual([{ requestId, approve: false }]);
  expect(authenticate).toHaveBeenCalledTimes(2);
  decline.close();
});

it("asks the person to link a computer, and answers with the computer they linked", async () => {
  const card = await shown({
    status: "read",
    link: {
      requestId: "00000000-0000-4000-8000-000000000041",
      name: "the build box",
      reason: "Its tests need Linux.",
      joined: [{ memberId: "00000000-0000-4000-8000-000000000042", name: "Build box" }],
      requestedAt: "2026-12-09T10:00:00.000Z",
    },
  });
  try {
    expect(card.node.textContent).toContain("The agent asks you to link the build box.");
    expect(card.node.textContent).toContain("Its tests need Linux.");
    // The way out first, the answer that goes ahead last.
    expect(card.answers()).toEqual(["Decline", "It did not link", "Linked Build box"]);
    await card.press("Linked Build box");
    expect(card.sent.map((body) => JSON.parse(body))).toEqual([
      {
        kind: "link-answer",
        thread,
        requestId: "00000000-0000-4000-8000-000000000041",
        answer: "linked",
        memberId: "00000000-0000-4000-8000-000000000042",
      },
    ]);
  } finally {
    card.close();
  }
});

it("offers only the ways out until a computer has joined", async () => {
  const card = await shown({
    status: "read",
    link: {
      requestId: "00000000-0000-4000-8000-000000000041",
      name: "the build box",
      reason: "Its tests need Linux.",
      joined: [],
      requestedAt: "2026-12-09T10:00:00.000Z",
    },
  });
  try {
    expect(card.answers()).toEqual(["Decline", "It did not link"]);
    await card.press("It did not link");
    expect(card.sent.map((body) => JSON.parse(body))).toEqual([
      {
        kind: "link-answer",
        thread,
        requestId: "00000000-0000-4000-8000-000000000041",
        answer: "failed",
      },
    ]);
  } finally {
    card.close();
  }
});

it("lets the person pick any of the computers that joined, not only the first three", async () => {
  const fourth = "00000000-0000-4000-8000-000000000045";
  const card = await shown({
    status: "read",
    link: {
      requestId: "00000000-0000-4000-8000-000000000041",
      name: "the build box",
      reason: "Its tests need Linux.",
      joined: [
        { memberId: "00000000-0000-4000-8000-000000000042", name: "Build box 1" },
        { memberId: "00000000-0000-4000-8000-000000000043", name: "Build box 2" },
        { memberId: "00000000-0000-4000-8000-000000000044", name: "Build box 3" },
        { memberId: fourth, name: "Build box 4" },
      ],
      requestedAt: "2026-12-09T10:00:00.000Z",
    },
  });
  try {
    await card.press("Linked Build box 4");
    expect(card.sent.map((body) => JSON.parse(body))).toEqual([
      {
        kind: "link-answer",
        thread,
        requestId: "00000000-0000-4000-8000-000000000041",
        answer: "linked",
        memberId: fourth,
      },
    ]);
  } finally {
    card.close();
  }
});
