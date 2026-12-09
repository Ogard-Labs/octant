// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import type { MobileRemoteTransport } from "@octant/client-runtime";
import { ThemeProvider } from "../../design-system/theme";
import { ThreadMoveRequestCards } from "./ThreadMoveRequestCards";

vi.mock("react-native", () => vi.importActual("react-native-web"));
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
const requestId = "00000000-0000-4000-8000-000000000021";

async function shown(
  read: unknown,
  authenticate: () => Promise<"confirmed" | "denied"> = async () => "confirmed",
) {
  const sent: string[] = [];
  const authenticatedFetch: MobileRemoteTransport["authenticatedFetch"] = async (request) => {
    if (request.method === "GET") {
      return Response.json(sent.length === 0 ? read : { status: "read", requests: [] });
    }
    sent.push(String(request.body));
    return Response.json({ status: "waiting-for-turn" });
  };
  const node = document.createElement("div");
  document.body.append(node);
  const root = createRoot(node);
  await act(async () =>
    root.render(
      createElement(ThemeProvider, {
        preference: "light",
        children: createElement(ThreadMoveRequestCards, {
          transport: { hostId: "studio", authenticatedFetch },
          authenticator: { hasDeviceCredential: async () => true, authenticate },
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
    close: () => {
      act(() => root.unmount());
      node.remove();
    },
  };
}

it("shows the agent's request with its text and moves the thread only once the person confirms on the phone", async () => {
  const authenticate = vi
    .fn<() => Promise<"confirmed" | "denied">>()
    .mockResolvedValueOnce("denied")
    .mockResolvedValueOnce("confirmed");
  const card = await shown(
    {
      status: "read",
      requests: [
        {
          requestId,
          thread,
          memberId: "00000000-0000-4000-8000-000000000031",
          memberName: "Office iMac",
          projectId: "00000000-0000-4000-8000-000000000032",
          projectName: "Migrations",
          continuation: "Run the migration tests there.",
          requestedAt: "2026-12-09T10:00:00.000Z",
        },
      ],
    },
    authenticate,
  );
  try {
    expect(card.node.textContent).toContain("Move this thread to Migrations on Office iMac?");
    expect(card.node.textContent).toContain("Run the migration tests there.");
    await card.press("Move");
    expect(card.sent).toEqual([]);
    await card.press("Move");
    expect(card.sent.map((body) => JSON.parse(body))).toEqual([
      { kind: "accept", thread, requestId },
    ]);
  } finally {
    card.close();
  }
});

it("says which computer a limited thread works for, and makes it the person's own after confirming", async () => {
  const card = await shown({
    status: "read",
    requests: [],
    limited: { memberName: "Laptop", level: "ask-first" },
  });
  try {
    expect(card.node.textContent).toContain("This thread moved here from Laptop.");
    expect(card.node.textContent).toContain("at Ask first at most");
    await card.press("Make it mine");
    expect(card.sent.map((body) => JSON.parse(body))).toEqual([{ kind: "adopt", thread }]);
  } finally {
    card.close();
  }
});

it("keeps the agent's note after this computer refused its turn, and puts it away on Dismiss", async () => {
  const card = await shown({
    status: "read",
    requests: [],
    continuation: { memberName: "Laptop", status: "refused", text: "Run the migration tests." },
  });
  try {
    expect(card.node.textContent).toContain(
      "This computer did not start the agent's next step from Laptop.",
    );
    expect(card.node.textContent).toContain("Run the migration tests.");
    await card.press("Dismiss");
    expect(card.sent.map((body) => JSON.parse(body))).toEqual([
      { kind: "dismiss-continuation", thread },
    ]);
  } finally {
    card.close();
  }
});

it("asks the person to link a computer, and answers with the computer they linked", async () => {
  const card = await shown({
    status: "read",
    requests: [],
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

it("lets the person pick any of the computers that joined, not only the first three", async () => {
  const fourth = "00000000-0000-4000-8000-000000000045";
  const card = await shown({
    status: "read",
    requests: [],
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
