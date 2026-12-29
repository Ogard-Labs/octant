// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const keyboard = vi.hoisted(() => ({ height: 0 }));
vi.mock("../ui/KeyboardRoom", () => ({ useKeyboardHeight: () => keyboard.height }));
vi.mock("react-native", () => vi.importActual("react-native-web"));
vi.mock("expo-blur", () => ({ BlurView: () => null }));
vi.mock("expo-clipboard", () => ({ setStringAsync: vi.fn(async () => true) }));
vi.mock("@expo/vector-icons", () => ({ Ionicons: () => null }));
vi.mock("../../design-system", async () => ({
  ...(await import("../../design-system/theme")),
  ...(await import("../../design-system/tokens")),
  ...(await import("../../design-system/tone")),
}));

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const questionnaire = {
  allowComment: false,
  questions: [
    {
      id: "q0",
      header: "Venue",
      prompt: "Which venue?",
      selection: "single" as const,
      options: [
        { id: "o0", label: "Hall A" },
        { id: "o1", label: "Hall B" },
      ],
    },
    {
      id: "q1",
      header: "Extras",
      prompt: "Which extras?",
      selection: "multiple" as const,
      minSelections: 0,
      options: [
        { id: "o0", label: "Coffee" },
        { id: "o1", label: "Lunch" },
      ],
    },
    {
      id: "q2",
      header: "Time",
      prompt: "When?",
      selection: "single" as const,
      options: [
        { id: "o0", label: "Morning" },
        { id: "o1", label: "Evening" },
      ],
    },
  ],
};

const roots: Root[] = [];
const reportFocus = vi.fn();
let sends: Array<unknown>;

// Each test starts without a chosen layout. Supply browser storage explicitly
// because newer Node versions can shadow the jsdom storage global.
beforeEach(() => {
  reportFocus.mockClear();
  keyboard.height = 0;
  vi.resetModules();
  const stored = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => stored.get(key) ?? null,
    setItem: (key: string, value: string) => void stored.set(key, value),
  });
  sends = [];
});

afterEach(() => {
  while (roots.length > 0) {
    const root = roots.pop();
    act(() => {
      root?.unmount();
    });
  }
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});

async function render(draftKey = "request-1") {
  const { QuestionnaireCard } = await import("./QuestionnaireCard");
  const { WaitingAsks } = await import("./WaitingAsks");
  const { AskSlot } = await import("./AskSlot");
  const { ThemeProvider } = await import("../../design-system");
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  roots.push(root);
  await act(async () => {
    root.render(
      createElement(ThemeProvider, {
        preference: "light",
        surfaceStyle: "flat",
        children: createElement(WaitingAsks, {
          onAnswerFocus: reportFocus,
          children: createElement(AskSlot, {
            children: createElement(QuestionnaireCard, {
              draftKey,
              title: "Venue · Extras · Time",
              ask: { kind: "questionnaire", questionnaire },
              watchingOnly: false,
              onSend: async (answer) => {
                sends.push(answer);
                return undefined;
              },
            }),
          }),
        }),
      }),
    );
  });
  return container;
}

function byLabel(container: ParentNode, role: string, label: string): HTMLElement {
  const match = container.querySelector(`[role="${role}"][aria-label="${label}"]`);
  if (!(match instanceof HTMLElement)) throw new Error(`No ${role} is labelled "${label}".`);
  return match;
}

function byText(container: ParentNode, role: string, text: string): HTMLElement {
  const match = [...container.querySelectorAll(`[role="${role}"]`)].find(
    (node) => node.textContent?.trim() === text,
  );
  if (!(match instanceof HTMLElement)) throw new Error(`No ${role} reads "${text}".`);
  return match;
}

async function press(element: HTMLElement) {
  await act(async () => {
    element.click();
  });
}

// Each test loads the card afresh, which takes a while on a busy runner.
describe("a question set on the phone", { timeout: 30_000 }, () => {
  it("shows one question at a time and sends the whole set from the last step", async () => {
    const container = await render();
    expect(container.textContent).not.toContain("3 questions");
    expect(container.textContent).toContain("Question 1 of 3");
    expect(container.querySelector('[role="tablist"]')).toBeNull();
    expect(container.textContent).toContain("Which venue?");
    expect(container.textContent).not.toContain("Which extras?");
    expect(container.querySelector('[data-testid="mobile-questionnaire-submit"]')).toBeNull();
    await press(byLabel(container, "radio", "Hall B"));
    await press(byLabel(container, "button", "Next"));
    expect(container.textContent).toContain("Which extras?");
    await press(byLabel(container, "checkbox", "Lunch"));
    await press(byLabel(container, "button", "Back"));
    expect(byLabel(container, "radio", "Hall B").getAttribute("aria-checked")).toBe("true");
    await press(byLabel(container, "button", "Next"));
    expect(byLabel(container, "checkbox", "Lunch").getAttribute("aria-checked")).toBe("true");
    await press(byLabel(container, "button", "Next"));
    const send = byLabel(container, "button", "Send answers");
    expect(send.getAttribute("aria-disabled")).toBe("true");
    await press(byLabel(container, "radio", "Evening"));
    await press(byLabel(container, "button", "Send answers"));
    expect(sends).toEqual([
      {
        kind: "questionnaire",
        response: {
          version: 1,
          answers: [
            { questionId: "q0", selectedOptionIds: ["o1"] },
            { questionId: "q1", selectedOptionIds: ["o1"] },
            { questionId: "q2", selectedOptionIds: ["o1"] },
          ],
        },
      },
    ]);
  });

  it("never sends on a second press of Next", async () => {
    const container = await render();
    await press(byLabel(container, "radio", "Hall B"));
    await press(byLabel(container, "button", "Next"));
    await press(byLabel(container, "button", "Next"));
    await press(byLabel(container, "radio", "Evening"));
    await press(byLabel(container, "button", "Back"));
    // Every question has its answer, so the last step can send at once.
    const next = byLabel(container, "button", "Next");
    next.focus();
    await press(next);
    const send = byLabel(container, "button", "Send answers");
    expect(send.getAttribute("aria-disabled")).not.toBe("true");
    expect(document.activeElement).not.toBe(send);
    expect(next.isConnected).toBe(false);
    expect(sends).toEqual([]);
  });

  it("marks which questions still need an answer and steps straight to one", async () => {
    const container = await render();
    await press(byLabel(container, "radio", "Hall A"));
    await press(byLabel(container, "button", "Question 1 of 3"));
    expect(
      byLabel(container, "tab", "Question 1 of 3, Venue, answered").getAttribute("aria-selected"),
    ).toBe("true");
    await press(byLabel(container, "tab", "Question 3 of 3, Time, not answered"));
    expect(container.textContent).toContain("When?");
    expect(container.textContent).toContain("3 of 3");
  });

  it("shows every question at once when chosen, and remembers it on this phone", async () => {
    const first = await render();
    await press(byText(first, "button", "Show all"));
    expect(first.textContent).toContain("Which venue?");
    expect(first.textContent).toContain("Which extras?");
    expect(first.textContent).toContain("When?");
    expect(first.querySelector('[data-testid="mobile-questionnaire-next"]')).toBeNull();
    expect(globalThis.localStorage.getItem("octant.mobile.questionnaire.layout.v1")).toBe("all");

    // A new app run reads the choice back from storage.
    vi.resetModules();
    act(() => {
      roots.pop()?.unmount();
    });
    const again = await render("request-2");
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(again.textContent).toContain("Which venue?");
    expect(again.textContent).toContain("When?");
  });

  it("opens Other… into a field that stands in for the options, and keeps it across steps", async () => {
    const container = await render();
    expect(container.querySelector('[aria-label="Your own answer for Venue"]')).toBeNull();
    keyboard.height = 320;
    await press(byText(container, "button", "Other…"));
    const field = container.querySelector('[aria-label="Your own answer for Venue"]');
    if (!(field instanceof HTMLTextAreaElement)) throw new Error("Expected the written field.");
    await act(async () => field.focus());
    expect(container.textContent).toContain("Which venue?");
    expect(container.textContent).not.toContain("Hall B");
    expect(reportFocus).toHaveBeenLastCalledWith("keyboard");
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")?.set?.call(
        field,
        "The rooftop",
      );
      field.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await press(byLabel(container, "button", "Next"));
    expect(reportFocus).toHaveBeenLastCalledWith(undefined);
    await press(byLabel(container, "button", "Back"));
    expect(container.textContent).toContain("Hall B");
    const kept = container.querySelector('[aria-label="Your own answer for Venue"]');
    expect(kept instanceof HTMLTextAreaElement ? kept.value : undefined).toBe("The rooftop");
    keyboard.height = 0;
    if (!(kept instanceof HTMLTextAreaElement)) throw new Error("Missing saved answer.");
    await act(async () => kept.focus());
    expect(reportFocus).toHaveBeenLastCalledWith("field");
    expect(container.textContent).toContain("Hall B");
    await act(async () => kept.blur());
    expect(reportFocus).toHaveBeenLastCalledWith(undefined);
  });
});
