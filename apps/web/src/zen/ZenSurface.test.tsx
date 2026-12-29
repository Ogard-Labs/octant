import type { ThreadRoute } from "@octant/contracts/thread-route";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { useState, type ReactNode } from "react";
import userEvent from "@testing-library/user-event";
import type { ZenAssistantSnapshot, ZenElementPayload, ZenSpace } from "@octant/contracts/zen";
import {
  DEFAULT_ZEN_APPEARANCE,
  DEFAULT_ZEN_VIEWPORT,
  ZEN_BUILTIN_BACKGROUNDS,
  type ZenElementId,
  type ZenSpaceId,
} from "@octant/contracts/zen";
import type { AggregateVersion } from "@octant/contracts/events";
import type { ResolvedAppBackground } from "@octant/domain";
import { decodeWindowId } from "@octant/contracts/shell";
import {
  navigatorConversation,
  navigatorSnapshot,
} from "../navigator/navigatorConversation.test-fixture";
import type { NavigatorAssistantController } from "../navigator/useNavigatorAssistant";
import { PendingRequests } from "../transcript/PendingRequests";
import { AskAnswer, AskWell, OctantApprovalCard } from "../ui/base/OctantApprovalCard";
import { ZenElementIcon, ZenSurface } from "./ZenSurface";
import type { ZenHeldDesks } from "./zenGeometry";

// The assistant panel shows Navigator's conversation as a text thread. The
// thread workspace and its stream are stood in for, so a test decides when a
// turn is running.
const navigatorChat = vi.hoisted(() => ({ running: false }));
vi.mock("../folderless/useFolderlessThreadController", () => ({
  createFolderlessThreadReadCursorStore: () => ({}),
  useFolderlessThreadController: () => ({
    status: "ready",
    retry: () => {},
    activeView: {
      thread: { providerInstanceId: "10000000-0000-4000-8000-000000000001", modelId: "model-a" },
      turns: [{ attempts: [{ outcome: navigatorChat.running ? "streaming" : "completed" }] }],
    },
  }),
}));
vi.mock("../folderless/FolderlessWorkspace", () => ({
  FolderlessWorkspace: () => <p>Navigator conversation</p>,
}));

const windowId = decodeWindowId("00000000-0000-4000-8000-000000000911");
const spaceId = "00000000-0000-4000-8000-000000000912" as ZenSpaceId;
const elementId = "00000000-0000-4000-8000-000000000913" as ZenElementId;
const secondElementId = "00000000-0000-4000-8000-000000000914" as ZenElementId;

/** Zen's own assistant facts for a surface whose provider supports Zen actions. */
const ASSISTANT_SNAPSHOT: ZenAssistantSnapshot = {
  status: "ready",
  binding: {
    threadId: "00000000-0000-4000-8000-000000000914" as never,
    providerId: "00000000-0000-4000-8000-000000000915",
    modelId: "model-local",
  },
  provider: {
    providerInstanceId: "00000000-0000-4000-8000-000000000915" as never,
    providerLabel: "Local provider",
    modelId: "model-local" as never,
    modelLabel: "Local model",
    readiness: "ready",
    toolCapability: "supported",
  },
  transcript: [],
  manualControls: ["threads", "widgets", "add", "placement", "appearance"],
};

afterEach(() => {
  vi.unstubAllGlobals();
});

/** The application ground as Settings › Appearance resolved it. */
const APP_GROUND: ResolvedAppBackground = {
  kind: "builtin",
  backgroundId: "perspective-dot-plane-animated",
  backgroundUrl: "zen-backgrounds/perspective-dot-plane-dark.webp",
  backgroundStillUrl: "zen-backgrounds/perspective-dot-plane.jpg",
  backgroundLightUrl: null,
  backgroundAnimated: true,
  effect: { kind: "none", cell: 3, levels: 8 },
  photoOpacity: 0.42,
  scope: "everywhere",
  coversSidebar: false,
};

/** A window's resize handle for one edge; handles are pointer-only, and the
    keyboard resizes with Alt and the arrows. */
function resizeHandle(card: HTMLElement, edge = "se"): HTMLElement {
  const handle = card.querySelector<HTMLElement>(`.zen-el-resize--${edge}`);
  if (handle === null) throw new Error(`No ${edge} resize handle.`);
  return handle;
}

/** Gives the surface a size, which jsdom never lays out, so a wall can plan. */
function withSurfaceSize(width: number, height: number): () => void {
  const widthDescriptor = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "clientWidth");
  const heightDescriptor = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "clientHeight");
  Object.defineProperty(HTMLElement.prototype, "clientWidth", {
    configurable: true,
    get: () => width,
  });
  Object.defineProperty(HTMLElement.prototype, "clientHeight", {
    configurable: true,
    get: () => height,
  });
  return () => {
    if (widthDescriptor !== undefined)
      Object.defineProperty(HTMLElement.prototype, "clientWidth", widthDescriptor);
    if (heightDescriptor !== undefined)
      Object.defineProperty(HTMLElement.prototype, "clientHeight", heightDescriptor);
  };
}

function makeSpace(
  elements: ZenElementPayload[] = [],
  layout: ZenSpace["layout"] = "arrange",
): ZenSpace {
  return {
    spaceId,
    windowId,
    version: 1 as AggregateVersion,
    elements,
    viewport: DEFAULT_ZEN_VIEWPORT,
    appearance: DEFAULT_ZEN_APPEARANCE,
    active: false,
    barCollapsed: false,
    layout,
    assistant: null,
    research: null,
    createdAt: "2026-07-26T12:00:00.000Z" as ZenSpace["createdAt"],
    updatedAt: "2026-07-26T12:00:00.000Z" as ZenSpace["updatedAt"],
  };
}

function deskNote(suffix: string, title: string) {
  return {
    elementId: `00000000-0000-4000-8000-00000000093${suffix}` as ZenElementId,
    kind: "notes" as const,
    widgetVersion: 0 as AggregateVersion,
    content: title,
    zIndex: Number(suffix),
    minimized: false,
    locked: false,
    title,
  };
}

describe("ZenSurface", () => {
  it("guides an empty space toward pinning threads side by side", () => {
    render(
      <ZenSurface
        barCollapsed={false}
        onExit={() => undefined}
        onExpandBar={() => undefined}
        onHideBar={() => undefined}
        onUpdateElement={() => undefined}
        onUpdateViewport={() => undefined}
        space={makeSpace()}
      />,
    );

    expect(screen.getByText("Put your threads side by side")).toBeVisible();
    expect(screen.getByText(/Open Threads to pin the ones you are following\./)).toBeVisible();
  });

  it("keeps the docked research browser out of the transformed canvas", () => {
    // The docked page is a native view the host places by absolute window
    // bounds. Inside the canvas it would be positioned by however far the
    // canvas last panned and zoomed, so the dock is a sibling of the canvas,
    // not a card on it.
    const base = makeSpace();
    const space = {
      ...base,
      research: {
        sourceContext: {
          hostId: "local",
          mode: "work" as const,
          projectId: null,
          threadKind: "work" as const,
          threadId: "10000000-0000-4000-8000-000000000001",
        },
        width: 480,
        collapsed: false,
      },
    } as ZenSpace;

    const { container } = render(
      <ZenSurface
        barCollapsed={false}
        onExit={() => undefined}
        onExpandBar={() => undefined}
        onHideBar={() => undefined}
        onUpdateElement={() => undefined}
        onUpdateViewport={() => undefined}
        renderResearchDock={() => <aside data-testid="research-dock" />}
        space={space}
      />,
    );

    const docked = container.querySelector("[data-testid='research-dock']");
    expect(docked).not.toBeNull();
    expect(docked?.closest(".zen-surface__canvas")).toBeNull();
  });

  it("renders a capability-fetched object URL and retains a safe fallback for unavailable media", () => {
    const base = makeSpace();
    const space = {
      ...base,
      appearance: {
        ...base.appearance,
        background: {
          kind: "image" as const,
          assetId: "00000000-0000-4000-8000-000000000914" as never,
          overlay: 40,
          fill: "cover" as const,
        },
      },
    };
    const { rerender } = render(
      <ZenSurface
        backgroundImageUrl="blob:octant-safe-background"
        backgroundStatus="ready"
        barCollapsed={false}
        onExit={() => undefined}
        onExpandBar={() => undefined}
        onHideBar={() => undefined}
        onUpdateElement={() => undefined}
        onUpdateViewport={() => undefined}
        space={space}
      />,
    );
    expect(screen.getByRole("region", { name: "Zen workspace" })).toHaveStyle({
      backgroundImage: 'url("blob:octant-safe-background")',
    });

    rerender(
      <ZenSurface
        backgroundStatus="unavailable"
        barCollapsed={false}
        onExit={() => undefined}
        onExpandBar={() => undefined}
        onHideBar={() => undefined}
        onUpdateElement={() => undefined}
        onUpdateViewport={() => undefined}
        space={space}
      />,
    );
    expect(screen.getByRole("status")).toHaveTextContent(/safe default/i);
    const surface = screen.getByRole("region", { name: "Zen workspace" });
    // The safe default is the theme's own workspace ground with the system
    // dot grid, not a colour of Zen's own — and never the unreadable image.
    expect(surface).toHaveStyle({ backgroundColor: "var(--oct-bg)" });
    expect(surface.querySelector(".zen-ground")).not.toBeNull();
  });

  it("renders a first-party built-in still with overlay and fill", () => {
    const space = {
      ...makeSpace(),
      appearance: {
        ...DEFAULT_ZEN_APPEARANCE,
        background: {
          kind: "builtin" as const,
          presetId: "nordic-fjord-aurora" as const,
          overlay: 40,
          fill: "contain" as const,
        },
      },
    };
    render(
      <ZenSurface
        barCollapsed={false}
        onExit={() => undefined}
        onExpandBar={() => undefined}
        onHideBar={() => undefined}
        onUpdateElement={() => undefined}
        onUpdateViewport={() => undefined}
        space={space}
      />,
    );
    const surface = screen.getByRole("region", { name: "Zen workspace" });
    expect(surface).toHaveStyle({
      backgroundImage: 'url("zen-backgrounds/nordic-fjord-aurora.jpg")',
      backgroundSize: "contain",
    });
    expect(surface.querySelector(".zen-surface__overlay")).not.toBeNull();
  });

  it("stands on the application's own ground, under the cards and under the dimmer", () => {
    // jsdom has no WebGL: the cloud degrades to nothing, and the ground it
    // would have been drawn on is what this asserts.
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
    const space = {
      ...makeSpace(),
      appearance: {
        ...DEFAULT_ZEN_APPEARANCE,
        background: { kind: "theme" as const },
        dimming: 30,
      },
    };
    const { container } = render(
      <ZenSurface
        appBackground={APP_GROUND}
        appBackgroundFetcher={async () => new Blob()}
        barCollapsed={false}
        onExit={() => undefined}
        onExpandBar={() => undefined}
        onHideBar={() => undefined}
        onUpdateElement={() => undefined}
        onUpdateViewport={() => undefined}
        space={space}
      />,
    );
    const ground = container.querySelector("[data-octant-app-backdrop]");
    expect(ground?.getAttribute("data-octant-app-backdrop")).toBe("builtin");
    // Zen fills the window edge to edge and has no composer to mask away, so
    // it asks for its own placement rather than borrowing the shell's mask.
    expect(ground?.getAttribute("data-placement")).toBe("zen");
    // The ground is the floor: the cards pan and zoom above it, and the
    // space's own dimmer lies over it exactly as over any other ground.
    expect(ground?.closest(".zen-surface__canvas")).toBeNull();
    expect(container.querySelector(".zen-surface__overlay")).not.toBeNull();
    vi.restoreAllMocks();
  });

  it("shows no ground in Zen when the application ground is off", () => {
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
    const space = {
      ...makeSpace(),
      appearance: { ...DEFAULT_ZEN_APPEARANCE, background: { kind: "theme" as const } },
    };
    const { container } = render(
      <ZenSurface
        // What Increased contrast resolves the application ground to. Zen
        // draws the resolved value rather than deciding again, so the setting
        // that clears the ground everywhere else clears it here too.
        appBackground={{ ...APP_GROUND, kind: "none" }}
        appBackgroundFetcher={async () => new Blob()}
        barCollapsed={false}
        onExit={() => undefined}
        onExpandBar={() => undefined}
        onHideBar={() => undefined}
        onUpdateElement={() => undefined}
        onUpdateViewport={() => undefined}
        space={space}
      />,
    );
    expect(container.querySelector("[data-octant-app-backdrop]")).toBeNull();
    expect(screen.getByRole("region", { name: "Zen workspace" })).toHaveStyle({
      backgroundColor: "var(--oct-bg)",
    });
    vi.restoreAllMocks();
  });

  it("holds the application ground still in a space that asked for reduced motion", () => {
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
    const space = {
      ...makeSpace(),
      appearance: {
        ...DEFAULT_ZEN_APPEARANCE,
        background: { kind: "theme" as const },
        reducedMotion: true,
      },
    };
    const { container } = render(
      <ZenSurface
        appBackground={APP_GROUND}
        appBackgroundFetcher={async () => new Blob()}
        barCollapsed={false}
        onExit={() => undefined}
        onExpandBar={() => undefined}
        onHideBar={() => undefined}
        onUpdateElement={() => undefined}
        onUpdateViewport={() => undefined}
        space={space}
      />,
    );
    // A moving built-in shows its still frame instead.
    expect(
      container
        .querySelector<HTMLElement>(".app-backdrop__builtin")
        ?.style.getPropertyValue("--app-backdrop-image"),
    ).toBe(`url("${new URL("zen-backgrounds/perspective-dot-plane.jpg", document.baseURI).href}")`);
    vi.restoreAllMocks();
  });

  it("offers the application ground beside Zen's own backgrounds", () => {
    const onUpdateAppearance = vi.fn();
    render(
      <ZenSurface
        barCollapsed={false}
        onExit={() => undefined}
        onExpandBar={() => undefined}
        onHideBar={() => undefined}
        onUpdateAppearance={onUpdateAppearance}
        onUpdateElement={() => undefined}
        onUpdateViewport={() => undefined}
        space={makeSpace()}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Appearance" }));
    fireEvent.click(screen.getByRole("button", { name: "App background" }));
    // The picture's overlay of 20 is what the Dim background dial showed, so the app
    // ground keeps that darkness rather than dropping to the bare dimming.
    expect(onUpdateAppearance).toHaveBeenCalledWith({
      dimming: 20,
      elementOpacity: 1,
      background: { kind: "theme" },
    });
  });

  it("lets the appearance panel choose a built-in, a custom gradient, and a local image", async () => {
    const user = userEvent.setup();
    const onUpdateAppearance = vi.fn();
    const onUploadBackground = vi.fn();
    render(
      <ZenSurface
        barCollapsed={false}
        onExit={() => undefined}
        onExpandBar={() => undefined}
        onHideBar={() => undefined}
        onUpdateAppearance={onUpdateAppearance}
        onUploadBackground={onUploadBackground}
        onUpdateElement={() => undefined}
        onUpdateViewport={() => undefined}
        space={makeSpace()}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Appearance" }));
    fireEvent.click(screen.getByRole("button", { name: "Lofoten night" }));
    expect(onUpdateAppearance).toHaveBeenCalledWith({
      dimming: 20,
      elementOpacity: 1,
      background: {
        kind: "builtin",
        presetId: "lofoten-night",
        // Moving between pictures keeps the dimming the space already has.
        overlay: 20,
        fill: "cover",
      },
    });
    fireEvent.change(screen.getByLabelText("Gradient start"), { target: { value: "#112233" } });
    fireEvent.change(screen.getByLabelText("Gradient end"), { target: { value: "#445566" } });
    await user.click(screen.getByRole("combobox", { name: "Gradient style" }));
    await user.click(await screen.findByRole("option", { name: "Radial" }));
    await user.click(screen.getByRole("button", { name: "Apply custom gradient" }));
    expect(onUpdateAppearance).toHaveBeenLastCalledWith({
      dimming: 20,
      elementOpacity: 1,
      background: {
        kind: "gradient",
        style: "radial",
        from: "#112233",
        to: "#445566",
        angle: 180,
      },
    });
    const file = new File([new Uint8Array([1, 2, 3])], "custom.gif", { type: "image/gif" });
    fireEvent.change(screen.getByLabelText("Upload local Zen background"), {
      target: { files: [file] },
    });
    expect(onUploadBackground).toHaveBeenCalledWith(file);
    expect(screen.getByLabelText("Upload local Zen background")).toHaveAttribute(
      "accept",
      "image/png,image/jpeg,image/webp,image/gif",
    );
  });

  it("keeps the appearance dialog and every preset's name inside a narrow Zen surface", () => {
    const styles = ["zen.css", "zen-surface.css"]
      .map((name) => readFileSync(resolve(process.cwd(), "src/styles", name), "utf8"))
      .join("\n");
    expect(styles).toMatch(
      /\.zen-surface__sheet\s*\{[^}]*width:\s*min\(400px, calc\(100% - 32px\)\);[^}]*min-width:\s*0;/s,
    );
    // A background is chosen by its picture, so several fit across a narrow
    // sheet and the name under each wraps rather than truncating. Truncation
    // was what the one-per-row grid existed to avoid; wrapping avoids it
    // without spending a whole row on every preset.
    expect(styles).toMatch(
      /\.zen-appearance__preset-grid\s*\{[^}]*grid-template-columns:\s*repeat\(auto-fill, minmax\(92px, 1fr\)\);/s,
    );
    expect(styles).toMatch(/\.zen-appearance__preset-name\s*\{[^}]*white-space:\s*normal;/s);

    render(
      <ZenSurface
        barCollapsed={false}
        onExit={() => undefined}
        onExpandBar={() => undefined}
        onHideBar={() => undefined}
        onUpdateAppearance={() => undefined}
        onUpdateElement={() => undefined}
        onUpdateViewport={() => undefined}
        space={makeSpace()}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Appearance" }));
    const dialog = screen.getByRole("dialog", { name: "Zen appearance" });
    expect(dialog.querySelector(".zen-appearance__preset-grid")).not.toBeNull();
    // A name nobody can read is not a choice: every built-in is still offered
    // by its full title, whatever the visible label had room to show.
    // The app ground and the upload tile sit in the same grid as the pictures.
    expect(dialog.querySelectorAll(".zen-appearance__preset")).toHaveLength(
      ZEN_BUILTIN_BACKGROUNDS.length + 2,
    );
    for (const preset of ZEN_BUILTIN_BACKGROUNDS) {
      expect(within(dialog).getByRole("button", { name: preset.title })).toBeVisible();
    }
  });

  it("tells a window where it stands on a ground its glass can show, and keeps the dense fill otherwise", () => {
    const note: ZenElementPayload = {
      elementId,
      kind: "notes",
      widgetVersion: 0 as AggregateVersion,
      content: "On glass",
      geometry: { x: 40, y: 64, width: 360, height: 220 },
      zIndex: 1,
      minimized: false,
      locked: false,
    };
    const base = makeSpace([note]);
    const surfaceProps = {
      barCollapsed: false,
      onExit: () => undefined,
      onExpandBar: () => undefined,
      onHideBar: () => undefined,
      onUpdateElement: () => undefined,
      onUpdateViewport: () => undefined,
    };
    const gradient: ZenSpace = {
      ...base,
      appearance: {
        ...base.appearance,
        background: {
          kind: "gradient",
          style: "linear",
          from: "#112233",
          to: "#445566",
          angle: 90,
        },
      },
    };
    const { rerender } = render(<ZenSurface {...surfaceProps} space={gradient} />);

    // A gradient is already smooth: the pane draws it behind itself, offset
    // by where the window stands so it lines up with the ground around it.
    const surface = screen.getByRole("region", { name: "Zen workspace" });
    expect(surface).toHaveAttribute("data-glass-ground", "smooth");
    expect(surface.style.getPropertyValue("--zen-frost-image")).toContain("linear-gradient");
    const pane = screen.getByRole("group", { name: "Notes" });
    expect(pane.style.getPropertyValue("--zen-pane-x")).toBe("40px");
    expect(pane.style.getPropertyValue("--zen-pane-y")).toBe("64px");

    // A space on the application's ground with no ground to show stands on
    // the plain page, which has nothing to blur.
    rerender(
      <ZenSurface
        {...surfaceProps}
        space={{ ...base, appearance: { ...base.appearance, background: { kind: "theme" } } }}
      />,
    );
    expect(surface).toHaveAttribute("data-glass-ground", "plain");

    // Nor is anything shown through a pane that was asked to be opaque.
    rerender(
      <ZenSurface
        {...surfaceProps}
        space={{
          ...gradient,
          appearance: { ...gradient.appearance, reducedTransparency: true },
        }}
      />,
    );
    expect(surface).toHaveAttribute("data-glass-ground", "plain");
  });

  it("frosts the application's ground where it is a picture, and keeps the dense fill where it is printed in characters or drawn", async () => {
    // jsdom loads no picture and has no canvas: here a picture loads as soon
    // as it is asked for, the canvas draws nothing, and every frost is one blob.
    const read: string[] = [];
    class LoadedPicture {
      decoding = "auto";
      naturalWidth = 1600;
      naturalHeight = 900;
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      #src = "";
      get src(): string {
        return this.#src;
      }
      set src(value: string) {
        this.#src = value;
        read.push(value);
        queueMicrotask(() => this.onload?.());
      }
      decode(): Promise<void> {
        return Promise.resolve();
      }
    }
    vi.stubGlobal("Image", LoadedPicture);
    const context: Partial<CanvasRenderingContext2D> = {
      clearRect: vi.fn(),
      drawImage: vi.fn(),
      fillRect: vi.fn(),
      filter: "none",
      globalAlpha: 1,
      globalCompositeOperation: "source-over",
      imageSmoothingEnabled: true,
      imageSmoothingQuality: "low",
    };
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(
      context as CanvasRenderingContext2D,
    );
    vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation((callback) =>
      callback(new Blob([], { type: "image/png" })),
    );
    vi.spyOn(URL, "createObjectURL").mockImplementation((blob) =>
      blob instanceof Blob && blob.type === "image/png" ? "blob:frost" : "blob:photo",
    );
    vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => undefined);
    const restoreSize = withSurfaceSize(1200, 800);
    const note: ZenElementPayload = {
      elementId,
      kind: "notes",
      widgetVersion: 0 as AggregateVersion,
      content: "On glass",
      geometry: { x: 40, y: 64, width: 360, height: 220 },
      zIndex: 1,
      minimized: false,
      locked: false,
    };
    const base = makeSpace([note]);
    const fetcher = vi.fn(async () => new Blob([], { type: "image/jpeg" }));
    const surfaceProps = {
      appBackgroundFetcher: fetcher,
      barCollapsed: false,
      onExit: () => undefined,
      onExpandBar: () => undefined,
      onHideBar: () => undefined,
      onUpdateElement: () => undefined,
      onUpdateViewport: () => undefined,
      space: {
        ...base,
        appearance: { ...base.appearance, background: { kind: "theme" as const } },
      },
    };
    const root = document.documentElement;
    try {
      const { rerender } = render(<ZenSurface {...surfaceProps} appBackground={APP_GROUND} />);

      // A moving first-party picture is frosted from its still frame, laid
      // out like the ground and offset by where the window stands.
      const surface = screen.getByRole("region", { name: "Zen workspace" });
      await waitFor(() => expect(surface).toHaveAttribute("data-glass-ground", "picture"));
      expect(read).toContain("zen-backgrounds/perspective-dot-plane.jpg");
      expect(surface.style.getPropertyValue("--zen-frost-image")).toBe('url("blob:frost")');
      const pane = screen.getByRole("group", { name: "Notes" });
      expect(pane.style.getPropertyValue("--zen-pane-x")).toBe("40px");

      // An ASCII print is darker and flatter than its picture once blurred,
      // so a frost of the picture would not match the ground around a pane.
      rerender(
        <ZenSurface
          {...surfaceProps}
          appBackground={{ ...APP_GROUND, effect: { kind: "ascii", cell: 14, levels: 8 } }}
        />,
      );
      expect(surface).toHaveAttribute("data-glass-ground", "plain");

      // A picture with a light print is frosted from the print the window's
      // scheme shows.
      root.dataset.octantThemeMode = "light";
      rerender(
        <ZenSurface
          {...surfaceProps}
          appBackground={{
            ...APP_GROUND,
            backgroundId: "soft-glow",
            backgroundUrl: "zen-backgrounds/soft-glow.jpg",
            backgroundStillUrl: "zen-backgrounds/soft-glow.jpg",
            backgroundLightUrl: "zen-backgrounds/soft-glow-light.jpg",
            backgroundAnimated: false,
          }}
        />,
      );
      await waitFor(() => expect(surface).toHaveAttribute("data-glass-ground", "picture"));
      expect(read).toContain("zen-backgrounds/soft-glow-light.jpg");
      expect(read).not.toContain("zen-backgrounds/soft-glow.jpg");

      // A person's photo is read through the window's own authority, and the
      // pane keeps the dense fill until it has been.
      rerender(
        <ZenSurface
          {...surfaceProps}
          appBackground={{
            ...APP_GROUND,
            kind: "photo",
            backgroundId: "photo-of-the-sea",
            backgroundUrl: null,
            backgroundStillUrl: null,
            backgroundAnimated: false,
          }}
        />,
      );
      expect(surface).toHaveAttribute("data-glass-ground", "plain");
      await waitFor(() => expect(surface).toHaveAttribute("data-glass-ground", "picture"));
      expect(fetcher).toHaveBeenCalledWith("photo-of-the-sea");

      // A drawn ground is drawn live from the theme's ink and accent: there
      // is no picture to blur.
      rerender(
        <ZenSurface
          {...surfaceProps}
          appBackground={{
            ...APP_GROUND,
            kind: "characters",
            backgroundId: null,
            backgroundUrl: null,
            backgroundStillUrl: null,
          }}
        />,
      );
      expect(surface).toHaveAttribute("data-glass-ground", "plain");
    } finally {
      delete root.dataset.octantThemeMode;
      restoreSize();
      vi.restoreAllMocks();
    }
  });

  it("forces readable opaque elements when transparency is reduced", () => {
    const base = makeSpace([
      {
        elementId,
        kind: "notes",
        widgetVersion: 0 as AggregateVersion,
        content: "Readable",
        geometry: { x: 40, y: 40, width: 360, height: 220 },
        zIndex: 1,
        minimized: false,
        locked: false,
      },
    ]);
    const space = {
      ...base,
      appearance: { ...base.appearance, reducedTransparency: true, elementOpacity: 0.2 },
    };
    render(
      <ZenSurface
        barCollapsed={false}
        onExit={() => undefined}
        onExpandBar={() => undefined}
        onHideBar={() => undefined}
        onUpdateElement={() => undefined}
        onUpdateViewport={() => undefined}
        space={space}
      />,
    );
    expect(screen.getByRole("group", { name: "Notes" })).toHaveStyle({ opacity: "1" });
  });

  it("names a link card by its site and offers one way to open it", () => {
    render(
      <ZenSurface
        barCollapsed={false}
        onExit={() => undefined}
        onExpandBar={() => undefined}
        onHideBar={() => undefined}
        onUpdateElement={() => undefined}
        onUpdateViewport={() => undefined}
        space={makeSpace([
          {
            elementId,
            kind: "reference",
            url: "https://example.com/release-notes" as never,
            label: "Release notes",
            geometry: { x: 40, y: 40, width: 360, height: 220 },
            zIndex: 1,
            minimized: false,
            locked: false,
          },
        ])}
      />,
    );

    expect(screen.getByRole("group", { name: "Release notes" })).toBeInTheDocument();
    expect(screen.getByText("example.com/release-notes")).toBeInTheDocument();
    expect(screen.queryByTitle(/^Embedded/)).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Open example.com in the browser" })).toHaveAttribute(
      "href",
      "https://example.com/release-notes",
    );
    expect(screen.queryByText("reference element")).not.toBeInTheDocument();
  });

  it("renders an accessible timer and dispatches lifecycle intent without client clock state", () => {
    const onTimerAction = vi.fn();
    const timer: ZenElementPayload = {
      elementId,
      kind: "timer",
      durationMs: 25 * 60 * 1000,
      remainingMs: 25 * 60 * 1000,
      status: "idle",
      startedAt: null,
      deadlineAt: null,
      clockSessionId: null,
      monotonicStartedMs: null,
      geometry: { x: 40, y: 40, width: 360, height: 220 },
      zIndex: 1,
      minimized: false,
      locked: false,
      title: "Focus timer",
    };

    render(
      <ZenSurface
        barCollapsed={false}
        onExit={() => undefined}
        onExpandBar={() => undefined}
        onHideBar={() => undefined}
        onTimerAction={onTimerAction}
        onUpdateElement={() => undefined}
        onUpdateViewport={() => undefined}
        space={makeSpace([timer])}
      />,
    );

    expect(screen.getByRole("timer", { name: "25 minutes remaining" })).toHaveTextContent("25:00");
    expect(screen.getByText("Ready")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Start timer" }));
    expect(onTimerAction).toHaveBeenCalledWith(elementId, "start");
  });

  it("closes the open panel on Escape rather than leaving Zen", () => {
    const onExit = vi.fn();
    const onCloseThreadPicker = vi.fn();
    render(
      <ZenSurface
        barCollapsed={false}
        onCloseThreadPicker={onCloseThreadPicker}
        onExit={onExit}
        onExpandBar={() => undefined}
        onHideBar={() => undefined}
        onOpenThreads={() => undefined}
        onUpdateElement={() => undefined}
        onUpdateViewport={() => undefined}
        space={makeSpace()}
        threadEntries={[]}
        threadPickerOpen
      />,
    );

    // The picker holds focus inside itself, so the key never reached the
    // surface and the only way out was its own Close button.
    fireEvent.keyDown(document, { key: "Escape" });
    expect(onCloseThreadPicker).toHaveBeenCalledOnce();
    expect(onExit).not.toHaveBeenCalled();
  });

  it("adds a bounded Timer from the Add panel", () => {
    const onAddTimer = vi.fn();
    render(
      <ZenSurface
        barCollapsed={false}
        onAddTimer={onAddTimer}
        onExit={() => undefined}
        onExpandBar={() => undefined}
        onHideBar={() => undefined}
        onUpdateElement={() => undefined}
        onUpdateViewport={() => undefined}
        space={makeSpace()}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Add" }));
    expect(screen.getByRole("dialog", { name: "Add to this space" })).toBeInTheDocument();
    fireEvent.change(screen.getByRole("spinbutton", { name: "Timer duration in minutes" }), {
      target: { value: "40" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Add timer" }));
    expect(onAddTimer).toHaveBeenCalledWith(40 * 60 * 1000);
  });

  it("offers a terminal for this Project with no thread, and hands over only the Project", () => {
    const projectId = "00000000-0000-4000-8000-000000000917" as never;
    const onAddProjectTerminal = vi.fn();
    render(
      <ZenSurface
        barCollapsed={false}
        onAddProjectTerminal={onAddProjectTerminal}
        onExit={() => undefined}
        onExpandBar={() => undefined}
        onHideBar={() => undefined}
        onUpdateElement={() => undefined}
        onUpdateViewport={() => undefined}
        projectTerminalTarget={{ projectId, name: "Octant" }}
        space={makeSpace([])}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Add" }));
    fireEvent.click(screen.getByRole("button", { name: "Add terminal" }));
    fireEvent.click(screen.getByRole("button", { name: "Add terminal for this Project, Octant" }));

    expect(onAddProjectTerminal).toHaveBeenCalledWith(projectId);
    // The panel closes once the terminal is on its way, as the thread terminal does.
    expect(screen.queryByRole("dialog", { name: "Add to this space" })).not.toBeInTheDocument();
  });

  it("lists the Project's running terminals with where each was opened, and pins the one picked up", async () => {
    const projectId = "00000000-0000-4000-8000-000000000917" as never;
    const elsewhere = "00000000-0000-4000-8000-000000000921" as never;
    const onPhone = "00000000-0000-4000-8000-000000000922" as never;
    const pinnedHere = "00000000-0000-4000-8000-000000000923" as never;
    const onPickUpProjectTerminal = vi.fn();
    const readProjectShells = vi.fn(async () => [
      { terminalId: elsewhere, openedFrom: { kind: "window" as const } },
      { terminalId: onPhone, openedFrom: { kind: "device" as const, name: "Pocket phone" } },
      { terminalId: pinnedHere, openedFrom: { kind: "here" as const } },
    ]);
    render(
      <ZenSurface
        barCollapsed={false}
        onAddProjectTerminal={vi.fn()}
        onExit={() => undefined}
        onExpandBar={() => undefined}
        onHideBar={() => undefined}
        onPickUpProjectTerminal={onPickUpProjectTerminal}
        onUpdateElement={() => undefined}
        onUpdateViewport={() => undefined}
        projectTerminalTarget={{ projectId, name: "Octant" }}
        readProjectShells={readProjectShells}
        space={makeSpace([
          {
            elementId: "00000000-0000-4000-8000-000000000924",
            kind: "project-terminal",
            hostId: "local-host",
            projectId,
            terminalId: pinnedHere,
            geometry: { x: 40, y: 40, width: 360, height: 220 },
            zIndex: 1,
            minimized: false,
            locked: false,
            title: "Octant",
          } as never,
        ])}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Add" }));
    fireEvent.click(screen.getByRole("button", { name: "Add terminal" }));

    expect(readProjectShells).toHaveBeenCalledWith(projectId);
    expect(
      await screen.findByRole("button", {
        name: "Pick up the Octant terminal opened in another window",
      }),
    ).toBeVisible();
    // A shell this space already shows is not offered a second card.
    expect(screen.queryByRole("button", { name: /opened in this window/ })).toBeNull();
    fireEvent.click(
      screen.getByRole("button", { name: "Pick up the Octant terminal opened on Pocket phone" }),
    );

    expect(onPickUpProjectTerminal).toHaveBeenCalledWith(projectId, onPhone);
    expect(screen.queryByRole("dialog", { name: "Add to this space" })).not.toBeInTheDocument();
  });

  it("offers a browser for this Project with no thread, and hands over only the Project", () => {
    const projectId = "00000000-0000-4000-8000-000000000918" as never;
    const onAddProjectBrowser = vi.fn();
    render(
      <ZenSurface
        barCollapsed={false}
        onAddProjectBrowser={onAddProjectBrowser}
        onExit={() => undefined}
        onExpandBar={() => undefined}
        onHideBar={() => undefined}
        onUpdateElement={() => undefined}
        onUpdateViewport={() => undefined}
        projectBrowserTarget={{ projectId, name: "Research" }}
        space={makeSpace([])}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Add" }));
    fireEvent.click(screen.getByRole("button", { name: "Add browser" }));
    fireEvent.click(screen.getByRole("button", { name: "Add browser for this Project, Research" }));

    expect(onAddProjectBrowser).toHaveBeenCalledWith(projectId);
  });

  it("offers no Project terminal to a window that holds no checkout Project", () => {
    render(
      <ZenSurface
        barCollapsed={false}
        onAddProjectTerminal={vi.fn()}
        onExit={() => undefined}
        onExpandBar={() => undefined}
        onHideBar={() => undefined}
        onUpdateElement={() => undefined}
        onUpdateViewport={() => undefined}
        space={makeSpace([])}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Add" }));

    expect(screen.queryByRole("button", { name: /terminal for this Project/i })).toBeNull();
  });

  it("labels a pinned Project terminal as a terminal", () => {
    const terminal = {
      elementId,
      kind: "project-terminal" as const,
      hostId: "local-host",
      projectId: "00000000-0000-4000-8000-000000000917",
      terminalId: "00000000-0000-4000-8000-000000000916",
      geometry: { x: 40, y: 40, width: 360, height: 220 },
      zIndex: 1,
      minimized: false,
      locked: false,
      title: "Octant",
    } as never;

    render(
      <ZenSurface
        barCollapsed={false}
        onExit={() => undefined}
        onExpandBar={() => undefined}
        onHideBar={() => undefined}
        onUpdateElement={() => undefined}
        onUpdateViewport={() => undefined}
        renderProjectTerminal={() => <div role="region" aria-label="Project terminal" />}
        space={makeSpace([terminal])}
      />,
    );

    expect(screen.getByRole("group", { name: "Terminal · Octant" })).toBeInTheDocument();
    expect(screen.getByRole("region", { name: "Project terminal" })).toBeInTheDocument();
  });

  it("labels a pinned terminal separately from the thread that owns it", () => {
    const terminal = {
      elementId,
      kind: "terminal" as const,
      sourceContext: {
        hostId: "local-host",
        mode: "code" as const,
        projectId: null,
        threadKind: "code" as const,
        threadId: "00000000-0000-4000-8000-000000000914",
      },
      checkoutId: "00000000-0000-4000-8000-000000000915",
      terminalId: "00000000-0000-4000-8000-000000000916",
      geometry: { x: 40, y: 40, width: 360, height: 220 },
      zIndex: 1,
      minimized: false,
      locked: false,
      title: "HEI",
    } as never;

    render(
      <ZenSurface
        barCollapsed={false}
        onExit={() => undefined}
        onExpandBar={() => undefined}
        onHideBar={() => undefined}
        onUpdateElement={() => undefined}
        onUpdateViewport={() => undefined}
        renderTerminal={() => <div role="region" aria-label="Terminal pane" />}
        space={makeSpace([terminal])}
      />,
    );

    expect(screen.getByRole("group", { name: "Terminal · HEI" })).toBeInTheDocument();
  });

  it("announces explicit completion without implying task or thread completion", () => {
    render(
      <ZenSurface
        barCollapsed={false}
        onExit={() => undefined}
        onExpandBar={() => undefined}
        onHideBar={() => undefined}
        onTimerAction={() => undefined}
        onUpdateElement={() => undefined}
        onUpdateViewport={() => undefined}
        space={makeSpace([
          {
            elementId,
            kind: "timer",
            durationMs: 5 * 60 * 1000,
            remainingMs: 0,
            status: "completed",
            startedAt: null,
            deadlineAt: null,
            clockSessionId: null,
            monotonicStartedMs: null,
            geometry: { x: 40, y: 40, width: 360, height: 220 },
            zIndex: 1,
            minimized: false,
            locked: false,
          },
        ])}
      />,
    );

    expect(screen.getByRole("status", { name: "Timer status" })).toHaveTextContent(
      "Timer complete",
    );
    expect(
      screen.queryByText(/thread complete|task complete|goal complete/i),
    ).not.toBeInTheDocument();
  });

  it("autosaves Notes with honest saving and saved state", async () => {
    vi.useFakeTimers();
    const onSaveNotes = vi.fn(async () => undefined);
    const space = makeSpace([
      {
        elementId,
        kind: "notes",
        widgetVersion: 0 as AggregateVersion,
        content: "Draft",
        geometry: { x: 40, y: 40, width: 320, height: 220 },
        zIndex: 1,
        minimized: false,
        locked: false,
        title: "Release notes",
      },
    ]);

    render(
      <ZenSurface
        barCollapsed={false}
        onExit={() => undefined}
        onExpandBar={() => undefined}
        onHideBar={() => undefined}
        onSaveNotes={onSaveNotes}
        onUpdateElement={() => undefined}
        onUpdateViewport={() => undefined}
        space={space}
      />,
    );

    const editor = screen.getByRole("textbox", { name: "Release notes content" });
    fireEvent.change(editor, { target: { value: "Durable draft" } });
    expect(screen.getByRole("status", { name: "Release notes save status" })).toHaveTextContent(
      "Saving",
    );
    await act(async () => {
      await vi.advanceTimersByTimeAsync(500);
      await Promise.resolve();
    });
    expect(onSaveNotes).toHaveBeenCalledWith(elementId, "Durable draft", 0);
    expect(screen.getByRole("status", { name: "Release notes save status" })).toHaveTextContent(
      "Saved",
    );
    vi.useRealTimers();
  });

  it("keeps failed Notes drafts visible with an actionable error state", async () => {
    vi.useFakeTimers();
    const space = makeSpace([
      {
        elementId,
        kind: "notes",
        widgetVersion: 2 as AggregateVersion,
        content: "Server copy",
        geometry: { x: 40, y: 40, width: 320, height: 220 },
        zIndex: 1,
        minimized: false,
        locked: false,
      },
    ]);

    render(
      <ZenSurface
        barCollapsed={false}
        onExit={() => undefined}
        onExpandBar={() => undefined}
        onHideBar={() => undefined}
        onSaveNotes={async () => {
          throw new Error("stale-version");
        }}
        onUpdateElement={() => undefined}
        onUpdateViewport={() => undefined}
        space={space}
      />,
    );

    const editor = screen.getByRole("textbox", { name: "Notes content" });
    fireEvent.change(editor, { target: { value: "Unsaved local draft" } });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(500);
      await Promise.resolve();
    });
    expect(editor).toHaveValue("Unsaved local draft");
    expect(screen.getByRole("alert")).toHaveTextContent(/save failed/i);
    vi.useRealTimers();
  });

  it("operates Checklist items by stable identity and restores keyboard focus", async () => {
    const firstId = "00000000-0000-4000-8000-000000000914" as never;
    const secondId = "00000000-0000-4000-8000-000000000915" as never;
    const onSetChecklistItemCompleted = vi.fn(async () => undefined);
    const onReorderChecklistItem = vi.fn(async () => undefined);
    const space = makeSpace([
      {
        elementId,
        kind: "checklist",
        widgetVersion: 4 as AggregateVersion,
        items: [
          { itemId: firstId, text: "Run tests", done: false },
          { itemId: secondId, text: "Review diff", done: false },
        ],
        geometry: { x: 40, y: 40, width: 360, height: 260 },
        zIndex: 1,
        minimized: false,
        locked: false,
        title: "Release checklist",
      },
    ]);

    render(
      <ZenSurface
        barCollapsed={false}
        onExit={() => undefined}
        onExpandBar={() => undefined}
        onHideBar={() => undefined}
        onReorderChecklistItem={onReorderChecklistItem}
        onSetChecklistItemCompleted={onSetChecklistItemCompleted}
        onUpdateElement={() => undefined}
        onUpdateViewport={() => undefined}
        space={space}
      />,
    );

    // How far the list has come stands in the window's head.
    expect(screen.getByText("0 of 2")).toBeVisible();
    fireEvent.click(screen.getByRole("checkbox", { name: "Run tests" }));
    expect(onSetChecklistItemCompleted).toHaveBeenCalledWith(elementId, firstId, true, 4);

    const moveUp = screen.getByRole("button", { name: "Move Review diff up" });
    moveUp.focus();
    fireEvent.click(moveUp);
    expect(onReorderChecklistItem).toHaveBeenCalledWith(elementId, secondId, firstId, 4);
    await waitFor(() =>
      expect(screen.getByRole("checkbox", { name: "Review diff" })).toHaveFocus(),
    );
  });

  it("offers Notes, Checklist, and Timer from the integrated widget picker", () => {
    const onCreateWidget = vi.fn();
    render(
      <ZenSurface
        barCollapsed={false}
        onCreateWidget={onCreateWidget}
        onExit={() => undefined}
        onExpandBar={() => undefined}
        onHideBar={() => undefined}
        onUpdateElement={() => undefined}
        onUpdateViewport={() => undefined}
        space={makeSpace()}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Add" }));
    expect(screen.getByRole("button", { name: "Add Notes" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Add Checklist" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Add timer" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Add Notes" }));
    expect(onCreateWidget).toHaveBeenCalledWith("notes");
  });

  it("places every card itself on a wall, so two pins never land on each other", () => {
    // Both cards carry the same stored geometry, which is exactly what the
    // cascade used to produce: two pins on one origin, one hiding the other.
    const stacked = { x: 64, y: 96, width: 420, height: 260 };
    const space = makeSpace(
      [
        {
          elementId,
          kind: "notes",
          widgetVersion: 0 as AggregateVersion,
          content: "First",
          geometry: stacked,
          zIndex: 1,
          minimized: false,
          locked: false,
          title: "First",
        },
        {
          elementId: secondElementId,
          kind: "notes",
          widgetVersion: 0 as AggregateVersion,
          content: "Second",
          geometry: stacked,
          zIndex: 2,
          minimized: false,
          locked: false,
          title: "Second",
        },
      ],
      "wall",
    );

    render(
      <ZenSurface
        barCollapsed={false}
        onExit={() => undefined}
        onHideBar={() => undefined}
        onUpdateElement={() => undefined}
        onUpdateViewport={() => undefined}
        onExpandBar={() => undefined}
        space={space}
      />,
    );

    const rect = (node: HTMLElement) => ({
      x: Number.parseFloat(node.style.left),
      y: Number.parseFloat(node.style.top),
      width: Number.parseFloat(node.style.width),
      height: Number.parseFloat(node.style.height),
    });
    const first = rect(screen.getByRole("group", { name: "First" }));
    const second = rect(screen.getByRole("group", { name: "Second" }));
    const overlaps =
      first.x < second.x + second.width &&
      second.x < first.x + first.width &&
      first.y < second.y + second.height &&
      second.y < first.y + first.height;
    expect(overlaps).toBe(false);
  });

  it("offers no hand placement on a wall and writes nothing when a card is dragged", () => {
    const onUpdateElement = vi.fn();
    const space = makeSpace(
      [
        {
          elementId,
          kind: "notes",
          widgetVersion: 0 as AggregateVersion,
          content: "Focus note",
          geometry: { x: 40, y: 40, width: 240, height: 160 },
          zIndex: 1,
          minimized: false,
          locked: false,
          title: "Focus note",
        },
      ],
      "wall",
    );

    render(
      <ZenSurface
        barCollapsed={false}
        onExit={() => undefined}
        onHideBar={() => undefined}
        onUpdateElement={onUpdateElement}
        onUpdateViewport={() => undefined}
        onExpandBar={() => undefined}
        space={space}
      />,
    );

    // A nudge would write a geometry the wall ignores, so the card would snap
    // back and the write would misreport what the reader did.
    const card = screen.getByRole("group", { name: "Focus note" });
    card.focus();
    fireEvent.keyDown(card, { key: "ArrowRight" });
    expect(onUpdateElement).not.toHaveBeenCalled();
    expect(screen.queryByRole("button", { name: "Resize Focus note" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Zoom in" })).not.toBeInTheDocument();
  });

  it("writes a never-arranged space's tiles down once, then lets its windows move", async () => {
    const restore = withSurfaceSize(1200, 800);
    try {
      const onSetLayout = vi.fn();
      const onUpdateElement = vi.fn(async () => undefined);
      const space = makeSpace(
        [
          {
            elementId,
            kind: "notes",
            widgetVersion: 0 as AggregateVersion,
            content: "Focus note",
            geometry: { x: 40, y: 40, width: 240, height: 160 },
            zIndex: 1,
            minimized: false,
            locked: false,
            title: "Focus note",
          },
        ],
        "wall",
      );

      render(
        <ZenSurface
          barCollapsed={false}
          onExit={() => undefined}
          onHideBar={() => undefined}
          onSetLayout={onSetLayout}
          onUpdateElement={onUpdateElement}
          onUpdateViewport={() => undefined}
          onExpandBar={() => undefined}
          space={space}
        />,
      );

      await waitFor(() => expect(onSetLayout).toHaveBeenCalledWith("arrange"));
      // The tile the wall drew is what gets stored, so nothing jumps.
      expect(onUpdateElement).toHaveBeenCalledWith(
        expect.objectContaining({
          elementId,
          geometry: expect.not.objectContaining({ width: 240, height: 160 }),
        }),
      );
      expect(onSetLayout).toHaveBeenCalledOnce();
    } finally {
      restore();
    }
  });

  it("tries again to settle a never-arranged space after a write fails", async () => {
    const restore = withSurfaceSize(1200, 800);
    try {
      const onSetLayout = vi.fn();
      const onUpdateElement = vi
        .fn<(element: ZenElementPayload) => Promise<void>>()
        .mockRejectedValueOnce(new Error("The host refused the move."))
        .mockResolvedValue(undefined);
      const note = {
        elementId,
        kind: "notes" as const,
        widgetVersion: 0 as AggregateVersion,
        content: "Focus note",
        geometry: { x: 40, y: 40, width: 240, height: 160 },
        zIndex: 1,
        minimized: false,
        locked: false,
        title: "Focus note",
      };
      const props = {
        barCollapsed: false,
        onExit: () => undefined,
        onHideBar: () => undefined,
        onSetLayout,
        onUpdateElement,
        onUpdateViewport: () => undefined,
        onExpandBar: () => undefined,
      };
      const { rerender } = render(<ZenSurface {...props} space={makeSpace([note], "wall")} />);
      await waitFor(() => expect(onUpdateElement).toHaveBeenCalledOnce());
      expect(onSetLayout).not.toHaveBeenCalled();

      // The space arrives again (the host answered the failure with a fresh
      // read), and this time the settle goes through.
      rerender(<ZenSurface {...props} space={makeSpace([{ ...note }], "wall")} />);
      await waitFor(() => expect(onSetLayout).toHaveBeenCalledWith("arrange"));
    } finally {
      restore();
    }
  });

  it("tidies every window into a grid on request", async () => {
    const restore = withSurfaceSize(1200, 800);
    try {
      const onUpdateElement = vi.fn(async () => undefined);
      const note = (suffix: string, x: number) => ({
        elementId: `00000000-0000-4000-8000-00000000090${suffix}` as never,
        kind: "notes" as const,
        widgetVersion: 0 as AggregateVersion,
        content: suffix,
        geometry: { x, y: 300, width: 220, height: 140 },
        zIndex: 1,
        minimized: false,
        locked: false,
        title: `Note ${suffix}`,
      });
      render(
        <ZenSurface
          barCollapsed={false}
          onExit={() => undefined}
          onHideBar={() => undefined}
          onUpdateElement={onUpdateElement}
          onUpdateViewport={() => undefined}
          onExpandBar={() => undefined}
          space={makeSpace([note("1", 500), note("2", 40)])}
        />,
      );

      fireEvent.click(screen.getByRole("button", { name: "Tidy windows" }));
      await waitFor(() => expect(onUpdateElement).toHaveBeenCalledTimes(2));
      const [first, second] = onUpdateElement.mock.calls.map(
        (call) => (call as unknown as [ZenElementPayload])[0],
      );
      // Reading order: the window further left takes the first tile.
      const titleOf = (element: ZenElementPayload | undefined) =>
        element !== undefined && "title" in element ? element.title : undefined;
      expect(titleOf(first)).toBe("Note 2");
      expect(titleOf(second)).toBe("Note 1");
      expect(first?.geometry.y).toBe(second?.geometry.y);
      expect(first?.geometry.x ?? 0).toBeLessThan(second?.geometry.x ?? 0);
    } finally {
      restore();
    }
  });

  it("brings a window stranded off screen by the old pan and zoom back onto the desk", async () => {
    const restore = withSurfaceSize(1200, 800);
    try {
      const onUpdateElement = vi.fn(async () => undefined);
      const note = (suffix: string, x: number, y: number) => ({
        elementId: `00000000-0000-4000-8000-00000000091${suffix}` as never,
        kind: "notes" as const,
        widgetVersion: 0 as AggregateVersion,
        content: suffix,
        geometry: { x, y, width: 220, height: 140 },
        zIndex: 1,
        minimized: false,
        locked: false,
        title: `Note ${suffix}`,
      });
      render(
        <ZenSurface
          barCollapsed={false}
          onExit={() => undefined}
          onHideBar={() => undefined}
          onUpdateElement={onUpdateElement}
          onUpdateViewport={() => undefined}
          onExpandBar={() => undefined}
          space={makeSpace([note("1", 100, 120), note("2", 6400, 5200)])}
        />,
      );

      await waitFor(() => expect(onUpdateElement).toHaveBeenCalled());
      for (const call of onUpdateElement.mock.calls) {
        const { geometry } = (call as unknown as [ZenElementPayload])[0];
        expect(geometry.x + geometry.width).toBeLessThanOrEqual(1200);
        expect(geometry.y + geometry.height).toBeLessThanOrEqual(800);
      }
    } finally {
      restore();
    }
  });

  describe("in a window smaller than the one the desk was arranged in", () => {
    const wide = [
      { ...deskNote("1", "Left"), geometry: { x: 40, y: 80, width: 600, height: 400 } },
      { ...deskNote("2", "Right"), geometry: { x: 660, y: 80, width: 600, height: 400 } },
    ];
    /** Two of these are too small to squeeze into the small window, so it tiles them. */
    const small = [
      { ...deskNote("1", "Left"), geometry: { x: 40, y: 80, width: 220, height: 160 } },
      { ...deskNote("2", "Right"), geometry: { x: 1040, y: 80, width: 220, height: 160 } },
    ];

    /** The desk over a host that takes every card it is sent. */
    function StoredDesk(props: {
      readonly cards: ZenElementPayload[];
      readonly onStore: (element: ZenElementPayload) => void;
      readonly heldDesks?: { current: ZenHeldDesks };
    }) {
      const [cards, setCards] = useState(props.cards);
      return (
        <ZenSurface
          barCollapsed={false}
          onExit={() => undefined}
          onHideBar={() => undefined}
          onUpdateElement={(element) => {
            props.onStore(element);
            setCards((current) =>
              current.map((card) => (card.elementId === element.elementId ? element : card)),
            );
          }}
          onUpdateViewport={() => undefined}
          onExpandBar={() => undefined}
          space={makeSpace(cards)}
          {...(props.heldDesks === undefined ? {} : { heldDesks: props.heldDesks })}
        />
      );
    }
    const cardNamed = (name: string) => screen.getByRole("group", { name });
    const drawn = (name: string) => {
      const { left, top, width, height } = cardNamed(name).style;
      const [x, y, w, h] = [left, top, width, height].map((length) => Number.parseFloat(length));
      return { x: x ?? 0, y: y ?? 0, width: w ?? 0, height: h ?? 0 };
    };
    const rightEdge = (name: string) => drawn(name).x + drawn(name).width;
    const titleBar = (name: string) => {
      const header = cardNamed(name).querySelector<HTMLElement>(".zen-el-head");
      if (header === null) throw new Error("Zen element header was not rendered.");
      return header;
    };
    const drag = (handle: HTMLElement, dx: number, dy: number) => {
      fireEvent.pointerDown(handle, { clientX: 700, clientY: 90 });
      fireEvent.pointerMove(handle, { clientX: 700 + dx, clientY: 90 + dy });
      fireEvent.pointerUp(handle, { clientX: 700 + dx, clientY: 90 + dy });
    };
    let restore = () => undefined as void;
    const windowOf = (width: number, height: number) => {
      restore();
      restore = withSurfaceSize(width, height);
      act(() => void window.dispatchEvent(new Event("resize")));
    };
    afterEach(() => {
      restore();
      restore = () => undefined;
    });

    it("shows the cards inside it, and as they were left once it is wide again", () => {
      windowOf(1000, 800);
      const onStore = vi.fn();
      render(<StoredDesk cards={wide} onStore={onStore} />);
      expect(rightEdge("Right")).toBeLessThanOrEqual(1000);
      expect(rightEdge("Left")).toBeLessThan(drawn("Right").x);
      // A press brings a card forward and says nothing about its place.
      drag(titleBar("Left"), 0, 0);
      expect(onStore.mock.calls).toEqual([[{ ...wide[0], zIndex: 3 }]]);

      windowOf(1400, 800);
      expect(drawn("Right")).toEqual(wide[1]?.geometry);
      expect(drawn("Left")).toEqual(wide[0]?.geometry);
    });

    it("moves its cards in the same step as the window changes size", () => {
      windowOf(1400, 800);
      render(<StoredDesk cards={wide} onStore={() => undefined} />);
      expect(rightEdge("Right")).toBeGreaterThan(1000);
      restore();
      restore = withSurfaceSize(1000, 800);
      act(() => {
        window.dispatchEvent(new Event("resize"));
        // Read here, before `act` draws whatever was left for later.
        expect(rightEdge("Right")).toBeLessThanOrEqual(1000);
      });
    });

    it.each([
      ["moves", titleBar],
      ["sizes", (name: string) => resizeHandle(cardNamed(name))],
    ])("%s nothing when a press slips by less than four pixels", (_act, handle) => {
      windowOf(1000, 800);
      const onStore = vi.fn();
      render(<StoredDesk cards={wide} onStore={onStore} />);
      const before = drawn("Right");
      drag(handle("Right"), 1, 0);
      drag(handle("Right"), -2, 3);
      expect(onStore).not.toHaveBeenCalled();
      expect(drawn("Right")).toEqual(before);
      drag(handle("Right"), -4, 0);
      expect(onStore).toHaveBeenCalledOnce();
    });

    it("moves the card alone, and by the same share where the window is wide again", () => {
      windowOf(1000, 800);
      const onStore = vi.fn();
      const locked = [{ ...deskNote("1", "Left"), ...wide[0], locked: true }, ...wide.slice(1)];
      render(<StoredDesk cards={locked as ZenElementPayload[]} onStore={onStore} />);
      const [left, right] = [drawn("Left"), drawn("Right")];

      // The outermost card moves in, which leaves the arrangement narrower.
      drag(titleBar("Right"), -100, 200);
      expect(onStore).toHaveBeenCalledOnce();
      const share = (1000 - 16) / 1260;
      const x = 660 - Math.round(100 / share);
      expect(onStore.mock.calls[0]?.[0]).toEqual({
        ...wide[1],
        geometry: { x, y: 280, width: 600, height: 400 },
      });
      expect(drawn("Left")).toEqual(left);
      expect(Math.abs(drawn("Right").x - (right.x - 100))).toBeLessThanOrEqual(1);
      expect(drawn("Right")).toMatchObject({ y: 280, width: right.width, height: right.height });

      windowOf(1400, 800);
      expect(drawn("Left")).toEqual(wide[0]?.geometry);
      expect(drawn("Right")).toEqual({ x, y: 280, width: 600, height: 400 });
    });

    it("keeps a card inside the arrangement's edges, and its size to what can be stored", () => {
      windowOf(1000, 800);
      const onStore = vi.fn();
      render(<StoredDesk cards={wide} onStore={onStore} />);
      drag(titleBar("Left"), 4000, 4000);
      expect(onStore.mock.lastCall?.[0].geometry).toEqual({
        x: 660,
        y: 400,
        width: 600,
        height: 400,
      });
      expect(rightEdge("Left")).toBeLessThanOrEqual(1000);

      drag(resizeHandle(cardNamed("Right")), -4000, -4000);
      const { width, height } = onStore.mock.lastCall?.[0].geometry ?? {};
      expect(height).toBe(100);
      expect(width).toBe(Math.ceil(200 / ((1000 - 16) / 1260)));
      expect(drawn("Right").width).toBeGreaterThanOrEqual(200);
    });

    it("follows the arrow keys by the same share", () => {
      windowOf(1000, 800);
      const onStore = vi.fn();
      render(<StoredDesk cards={wide} onStore={onStore} />);
      const [left, right] = [drawn("Left"), drawn("Right")];
      act(() => cardNamed("Right").focus());
      const step = Math.round(16 / ((1000 - 16) / 1260));

      fireEvent.keyDown(cardNamed("Right"), { key: "ArrowLeft" });
      expect(onStore.mock.lastCall?.[0].geometry).toEqual({ ...wide[1]?.geometry, x: 660 - step });
      expect(Math.abs(drawn("Right").x - (right.x - 16))).toBeLessThanOrEqual(1);

      fireEvent.keyDown(cardNamed("Right"), { key: "ArrowLeft", altKey: true });
      expect(onStore.mock.lastCall?.[0].geometry).toMatchObject({
        x: 660 - step,
        width: 600 - step,
      });
      expect(onStore).toHaveBeenCalledTimes(2);
      expect(drawn("Left")).toEqual(left);
    });

    it("keeps a card where it is put on a tiled desk, for this window and until it is resized", () => {
      windowOf(1000, 800);
      const onStore = vi.fn();
      const heldDesks = { current: new Map() as ZenHeldDesks };
      const { unmount } = render(
        <StoredDesk cards={small} heldDesks={heldDesks} onStore={onStore} />,
      );
      const [left, right] = [drawn("Left"), drawn("Right")];
      expect(right.width).toBeGreaterThan(220);

      drag(titleBar("Right"), -40, 100);
      drag(resizeHandle(cardNamed("Right")), -30, -260);
      act(() => cardNamed("Right").focus());
      fireEvent.keyDown(cardNamed("Right"), { key: "ArrowUp" });
      fireEvent.keyDown(cardNamed("Right"), { key: "ArrowLeft", altKey: true });
      expect(drawn("Right")).toEqual({
        x: right.x - 40,
        y: right.y + 100 - 16,
        width: right.width - 30 - 16,
        height: right.height - 260,
      });
      expect(drawn("Left")).toEqual(left);
      // Nothing is stored, and leaving Zen and coming back loses nothing.
      expect(onStore).not.toHaveBeenCalled();
      const kept = drawn("Right");
      unmount();
      render(<StoredDesk cards={small} heldDesks={heldDesks} onStore={onStore} />);
      expect(drawn("Right")).toEqual(kept);

      windowOf(1400, 800);
      expect(drawn("Right")).toEqual(small[1]?.geometry);
      windowOf(1000, 800);
      expect(drawn("Right")).toEqual(right);
      expect(onStore).not.toHaveBeenCalled();
    });

    it("stores no more than that the card came forward when one behind is moved on a tiled desk", () => {
      windowOf(1000, 800);
      const onStore = vi.fn();
      render(<StoredDesk cards={small} onStore={onStore} />);
      const before = drawn("Left");
      drag(titleBar("Left"), 30, 0);
      expect(onStore.mock.calls).toEqual([[{ ...small[0], zIndex: 3 }]]);
      expect(drawn("Left")).toEqual({ ...before, x: before.x + 30 });
    });

    it("writes the desk down for this window when it is tidied", async () => {
      windowOf(1000, 800);
      const onStore = vi.fn();
      render(<StoredDesk cards={small} onStore={onStore} />);
      const right = drawn("Right");
      drag(titleBar("Right"), -40, 100);
      fireEvent.click(screen.getByRole("button", { name: "Tidy windows" }));
      await waitFor(() => expect(onStore).toHaveBeenCalledTimes(2));
      await waitFor(() => expect(drawn("Right")).toEqual(right));
      windowOf(1400, 800);
      expect(drawn("Right")).toEqual(right);
    });

    it.each([
      { count: 9, across: 3, window: [1280, 800], shown: 197, tidied: 197 },
      { count: 5, across: 5, window: [1024, 768], shown: 288, tidied: 288 },
      // Squeezed and not tiled, the cards stand up under the spaces bar, which Tidy leaves its room.
      { count: 5, across: 3, window: [1024, 768], shown: 309, tidied: 288 },
    ])(
      "tidies $count conversations, $across across, in a $window window from $shown to $tidied high",
      async ({ count, across, window: [width = 0, height = 0], shown, tidied }) => {
        windowOf(width, height);
        const onStore = vi.fn();
        const conversation = (index: number): ZenElementPayload => ({
          elementId: `00000000-0000-4000-8000-00000000094${String(index)}` as ZenElementId,
          kind: "thread",
          sourceContext: {
            hostId: "local-host",
            mode: "chat",
            projectId: null,
            threadKind: "chat",
            threadId: `00000000-0000-4000-8000-00000000095${String(index)}`,
          } as never,
          geometry: {
            x: 40 + (index % across) * 720,
            y: 80 + Math.floor(index / across) * 520,
            width: 700,
            height: 500,
          },
          zIndex: index + 1,
          minimized: false,
          locked: false,
        });
        const cards = Array.from({ length: count }, (_, index) => conversation(index));
        render(<StoredDesk cards={cards} onStore={onStore} />);
        const heights = () =>
          screen
            .getAllByRole("group", { name: "Thread" })
            .map((card) => Number.parseFloat(card.style.height));
        expect(heights()).toEqual(cards.map(() => shown));
        fireEvent.click(screen.getByRole("button", { name: "Tidy windows" }));
        await waitFor(() => expect(onStore).toHaveBeenCalledTimes(count));
        expect(heights()).toEqual(cards.map(() => tidied));
      },
    );

    it("opens a folded card inside the arrangement without moving another", () => {
      windowOf(1000, 800);
      const onStore = vi.fn();
      const folded = [
        wide[0],
        {
          ...deskNote("2", "Right"),
          minimized: true,
          geometry: { x: 660, y: 740, width: 600, height: 400 },
        },
      ] as ZenElementPayload[];
      render(<StoredDesk cards={folded} onStore={onStore} />);
      const left = drawn("Left");
      fireEvent.click(screen.getByRole("button", { name: "Restore Right" }));
      expect(onStore.mock.lastCall?.[0]).toMatchObject({
        minimized: false,
        geometry: { x: 660, y: 400, width: 600, height: 400 },
      });
      expect(drawn("Left")).toEqual(left);
    });
  });

  it("leaves an arranged desk alone when every window is within reach", async () => {
    const restore = withSurfaceSize(1200, 800);
    try {
      const onUpdateElement = vi.fn(async () => undefined);
      render(
        <ZenSurface
          barCollapsed={false}
          onExit={() => undefined}
          onHideBar={() => undefined}
          onUpdateElement={onUpdateElement}
          onUpdateViewport={() => undefined}
          onExpandBar={() => undefined}
          space={makeSpace([
            {
              elementId: "00000000-0000-4000-8000-000000000921" as never,
              kind: "notes",
              widgetVersion: 0 as AggregateVersion,
              content: "",
              geometry: { x: 300, y: 200, width: 220, height: 140 },
              zIndex: 1,
              minimized: false,
              locked: false,
              title: "Near",
            },
          ])}
        />,
      );
      await new Promise((resolve) => setTimeout(resolve, 20));
      expect(onUpdateElement).not.toHaveBeenCalled();
    } finally {
      restore();
    }
  });

  it("renders elements and moves the focused element with arrow keys", () => {
    const onUpdateElement = vi.fn();
    const space = makeSpace([
      {
        elementId,
        kind: "notes",
        widgetVersion: 0 as AggregateVersion,
        content: "Focus note",
        geometry: { x: 40, y: 40, width: 240, height: 160 },
        zIndex: 1,
        minimized: false,
        locked: false,
        title: "Focus note",
      },
    ]);

    render(
      <ZenSurface
        barCollapsed={false}
        onExit={() => undefined}
        onHideBar={() => undefined}
        onUpdateElement={onUpdateElement}
        onUpdateViewport={() => undefined}
        onExpandBar={() => undefined}
        space={space}
      />,
    );

    const card = screen.getByRole("group", { name: "Focus note" });
    card.focus();
    fireEvent.keyDown(card, { key: "ArrowRight" });
    expect(onUpdateElement).toHaveBeenCalledWith(
      expect.objectContaining({
        elementId,
        geometry: expect.objectContaining({ x: 56 }),
      }),
    );
  });

  it("moves and resizes elements with pointer gestures and exposes removal", () => {
    const onUpdateElement = vi.fn();
    const onRemoveElement = vi.fn();
    const space = makeSpace([
      {
        elementId,
        kind: "notes",
        widgetVersion: 0 as AggregateVersion,
        content: "Move me",
        geometry: { x: 40, y: 40, width: 240, height: 160 },
        zIndex: 1,
        minimized: false,
        locked: false,
        title: "Move me",
      },
    ]);

    render(
      <ZenSurface
        barCollapsed={false}
        onExit={() => undefined}
        onHideBar={() => undefined}
        onRemoveElement={onRemoveElement}
        onUpdateElement={onUpdateElement}
        onUpdateViewport={() => undefined}
        onExpandBar={() => undefined}
        space={space}
      />,
    );

    const card = screen.getByRole("group", { name: "Move me" });
    const header = card.querySelector<HTMLElement>(".zen-el-head");
    if (header === null) throw new Error("Zen element header was not rendered.");
    fireEvent.pointerDown(header, { clientX: 100, clientY: 100 });
    fireEvent.pointerMove(card, { clientX: 140, clientY: 130 });
    fireEvent.pointerUp(card, { clientX: 140, clientY: 130 });

    expect(onUpdateElement).toHaveBeenCalledWith(
      expect.objectContaining({
        elementId,
        geometry: expect.objectContaining({ x: 80, y: 70 }),
      }),
    );

    fireEvent.pointerDown(resizeHandle(card), {
      clientX: 280,
      clientY: 200,
    });
    fireEvent.pointerMove(card, { clientX: 320, clientY: 220 });
    fireEvent.pointerUp(card, { clientX: 320, clientY: 220 });
    expect(onUpdateElement).toHaveBeenCalledWith(
      expect.objectContaining({
        elementId,
        geometry: expect.objectContaining({ width: 280, height: 180 }),
      }),
    );

    fireEvent.click(screen.getByRole("button", { name: "Remove Move me" }));
    // The note has words in it, so the card asks before they are erased.
    expect(onRemoveElement).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Remove card" }));
    expect(onRemoveElement).toHaveBeenCalledWith(elementId);
  });

  it("removes an empty note at once and asks about one with words just typed", () => {
    const onRemoveElement = vi.fn();
    const note = {
      ...deskNote("1", "Empty"),
      content: "",
      geometry: { x: 40, y: 40, width: 300, height: 200 },
    };
    render(
      <ZenSurface
        barCollapsed={false}
        onExit={() => undefined}
        onHideBar={() => undefined}
        onRemoveElement={onRemoveElement}
        onSaveNotes={() => Promise.resolve()}
        onUpdateElement={() => undefined}
        onUpdateViewport={() => undefined}
        onExpandBar={() => undefined}
        space={makeSpace([note])}
      />,
    );
    fireEvent.change(screen.getByRole("textbox", { name: "Empty content" }), {
      target: { value: "not saved yet" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Remove Empty" }));
    expect(onRemoveElement).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));

    fireEvent.change(screen.getByRole("textbox", { name: "Empty content" }), {
      target: { value: "" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Remove Empty" }));
    expect(onRemoveElement).toHaveBeenCalledWith(note.elementId);
  });

  it("asks before a space goes with what is on it", () => {
    const onRemoveSpace = vi.fn();
    const space = makeSpace([
      { ...deskNote("1", "Kept"), geometry: { x: 40, y: 40, width: 300, height: 200 } },
    ]);
    render(
      <ZenSurface
        barCollapsed={false}
        focusZone={{
          windowId: space.windowId,
          version: 1 as AggregateVersion,
          activeSpaceId: space.spaceId,
          spaces: [
            { spaceId: space.spaceId, name: "Space 1", position: 0 },
            {
              spaceId: "00000000-0000-4000-8000-000000000922" as ZenSpaceId,
              name: "Space 2",
              position: 1,
            },
          ],
          createdAt: space.createdAt,
          updatedAt: space.updatedAt,
        }}
        onExit={() => undefined}
        onHideBar={() => undefined}
        onRemoveSpace={onRemoveSpace}
        onUpdateElement={() => undefined}
        onUpdateViewport={() => undefined}
        onExpandBar={() => undefined}
        space={space}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Remove Space 1" }));
    expect(onRemoveSpace).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Remove space" }));
    expect(onRemoveSpace).toHaveBeenCalledWith(space.spaceId);
  });

  it("keeps a link that is not an address in its field and says what to write", () => {
    const onCreateReference = vi.fn();
    render(
      <ZenSurface
        barCollapsed={false}
        onCreateReference={onCreateReference}
        onExit={() => undefined}
        onHideBar={() => undefined}
        onUpdateElement={() => undefined}
        onUpdateViewport={() => undefined}
        onExpandBar={() => undefined}
        space={makeSpace([])}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Add" }));
    const field = screen.getByRole("textbox", { name: "Reference URL" });
    fireEvent.change(field, { target: { value: "not a url" } });
    fireEvent.click(screen.getByRole("button", { name: "Add Reference" }));
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Write a full web address, such as https://example.com.",
    );
    expect(field).toHaveValue("not a url");
    expect(onCreateReference).not.toHaveBeenCalled();

    fireEvent.change(field, { target: { value: "example.com/docs" } });
    fireEvent.click(screen.getByRole("button", { name: "Add Reference" }));
    expect(onCreateReference).toHaveBeenCalledWith("https://example.com/docs", undefined);
  });

  it("asks for a thread plainly, and lets a message about the desk be dismissed", () => {
    const onDismissMessage = vi.fn();
    render(
      <ZenSurface
        barCollapsed={false}
        message="The desk could not be saved."
        onAddTerminal={() => undefined}
        onDismissMessage={onDismissMessage}
        onExit={() => undefined}
        onHideBar={() => undefined}
        onUpdateElement={() => undefined}
        onUpdateViewport={() => undefined}
        onExpandBar={() => undefined}
        space={makeSpace([])}
      />,
    );
    expect(screen.getByText("The desk could not be saved.")).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Dismiss message" }));
    expect(onDismissMessage).toHaveBeenCalledOnce();

    fireEvent.click(screen.getByRole("button", { name: "Add" }));
    fireEvent.click(screen.getByRole("button", { name: "Add terminal" }));
    // With no Project in front there is nothing to say "Or" about.
    expect(screen.getByText("Choose the thread it belongs to.")).toBeVisible();
  });

  it("keeps each card's place in the page as one is raised, so the press that raises it counts", () => {
    const onUpdateElement = vi.fn<(next: ZenElementPayload) => void>();
    const behind = {
      ...deskNote("1", "Behind"),
      geometry: { x: 40, y: 40, width: 300, height: 200 },
    };
    const front = {
      ...deskNote("2", "Front"),
      geometry: { x: 140, y: 90, width: 300, height: 200 },
    };
    const surface = (elements: ZenElementPayload[]) => (
      <ZenSurface
        barCollapsed={false}
        onExit={() => undefined}
        onHideBar={() => undefined}
        onUpdateElement={onUpdateElement}
        onUpdateViewport={() => undefined}
        onExpandBar={() => undefined}
        space={makeSpace(elements)}
      />
    );
    const { rerender } = render(surface([behind, front]));

    act(() => screen.getByRole("group", { name: "Behind" }).focus());
    const raised = onUpdateElement.mock.lastCall?.[0];
    if (raised === undefined) throw new Error("The card was not raised.");
    rerender(surface([raised, front]));

    const cards = [...document.querySelectorAll<HTMLElement>(".zen-el")];
    expect(cards.map((card) => [card.getAttribute("aria-label"), card.style.zIndex])).toEqual([
      ["Behind", "3"],
      ["Front", "2"],
    ]);
  });

  it("keeps the resized geometry visible until the host mutation settles", async () => {
    let settle!: () => void;
    const pending = new Promise<void>((resolve) => {
      settle = resolve;
    });
    const onUpdateElement = vi.fn(() => pending);
    const space = makeSpace([
      {
        elementId,
        kind: "notes",
        widgetVersion: 0 as AggregateVersion,
        content: "Resize without snapping",
        geometry: { x: 40, y: 40, width: 240, height: 160 },
        zIndex: 1,
        minimized: false,
        locked: false,
        title: "Resize without snapping",
      },
    ]);

    render(
      <ZenSurface
        barCollapsed={false}
        onExit={() => undefined}
        onHideBar={() => undefined}
        onUpdateElement={onUpdateElement}
        onUpdateViewport={() => undefined}
        onExpandBar={() => undefined}
        space={space}
      />,
    );

    const card = screen.getByRole("group", { name: "Resize without snapping" });
    fireEvent.pointerDown(resizeHandle(card), {
      clientX: 280,
      clientY: 200,
    });
    fireEvent.pointerMove(card, { clientX: 320, clientY: 220 });
    fireEvent.pointerUp(card, { clientX: 320, clientY: 220 });

    expect(card).toHaveStyle({ width: "280px", height: "180px" });
    await act(async () => settle());
    expect(card).toHaveStyle({ width: "240px", height: "160px" });
  });

  it("reverts the previewed geometry when the host settles without accepting the change", async () => {
    const space = makeSpace([
      {
        elementId,
        kind: "notes",
        widgetVersion: 0 as AggregateVersion,
        content: "Refused resize",
        geometry: { x: 40, y: 40, width: 240, height: 160 },
        zIndex: 1,
        minimized: false,
        locked: false,
        title: "Refused resize",
      },
    ]);

    render(
      <ZenSurface
        barCollapsed={false}
        onExit={() => undefined}
        onHideBar={() => undefined}
        onRemoveElement={() => undefined}
        onUpdateElement={() => Promise.resolve(undefined)}
        onUpdateViewport={() => undefined}
        onExpandBar={() => undefined}
        space={space}
      />,
    );

    const card = screen.getByRole("group", { name: "Refused resize" });
    fireEvent.pointerDown(resizeHandle(card), {
      clientX: 280,
      clientY: 200,
    });
    fireEvent.pointerMove(card, { clientX: 320, clientY: 220 });
    fireEvent.pointerUp(card, { clientX: 320, clientY: 220 });

    expect(card).toHaveStyle({ width: "280px", height: "180px" });
    await act(async () => Promise.resolve());
    expect(card).toHaveStyle({ width: "240px", height: "160px" });
  });

  it("resizes a focused element with Alt plus arrow keys and can minimize it", () => {
    const onUpdateElement = vi.fn();
    const space = makeSpace([
      {
        elementId,
        kind: "notes",
        widgetVersion: 0 as AggregateVersion,
        content: "Resize me",
        geometry: { x: 40, y: 40, width: 240, height: 160 },
        zIndex: 1,
        minimized: false,
        locked: false,
        title: "Resize me",
      },
    ]);

    render(
      <ZenSurface
        barCollapsed={false}
        onExit={() => undefined}
        onHideBar={() => undefined}
        onRemoveElement={() => undefined}
        onUpdateElement={onUpdateElement}
        onUpdateViewport={() => undefined}
        onExpandBar={() => undefined}
        space={space}
      />,
    );

    const card = screen.getByRole("group", { name: "Resize me" });
    card.focus();
    fireEvent.keyDown(card, { key: "ArrowRight", altKey: true });
    expect(onUpdateElement).toHaveBeenCalledWith(
      expect.objectContaining({
        geometry: expect.objectContaining({ width: 256 }),
      }),
    );

    onUpdateElement.mockClear();
    fireEvent.keyDown(card, { key: "ArrowLeft", altKey: true });
    expect(onUpdateElement).toHaveBeenCalledWith(
      expect.objectContaining({
        geometry: expect.objectContaining({ width: 224 }),
      }),
    );

    onUpdateElement.mockClear();
    fireEvent.click(screen.getByRole("button", { name: "Minimize Resize me" }));
    expect(onUpdateElement).toHaveBeenLastCalledWith(
      expect.objectContaining({ elementId, minimized: true }),
    );
  });

  it.each([600, 840])(
    "opens a card folded at y %d as high as it was, after the arrow keys make it wider",
    (y) => {
      const restore = withSurfaceSize(1440, 900);
      try {
        const onUpdateElement = vi.fn();
        const surface = (card: ZenElementPayload) => (
          <ZenSurface
            barCollapsed={false}
            onExit={() => undefined}
            onHideBar={() => undefined}
            onUpdateElement={onUpdateElement}
            onUpdateViewport={() => undefined}
            onExpandBar={() => undefined}
            space={makeSpace([card])}
          />
        );
        const place = { x: 100, y, width: 500, height: 480 };
        const folded = { ...deskNote("1", "Folded"), minimized: true, geometry: place };
        const { rerender } = render(surface(folded));
        const press = (key: string) =>
          fireEvent.keyDown(screen.getByRole("group", { name: "Folded" }), { key, altKey: true });
        press("ArrowRight");
        const wider = { ...folded, geometry: { ...place, width: 516 } };
        expect(onUpdateElement.mock.calls).toEqual([[wider]]);

        rerender(surface(wider));
        // Its height is not in view, so the keys that change it do nothing.
        press("ArrowUp");
        press("ArrowDown");
        expect(onUpdateElement).toHaveBeenCalledOnce();
        fireEvent.click(screen.getByRole("button", { name: "Restore Folded" }));
        expect(onUpdateElement.mock.lastCall).toEqual([
          { ...wider, minimized: false, geometry: { ...wider.geometry, y: 420 } },
        ]);
      } finally {
        restore();
      }
    },
  );

  it("keeps minimized elements recoverable in the spatial surface", () => {
    const space = makeSpace([
      {
        elementId,
        kind: "notes",
        widgetVersion: 0 as AggregateVersion,
        content: "Minimized note",
        geometry: { x: 40, y: 40, width: 240, height: 160 },
        zIndex: 1,
        minimized: true,
        locked: false,
        title: "Minimized note",
      },
    ]);

    render(
      <ZenSurface
        barCollapsed={false}
        onExit={() => undefined}
        onHideBar={() => undefined}
        onRemoveElement={() => undefined}
        onUpdateElement={() => undefined}
        onUpdateViewport={() => undefined}
        onExpandBar={() => undefined}
        space={space}
      />,
    );

    const card = screen.getByRole("group", { name: "Minimized note" });
    expect(card).toBeInTheDocument();
    // The frame states minimisation for the stylesheet: only the title bar
    // stays, so the element remains findable where the user put it.
    expect(card).toHaveAttribute("data-minimized", "true");
    expect(screen.getByRole("button", { name: "Restore Minimized note" })).toBeInTheDocument();
  });

  it("states a locked element's lock on its frame and refuses to drag it", () => {
    const onUpdateElement = vi.fn();
    const space = makeSpace([
      {
        elementId,
        kind: "notes",
        widgetVersion: 0 as AggregateVersion,
        content: "Locked note",
        geometry: { x: 40, y: 40, width: 240, height: 160 },
        zIndex: 1,
        minimized: false,
        locked: true,
        title: "Locked note",
      },
    ]);

    render(
      <ZenSurface
        barCollapsed={false}
        onExit={() => undefined}
        onHideBar={() => undefined}
        onRemoveElement={() => undefined}
        onUpdateElement={onUpdateElement}
        onUpdateViewport={() => undefined}
        onExpandBar={() => undefined}
        space={space}
      />,
    );

    const card = screen.getByRole("group", { name: "Locked note" });
    // Locked is stated, not implied: the frame carries the state the
    // stylesheet renders as a dashed border with no grip.
    expect(card).toHaveAttribute("data-locked", "true");
    const header = card.querySelector<HTMLElement>(".zen-el-head");
    if (header === null) throw new Error("Zen element header was not rendered.");
    fireEvent.pointerDown(header, { clientX: 100, clientY: 100 });
    fireEvent.pointerMove(card, { clientX: 140, clientY: 130 });
    fireEvent.pointerUp(card, { clientX: 140, clientY: 130 });
    expect(onUpdateElement).not.toHaveBeenCalled();
  });

  it("re-reads its space when a turn from its Navigator front stops running, because what the turn's tools did is Zen's", async () => {
    const onAssistantTurn = vi.fn();
    const navigatorAssistant: NavigatorAssistantController = {
      state: { kind: "ready", snapshot: navigatorSnapshot() },
      busy: false,
      open: async () => {},
      refresh: async () => {},
    };
    const surface = () => (
      <ZenSurface
        assistant={ASSISTANT_SNAPSHOT}
        assistantOpen
        barCollapsed={false}
        navigatorAssistant={navigatorAssistant}
        navigatorConversation={navigatorConversation()}
        onAssistantTurn={onAssistantTurn}
        onExit={() => undefined}
        onExpandBar={() => undefined}
        onHideBar={() => undefined}
        onRemoveElement={() => undefined}
        onUpdateElement={() => undefined}
        onUpdateViewport={() => undefined}
        space={makeSpace()}
      />
    );
    const { rerender } = render(surface());
    await screen.findByText("Navigator conversation");
    expect(onAssistantTurn).not.toHaveBeenCalled();

    navigatorChat.running = true;
    rerender(surface());
    expect(onAssistantTurn).not.toHaveBeenCalled();

    navigatorChat.running = false;
    rerender(surface());
    await waitFor(() => expect(onAssistantTurn).toHaveBeenCalledTimes(1));
  });

  it("still shows a recipe card saved before recipes were removed, and lets a person remove it", () => {
    const onRemoveElement = vi.fn();
    const elementId = "00000000-0000-4000-8000-000000000919" as ZenElementPayload["elementId"];
    const recipeId = "00000000-0000-4000-8000-000000000917" as never;
    render(
      <ZenSurface
        barCollapsed={false}
        onExit={() => undefined}
        onExpandBar={() => undefined}
        onHideBar={() => undefined}
        onRemoveElement={onRemoveElement}
        onUpdateElement={() => undefined}
        onUpdateViewport={() => undefined}
        space={{
          ...makeSpace([
            {
              elementId,
              kind: "recipe",
              recipeId,
              state: { goal: "Ship" },
              geometry: { x: 64, y: 96, width: 420, height: 300 },
              zIndex: 1,
              minimized: false,
              locked: false,
              title: "Release focus" as never,
            },
          ]),
          recipes: [
            {
              recipeId,
              name: "Release focus",
              primitives: ["checklist"],
              fields: [{ key: "goal", label: "Goal", kind: "text" }],
              provenance: {
                assistantThreadId: "00000000-0000-4000-8000-000000000920" as never,
                providerInstanceId: ASSISTANT_SNAPSHOT.provider!.providerInstanceId,
                modelId: ASSISTANT_SNAPSHOT.provider!.modelId,
                previewId: "00000000-0000-4000-8000-000000000916" as never,
                previewVersion: 1 as AggregateVersion,
                createdAt: "2026-07-29T12:00:00.000Z" as never,
                confirmedAt: "2026-07-29T12:01:00.000Z" as never,
              },
            },
          ],
        }}
      />,
    );

    expect(screen.getByRole("region", { name: "Release focus recipe" })).toHaveTextContent("Ship");
    fireEvent.click(screen.getByRole("button", { name: "Remove Release focus" }));
    expect(onRemoveElement).toHaveBeenCalledWith(elementId);
  });

  it("announces typed reconciliation messages without hiding the exit controls", () => {
    render(
      <ZenSurface
        barCollapsed={false}
        message="Zen changed elsewhere; refreshed the current space."
        onExit={() => undefined}
        onHideBar={() => undefined}
        onRemoveElement={() => undefined}
        onUpdateElement={() => undefined}
        onUpdateViewport={() => undefined}
        onExpandBar={() => undefined}
        space={makeSpace()}
      />,
    );

    expect(screen.getByRole("status")).toHaveTextContent(/changed elsewhere/);
    expect(screen.getByRole("button", { name: "Exit Zen" })).toBeInTheDocument();
  });

  it("offers no pan or zoom, because every window is on the desk", () => {
    const onUpdateViewport = vi.fn();
    const space = makeSpace([
      {
        elementId,
        kind: "notes",
        widgetVersion: 0 as AggregateVersion,
        content: "Wide",
        geometry: { x: 0, y: 0, width: 800, height: 400 },
        zIndex: 1,
        minimized: false,
        locked: false,
        title: "Wide",
      },
    ]);

    render(
      <ZenSurface
        barCollapsed={false}
        onExit={() => undefined}
        onHideBar={() => undefined}
        onUpdateElement={() => undefined}
        onUpdateViewport={onUpdateViewport}
        onExpandBar={() => undefined}
        space={space}
      />,
    );

    // The desk is the window: nothing is off screen to pan to or zoom out for.
    expect(screen.queryByRole("button", { name: "Zoom to Fit" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Zoom in" })).not.toBeInTheDocument();
    expect(onUpdateViewport).not.toHaveBeenCalled();
  });

  it("exits from the background with Escape when no dialog owns focus", () => {
    const onExit = vi.fn();
    render(
      <ZenSurface
        barCollapsed={false}
        onExit={onExit}
        onHideBar={() => undefined}
        onUpdateElement={() => undefined}
        onUpdateViewport={() => undefined}
        onExpandBar={() => undefined}
        space={makeSpace()}
      />,
    );

    const surface = screen.getByRole("region", { name: "Zen workspace" });
    surface.focus();
    fireEvent.keyDown(surface, { key: "Escape" });
    expect(onExit).toHaveBeenCalledOnce();
  });

  it("applies system accessibility fallbacks to Zen presentation", () => {
    const timerId = "00000000-0000-4000-8000-000000000920" as unknown as ZenElementId;

    function createMediaQueryList(query: string, matches: boolean) {
      return {
        matches,
        media: query,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        addListener: vi.fn(),
        removeListener: vi.fn(),
        dispatchEvent: vi.fn(),
      } as unknown as MediaQueryList;
    }

    const matchMedia = vi.fn().mockImplementation((query: string) => {
      switch (query) {
        case "(prefers-reduced-motion: reduce)":
        case "(prefers-reduced-transparency: reduce)":
        case "(prefers-contrast: more)":
          return createMediaQueryList(query, true);
        default:
          return createMediaQueryList(query, false);
      }
    });
    vi.stubGlobal("matchMedia", matchMedia);

    const space = makeSpace([
      {
        elementId,
        kind: "notes",
        widgetVersion: 0 as AggregateVersion,
        content: "Accessible draft",
        geometry: { x: 40, y: 40, width: 320, height: 220 },
        zIndex: 1,
        minimized: false,
        locked: false,
      },
      {
        elementId: timerId,
        kind: "timer",
        durationMs: 60_000,
        remainingMs: 60_000,
        status: "idle",
        startedAt: null,
        deadlineAt: null,
        clockSessionId: null,
        monotonicStartedMs: null,
        geometry: { x: 400, y: 40, width: 320, height: 220 },
        zIndex: 2,
        minimized: false,
        locked: false,
      },
    ]);

    const spaceWithTransparentElements = {
      ...space,
      appearance: {
        ...space.appearance,
        reducedTransparency: false,
        increasedContrast: false,
        reducedMotion: false,
        elementOpacity: 0.2,
      },
    };

    render(
      <ZenSurface
        barCollapsed={false}
        onExit={() => undefined}
        onExpandBar={() => undefined}
        onHideBar={() => undefined}
        onUpdateElement={() => undefined}
        onUpdateViewport={() => undefined}
        space={spaceWithTransparentElements}
      />,
    );

    expect(screen.getByRole("group", { name: "Notes" })).toHaveStyle({ opacity: "1" });
    expect(screen.getByRole("group", { name: "Timer" }).querySelector(".zen-timer")).toHaveClass(
      "zen-timer--reduced-motion",
    );
    expect(matchMedia).toHaveBeenCalledWith("(prefers-reduced-motion: reduce)");
    expect(matchMedia).toHaveBeenCalledWith("(prefers-reduced-transparency: reduce)");
    expect(matchMedia).toHaveBeenCalledWith("(prefers-contrast: more)");
  });
});

describe("ZenSurface live thread cards", () => {
  const sourceContext = (threadId: string, kind: ThreadRoute = "chat") =>
    ({
      hostId: "local-host",
      mode: kind,
      projectId: null,
      threadKind: kind,
      threadId,
    }) as never;

  function threadElement(
    suffix: number,
    kind: ThreadRoute = "chat",
  ): Extract<ZenElementPayload, { readonly kind: "thread" }> {
    return {
      elementId: `00000000-0000-4000-8000-00000000092${suffix}` as ZenElementId,
      kind: "thread",
      sourceContext: sourceContext(`00000000-0000-4000-8000-00000000093${suffix}`, kind),
      geometry: { x: 40, y: 40, width: 360, height: 220 },
      zIndex: suffix,
      minimized: false,
      locked: false,
    };
  }

  function catalogEntry(element: ZenElementPayload) {
    if (element.kind !== "thread") throw new Error("not a thread element");
    return {
      catalogRef: `${element.sourceContext.mode}:${element.sourceContext.threadId}`,
      hostId: "local-host",
      hostLabel: "This Mac",
      mode: element.sourceContext.mode,
      projectId: null,
      projectLabel: "Unfiled",
      threadId: element.sourceContext.threadId,
      title: `Thread ${element.zIndex}`,
      status: "active",
      recentActivityAt: "2026-07-28T12:00:00.000Z",
      providerInstanceId: "00000000-0000-4000-8000-000000000003",
      modelId: "model-local",
      sourceContext: element.sourceContext,
    } as never;
  }

  it("names a card in the interface face and dates it in the head", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-07-28T15:00:00.000Z"));
    try {
      const element = threadElement(1, "code");
      render(
        <ZenSurface
          barCollapsed={false}
          onExit={() => undefined}
          onExpandBar={() => undefined}
          onHideBar={() => undefined}
          onUpdateElement={() => undefined}
          onUpdateViewport={() => undefined}
          renderLiveThread={() => undefined}
          space={makeSpace([element], "wall")}
          threadEntries={[catalogEntry(element)]}
        />,
      );

      // The head carries the card's identity, so it is set in the interface
      // face at the body size rather than the editor face at the metadata
      // size, and it says how long ago the thread last moved.
      const head = screen.getByText("Thread 1", { selector: ".zen-el-title" });
      expect(head).toBeVisible();
      expect(screen.getByText("3h ago", { selector: "time" })).toBeVisible();
    } finally {
      vi.useRealTimers();
    }
  });

  it("dates a card that is not streaming instead of printing its stored timestamp", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-07-29T12:00:00.000Z"));
    try {
      const element = threadElement(1, "code");
      render(
        <ZenSurface
          barCollapsed={false}
          onExit={() => undefined}
          onExpandBar={() => undefined}
          onHideBar={() => undefined}
          onUpdateElement={() => undefined}
          onUpdateViewport={() => undefined}
          renderLiveThread={() => undefined}
          space={makeSpace([element], "wall")}
          threadEntries={[catalogEntry(element)]}
        />,
      );

      expect(screen.getByText(/1d ago/)).toBeVisible();
      expect(screen.queryByText(/2026-07-28T12:00:00\.000Z/)).not.toBeInTheDocument();
      expect(screen.queryByText(/00000000-0000-4000-8000-000000000003/)).not.toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });

  it("keeps a live thread's resize grip above its composer", () => {
    const element = threadElement(1, "code");
    render(
      <ZenSurface
        barCollapsed={false}
        onExit={() => undefined}
        onExpandBar={() => undefined}
        onHideBar={() => undefined}
        onUpdateElement={() => undefined}
        onUpdateViewport={() => undefined}
        renderLiveThread={({ entry }) => ({
          status: "streaming",
          surface: (
            <div className="checkout-workspace__composer" style={{ zIndex: 2 }}>
              {entry.title}
            </div>
          ),
        })}
        space={makeSpace([element])}
        threadEntries={[catalogEntry(element)]}
      />,
    );

    const card = screen.getByRole("group", { name: "Thread 1" });
    expect(resizeHandle(card)).toHaveStyle({ zIndex: "4" });
  });

  describe("where a thread waits for an answer", () => {
    /** How high the request is, the one thing in a card that takes any height here. */
    let takes = 0;
    /** Who hears that a box changed size; jsdom changes none by itself. */
    const told = new Set<() => void>();

    beforeEach(() => {
      takes = 0;
      told.clear();
      vi.stubGlobal(
        "ResizeObserver",
        class {
          readonly #tell: () => void;
          constructor(tell: () => void) {
            this.#tell = tell;
          }
          observe() {
            told.add(this.#tell);
          }
          unobserve() {}
          disconnect() {
            told.delete(this.#tell);
          }
        },
      );
      vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(760);
      // A thread has what its card has under its title bar, and the desk 800.
      vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockImplementation(function (
        this: HTMLElement,
      ) {
        if (!this.classList.contains("zen-thread-element__surface")) return 800;
        const card = this.closest<HTMLElement>(".zen-el");
        return Number.parseFloat(card?.style.height ?? "0") - 42;
      });
      vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockImplementation(function (
        this: HTMLElement,
      ) {
        return this.dataset["shows"]?.split(" ").includes("card") === true ? takes : 0;
      });
    });
    afterEach(() => {
      vi.restoreAllMocks();
    });

    const threads = [1, 2].map((suffix) => ({
      ...threadElement(suffix, "code"),
      geometry: { x: 508 * suffix, y: 72, width: 492, height: 480 },
    }));
    const notes = ["3", "4", "5", "6"].map((suffix, index) => ({
      ...deskNote(suffix, `Note ${suffix}`),
      geometry: { x: 400 * index, y: 568, width: 380, height: 236 },
    }));
    const onOpenThread = vi.fn();
    const desk = (asks: boolean, context?: ReactNode) => (
      <ZenSurface
        barCollapsed={false}
        onExit={() => undefined}
        onExpandBar={() => undefined}
        onHideBar={() => undefined}
        onOpenThread={onOpenThread}
        onUpdateElement={() => undefined}
        onUpdateViewport={() => undefined}
        renderLiveThread={({ entry }) => ({
          status: "streaming",
          surface: (
            <PendingRequests>
              {asks && entry.title === "Thread 1" ? (
                <OctantApprovalCard
                  actions={<AskAnswer tone="proceed">Allow once</AskAnswer>}
                  context={context}
                  label="Permission"
                  summary="Run the migration?"
                />
              ) : null}
            </PendingRequests>
          ),
        })}
        space={makeSpace([...threads, ...notes])}
        threadEntries={threads.map(catalogEntry)}
      />
    );
    const heights = () =>
      ["Thread 1", "Thread 2", "Note 3", "Note 4", "Note 5", "Note 6"].map((name) =>
        Number.parseFloat(screen.getByRole("group", { name }).style.height),
      );
    /** The page is laid out until nothing in it changes size. */
    const settle = async () => {
      for (let pass = 0; pass < 3; pass += 1)
        await act(async () => {
          for (const tell of told) tell();
        });
    };

    it("makes its card high enough to answer in, and keeps it so once it is answered", async () => {
      const { rerender } = render(desk(false));
      expect(heights()).toEqual([284, 284, 154, 154, 154, 154]);
      takes = 290;
      rerender(desk(true));
      await settle();
      // The notes give what they can spare, and all of the request is drawn.
      expect(heights()).toEqual([348, 348, 122, 122, 122, 122]);
      const surface = screen
        .getByRole("group", { name: "Permission" })
        .closest<HTMLElement>(".zen-thread-element__surface");
      expect(surface?.dataset["shows"]).toMatch(/^card/);
      rerender(desk(false));
      await settle();
      expect(heights()).toEqual([348, 348, 122, 122, 122, 122]);
    });

    it("keeps what it was given while another card was dragged, once that is dropped", async () => {
      const { rerender } = render(desk(false));
      const title = screen.getByRole("group", { name: "Note 6" }).querySelector(".zen-el-head");
      if (title === null) throw new Error("The note has no title bar.");
      fireEvent.pointerDown(title, { clientX: 700, clientY: 700 });
      fireEvent.pointerMove(title, { clientX: 690, clientY: 690 });
      takes = 290;
      rerender(desk(true));
      await settle();
      expect(heights().slice(0, 5)).toEqual([348, 348, 122, 122, 122]);
      fireEvent.pointerUp(title, { clientX: 690, clientY: 690 });
      await settle();
      // The card in the person's hand is as high as when they took it.
      expect(heights()).toEqual([348, 348, 122, 122, 122, 154]);
    });

    it("comes to rest where a long command just has no room, and stands as its line", async () => {
      // The command is cut only while it is drawn, and Show all under it takes 24px.
      const folded = "[data-shows~='line']";
      vi.spyOn(HTMLElement.prototype, "scrollHeight", "get").mockImplementation(function (
        this: HTMLElement,
      ) {
        return this.tagName === "CODE" && this.closest(folded) === null ? 900 : 0;
      });
      vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockImplementation(function (
        this: HTMLElement,
      ) {
        if (this.dataset["shows"]?.split(" ").includes("card") !== true) return 0;
        return this.querySelector(".approval-row__well-toggle") === null ? 340 : 364;
      });
      render(desk(true, <AskWell label="The call it asks about" text="bun run migrate" />));
      await settle();
      const rest = heights();
      await settle();
      expect(heights()).toEqual(rest);
      expect(rest).toEqual([284, 284, 154, 154, 154, 154]);
    });

    it("opens that thread from the one line of a request no card can hold", async () => {
      takes = 600;
      render(desk(true));
      await settle();
      expect(heights()).toEqual([284, 284, 154, 154, 154, 154]);
      fireEvent.click(
        screen.getByRole("button", { name: "Permission. Run the migration? Open thread" }),
      );
      expect(onOpenThread).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({
          title: "Thread 1",
          threadId: threads[0]?.sourceContext.threadId,
        }),
      );
    });
  });

  it("streams each card's own thread and holds the rest at the live-card budget", () => {
    const elements = [1, 2, 3, 4].map((suffix) => threadElement(suffix));
    render(
      <ZenSurface
        barCollapsed={false}
        onExit={() => undefined}
        onExpandBar={() => undefined}
        onHideBar={() => undefined}
        onUpdateElement={() => undefined}
        onUpdateViewport={() => undefined}
        renderLiveThread={({ activity, entry }) =>
          activity.activity === "frozen"
            ? { status: "paused", reason: activity.reason }
            : { status: "streaming", surface: <p>{`Live ${entry.title}`}</p> }
        }
        space={makeSpace(elements)}
        threadEntries={elements.map(catalogEntry)}
      />,
    );

    expect(screen.getByText("Live Thread 4")).toBeInTheDocument();
    expect(screen.getByText("Live Thread 3")).toBeInTheDocument();
    expect(screen.getByText("Live Thread 2")).toBeInTheDocument();
    expect(screen.queryByText("Live Thread 1")).not.toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent(/Paused while other cards are streaming/i);
  });

  it("says which folded and paused cards have a thread that waits, and lets a live one say it", () => {
    const elements = [1, 2, 3, 4, 5, 6].map((suffix) => ({
      ...threadElement(suffix),
      minimized: suffix === 2 || suffix === 3,
    }));
    const threadOf = (index: number) => String(elements[index]?.sourceContext.threadId);
    const onOpenThread = vi.fn();
    render(
      <ZenSurface
        barCollapsed={false}
        onExit={() => undefined}
        onExpandBar={() => undefined}
        onHideBar={() => undefined}
        onOpenThread={onOpenThread}
        onUpdateElement={() => undefined}
        onUpdateViewport={() => undefined}
        renderLiveThread={({ activity, entry }) =>
          activity.activity === "frozen"
            ? { status: "paused", reason: activity.reason }
            : { status: "streaming", surface: <p>{`Live ${entry.title}`}</p> }
        }
        space={makeSpace(elements)}
        threadEntries={elements.map(catalogEntry)}
        waitingThreadAsks={
          new Map([
            [threadOf(0), "approval"],
            [threadOf(1), "user-input"],
            [threadOf(3), "approval"],
          ])
        }
      />,
    );
    const head = (name: string) =>
      screen.getByRole("group", { name }).querySelector<HTMLElement>(".zen-el-state");

    // Paused, and folded: the state's word in its own tone, where the model stood.
    expect(head("Thread 1")).toHaveTextContent(/^Needs you\d+\w+ ago$/);
    expect(head("Thread 1")).toHaveAttribute("title", "Needs you: permission");
    expect(head("Thread 2")).toHaveTextContent(/^Needs you\d+\w+ ago$/);
    expect(head("Thread 2")).toHaveAttribute("title", "Needs you: input");
    for (const word of screen.getAllByText("Needs you"))
      expect(word.closest(".state-word")).toHaveAttribute("data-tone", "held");
    expect(screen.getAllByText("Needs you")).toHaveLength(2);
    // Folded with nothing to answer, and live with a request it draws itself.
    expect(head("Thread 3")).toHaveTextContent(/^Model Local/);
    expect(screen.getByText("Live Thread 4")).toBeInTheDocument();
    expect(head("Thread 4")).toHaveTextContent(/^Model Local/);

    fireEvent.click(
      screen.getByRole("button", { name: "This thread is waiting for your answer. Open thread" }),
    );
    expect(onOpenThread).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ threadId: threadOf(0) }),
    );
  });

  it("keeps a card on its metadata reading when the window hosts no live surface for it", () => {
    const element = threadElement(1);
    render(
      <ZenSurface
        barCollapsed={false}
        onExit={() => undefined}
        onExpandBar={() => undefined}
        onHideBar={() => undefined}
        onUpdateElement={() => undefined}
        onUpdateViewport={() => undefined}
        renderLiveThread={() => undefined}
        space={makeSpace([element])}
        threadEntries={[catalogEntry(element)]}
      />,
    );

    expect(screen.getByRole("group", { name: "Thread 1" })).toBeInTheDocument();
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Continue Thread 1/i })).not.toBeInTheDocument();
  });

  it("adds a terminal or browser in a chosen thread without focusing a card first", () => {
    const code = threadElement(1, "code");
    const onAddTerminal = vi.fn();
    const onAddBrowser = vi.fn();
    const onLoadThreads = vi.fn();
    render(
      <ZenSurface
        barCollapsed={false}
        onAddBrowser={onAddBrowser}
        onAddTerminal={onAddTerminal}
        onExit={() => undefined}
        onExpandBar={() => undefined}
        onHideBar={() => undefined}
        onLoadThreads={onLoadThreads}
        onUpdateElement={() => undefined}
        onUpdateViewport={() => undefined}
        space={makeSpace([])}
        threadEntries={[catalogEntry(code)]}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Add" }));
    expect(onLoadThreads).toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Add terminal" }));
    fireEvent.click(
      within(screen.getByRole("group", { name: "Choose where the terminal runs" })).getByRole(
        "button",
        { name: /Thread 1/ },
      ),
    );
    expect(onAddTerminal).toHaveBeenCalledWith(code.sourceContext);

    fireEvent.click(screen.getByRole("button", { name: "Add" }));
    fireEvent.click(screen.getByRole("button", { name: "Add browser" }));
    fireEvent.click(
      within(screen.getByRole("group", { name: "Choose a browser" })).getByRole("button", {
        name: /Thread 1/,
      }),
    );
    expect(onAddBrowser).toHaveBeenCalledWith(code.sourceContext);
  });

  it("offers no terminal in a thread Code says cannot open one, and says why", () => {
    const code = threadElement(1, "code");
    render(
      <ZenSurface
        barCollapsed={false}
        canAddTerminal={() => false}
        onAddTerminal={vi.fn()}
        onExit={() => undefined}
        onExpandBar={() => undefined}
        onHideBar={() => undefined}
        onUpdateElement={() => undefined}
        onUpdateViewport={() => undefined}
        space={makeSpace([])}
        threadEntries={[catalogEntry(code)]}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Add" }));
    fireEvent.click(screen.getByRole("button", { name: "Add terminal" }));
    const group = screen.getByRole("group", { name: "Choose where the terminal runs" });
    expect(within(group).queryByRole("button", { name: /Thread 1/ })).not.toBeInTheDocument();
    expect(within(group).getByRole("status")).toHaveTextContent(/No thread can open a terminal/);
  });

  it("offers the thread whose live composer has focus first", () => {
    const first = threadElement(1, "work");
    const second = threadElement(2, "work");
    const onAddBrowser = vi.fn();
    render(
      <ZenSurface
        barCollapsed={false}
        onAddBrowser={onAddBrowser}
        onExit={() => undefined}
        onExpandBar={() => undefined}
        onHideBar={() => undefined}
        onUpdateElement={() => undefined}
        onUpdateViewport={() => undefined}
        renderLiveThread={({ entry }) => ({
          status: "streaming",
          surface: <input aria-label={`Composer ${entry.title}`} />,
        })}
        space={makeSpace([first, second])}
        threadEntries={[catalogEntry(first), catalogEntry(second)]}
      />,
    );

    fireEvent.focus(screen.getByRole("textbox", { name: "Composer Thread 2" }));
    fireEvent.click(screen.getByRole("button", { name: "Add" }));
    fireEvent.click(screen.getByRole("button", { name: "Add browser" }));
    const choices = within(screen.getByRole("group", { name: "Choose a browser" })).getAllByRole(
      "button",
    );
    // The focused card's thread is offered first.
    expect(choices[0]).toHaveTextContent("Thread 2");
    fireEvent.click(choices[0]!);

    expect(onAddBrowser).toHaveBeenCalledWith(second.sourceContext);
  });

  it("streams the cards of the space in front, and drops them on the way to another", () => {
    const inFront = threadElement(1);
    const elsewhere = threadElement(2);
    const surface = (element: ReturnType<typeof threadElement>) => (
      <ZenSurface
        barCollapsed={false}
        onExit={() => undefined}
        onExpandBar={() => undefined}
        onHideBar={() => undefined}
        onUpdateElement={() => undefined}
        onUpdateViewport={() => undefined}
        renderLiveThread={({ activity, entry }) =>
          activity.activity === "frozen"
            ? { status: "paused", reason: activity.reason }
            : { status: "streaming", surface: <p>{`Live ${entry.title}`}</p> }
        }
        space={{
          ...makeSpace([element]),
          spaceId: `00000000-0000-4000-8000-00000000091${element.zIndex}` as ZenSpaceId,
        }}
        threadEntries={[catalogEntry(inFront), catalogEntry(elsewhere)]}
      />
    );
    const view = render(surface(inFront));

    expect(screen.getByText("Live Thread 1")).toBeInTheDocument();

    // Switching space replaces the surface with the space now in front. A card
    // pinned to the space left behind stops streaming because it is no longer
    // on screen at all, not because anything told it to stop.
    view.rerender(surface(elsewhere));

    expect(screen.queryByText("Live Thread 1")).not.toBeInTheDocument();
    expect(screen.getByText("Live Thread 2")).toBeInTheDocument();
  });

  it("closes Add and Appearance panels when opening Threads or Navigator, and closes Threads when opening Add or Appearance", () => {
    const onOpenThreads = vi.fn();
    const onOpenAssistant = vi.fn();
    const onCloseThreadPicker = vi.fn();
    const { rerender } = render(
      <ZenSurface
        barCollapsed={false}
        onCloseThreadPicker={onCloseThreadPicker}
        onExit={() => undefined}
        onExpandBar={() => undefined}
        onHideBar={() => undefined}
        onOpenAssistant={onOpenAssistant}
        onOpenThreads={onOpenThreads}
        onUpdateElement={() => undefined}
        onUpdateViewport={() => undefined}
        space={makeSpace()}
      />,
    );

    // Add -> Thread closes the Add panel so ZenThreadPicker is never covered behind it.
    fireEvent.click(screen.getByRole("button", { name: "Add" }));
    expect(screen.getByRole("dialog", { name: "Add to this space" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Pin a thread" }));
    expect(onOpenThreads).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("dialog", { name: "Add to this space" })).not.toBeInTheDocument();

    // ZenBar Threads closes an open Appearance panel.
    fireEvent.click(screen.getByRole("button", { name: "Appearance" }));
    expect(screen.getByRole("dialog", { name: "Zen appearance" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Threads" }));
    expect(onOpenThreads).toHaveBeenCalledTimes(2);
    expect(screen.queryByRole("dialog", { name: "Zen appearance" })).not.toBeInTheDocument();

    // ZenBar Navigator closes an open Add panel.
    fireEvent.click(screen.getByRole("button", { name: "Add" }));
    expect(screen.getByRole("dialog", { name: "Add to this space" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Navigator" }));
    expect(onOpenAssistant).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("dialog", { name: "Add to this space" })).not.toBeInTheDocument();

    // Opening Add or Appearance while threadPickerOpen is true closes the thread picker.
    rerender(
      <ZenSurface
        barCollapsed={false}
        onCloseThreadPicker={onCloseThreadPicker}
        onExit={() => undefined}
        onExpandBar={() => undefined}
        onHideBar={() => undefined}
        onOpenAssistant={onOpenAssistant}
        onOpenThreads={onOpenThreads}
        onUpdateElement={() => undefined}
        onUpdateViewport={() => undefined}
        space={makeSpace()}
        threadEntries={[]}
        threadPickerOpen
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Add" }));
    expect(onCloseThreadPicker).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: "Appearance" }));
    expect(onCloseThreadPicker).toHaveBeenCalledTimes(2);
  });

  it("opens every sheet in one place with one way to close it, and closes it from its own key", () => {
    const onCloseAssistant = vi.fn();
    const onCloseThreadPicker = vi.fn();
    const surface = (open: { readonly threads?: true; readonly navigator?: true }) => (
      <ZenSurface
        assistantOpen={open.navigator === true}
        barCollapsed={false}
        onCloseAssistant={onCloseAssistant}
        onCloseThreadPicker={onCloseThreadPicker}
        onExit={() => undefined}
        onExpandBar={() => undefined}
        onHideBar={() => undefined}
        onOpenAssistant={() => undefined}
        onOpenThreads={() => undefined}
        onUpdateElement={() => undefined}
        onUpdateViewport={() => undefined}
        space={makeSpace()}
        threadPickerOpen={open.threads === true}
      />
    );
    const { container, rerender } = render(surface({ threads: true }));
    const place = () => {
      const sheets = [...container.querySelectorAll(".zen-surface__sheet")];
      expect(sheets).toHaveLength(1);
      return within(sheets[0] as HTMLElement);
    };
    const key = (name: string) =>
      within(screen.getByRole("toolbar", { name: "Navigator Bar" })).getByRole("button", { name });

    expect(place().getAllByRole("button", { name: "Close" })).toHaveLength(1);
    fireEvent.click(key("Threads"));
    expect(onCloseThreadPicker).toHaveBeenCalledTimes(1);

    rerender(surface({ navigator: true }));
    expect(place().getAllByRole("button", { name: "Close" })).toHaveLength(1);
    fireEvent.click(key("Navigator"));
    expect(onCloseAssistant).toHaveBeenCalledTimes(1);

    // Add opened over Navigator asks Navigator to close, and is the one sheet.
    fireEvent.click(key("Add"));
    expect(onCloseAssistant).toHaveBeenCalledTimes(2);
    expect(place().getAllByRole("button", { name: "Close" })).toHaveLength(1);
    rerender(surface({}));
    fireEvent.click(key("Add"));
    expect(container.querySelector(".zen-surface__sheet")).toBeNull();
  });

  it("gives project-terminal cards a terminal icon and browser kinds a globe icon instead of falling back to Sparkles", () => {
    const iconSvg = (kind: Parameters<typeof ZenElementIcon>[0]["kind"]) => {
      const { container, unmount } = render(<ZenElementIcon kind={kind} />);
      const svg = container.querySelector("svg")?.innerHTML ?? "";
      unmount();
      return svg;
    };

    const sparkles = iconSvg("recipe");
    const terminal = iconSvg("terminal");
    expect(iconSvg("project-terminal")).toBe(terminal);
    expect(iconSvg("project-terminal")).not.toBe(sparkles);
    expect(iconSvg("browser")).not.toBe(sparkles);
    expect(iconSvg("project-browser")).toBe(iconSvg("browser"));
    expect(iconSvg("browser")).not.toBe(terminal);
  });
});
