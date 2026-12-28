// @vitest-environment jsdom
import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { decodeTodoListView } from "@octant/contracts/todos";
import type { MobileTodoResult } from "@octant/client-runtime/mobile-todo-client";
import { ThemeProvider } from "../../design-system/theme";
import { TodosScreen } from "./TodosScreen";

const read = vi.hoisted(() => vi.fn<() => Promise<MobileTodoResult>>());
const change = vi.hoisted(() => vi.fn<() => Promise<MobileTodoResult>>());
vi.mock("@octant/client-runtime/mobile-todo-client", () => ({
  readMobileTodos: read,
  changeMobileTodos: change,
}));
vi.mock("react-native", () => vi.importActual("react-native-web"));
vi.mock("@expo/vector-icons", () => ({ Ionicons: () => null }));
vi.mock("../../design-system", async () => ({
  ...(await import("../../design-system/theme")),
  ...(await import("../../design-system/tokens")),
}));
vi.mock("../session/MobileSessionContext", () => ({
  useMobileSession: () => ({ hosts: [], transport: { hostId: HOST } }),
}));
vi.mock("../navigation/ScreenHeader", () => ({ ScreenHeader: () => null }));
vi.mock("../navigation/ScreenBody", () => ({
  ScreenBody: (props: { readonly children: ReactNode }) => props.children,
}));
vi.mock("../ui/ComposerSurface", () => ({
  ComposerSurface: (props: { readonly children: ReactNode }) => props.children,
}));
vi.mock("../ui/BottomSheet", () => ({
  BottomSheet: (props: { readonly visible: boolean; readonly children: ReactNode }) =>
    props.visible ? props.children : null,
}));

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
const HOST = "11111111-1111-4111-8111-111111111111";
const ID = "00000000-0000-4000-8000-000000000001";
const AT = "2026-11-14T10:00:00.000Z";
function result(state: "open" | "done"): MobileTodoResult {
  return {
    status: "loaded",
    view: decodeTodoListView({
      kind: "todo-list",
      hostId: HOST,
      todos: [
        {
          id: ID,
          state,
          title: "Prepare the launch",
          notes: "Check the release notes.",
          projects: [],
          tags: ["launch"],
          threads: [],
          rank: 0,
          version: state === "open" ? 1 : 2,
          createdAt: AT,
          updatedAt: AT,
        },
      ],
    }),
  };
}

let root: Root | undefined;
afterEach(() => {
  act(() => root?.unmount());
  document.body.replaceChildren();
  vi.resetAllMocks();
});

async function show(state: "open" | "done" = "open") {
  read.mockResolvedValue(result(state));
  const host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  const onStart = vi.fn();
  await act(async () => {
    root?.render(
      createElement(
        ThemeProvider,
        null,
        createElement(TodosScreen, {
          draft: { id: "draft", text: "" },
          onDraftChange: vi.fn(),
          onDraftSubmitted: vi.fn(),
          onStart,
          unlinked: new Map(),
          onLinked: vi.fn(),
        }),
      ),
    );
  });
  return onStart;
}

function button(id: string) {
  return document.querySelector<HTMLElement>(`[data-testid="${id}"]`);
}
async function press(id: string) {
  const target = button(id);
  if (!target) throw new Error(`${id} is not on screen`);
  await act(async () => target.click());
}

describe("To-do actions on a phone", () => {
  it("opens notes from the row and only prepares a thread on an explicit Start", async () => {
    const start = await show();
    await press(`mobile-todo-${ID}`);
    expect(document.body.textContent).toContain("Check the release notes.");
    expect(start).not.toHaveBeenCalled();
    await press("mobile-todo-action-start");
    expect(start).toHaveBeenCalledWith(expect.objectContaining({ id: ID, state: "open" }));
    expect(change).not.toHaveBeenCalled();
  });

  it("completes from the checkbox and undoes the acknowledged change", async () => {
    await show();
    change.mockResolvedValueOnce(result("done")).mockResolvedValueOnce(result("open"));
    expect(button(`mobile-todo-check-${ID}`)?.getAttribute("role")).toBe("checkbox");
    await press(`mobile-todo-check-${ID}`);
    expect(change).toHaveBeenCalledWith(expect.anything(), {
      kind: "set-todo-state",
      todoId: ID,
      state: "done",
    });
    expect(button(`mobile-todo-check-${ID}`)?.getAttribute("aria-checked")).toBe("true");
    await press("mobile-thread-undo");
    expect(change).toHaveBeenLastCalledWith(expect.anything(), {
      kind: "set-todo-state",
      todoId: ID,
      state: "open",
    });
    expect(button("mobile-thread-undo")).toBeNull();
    expect(button(`mobile-todo-check-${ID}`)?.getAttribute("aria-checked")).toBe("false");
  });

  it("shows done notes without offering Start and never offers Undo on refusal", async () => {
    await show("done");
    await press(`mobile-todo-${ID}`);
    expect(document.body.textContent).toContain("Check the release notes.");
    expect(button("mobile-todo-action-start")).toBeNull();
    expect(change).not.toHaveBeenCalled();
    change.mockResolvedValueOnce({ status: "failed", reason: "signed-out" });
    await press(`mobile-todo-check-${ID}`);
    expect(button("mobile-thread-undo")).toBeNull();
    expect(button(`mobile-todo-${ID}`)).toBeNull();
  });
});
