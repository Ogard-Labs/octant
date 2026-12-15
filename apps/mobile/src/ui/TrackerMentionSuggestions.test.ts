// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { MobileRemoteTransport } from "@octant/client-runtime";
import { ThemeProvider } from "../../design-system/theme";
import { TrackerMentionSuggestions } from "./TrackerMentionSuggestions";

vi.mock("react-native", () => vi.importActual("react-native-web"));
vi.mock("@expo/vector-icons", () => ({ Ionicons: () => null }));
vi.mock("../../design-system", async () => ({
  ...(await import("../../design-system/theme")),
  ...(await import("../../design-system/tokens")),
}));

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const roots: Root[] = [];

afterEach(async () => {
  vi.useRealTimers();
  for (const root of roots.splice(0)) {
    await act(async () => {
      root.unmount();
    });
  }
  document.body.innerHTML = "";
});

describe("mobile # tracker mention suggestions", () => {
  it("searches read-only tracker items and inserts the chosen PR reference into the draft", async () => {
    vi.useFakeTimers();
    const requests: Array<unknown> = [];
    const transport: MobileRemoteTransport = {
      hostId: "11111111-1111-4111-8111-111111111111",
      authenticatedFetch: async ({ path, body }) => {
        requests.push({ path, body: JSON.parse(String(body)) });
        return Response.json({
          candidates: [
            {
              kind: "pull-request",
              source: "github",
              id: "42",
              url: "https://github.com/acme/octant/pull/42",
              title: "Fix mobile reconnect",
              state: "open",
              container: "acme/octant",
              person: "henrik",
            },
          ],
        });
      },
    };
    const onChoose = vi.fn();
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    roots.push(root);

    await act(async () => {
      root.render(
        createElement(ThemeProvider, {
          preference: "light",
          children: createElement(TrackerMentionSuggestions, {
            maxHeight: 160,
            draft: "Please check #42",
            onChoose,
            scope: { projectId: "22222222-2222-4222-8222-222222222222" },
            selectionEnd: 16,
            transport,
          }),
        }),
      );
    });

    await act(async () => {
      await vi.advanceTimersByTimeAsync(220);
    });

    expect(requests).toEqual([
      {
        path: "/api/thread-mentions/trackers",
        body: { query: "42", projectId: "22222222-2222-4222-8222-222222222222" },
      },
    ]);
    const row = container.querySelector('[data-testid="mobile-tracker-mention-42"]');
    expect(row).toBeTruthy();

    await act(async () => {
      (row as HTMLElement).click();
    });
    expect(onChoose).toHaveBeenCalledTimes(1);
    expect(String(onChoose.mock.calls[0]?.[0])).toContain("#42");
    expect(String(onChoose.mock.calls[0]?.[0])).toContain("https://github.com/acme/octant/pull/42");
  });
});
