// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { decodeProjectBootstrap } from "@octant/contracts";
import type { MobileRemoteTransport } from "@octant/client-runtime";
import { ThemeProvider } from "../../design-system/theme";
import { createMockProjects } from "../dev/mobileMockProjects";
import { AddProjectSheet, type OpenableProject } from "./AddProjectSheet";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
vi.mock("../ui/Icon", () => ({ Icon: () => null }));
vi.mock("../ui/BottomSheet", () => ({
  BottomSheet: (props: {
    readonly visible: boolean;
    readonly title: string;
    readonly children: React.ReactNode;
  }) => (props.visible ? createElement("div", null, props.title, props.children) : null),
}));
vi.mock("../../design-system", async () => ({
  ...(await import("../../design-system/theme")),
  ...(await import("../../design-system/tokens")),
}));
const refresh = vi.hoisted(() => vi.fn(async () => undefined));
vi.mock("../inbox/MobileThreadsContext", () => ({ useMobileThreadActions: () => ({ refresh }) }));

const at = "2026-12-26T09:00:00.000Z";
const NOTES = "11111111-1111-4111-8111-111111111111";
const existing = decodeProjectBootstrap({
  active: [
    {
      id: NOTES,
      name: "Notes",
      type: "code",
      lifecycle: "active",
      pinned: false,
      rank: "1/1",
      binding: { canonicalRoot: "/Users/alex/Downloads" },
      bindingRevisionId: NOTES,
      codeAccessPersistence: "current-session",
      version: 1,
      createdAt: at,
      updatedAt: at,
    },
  ],
  archived: [],
  availability: [{ projectId: NOTES, status: "available", observedAt: at }],
  memory: [],
});

describe("adding a Project from the phone", () => {
  let root: Root;
  let container: HTMLElement;
  let sent: Array<{ readonly path: string; readonly body: Record<string, unknown> }>;
  let refuse: Response | undefined;
  const onOpen = vi.fn<(project: OpenableProject) => void>();
  const onClose = vi.fn();

  beforeEach(async () => {
    sent = [];
    refuse = undefined;
    const projects = createMockProjects(() => at);
    const transport = {
      hostId: "studio",
      authenticatedFetch: async (request: Parameters<typeof projects.answer>[0]) => {
        sent.push({ path: request.path, body: JSON.parse(String(request.body)) });
        if (refuse !== undefined && request.path === "/api/projects/commands") return refuse;
        return projects.answer(request, () => existing) ?? new Response(null, { status: 404 });
      },
    } as unknown as MobileRemoteTransport;
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
    await act(async () =>
      root.render(
        createElement(ThemeProvider, {
          preference: "light",
          children: createElement(AddProjectSheet, {
            visible: true,
            computers: [{ hostId: "studio", label: "Studio Mac", transport }],
            onClose,
            onOpen,
          }),
        }),
      ),
    );
  });
  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    vi.clearAllMocks();
    vi.useRealTimers();
  });

  const find = (id: string) => container.querySelector<HTMLElement>(`[data-testid="${id}"]`);
  const press = (id: string) =>
    act(async () => {
      const button = find(id);
      expect(button, id).toBeTruthy();
      button?.click();
    });
  const pressNamed = (label: string) =>
    act(async () => {
      const button = container.querySelector<HTMLElement>(`[aria-label="${label}"]`);
      expect(button, label).toBeTruthy();
      button?.click();
    });
  const type = (id: string, value: string) =>
    act(async () => {
      const input = find(id);
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(input, value);
      input?.dispatchEvent(new Event("input", { bubbles: true }));
    });
  const commands = () =>
    sent.filter((request) => request.path === "/api/projects/commands").map(({ body }) => body);

  it("adds a Project from a nested folder and opens it", async () => {
    expect(find("mobile-add-project-target")?.textContent).toContain("Studio Mac");
    await press("mobile-add-project-folder");
    expect(container.textContent).toContain("Choose folder on Studio Mac");
    await pressNamed("Open Projects");
    await pressNamed("Select field-notes");
    expect(find("mobile-add-project-folder")?.textContent).toContain("Projects / field-notes");
    expect((find("mobile-add-project-name") as HTMLInputElement).value).toBe("field-notes");
    await type("mobile-add-project-name", "Field notes");
    await press("mobile-add-project-save");
    expect(commands()).toMatchObject([
      { kind: "create-code-project", name: "Field notes", initializeGit: true },
    ]);
    expect(onClose).toHaveBeenCalledOnce();
    expect(onOpen).toHaveBeenCalledWith({
      hostId: "studio",
      projectId: commands()[0]?.["projectId"],
      mode: "code",
    });
    expect(refresh).toHaveBeenCalledOnce();
  });

  it("does not carry a selected folder to another computer when the original becomes unavailable", async () => {
    await press("mobile-add-project-folder");
    await pressNamed("Select Documents");
    const authenticatedFetch = vi.fn(async () => new Response(null, { status: 403 }));
    const transport = { hostId: "laptop", authenticatedFetch };
    await act(async () =>
      root.render(
        createElement(ThemeProvider, {
          preference: "light",
          children: createElement(AddProjectSheet, {
            visible: true,
            computers: [{ hostId: "laptop", label: "Travel MacBook", transport }],
            onClose,
            onOpen,
          }),
        }),
      ),
    );
    expect(find("mobile-add-project-no-computer")).not.toBeNull();
    expect(find("mobile-add-project-save")).toBeNull();
    await press("mobile-add-project-switch-laptop");
    expect(find("mobile-add-project-target")?.textContent).toContain("Travel MacBook");
    expect(find("mobile-add-project-folder")?.textContent).toContain("Choose a folder");
    expect(authenticatedFetch).not.toHaveBeenCalled();
    expect(onOpen).not.toHaveBeenCalled();
  });

  it("says a folder already is a Project and opens that one", async () => {
    await press("mobile-add-project-folder");
    await pressNamed("Select Downloads");
    await press("mobile-add-project-save");
    expect(find("mobile-add-project-done")?.textContent).toContain(
      "Downloads already is the Project “Notes” on Studio Mac.",
    );
    expect(onOpen).not.toHaveBeenCalled();
    await press("mobile-add-project-open");
    expect(onOpen).toHaveBeenCalledWith({ hostId: "studio", projectId: NOTES, mode: "code" });
  });

  it("asks the computer to search the folder shown", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    await press("mobile-add-project-folder");
    await pressNamed("Open Projects");
    await type("mobile-folder-search", "weather");
    await act(async () => vi.advanceTimersByTimeAsync(400));
    const open = sent.at(-2)?.body["parentCandidateId"];
    expect(open).toBeTruthy();
    expect(sent.at(-1)?.body).toMatchObject({ search: "weather", parentCandidateId: open });
    expect(container.textContent).toContain("weather-station");
    expect(container.textContent).not.toContain("field-notes");
  });

  it("keeps the name but asks for the folder again after a refusal", async () => {
    refuse = Response.json({ category: "unavailable", message: "Git failed." }, { status: 503 });
    await press("mobile-add-project-folder");
    await pressNamed("Select Documents");
    await press("mobile-add-project-save");
    expect(container.textContent).toContain("Git failed. Choose the folder again to retry.");
    expect((find("mobile-add-project-name") as HTMLInputElement).value).toBe("Documents");
    expect(find("mobile-add-project-folder")?.textContent).toContain("Choose a folder");
    await press("mobile-add-project-save");
    expect(commands()).toHaveLength(1);
  });

  it("offers a single folder flow, keeping a typed name and the choice to leave Git alone", async () => {
    expect(container.querySelector('[data-testid^="mobile-add-project-kind-"]')).toBeNull();
    expect(container.textContent).not.toMatch(/\b(Chat|Work|Code)\b/);
    expect(container.textContent).toContain("use Git when available.");
    await type("mobile-add-project-name", "Garden");
    await press("mobile-add-project-save");
    expect(commands()).toEqual([]);
    await press("mobile-add-project-folder");
    await pressNamed("Select Documents");
    await act(async () => find("mobile-add-project-git")?.querySelector("input")?.click());
    await press("mobile-add-project-save");
    expect(commands()).toMatchObject([{ kind: "create-code-project", name: "Garden" }]);
    expect(commands()[0]).not.toHaveProperty("initializeGit");
    expect(onOpen).toHaveBeenCalledWith(expect.objectContaining({ mode: "code" }));
  });
});
