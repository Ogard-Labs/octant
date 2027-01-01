import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import {
  decodeAppBackground,
  type AppBackground,
  DEFAULT_APP_BACKGROUND,
  DEFAULT_THEME_SETTINGS,
  decodeThemeSettings,
  type SidebarBackgroundMetadata,
} from "@octant/contracts/theme";
import { ZEN_BUILTIN_BACKGROUNDS } from "@octant/contracts/zen";
import { resolveAppBackground } from "@octant/domain/theme-policy";
import { AppBackgroundSettings, type BackgroundImageLibrary } from "./AppBackgroundSettings";

afterEach(cleanup);

const PHOTO_ID = "00000000-0000-4000-8000-000000000b01";
const UPLOADED_ID = "00000000-0000-4000-8000-000000000b02";
const dials = {
  patternEnabled: DEFAULT_APP_BACKGROUND.patternEnabled,
  patternOpacity: DEFAULT_APP_BACKGROUND.patternOpacity,
  patternSpeed: DEFAULT_APP_BACKGROUND.patternSpeed,
  patternIntensity: DEFAULT_APP_BACKGROUND.patternIntensity,
  photoDithered: DEFAULT_APP_BACKGROUND.photoDithered,
  photoOpacity: DEFAULT_APP_BACKGROUND.photoOpacity,
  scope: DEFAULT_APP_BACKGROUND.scope,
  coversSidebar: DEFAULT_APP_BACKGROUND.coversSidebar,
  effectCell: DEFAULT_APP_BACKGROUND.effectCell,
  effectTones: DEFAULT_APP_BACKGROUND.effectTones,
  ...(DEFAULT_APP_BACKGROUND.scene === undefined ? {} : { scene: DEFAULT_APP_BACKGROUND.scene }),
};
/** What a row keeps of the pixel ground a fresh install opens on, once another takes its place. */
const leftPixels = {
  remembered: {
    pixels: { print: { effectCell: dials.effectCell, effectTones: dials.effectTones } },
  },
};

function photo(id: string, displayName: string): SidebarBackgroundMetadata {
  return {
    id,
    displayName,
    mediaType: "image/png",
    byteLength: 4,
    width: 2,
    height: 2,
    uploadedAt: "2026-09-06T10:00:00.000Z",
  } as SidebarBackgroundMetadata;
}

function library(overrides: Partial<BackgroundImageLibrary> = {}): BackgroundImageLibrary {
  return {
    list: vi.fn(async () => [photo(PHOTO_ID, "harbour.png")]),
    upload: vi.fn(async (file: File) => photo(UPLOADED_ID, file.name)),
    fetch: vi.fn(async () => new Blob([new Uint8Array([0x89, 0x50])], { type: "image/png" })),
    ...overrides,
  };
}

/** A background to choose, as its tile: on the page, or under More backgrounds. */
function tile(name: string): HTMLElement {
  return screen.getByRole("radio", { name, hidden: true });
}

/** Opens one of the section's folds, unless it already stands open. */
async function openFold(
  user: ReturnType<typeof userEvent.setup>,
  title: "More backgrounds" | "Effect",
) {
  const heading = screen.getByText(title, { selector: ".setfold__title" });
  if (heading.closest("details")?.open !== true) await user.click(heading);
}

/** Chooses a background as a person does, opening More backgrounds when it is there. */
async function choose(user: ReturnType<typeof userEvent.setup>, name: string) {
  if (tile(name).closest("details") !== null) await openFold(user, "More backgrounds");
  await user.click(tile(name));
}

/** The rows that draw the background in use, by the end of their setting's name. */
function rows(): ReadonlyArray<string> {
  return [...document.querySelectorAll<HTMLElement>(".setrow[data-setting-id]")]
    .map((row) => row.dataset["settingId"] ?? "")
    .filter((id) => id.startsWith("app-background-"))
    .map((id) => id.slice("app-background-".length));
}

describe("AppBackgroundSettings", () => {
  it("offers each landscape as a tile the renderer draws, a photo, and None as the plain page", () => {
    render(
      <AppBackgroundSettings
        background={DEFAULT_APP_BACKGROUND}
        library={library()}
        onChange={vi.fn()}
      />,
    );
    // Signal is a picture under More backgrounds too, so these are asked for here.
    const scenery = within(screen.getByRole("radiogroup", { name: "Scenery" }));
    const names = scenery
      .getAllByRole("radio")
      .map((radio) => radio.getAttribute("aria-label") ?? "");
    expect(names).toEqual([
      "Ridges",
      "Dunes",
      "Aurora",
      "Fjord",
      "Lighthouse",
      "Undersea",
      "Signal",
      "Your photo",
      "None",
    ]);
    const drawn = names.map(
      (name) =>
        scenery.getByRole("radio", { name }).querySelector<HTMLElement>(".app-backdrop")?.dataset[
          "scene"
        ],
    );
    // Your photo has none to draw until one is chosen.
    expect(drawn).toEqual([
      "ridges",
      "dunes",
      "aurora",
      "fjord",
      "lighthouse",
      "undersea",
      "signal",
      undefined,
      undefined,
    ]);
    expect(tile("Ridges")).toBeChecked();
  });

  it("keeps the other backgrounds in one closed fold that names the one in use", async () => {
    const user = userEvent.setup();
    const drawnAs = (background: AppBackground) => (
      <AppBackgroundSettings background={background} library={library()} onChange={vi.fn()} />
    );
    const { rerender } = render(drawnAs(DEFAULT_APP_BACKGROUND));
    const fold = screen.getByText("More backgrounds").closest("details");
    const summary = fold?.querySelector("summary");
    expect(fold).not.toHaveAttribute("open");
    expect(summary).toHaveTextContent("Rays, streaks, flowing color and pictures");

    await openFold(user, "More backgrounds");
    const drawn = within(screen.getByRole("radiogroup", { name: "Drawn backgrounds" }));
    expect(drawn.getAllByRole("radio").map((radio) => radio.getAttribute("aria-label"))).toEqual([
      "Burst",
      "Drift",
      "Flowing",
      "Two-tone photo",
    ]);
    // A tile holds one frame of a background that moves.
    for (const name of ["Burst", "Drift", "Flowing"]) {
      const layers = tile(name).querySelectorAll(".app-backdrop > *");
      expect(layers.length).toBeGreaterThan(0);
      for (const layer of layers) expect(layer).toHaveAttribute("data-animated", "false");
    }

    rerender(drawnAs({ ...DEFAULT_APP_BACKGROUND, scene: "burst" }));
    expect(summary).toHaveTextContent("Burst");
    expect(tile("Burst")).toBeChecked();
    rerender(
      drawnAs({ ...DEFAULT_APP_BACKGROUND, kind: "builtin", presetId: "warm-walnut-planks" }),
    );
    expect(summary).toHaveTextContent("Warm walnut");
    expect(tile("Warm walnut")).toBeChecked();
  });

  it.each([
    ["a landscape", { kind: "pixels", scene: "fjord" }, ["dots", "strength", "motion", "scope"]],
    [
      "a landscape behind everything",
      { kind: "pixels", scene: "fjord", scope: "everywhere" },
      ["dots", "strength", "motion", "scope"],
    ],
    [
      "a photo",
      { kind: "photo", backgroundId: PHOTO_ID, effect: "none" },
      ["photo", "strength", "scope", "effect"],
    ],
    [
      "a scene in the theme's ink",
      { kind: "pixels", scene: "burst" },
      ["motion", "scope", "effect", "effect-cell", "effect-tones"],
    ],
    [
      "a photo in two tones",
      { kind: "pixels", scene: "picture", backgroundId: PHOTO_ID },
      ["photo", "scope", "effect", "effect-cell", "effect-tones"],
    ],
    ["flowing color", { kind: "flowing" }, ["motion", "scope"]],
    ["a picture", { kind: "builtin", presetId: "soft-glow" }, ["scope", "effect"]],
    ["none", { kind: "none" }, []],
  ])("offers %s only the rows that change how it is drawn", (_, background, offered) => {
    render(
      <AppBackgroundSettings
        background={decodeAppBackground(background)}
        library={library()}
        onChange={vi.fn()}
      />,
    );
    expect(rows()).toEqual(offered);
  });

  it("draws a landscape in fine, medium or coarse dots, as strongly as a person likes", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(
      <AppBackgroundSettings
        background={{ ...DEFAULT_APP_BACKGROUND, scene: "aurora" }}
        library={library()}
        onChange={onChange}
      />,
    );
    const dots = within(screen.getByRole("group", { name: "Dots" }));
    expect(dots.getByRole("button", { name: "Medium" })).toHaveAttribute("aria-pressed", "true");
    await user.click(dots.getByRole("button", { name: "Coarse" }));
    expect(onChange).toHaveBeenLastCalledWith(
      expect.objectContaining({ scene: "aurora", effectCell: 5 }),
    );

    const strength = screen.getByRole("slider", { name: "Strength" });
    expect(strength).toHaveValue("100");
    // None is the way to have nothing, so the slider ends before a smudge.
    expect(strength).toHaveAttribute("min", "30");
    fireEvent.change(strength, { target: { value: "40" } });
    expect(onChange).toHaveBeenLastCalledWith(
      expect.objectContaining({ scene: "aurora", strength: 40, photoOpacity: dials.photoOpacity }),
    );
  });

  it("keeps the place of a strength saved fainter than the slider goes now", () => {
    render(
      <AppBackgroundSettings
        background={{ ...DEFAULT_APP_BACKGROUND, strength: 15 as never }}
        library={library()}
        onChange={vi.fn()}
      />,
    );
    expect(screen.getByRole("slider", { name: "Strength" })).toHaveValue("15");
  });

  it.each([
    [
      { scene: "ridges", scope: "welcome" },
      /behind the message box and your start screens\. Its light comes on/,
      "Message box",
    ],
    [
      { scene: "ridges", scope: "everywhere" },
      /behind the whole window\. Its light comes on/,
      "Everything",
    ],
    [{ scene: "signal", scope: "everywhere" }, /behind the whole window\.$/, "Everything"],
    [{ scene: "burst", scope: "everywhere" }, /behind everything in the window/, "Everything"],
    [{ scene: "burst", scope: "welcome" }, /behind your start screens/, "Start screens"],
  ] as const)("says where the background stands: %o", (background, sentence, pressed) => {
    render(
      <AppBackgroundSettings
        background={{ ...DEFAULT_APP_BACKGROUND, ...background }}
        library={library()}
        onChange={vi.fn()}
      />,
    );
    expect(screen.getByText(sentence)).toBeVisible();
    const where = within(screen.getByRole("radiogroup", { name: "Where the background shows" }));
    expect(where.getByRole("radio", { name: pressed })).toBeChecked();
    // The whole window stands first.
    expect(where.getAllByRole("radio")[0]).toHaveAccessibleName("Everything");
  });

  it("saves the plain page as soon as it is chosen, keeping the dials", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(
      <AppBackgroundSettings
        background={{ ...DEFAULT_APP_BACKGROUND, patternSpeed: 80 }}
        library={library()}
        onChange={onChange}
      />,
    );

    await user.click(tile("None"));

    // It says which ground it replaced, so choosing that source brings it back.
    expect(onChange).toHaveBeenLastCalledWith({
      ...dials,
      kind: "none",
      previous: { kind: "pixels" },
      patternSpeed: 80,
    });
    expect(screen.queryByRole("button", { name: "Upload photo" })).not.toBeInTheDocument();
  });

  it("only saves a photo once one is picked from the host's library", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    const photos = library();
    render(
      <AppBackgroundSettings
        background={DEFAULT_APP_BACKGROUND}
        library={photos}
        onChange={onChange}
      />,
    );

    await user.click(tile("Your photo"));

    expect(onChange).not.toHaveBeenCalled();
    expect(screen.getByRole("img", { name: "No photo chosen" })).toBeInTheDocument();
    expect(photos.list).toHaveBeenCalled();
    await user.click(await screen.findByRole("radio", { name: "harbour.png" }));

    // A first photo starts as a picture of ours does: whole, with no print over it.
    expect(onChange).toHaveBeenLastCalledWith({
      ...dials,
      ...leftPixels,
      kind: "photo",
      backgroundId: PHOTO_ID,
      effect: "none",
      photoOpacity: 100,
    });
  });

  it("saves a picture as soon as it is chosen, and shows the one in use as chosen", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    const preset = ZEN_BUILTIN_BACKGROUNDS[0];
    const other = ZEN_BUILTIN_BACKGROUNDS[5];
    const { rerender } = render(
      <AppBackgroundSettings
        background={DEFAULT_APP_BACKGROUND}
        library={library()}
        onChange={onChange}
      />,
    );

    await choose(user, preset.title);
    expect(onChange).toHaveBeenLastCalledWith({
      ...dials,
      ...leftPixels,
      kind: "builtin",
      presetId: preset.id,
    });

    rerender(
      <AppBackgroundSettings
        background={{ ...DEFAULT_APP_BACKGROUND, kind: "builtin", presetId: preset.id }}
        library={library()}
        onChange={onChange}
      />,
    );
    expect(tile(preset.title)).toBeChecked();
    expect(screen.getByRole("img", { name: `${preset.title} preview` })).toHaveAttribute(
      "src",
      preset.src,
    );
    await user.click(screen.getByRole("radio", { name: other.title }));
    expect(onChange).toHaveBeenLastCalledWith({
      ...dials,
      kind: "builtin",
      presetId: other.id,
    });
  });

  it("saves a scene in the theme's ink at the shades it is drawn for, then its print and motion", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    const { rerender } = render(
      <AppBackgroundSettings
        background={DEFAULT_APP_BACKGROUND}
        library={library()}
        onChange={onChange}
      />,
    );

    await choose(user, "Burst");
    // The eight a landscape was saved with were never a choice.
    expect(onChange).toHaveBeenLastCalledWith({
      ...dials,
      kind: "pixels",
      scene: "burst",
      effectTones: 4,
    });

    const { scene: _scene, ...withoutScene } = DEFAULT_APP_BACKGROUND;
    const field = { ...withoutScene, kind: "pixels" as const };
    rerender(<AppBackgroundSettings background={field} library={library()} onChange={onChange} />);
    // A row saved before scenes existed shows Drift.
    expect(tile("Drift")).toBeChecked();
    await openFold(user, "Effect");
    // The field is always printed: no "Off", and it dithers until told otherwise.
    const effect = screen.getByRole("group", { name: "Background effect" });
    expect(within(effect).queryByRole("button", { name: "Off" })).toBeNull();
    expect(within(effect).getByRole("button", { name: "Dither" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(screen.getByRole("slider", { name: "Pixel size" })).toBeInTheDocument();
    expect(screen.getByRole("slider", { name: "Colors" })).toBeInTheDocument();
    const motion = screen.getByRole("group", { name: "Background motion" });
    expect(within(motion).getByRole("button", { name: "Wave" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await user.click(within(motion).getByRole("button", { name: "Still" }));
    expect(onChange).toHaveBeenLastCalledWith(expect.objectContaining({ motion: "still" }));
  });

  it("saves a photo under Two-tone photo as part of the pixel ground, not as a photo ground", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(
      <AppBackgroundSettings
        background={{ ...DEFAULT_APP_BACKGROUND, kind: "pixels", scene: "picture" }}
        library={library()}
        onChange={onChange}
      />,
    );

    await user.click(await screen.findByRole("radio", { name: "harbour.png" }));

    expect(onChange).toHaveBeenLastCalledWith(
      expect.objectContaining({ kind: "pixels", scene: "picture", backgroundId: PHOTO_ID }),
    );
  });

  it("saves flowing color as the ground in one choice, then stills the field", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    const { rerender } = render(
      <AppBackgroundSettings
        background={DEFAULT_APP_BACKGROUND}
        library={library()}
        onChange={onChange}
      />,
    );

    await choose(user, "Flowing");
    expect(onChange).toHaveBeenLastCalledWith({ ...dials, ...leftPixels, kind: "flowing" });

    const field = { ...DEFAULT_APP_BACKGROUND, kind: "flowing" as const };
    rerender(<AppBackgroundSettings background={field} library={library()} onChange={onChange} />);
    expect(screen.queryByRole("group", { name: "Background effect" })).toBeNull();
    const motion = screen.getByRole("group", { name: "Background motion" });
    expect(within(motion).getByRole("button", { name: "Wave" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await user.click(within(motion).getByRole("button", { name: "Still" }));
    expect(onChange).toHaveBeenLastCalledWith(expect.objectContaining({ motion: "still" }));
  });

  it("uploads a photo through the host and makes it the ground", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    const photos = library();
    render(
      <AppBackgroundSettings
        background={{ ...DEFAULT_APP_BACKGROUND, kind: "photo", backgroundId: PHOTO_ID as never }}
        library={photos}
        onChange={onChange}
      />,
    );

    expect(await screen.findByRole("img", { name: "harbour.png" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Replace photo" })).toBeInTheDocument();
    const file = new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], "sunrise.png", {
      type: "image/png",
    });
    await user.upload(screen.getByLabelText("Choose a photo to upload"), file);

    await waitFor(() => {
      expect(onChange).toHaveBeenLastCalledWith({
        ...dials,
        kind: "photo",
        backgroundId: UPLOADED_ID,
      });
    });
    expect(photos.upload).toHaveBeenCalledWith(file);
  });

  it("keeps a photo uploaded while the library list was still in flight", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    let settleList: (photos: ReadonlyArray<SidebarBackgroundMetadata>) => void = () => undefined;
    const photos = library({
      list: vi.fn(
        () =>
          new Promise<ReadonlyArray<SidebarBackgroundMetadata>>((resolve) => {
            settleList = resolve;
          }),
      ),
    });
    render(
      <AppBackgroundSettings
        background={{ ...DEFAULT_APP_BACKGROUND, kind: "photo", backgroundId: PHOTO_ID as never }}
        library={photos}
        onChange={onChange}
      />,
    );

    await user.upload(
      screen.getByLabelText("Choose a photo to upload"),
      new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], "sunrise.png", { type: "image/png" }),
    );
    await waitFor(() => expect(onChange).toHaveBeenCalled());
    // The list answers late and knows nothing of the upload.
    settleList([photo(PHOTO_ID, "harbour.png")]);

    expect(await screen.findByRole("radio", { name: "sunrise.png" })).toBeInTheDocument();
    expect(screen.getByRole("radio", { name: "harbour.png" })).toBeInTheDocument();
  });

  it("reports a refused upload in the row instead of pretending it worked", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(
      <AppBackgroundSettings
        background={{ ...DEFAULT_APP_BACKGROUND, kind: "photo", backgroundId: PHOTO_ID as never }}
        library={library({
          upload: vi.fn(async () => {
            throw new Error("Sidebar background is too large.");
          }),
        })}
        onChange={onChange}
      />,
    );

    await user.upload(
      screen.getByLabelText("Choose a photo to upload"),
      new File([new Uint8Array(8)], "huge.png", { type: "image/png" }),
    );

    expect(await screen.findByRole("status")).toHaveTextContent("too large");
    expect(onChange).not.toHaveBeenCalled();
  });

  it("shows each built-in as a still preview with one visible name and its motion beside it", async () => {
    const user = userEvent.setup();
    const selected = ZEN_BUILTIN_BACKGROUNDS[0]!;
    const animated = ZEN_BUILTIN_BACKGROUNDS.find(
      (preset) => preset.id === "waving-dot-field-animated",
    );
    if (animated === undefined)
      throw new Error("Expected the Waving dots animated built-in preset");
    const onChange = vi.fn();
    render(
      <AppBackgroundSettings
        background={{ ...DEFAULT_APP_BACKGROUND, kind: "builtin", presetId: selected.id }}
        library={library()}
        onChange={onChange}
      />,
    );

    await openFold(user, "More backgrounds");
    const chosen = tile(selected.title);
    expect(chosen).toHaveAttribute("aria-checked", "true");
    expect(
      within(chosen).getByRole("img", { name: `${selected.title} preview` }),
    ).toBeInTheDocument();
    expect(document.querySelectorAll(".settings-ground-tile__picture")).toHaveLength(
      ZEN_BUILTIN_BACKGROUNDS.length,
    );

    // The caption carries the motion, so the visible name drops the "animated"
    // the title ends with; the literal keeps this able to fail if it does not.
    const animatedTile = screen.getByRole("radio", { name: "Waving dots animated" });
    expect(within(animatedTile).getByText("Waving dots")).toBeInTheDocument();
    expect(within(animatedTile).getByText("Animated")).toBeInTheDocument();

    await user.click(animatedTile);
    expect(onChange).toHaveBeenLastCalledWith({
      ...dials,
      kind: "builtin",
      presetId: animated.id,
    });
  });

  it("dials a photo's strength", () => {
    const onChange = vi.fn();
    render(
      <AppBackgroundSettings
        background={{ ...DEFAULT_APP_BACKGROUND, kind: "photo", backgroundId: PHOTO_ID as never }}
        library={library()}
        onChange={onChange}
      />,
    );

    fireEvent.change(screen.getByRole("slider", { name: "Strength" }), {
      target: { value: "75" },
    });
    expect(onChange).toHaveBeenLastCalledWith(expect.objectContaining({ photoOpacity: 75 }));
    expect(onChange.mock.lastCall?.[0]).not.toHaveProperty("strength");
  });

  it("prints a picture as it is, pixelated, or dithered, and offers a still picture no motion", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    const walnut = {
      ...DEFAULT_APP_BACKGROUND,
      kind: "builtin" as const,
      presetId: "warm-walnut-planks" as never,
      scope: "welcome" as const,
    };
    const { rerender } = render(
      <AppBackgroundSettings background={walnut} library={library()} onChange={onChange} />,
    );
    expect(screen.queryByRole("group", { name: "Background motion" })).toBeNull();
    expect(screen.queryByRole("slider", { name: "Dot strength" })).toBeNull();

    await user.click(screen.getByRole("button", { name: "Pixelate" }));
    expect(onChange).toHaveBeenLastCalledWith(expect.objectContaining({ effect: "pixelate" }));

    rerender(
      <AppBackgroundSettings
        background={{ ...walnut, effect: "pixelate" }}
        library={library()}
        onChange={onChange}
      />,
    );
    expect(screen.getByRole("slider", { name: "Pixel size" })).toBeInTheDocument();
    expect(screen.queryByRole("slider", { name: "Colors" })).toBeNull();
    expect(screen.queryByRole("group", { name: "Background motion" })).toBeNull();

    rerender(
      <AppBackgroundSettings
        background={{ ...walnut, effect: "dither" }}
        library={library()}
        onChange={onChange}
      />,
    );
    fireEvent.change(screen.getByRole("slider", { name: "Colors" }), {
      target: { value: "5" },
    });
    expect(onChange).toHaveBeenLastCalledWith(
      expect.objectContaining({ effect: "dither", effectTones: 5 }),
    );
  });

  it("reads a photo saved before the effect choice as dithered", () => {
    const saved = {
      ...DEFAULT_APP_BACKGROUND,
      kind: "photo" as const,
      backgroundId: PHOTO_ID as never,
    };
    render(<AppBackgroundSettings background={saved} library={library()} onChange={vi.fn()} />);

    expect(screen.getByRole("button", { name: "Dither" })).toHaveAttribute("aria-pressed", "true");
  });

  it("keeps an older dithered photo's other print value when one slider moves", () => {
    const onChange = vi.fn();
    const saved = {
      ...DEFAULT_APP_BACKGROUND,
      kind: "photo" as const,
      backgroundId: PHOTO_ID as never,
      photoDithered: true,
    };
    render(<AppBackgroundSettings background={saved} library={library()} onChange={onChange} />);

    fireEvent.change(screen.getByRole("slider", { name: "Pixel size" }), {
      target: { value: "5" },
    });
    expect(onChange).toHaveBeenLastCalledWith(
      expect.objectContaining({ effect: "dither", effectCell: 5, effectTones: 4 }),
    );
    fireEvent.change(screen.getByRole("slider", { name: "Colors" }), {
      target: { value: "6" },
    });
    expect(onChange).toHaveBeenLastCalledWith(
      expect.objectContaining({ effect: "dither", effectCell: 2, effectTones: 6 }),
    );
  });

  it("gives a still picture's tile no caption line, and a moving one the word Animated", () => {
    render(
      <AppBackgroundSettings
        background={{
          ...DEFAULT_APP_BACKGROUND,
          kind: "builtin",
          presetId: "warm-walnut-planks" as never,
        }}
        library={library()}
        onChange={vi.fn()}
      />,
    );
    // An empty caption under every still tile made the tile taller than what
    // it holds, and the chosen tile's ground ran far below its name.
    expect(tile("Warm walnut").querySelector(".settings-ground-tile__motion")).toBeNull();
    expect(
      tile("Waving dots animated").querySelector(".settings-ground-tile__motion"),
    ).toHaveTextContent("Animated");
  });

  it("starts a fresh install on Ridges, whole and behind everything", () => {
    const onChange = vi.fn();
    render(
      <AppBackgroundSettings
        background={DEFAULT_APP_BACKGROUND}
        library={library()}
        onChange={onChange}
      />,
    );

    expect(tile("Ridges")).toBeChecked();
    const dots = within(screen.getByRole("group", { name: "Dots" }));
    expect(dots.getByRole("button", { name: "Medium" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("radio", { name: "Everything" })).toBeChecked();
    expect(screen.getByRole("slider", { name: "Strength" })).toHaveValue("100");
    expect(onChange).not.toHaveBeenCalled();
  });

  it("shows a ground saved as the retired dot pattern as None, with nothing to tune", () => {
    render(
      <AppBackgroundSettings
        background={decodeAppBackground({ kind: "theme" })}
        library={library()}
        onChange={vi.fn()}
      />,
    );

    expect(tile("None")).toBeChecked();
    expect(rows()).toEqual([]);
  });

  it("has no separate sidebar switch when the ground is behind everything", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    const walnut = {
      ...DEFAULT_APP_BACKGROUND,
      kind: "builtin" as const,
      presetId: "warm-walnut-planks" as never,
      scope: "welcome" as const,
    };
    const { rerender } = render(
      <AppBackgroundSettings background={walnut} library={library()} onChange={onChange} />,
    );
    expect(screen.queryByRole("switch", { name: "Cover the sidebar" })).not.toBeInTheDocument();
    expect(screen.queryByRole("slider", { name: "Strength" })).not.toBeInTheDocument();

    await user.click(screen.getByRole("radio", { name: "Everything" }));
    expect(onChange).toHaveBeenLastCalledWith({ ...walnut, scope: "everywhere" });

    rerender(
      <AppBackgroundSettings
        background={{ ...walnut, scope: "everywhere" }}
        library={library()}
        onChange={onChange}
      />,
    );
    expect(screen.queryByRole("switch", { name: "Cover the sidebar" })).not.toBeInTheDocument();
  });

  it("says the photo was added and shows it in the gallery, marked as the one in use", async () => {
    const user = userEvent.setup();
    render(
      <AppBackgroundSettings
        background={{ ...DEFAULT_APP_BACKGROUND, kind: "photo", backgroundId: PHOTO_ID as never }}
        library={library()}
        onChange={vi.fn()}
      />,
    );

    await user.upload(
      screen.getByLabelText("Choose a photo to upload"),
      new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], "sunrise.png", { type: "image/png" }),
    );

    expect(await screen.findByText("Photo added.")).toBeInTheDocument();
    expect(screen.getByRole("radio", { name: "sunrise.png" })).toBeInTheDocument();
    expect(screen.getByRole("radio", { name: "harbour.png" })).toHaveAttribute(
      "aria-checked",
      "true",
    );
  });

  it("marks the photo in use in the gallery and uses another one when it is clicked", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(
      <AppBackgroundSettings
        background={{ ...DEFAULT_APP_BACKGROUND, kind: "photo", backgroundId: PHOTO_ID as never }}
        library={library({
          list: vi.fn(async () => [
            photo(PHOTO_ID, "harbour.png"),
            photo(UPLOADED_ID, "sunrise.png"),
          ]),
        })}
        onChange={onChange}
      />,
    );

    const current = await screen.findByRole("radio", { name: "harbour.png" });
    expect(current).toHaveAttribute("aria-checked", "true");
    await user.click(await screen.findByRole("radio", { name: "sunrise.png" }));

    expect(onChange).toHaveBeenLastCalledWith({
      ...dials,
      kind: "photo",
      backgroundId: UPLOADED_ID,
    });
  });

  it("removes a photo only after the person confirms, and never offers it for the photo in use", async () => {
    const user = userEvent.setup();
    const remove = vi.fn(async () => undefined);
    render(
      <AppBackgroundSettings
        background={{ ...DEFAULT_APP_BACKGROUND, kind: "photo", backgroundId: PHOTO_ID as never }}
        library={library({
          list: vi.fn(async () => [
            photo(PHOTO_ID, "harbour.png"),
            photo(UPLOADED_ID, "sunrise.png"),
          ]),
          remove,
        })}
        onChange={vi.fn()}
      />,
    );

    await screen.findByRole("radio", { name: "sunrise.png" });
    expect(screen.queryByRole("button", { name: "Remove harbour.png" })).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Remove sunrise.png" }));
    expect(remove).not.toHaveBeenCalled();
    await user.click(
      within(screen.getByRole("group", { name: "Remove sunrise.png?" })).getByRole("button", {
        name: "Keep",
      }),
    );
    expect(screen.getByRole("radio", { name: "sunrise.png" })).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Remove sunrise.png" }));
    await user.click(
      within(screen.getByRole("group", { name: "Remove sunrise.png?" })).getByRole("button", {
        name: "Remove",
      }),
    );

    expect(remove).toHaveBeenCalledExactlyOnceWith(UPLOADED_ID);
    await waitFor(() =>
      expect(screen.queryByRole("radio", { name: "sunrise.png" })).not.toBeInTheDocument(),
    );
    expect(screen.getByText("Photo removed.")).toBeInTheDocument();
  });

  it("keeps the remaining selected photo tabbable after deleting an earlier photo", async () => {
    const user = userEvent.setup();
    const remove = vi.fn(async () => undefined);
    render(
      <AppBackgroundSettings
        background={{
          ...DEFAULT_APP_BACKGROUND,
          kind: "photo",
          backgroundId: UPLOADED_ID as never,
        }}
        library={library({
          list: vi.fn(async () => [
            photo(PHOTO_ID, "harbour.png"),
            photo(UPLOADED_ID, "sunrise.png"),
          ]),
          remove,
        })}
        onChange={vi.fn()}
      />,
    );

    const sunriseBefore = await screen.findByRole("radio", { name: "sunrise.png" });
    expect(sunriseBefore).toHaveAttribute("aria-checked", "true");
    expect(sunriseBefore).toHaveAttribute("tabindex", "0");

    await user.click(screen.getByRole("button", { name: "Remove harbour.png" }));
    await user.click(
      within(screen.getByRole("group", { name: "Remove harbour.png?" })).getByRole("button", {
        name: "Remove",
      }),
    );

    await waitFor(() =>
      expect(screen.queryByRole("radio", { name: "harbour.png" })).not.toBeInTheDocument(),
    );
    const sunriseAfter = screen.getByRole("radio", { name: "sunrise.png" });
    expect(sunriseAfter).toHaveAttribute("tabindex", "0");

    const uploadButton = screen.getByRole("button", { name: "Replace photo" });
    uploadButton.focus();
    await user.tab();
    expect(sunriseAfter).toHaveFocus();
  });

  it("keeps a photo the host refuses to remove and says why", async () => {
    const user = userEvent.setup();
    render(
      <AppBackgroundSettings
        background={{ ...DEFAULT_APP_BACKGROUND, kind: "photo", backgroundId: PHOTO_ID as never }}
        library={library({
          list: vi.fn(async () => [
            photo(PHOTO_ID, "harbour.png"),
            photo(UPLOADED_ID, "sunrise.png"),
          ]),
          remove: vi.fn(async () => {
            throw new Error("The sidebar is showing this photo, so it cannot be deleted.");
          }),
        })}
        onChange={vi.fn()}
      />,
    );

    await screen.findByRole("radio", { name: "sunrise.png" });
    await user.click(screen.getByRole("button", { name: "Remove sunrise.png" }));
    await user.click(
      within(screen.getByRole("group", { name: "Remove sunrise.png?" })).getByRole("button", {
        name: "Remove",
      }),
    );

    expect(await screen.findByText(/cannot be deleted/)).toBeInTheDocument();
    expect(screen.getByRole("radio", { name: "sunrise.png" })).toBeInTheDocument();
  });

  it("shows a ground saved as the field of characters as the landscape it is drawn as, and saves that", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(
      <AppBackgroundSettings
        background={decodeAppBackground({ kind: "characters", scope: "everywhere" })}
        library={library()}
        onChange={onChange}
      />,
    );
    expect(tile("Ridges")).toBeChecked();
    expect(screen.queryByRole("textbox", { name: "Characters" })).toBeNull();

    await user.click(screen.getByRole("button", { name: "Fine" }));
    expect(onChange).toHaveBeenLastCalledWith(
      expect.objectContaining({
        kind: "pixels",
        scene: "ridges",
        scope: "everywhere",
        effectCell: 2,
      }),
    );
  });

  describe("bringing back the ground a person left", () => {
    /** The rows over a background they can really change, as the window holds it. */
    function openBackground(
      background: Parameters<typeof decodeAppBackground>[0],
      overrides: Partial<BackgroundImageLibrary> = {},
    ) {
      const saved: Array<AppBackground> = [];
      const photos = library(overrides);
      function Rows() {
        const [current, setCurrent] = useState(decodeAppBackground(background));
        return (
          <AppBackgroundSettings
            background={current}
            library={photos}
            onChange={(next) => {
              // The host and its journal hand back what the contract reads, so a
              // choice the contract would drop is lost here as after a restart.
              const stored = decodeThemeSettings(
                JSON.parse(JSON.stringify({ ...DEFAULT_THEME_SETTINGS, appBackground: next })),
              ).appBackground;
              saved.push(stored);
              setCurrent(stored);
            }}
          />
        );
      }
      const user = userEvent.setup();
      const { unmount } = render(<Rows />);
      return {
        leave: unmount,
        saved,
        user,
        choose: (name: string) => choose(user, name),
        /** Chooses a background and waits until it is in use. */
        bring: async (name: string) => {
          const before = saved.length;
          await choose(user, name);
          await waitFor(() => expect(saved.length).toBeGreaterThan(before));
        },
        /** Changes how the ground in use is drawn, as a person does to try it. */
        tune: async (group: string, choice: string) => {
          if (group === "Background effect") await openFold(user, "Effect");
          const options = within(screen.getByRole("group", { name: group }));
          await user.click(options.getByRole("button", { name: choice }));
        },
      };
    }

    /** What a row draws. Only a photo is drawn at the photo's strength. */
    function drawn(background: unknown) {
      const { photoOpacity, ...ground } = resolveAppBackground({
        ...DEFAULT_THEME_SETTINGS,
        appBackground: decodeAppBackground(background),
      });
      return ground.kind === "photo" ? { ...ground, photoOpacity } : ground;
    }

    /** A photo from before the effects existed: 42%, under a dither no row names. */
    const oldPhoto = { kind: "photo", backgroundId: PHOTO_ID };
    const tunedPhoto = {
      ...oldPhoto,
      photoOpacity: 71,
      effect: "pixelate",
      effectCell: 6,
      effectTones: 5,
      motion: "wave",
    };
    /** A setting to change on each ground, unlike the photos' own. */
    const trying = {
      "Lofoten night": ["Background effect", "Pixelate"],
      Burst: ["Background effect", "Dither"],
      Fjord: ["Dots", "Coarse"],
      Flowing: ["Background motion", "Still"],
    } as const;
    const others = Object.keys(trying) as ReadonlyArray<keyof typeof trying>;

    it.each([
      [
        "Your photo",
        {
          kind: "photo",
          backgroundId: PHOTO_ID,
          effect: "dither",
          effectCell: 6,
          effectTones: 5,
          photoOpacity: 71,
          motion: "wave",
          scope: "everywhere",
          coversSidebar: true,
        },
      ],
      ["Soft glow", { kind: "builtin", presetId: "soft-glow", photoOpacity: 30 }],
      [
        "Two-tone photo",
        { kind: "pixels", scene: "picture", backgroundId: PHOTO_ID, effectTones: 6 },
      ],
      ["Fjord", { kind: "pixels", scene: "fjord", effectCell: 5, strength: 60 }],
      ["Flowing", { kind: "flowing", motion: "still" }],
    ])("brings %s back with its tuning after None", async (name, background) => {
      const view = openBackground(background);

      await view.choose("None");
      const plain = view.saved.at(-1);
      expect(plain).toMatchObject({ kind: "none" });
      // The page is plain in every way but what it remembers.
      expect(plain).not.toHaveProperty("backgroundId");
      expect(plain).not.toHaveProperty("presetId");

      await view.choose(name);
      await waitFor(() => expect(view.saved).toHaveLength(2));
      expect(view.saved.at(-1)).toEqual(decodeAppBackground(background));
    });

    it.each(
      others.flatMap((other) => [
        ["from before the effects", other, oldPhoto] as const,
        ["a person has tuned", other, tunedPhoto] as const,
      ]),
    )("draws a photo %s as it was after %s, whatever was set there", async (_, other, ground) => {
      const view = openBackground(ground);
      const [group, option] = trying[other];

      await view.bring(other);
      await view.tune(group, option);
      await view.bring("Your photo");

      expect(drawn(view.saved.at(-1))).toEqual(drawn(ground));
    });

    it("knows the photo and its print again once Settings has been closed", async () => {
      const view = openBackground(tunedPhoto);
      await view.bring("Lofoten night");
      view.leave();

      const again = openBackground(view.saved.at(-1));
      const picture = tile("Your photo").querySelector(".app-backdrop__photo");
      expect(picture).toHaveAttribute("data-effect", "pixelate");
      expect(picture).toHaveStyle({ opacity: "0.71" });
      await again.bring("Your photo");

      expect(drawn(again.saved.at(-1))).toEqual(drawn(tunedPhoto));
    });

    it("starts a first photo whole and with no effect, and leaves the ground before it its own", async () => {
      const field = { kind: "pixels", scene: "burst", effect: "pixelate", effectTones: 6 };
      const view = openBackground(field);

      await view.choose("Your photo");
      expect(view.saved).toHaveLength(0);
      await view.user.click(await screen.findByRole("radio", { name: "harbour.png" }));
      expect(drawn(view.saved.at(-1))).toMatchObject({
        kind: "photo",
        photoOpacity: 1,
        effect: { kind: "none" },
      });

      await view.bring("Burst");
      expect(drawn(view.saved.at(-1))).toEqual(drawn(field));
    });

    it("starts a first photo whole after a landscape a person made faint", async () => {
      const faint = { kind: "pixels", scene: "dunes", strength: 25 };
      const view = openBackground(faint);

      await view.choose("Your photo");
      await view.user.click(await screen.findByRole("radio", { name: "harbour.png" }));
      expect(drawn(view.saved.at(-1))).toMatchObject({ kind: "photo", photoOpacity: 1 });
      expect(view.saved.at(-1)).not.toHaveProperty("strength");

      await view.bring("Dunes");
      expect(drawn(view.saved.at(-1))).toEqual(drawn(faint));
    });

    it.each([
      ["a picture", "Lofoten night", { kind: "builtin", presetId: "lofoten-night" }, "Burst"],
      ["the landscape of a fresh install", "Ridges", DEFAULT_APP_BACKGROUND, "Lofoten night"],
      [
        "a pixel ground from before scenes",
        "Drift",
        { kind: "pixels", motion: "still" },
        "Lofoten night",
      ],
      [
        "a photo in two tones",
        "Two-tone photo",
        { kind: "pixels", scene: "picture", backgroundId: PHOTO_ID },
        "Lofoten night",
      ],
    ])(
      "draws %s as it was after an effect was tried on another ground",
      async (_, name, ground, other) => {
        const view = openBackground(ground);

        await view.bring(other);
        await view.tune("Background effect", "Pixelate");
        view.leave();
        const again = openBackground(view.saved.at(-1));
        await again.bring(name);

        expect(drawn(again.saved.at(-1))).toEqual(drawn(ground));
      },
    );

    it.each([
      ["a fresh install", DEFAULT_APP_BACKGROUND],
      ["an old photo", oldPhoto],
      [
        "a picture once printed as ASCII",
        { kind: "builtin", presetId: "lofoten-night", effect: "ascii" },
      ],
      ["a photo None put aside", { kind: "none", previous: oldPhoto }],
      ["a photo in two tones", { kind: "pixels", scene: "picture", backgroundId: PHOTO_ID }],
    ])("draws on every tile what choosing it brings, from %s", async (_, ground) => {
      const drawing = (name: string) => {
        const backdrop = tile(name).querySelector<HTMLElement>(".app-backdrop");
        const layer = backdrop?.querySelector<HTMLElement>(":scope > *");
        return {
          ground: backdrop?.dataset["octantAppBackdrop"],
          scene: backdrop?.dataset["scene"],
          effect: layer?.dataset["effect"],
          strength: layer?.style.opacity,
          picture: layer?.style.getPropertyValue("--app-backdrop-image"),
        };
      };
      for (const name of ["Aurora", "Your photo", "Burst", "Two-tone photo", "Flowing"]) {
        const view = openBackground(ground);
        const before = drawing(name);
        if (before.ground !== undefined && tile(name).getAttribute("aria-checked") !== "true") {
          await view.bring(name);
          expect(drawing(name)).toEqual(before);
        }
        view.leave();
      }
    });

    it("prints the photo in use when Two-tone photo is chosen", async () => {
      const view = openBackground(oldPhoto);

      await view.bring("Two-tone photo");

      expect(view.saved.at(-1)).toMatchObject({
        kind: "pixels",
        scene: "picture",
        backgroundId: PHOTO_ID,
      });
    });

    it("asks for a photo when Two-tone photo is chosen without one, and saves nothing before", async () => {
      const view = openBackground(DEFAULT_APP_BACKGROUND);

      await view.choose("Two-tone photo");

      expect(screen.getByRole("img", { name: "No photo chosen" })).toBeVisible();
      expect(view.saved).toHaveLength(0);
      await view.user.click(await screen.findByRole("radio", { name: "harbour.png" }));
      expect(drawn(view.saved.at(-1))).toMatchObject({ scene: "picture", backgroundId: PHOTO_ID });
    });

    it("shows no photo on the Two-tone photo tile while it has none to print", async () => {
      // Saved before there was a photo to print.
      const view = openBackground({ kind: "pixels", scene: "picture" });
      const twoTone = tile("Two-tone photo");
      expect(twoTone).toBeChecked();
      expect(twoTone.querySelector(".app-backdrop")).not.toBeInTheDocument();
      expect(twoTone.querySelector("svg")).toBeInTheDocument();

      await view.user.click(await screen.findByRole("radio", { name: "harbour.png" }));
      expect(drawn(view.saved.at(-1))).toMatchObject({ scene: "picture", backgroundId: PHOTO_ID });
      expect(twoTone.querySelector(".app-backdrop")).toHaveAttribute("data-scene", "picture");
    });

    it.each([
      [
        "a picture",
        { kind: "builtin", presetId: "lofoten-night", effect: "dither", effectCell: 4 },
      ],
      ["an old photo", oldPhoto],
    ])(
      "brings the print of %s back once another or no effect has been tried on it",
      async (_, ground) => {
        const view = openBackground(ground);
        for (const tried of ["Pixelate", "Off"]) {
          await view.tune("Background effect", tried);
          expect(drawn(view.saved.at(-1))).not.toEqual(drawn(ground));
          await view.tune("Background effect", "Dither");
          expect(drawn(view.saved.at(-1))).toEqual(drawn(ground));
        }
      },
    );

    it("shows the outline on a tile whose photo can no longer be read", async () => {
      openBackground(oldPhoto, { fetch: vi.fn(async () => Promise.reject(new Error("gone"))) });

      await waitFor(() => expect(tile("Your photo").querySelector("svg")).toBeInTheDocument());
    });

    it("takes the outline off a tile that no longer asks for the photo it could not read", async () => {
      const view = openBackground(oldPhoto, {
        list: vi.fn(async () => [photo(UPLOADED_ID, "sunrise.png")]),
        fetch: vi.fn(async (id: string) => {
          if (id === PHOTO_ID) throw new Error("gone");
          return new Blob([new Uint8Array([0x89, 0x50])], { type: "image/png" });
        }),
      });
      const outline = () => tile("Your photo").querySelector("svg");
      await waitFor(() => expect(outline()).toBeInTheDocument());

      await view.user.click(await screen.findByRole("radio", { name: "sunrise.png" }));

      await waitFor(() => expect(outline()).not.toBeInTheDocument());
    });

    it("starts another source from its own defaults, not from what None put aside", async () => {
      const view = openBackground({ kind: "builtin", presetId: "soft-glow" });

      await view.choose("None");
      await view.choose("Dunes");

      expect(view.saved.at(-1)).toMatchObject({ kind: "pixels", scene: "dunes" });
      expect(view.saved.at(-1)).not.toHaveProperty("presetId");
    });

    it.each([
      ["Your photo", "None", "none"],
      ["Your photo", "Flowing", "flowing"],
      ["Two-tone photo", "Lofoten night", "builtin"],
    ])(
      "asks for a photo again when %s is chosen after %s and the remembered one has left the library",
      async (name, other, kind) => {
        const list = vi.fn(async () => []);
        const view = openBackground({ kind: "photo", backgroundId: PHOTO_ID }, { list });

        await view.choose(other);
        await view.choose(name);

        expect(await screen.findByRole("img", { name: "No photo chosen" })).toBeVisible();
        await waitFor(() => expect(list).toHaveBeenCalled());
        expect(view.saved).toHaveLength(1);
        expect(view.saved.at(-1)).toMatchObject({ kind });
      },
    );

    it("keeps a setting changed while the library answers for the photo", async () => {
      const answers: Array<(photos: ReadonlyArray<SidebarBackgroundMetadata>) => void> = [];
      const view = openBackground(oldPhoto, {
        list: () => new Promise((resolve) => answers.push(resolve)),
      });
      await view.bring("Flowing");

      await view.choose("Your photo");
      await view.choose("Everything");
      await act(async () => {
        for (const answer of answers) answer([photo(PHOTO_ID, "harbour.png")]);
      });

      await waitFor(() =>
        expect(view.saved.at(-1)).toMatchObject({ kind: "photo", scope: "everywhere" }),
      );
    });

    it("keeps the remembered photo when the library cannot be read", async () => {
      const view = openBackground(
        { kind: "photo", backgroundId: PHOTO_ID },
        { list: vi.fn(async () => Promise.reject(new Error("offline"))) },
      );

      await view.choose("None");
      await view.choose("Your photo");

      await waitFor(() =>
        expect(view.saved.at(-1)).toMatchObject({ kind: "photo", backgroundId: PHOTO_ID }),
      );
    });

    it.each(["a later choice", "leaving the page"])(
      "lets %s stand over a photo the library answers for afterwards",
      async (what) => {
        const answers: Array<(photos: ReadonlyArray<SidebarBackgroundMetadata>) => void> = [];
        const view = openBackground(
          { kind: "photo", backgroundId: PHOTO_ID },
          { list: () => new Promise((resolve) => answers.push(resolve)) },
        );

        await view.choose("None");
        await view.choose("Your photo");
        if (what === "a later choice") await view.choose("Flowing");
        else view.leave();
        const before = view.saved.length;
        await act(async () => {
          for (const answer of answers) answer([photo(PHOTO_ID, "harbour.png")]);
        });

        expect(view.saved).toHaveLength(before);
        expect(view.saved.at(-1)).toMatchObject({
          kind: what === "a later choice" ? "flowing" : "none",
        });
      },
    );
  });
});
