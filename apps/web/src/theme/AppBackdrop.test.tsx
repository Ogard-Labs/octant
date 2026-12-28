import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, waitFor } from "@testing-library/react";
import { DEFAULT_THEME_SETTINGS } from "@octant/contracts/theme";
import { AppBackdrop } from "./AppBackdrop";
import { acceptsRipple } from "./appBackdropCharacters";
import { ThemeSettingsProvider } from "./ThemeSettingsProvider";

afterEach(cleanup);

const dials = {
  effect: { kind: "dither", cell: 2, levels: 4 },
  photoOpacity: 0.42,
  scope: "welcome",
  coversSidebar: false,
  backgroundUrl: null,
  backgroundStillUrl: null,
  backgroundLightUrl: null,
  backgroundAnimated: false,
} as const;

describe("AppBackdrop", () => {
  beforeEach(() => {
    // jsdom has no canvas: the photo degrades to its fetch and may not throw.
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("draws nothing when the ground is off", () => {
    const { container } = render(
      <AppBackdrop
        fetcher={vi.fn()}
        placement="welcome"
        resolved={{ ...dials, kind: "none", backgroundId: null }}
      />,
    );
    expect(container.querySelector("[data-octant-app-backdrop]")).toBeNull();
  });

  it("draws the flowing field on its own canvas and asks for no picture", () => {
    const fetcher = vi.fn();
    const { container } = render(
      <AppBackdrop
        fetcher={fetcher}
        placement="welcome"
        resolved={{ ...dials, kind: "flowing", backgroundId: null, backgroundAnimated: true }}
      />,
    );
    const ground = container.querySelector("[data-octant-app-backdrop]");
    expect(ground).toHaveAttribute("data-octant-app-backdrop", "flowing");
    const field = container.querySelector(".app-backdrop__flowing");
    expect(field).not.toBeNull();
    expect(field).toHaveAttribute("data-animated", "true");
    expect(container.querySelector(".app-backdrop__flowing-canvas")).not.toBeNull();
    expect(container.querySelector(".app-backdrop__flowing-fallback")).not.toBeNull();
    expect(container.querySelector(".app-backdrop__photo")).toBeNull();
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("names the pixel ground's scene on the ground, so the page can tell the bold one", () => {
    const drawn = (scene: "ridges" | "burst") =>
      render(
        <AppBackdrop
          fetcher={vi.fn()}
          placement="welcome"
          resolved={{ ...dials, kind: "pixels", backgroundId: null, scene }}
        />,
      ).container.querySelector("[data-octant-app-backdrop]");
    expect(drawn("ridges")).toHaveAttribute("data-scene", "ridges");
    expect(drawn("burst")).toHaveAttribute("data-scene", "burst");
    // A ground with no scene says none.
    const flowing = render(
      <AppBackdrop
        fetcher={vi.fn()}
        placement="welcome"
        resolved={{ ...dials, kind: "flowing", backgroundId: null }}
      />,
    ).container.querySelector("[data-octant-app-backdrop]");
    expect(flowing).not.toHaveAttribute("data-scene");
  });

  it("draws the dithered pixel field on its own canvas and asks for no picture", () => {
    const fetcher = vi.fn();
    const { container } = render(
      <AppBackdrop
        fetcher={fetcher}
        placement="welcome"
        resolved={{ ...dials, kind: "pixels", backgroundId: null, backgroundAnimated: true }}
      />,
    );
    const field = container.querySelector(".app-backdrop__pixels");
    expect(field).not.toBeNull();
    expect(field).toHaveAttribute("data-animated", "true");
    expect(container.querySelector(".app-backdrop__photo")).toBeNull();
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("asks the authenticated fetcher for the photo the ground names", async () => {
    const fetcher = vi.fn(
      async () => new Blob([new Uint8Array([0x89, 0x50])], { type: "image/png" }),
    );
    const { container } = render(
      <AppBackdrop
        fetcher={fetcher}
        placement="welcome"
        resolved={{ ...dials, kind: "photo", backgroundId: "00000000-0000-4000-8000-000000000b01" }}
      />,
    );
    const ground = container.querySelector("[data-octant-app-backdrop]");
    expect(ground).toHaveAttribute("data-octant-app-backdrop", "photo");
    expect(ground).toHaveAttribute("aria-hidden", "true");
    expect(container.querySelector(".app-backdrop__photo")).not.toBeNull();
    await waitFor(() => {
      expect(fetcher).toHaveBeenCalledWith("00000000-0000-4000-8000-000000000b01");
    });
  });

  it("renders a built-in background without asking the photo library", () => {
    const fetcher = vi.fn();
    const { container } = render(
      <AppBackdrop
        fetcher={fetcher}
        placement="shell"
        resolved={{
          ...dials,
          kind: "builtin",
          backgroundId: "perspective-dot-plane-animated",
          backgroundUrl: "zen-backgrounds/perspective-dot-plane-dark.webp",
          backgroundStillUrl: "zen-backgrounds/perspective-dot-plane.jpg",
          backgroundLightUrl: null,
          backgroundAnimated: true,
          // Plain, so the animated preset stays a moving CSS image.
          effect: { kind: "none", cell: 3, levels: 8 },
        }}
      />,
    );
    const ground = container.querySelector("[data-octant-app-backdrop]");
    expect(ground).toHaveAttribute("data-octant-app-backdrop", "builtin");
    const builtin = container.querySelector<HTMLElement>(".app-backdrop__builtin");
    expect(builtin?.style.getPropertyValue("--app-backdrop-image")).toBe(
      `url("${new URL("zen-backgrounds/perspective-dot-plane-dark.webp", document.baseURI).href}")`,
    );
    expect(builtin?.style.getPropertyValue("--app-backdrop-image-light")).toBe("");
    expect(fetcher).not.toHaveBeenCalled();
  });

  it.each([
    [
      "file:///Applications/Octant.app/Contents/Resources/app.asar/apps/web/dist/index.html",
      "file:///Applications/Octant.app/Contents/Resources/app.asar/apps/web/dist/zen-backgrounds/",
    ],
    ["http://localhost:5173/", "http://localhost:5173/zen-backgrounds/"],
    ["https://octant.example/", "https://octant.example/zen-backgrounds/"],
    [
      "https://octant.example/workspace/index.html?client=remote#home",
      "https://octant.example/workspace/zen-backgrounds/",
    ],
  ])("resolves both theme pictures from the document at %s", (baseUri, pictureRoot) => {
    vi.spyOn(document, "baseURI", "get").mockReturnValue(baseUri);
    const { container } = render(
      <AppBackdrop
        fetcher={vi.fn()}
        placement="welcome"
        resolved={{
          ...dials,
          kind: "builtin",
          backgroundId: "soft-glow",
          backgroundUrl: "zen-backgrounds/soft-glow.jpg",
          backgroundStillUrl: "zen-backgrounds/soft-glow.jpg",
          backgroundLightUrl: "zen-backgrounds/soft-glow-light.jpg",
          backgroundAnimated: false,
          effect: { kind: "none", cell: 3, levels: 8 },
        }}
      />,
    );
    const builtin = container.querySelector<HTMLElement>(".app-backdrop__builtin");
    expect(builtin?.style.getPropertyValue("--app-backdrop-image")).toBe(
      `url("${pictureRoot}soft-glow.jpg")`,
    );
    expect(builtin?.style.getPropertyValue("--app-backdrop-image-light")).toBe(
      `url("${pictureRoot}soft-glow-light.jpg")`,
    );
  });

  it("prints a built-in's light picture through its effect in a light window", async () => {
    const fetched = vi.fn(async () => new Response(new Blob([new Uint8Array([1])])));
    vi.stubGlobal("fetch", fetched);
    document.documentElement.dataset.octantThemeMode = "light";
    try {
      render(
        <AppBackdrop
          fetcher={vi.fn()}
          placement="shell"
          resolved={{
            ...dials,
            kind: "builtin",
            backgroundId: "lofoten-night",
            backgroundUrl: "zen-backgrounds/lofoten-night.jpg",
            backgroundStillUrl: "zen-backgrounds/lofoten-night.jpg",
            backgroundLightUrl: "zen-backgrounds/lofoten-night-light.jpg",
            backgroundAnimated: false,
            effect: { kind: "dither", cell: 3, levels: 8 },
          }}
        />,
      );
      await waitFor(() =>
        expect(fetched).toHaveBeenCalledWith("zen-backgrounds/lofoten-night-light.jpg"),
      );
      expect(fetched).toHaveBeenCalledTimes(1);
      delete document.documentElement.dataset.octantThemeMode;
      await waitFor(() =>
        expect(fetched).toHaveBeenCalledWith("zen-backgrounds/lofoten-night.jpg"),
      );
    } finally {
      delete document.documentElement.dataset.octantThemeMode;
      vi.unstubAllGlobals();
    }
  });

  it("prints a built-in through its effect from the still frame, with no pattern over it", async () => {
    const fetched = vi.fn(async () => new Response(new Blob([new Uint8Array([1])])));
    vi.stubGlobal("fetch", fetched);
    try {
      const { container } = render(
        <AppBackdrop
          fetcher={vi.fn()}
          placement="shell"
          resolved={{
            ...dials,
            kind: "builtin",
            backgroundId: "perspective-dot-plane-animated",
            backgroundUrl: "zen-backgrounds/perspective-dot-plane-dark.webp",
            backgroundStillUrl: "zen-backgrounds/perspective-dot-plane.jpg",
            backgroundLightUrl: null,
            backgroundAnimated: true,
            effect: { kind: "pixelate", cell: 6, levels: 8 },
          }}
        />,
      );
      expect(container.querySelector(".app-backdrop__builtin")).toBeNull();
      expect(container.querySelector(".app-backdrop__photo")).toHaveAttribute(
        "data-effect",
        "pixelate",
      );
      expect(container.querySelector(".app-backdrop__pattern")).toBeNull();
      await waitFor(() =>
        expect(fetched).toHaveBeenCalledWith("zen-backgrounds/perspective-dot-plane.jpg"),
      );
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("marks a photo as clean when it has no effect", () => {
    const { container } = render(
      <AppBackdrop
        fetcher={vi.fn(async () => new Blob([new Uint8Array([0x89, 0x50])], { type: "image/png" }))}
        placement="welcome"
        resolved={{
          ...dials,
          kind: "photo",
          backgroundId: "00000000-0000-4000-8000-000000000b01",
          effect: { kind: "none", cell: 2, levels: 4 },
        }}
      />,
    );
    expect(container.querySelector(".app-backdrop__photo")).toHaveAttribute(
      "data-dithered",
      "false",
    );
  });
});

describe("the veil a ground is read under", () => {
  const published = () =>
    document.documentElement.style.getPropertyValue("--octant-ground-veil") || undefined;
  const night = {
    ...dials,
    kind: "builtin",
    backgroundId: "spruce-wall-dusk",
    backgroundUrl: "zen-backgrounds/spruce-wall-dusk.jpg",
    backgroundStillUrl: "zen-backgrounds/spruce-wall-dusk.jpg",
    effect: { kind: "none", cell: 3, levels: 8 },
  } as const;
  const wood = {
    ...night,
    backgroundId: "weathered-ash-planks",
    backgroundUrl: "zen-backgrounds/weathered-ash-planks.jpg",
    backgroundStillUrl: "zen-backgrounds/weathered-ash-planks.jpg",
  } as const;

  beforeEach(() => {
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("is said to the whole window while the ground is behind everything, and is gone with it", () => {
    const show = (resolved: typeof night | typeof wood) => (
      <AppBackdrop fetcher={vi.fn()} placement="shell" resolved={resolved} />
    );
    const { rerender, unmount } = render(show(night));
    const thin = Number.parseInt(published() ?? "", 10);
    rerender(show(wood));
    expect(published()).toBe("82%");
    expect(thin).toBeLessThan(82);
    unmount();
    expect(published()).toBeUndefined();
  });

  it("answers to the theme painted here, through an inner provider that paints none", () => {
    const show = (mode: "light" | "dark") => (
      <ThemeSettingsProvider
        rememberMode={false}
        settings={{ ...DEFAULT_THEME_SETTINGS, mode, reducedTransparency: true }}
      >
        <ThemeSettingsProvider>
          <AppBackdrop fetcher={vi.fn()} placement="shell" resolved={night} />
        </ThemeSettingsProvider>
      </ThemeSettingsProvider>
    );
    const { rerender } = render(show("dark"));
    const underDark = Number.parseInt(published() ?? "", 10);
    // A dusk picture stays close to a dark page and far from a light one.
    rerender(show("light"));
    expect(published()).toBe("82%");
    expect(underDark).toBeLessThan(82);
  });

  it.each(["welcome", "sample", "zen"] as const)(
    "is not said by a ground in a place no page is read over: %s",
    (placement) => {
      render(<AppBackdrop fetcher={vi.fn()} placement={placement} resolved={night} />);
      expect(published()).toBeUndefined();
    },
  );

  it("is not said while the ground is off", () => {
    render(
      <AppBackdrop
        fetcher={vi.fn()}
        placement="shell"
        resolved={{ ...dials, kind: "none", backgroundId: null }}
      />,
    );
    expect(published()).toBeUndefined();
  });
});

describe("which clicks send a ring", () => {
  it("answers a click on a start screen's empty space and ignores one in a thread when limited to start screens", () => {
    document.body.innerHTML =
      '<div class="draft-thread"><p id="start">Greeting</p></div><div class="checkout-workspace"><p id="reply">Reply</p></div>';
    const within = ".draft-thread, .folder-composer-adapter, .checkout-composer-adapter";
    expect(acceptsRipple(document.getElementById("start"), within)).toBe(true);
    expect(acceptsRipple(document.getElementById("reply"), within)).toBe(false);
    expect(acceptsRipple(document.getElementById("reply"), undefined)).toBe(true);
  });

  it("sends no ring for a click on a control or anywhere in the composer's box, on any ground", () => {
    document.body.innerHTML =
      '<div class="draft-thread"><button id="send">Send</button>' +
      '<div class="thread-composer__surface"><div id="padding"></div><textarea id="prompt"></textarea></div>' +
      '<a id="link" href="#x">Open</a><p id="space">Empty</p></div>';
    const within = ".draft-thread";
    for (const id of ["send", "padding", "prompt", "link"]) {
      expect(acceptsRipple(document.getElementById(id), within), id).toBe(false);
      expect(acceptsRipple(document.getElementById(id), undefined), id).toBe(false);
    }
    expect(acceptsRipple(document.getElementById("space"), within)).toBe(true);
  });
});
