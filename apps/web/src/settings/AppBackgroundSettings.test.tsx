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
import { DEFAULT_CHARACTER_SET, resolveAppBackground } from "@octant/domain/theme-policy";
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

/** One of the six grounds, as its tile. */
function source(name: string): HTMLElement {
  return within(screen.getByRole("radiogroup", { name: "Application background" })).getByRole(
    "radio",
    { name },
  );
}

/** Opens the fold that holds where the ground shows and how it is drawn. */
async function openAdjust(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByText("Adjust"));
}

describe("AppBackgroundSettings", () => {
  it("offers every ground as a tile the renderer draws, None as the plain page", () => {
    render(
      <AppBackgroundSettings
        background={DEFAULT_APP_BACKGROUND}
        library={library()}
        onChange={vi.fn()}
      />,
    );
    const drawn = ["None", "Pictures", "Your photo", "Pixels", "ASCII", "Flowing"].map((name) =>
      source(name).querySelector(".app-backdrop")?.getAttribute("data-octant-app-backdrop"),
    );
    // Your photo has none to draw until one is chosen.
    expect(drawn).toEqual([undefined, "builtin", undefined, "pixels", "characters", "flowing"]);
    for (const backdrop of source("Pixels").querySelectorAll(".app-backdrop > *")) {
      expect(backdrop).toHaveAttribute("data-animated", "false");
    }
    expect(source("Pixels")).toBeChecked();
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

    await user.click(source("None"));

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

    await user.click(source("Your photo"));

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

  it("draws the picture its tile shows at once, and opens the catalog for another", async () => {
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

    await user.click(source("Pictures"));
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
    expect(screen.getByText("All pictures").closest("details")).toHaveAttribute("open");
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

  it("offers a Scene only while the pixel ground is the source", async () => {
    const user = userEvent.setup();
    const { rerender } = render(
      <AppBackgroundSettings
        background={{ ...DEFAULT_APP_BACKGROUND, kind: "pixels", scene: "ridges" }}
        library={library()}
        onChange={vi.fn()}
      />,
    );
    await openAdjust(user);
    expect(screen.getByRole("radiogroup", { name: "Pixel ground scene" })).toBeInTheDocument();

    rerender(
      <AppBackgroundSettings
        background={{ ...DEFAULT_APP_BACKGROUND, kind: "flowing" }}
        library={library()}
        onChange={vi.fn()}
      />,
    );
    expect(screen.queryByRole("radiogroup", { name: "Pixel ground scene" })).toBeNull();
  });

  it("saves the pixel ground in one choice, then picks its scene, sizes, shades, and stills it", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    const { rerender } = render(
      <AppBackgroundSettings
        background={{ ...DEFAULT_APP_BACKGROUND, kind: "none" }}
        library={library()}
        onChange={onChange}
      />,
    );

    await user.click(source("Pixels"));
    // It opens on Ridges at the four shades the scenes are drawn for.
    expect(onChange).toHaveBeenLastCalledWith({
      ...dials,
      kind: "pixels",
      scene: "ridges",
      effectTones: 4,
    });

    const { scene: _scene, ...withoutScene } = DEFAULT_APP_BACKGROUND;
    const field = { ...withoutScene, kind: "pixels" as const };
    rerender(<AppBackgroundSettings background={field} library={library()} onChange={onChange} />);
    await openAdjust(user);
    // The field is always printed: no "Off", and it dithers until told otherwise.
    const effect = screen.getByRole("group", { name: "Background effect" });
    expect(within(effect).queryByRole("button", { name: "Off" })).toBeNull();
    expect(within(effect).getByRole("button", { name: "Dither" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(screen.getByRole("slider", { name: "Pixel size" })).toBeInTheDocument();
    expect(screen.getByRole("slider", { name: "Colors" })).toBeInTheDocument();
    // A row saved before scenes existed shows Drift; the picker offers all four.
    const scene = within(screen.getByRole("radiogroup", { name: "Pixel ground scene" }));
    expect(scene.getByRole("radio", { name: "Drift" })).toBeChecked();
    expect(scene.getAllByRole("radio")).toHaveLength(4);
    await user.click(scene.getByRole("radio", { name: "Burst" }));
    expect(onChange).toHaveBeenLastCalledWith(
      expect.objectContaining({ kind: "pixels", scene: "burst" }),
    );
    const motion = screen.getByRole("group", { name: "Background motion" });
    expect(within(motion).getByRole("button", { name: "Wave" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await user.click(within(motion).getByRole("button", { name: "Still" }));
    expect(onChange).toHaveBeenLastCalledWith(expect.objectContaining({ motion: "still" }));
  });

  it("saves a photo under the Picture scene as part of the pixel ground, not as a photo ground", async () => {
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

  it("saves the ASCII field as the ground in one choice, keeping every dial", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(
      <AppBackgroundSettings
        background={DEFAULT_APP_BACKGROUND}
        library={library()}
        onChange={onChange}
      />,
    );

    await user.click(source("ASCII"));

    expect(onChange).toHaveBeenLastCalledWith({ ...dials, ...leftPixels, kind: "characters" });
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

    await user.click(source("Flowing"));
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

    const tile = screen.getByRole("radio", { name: selected.title });
    expect(tile).toHaveAttribute("aria-checked", "true");
    expect(
      within(tile).getByRole("img", { name: `${selected.title} preview` }),
    ).toBeInTheDocument();
    expect(document.querySelectorAll(".settings-app-background__preset")).toHaveLength(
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

    fireEvent.change(screen.getByRole("slider", { name: "Photo strength" }), {
      target: { value: "75" },
    });
    expect(onChange).toHaveBeenLastCalledWith(expect.objectContaining({ photoOpacity: 75 }));
  });

  it("prints a picture as it is, pixelated, or dithered, offers motion only once printed, and never dots", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    const walnut = {
      ...DEFAULT_APP_BACKGROUND,
      kind: "builtin" as const,
      presetId: "warm-walnut-planks" as never,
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
    // A print stays still until a person asks it to wave.
    const motion = screen.getByRole("group", { name: "Background motion" });
    expect(within(motion).getByRole("button", { name: "Still" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await user.click(within(motion).getByRole("button", { name: "Wave" }));
    expect(onChange).toHaveBeenLastCalledWith(
      expect.objectContaining({ effect: "pixelate", motion: "wave" }),
    );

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

    // ASCII starts at a readable character size, leaves the pixels' own size
    // alone, and offers no tones or Motion.
    await user.click(screen.getByRole("button", { name: "ASCII" }));
    expect(onChange).toHaveBeenLastCalledWith(
      expect.objectContaining({ effect: "ascii", effectCell: 3 }),
    );
    rerender(
      <AppBackgroundSettings
        background={{ ...walnut, effect: "ascii" }}
        library={library()}
        onChange={onChange}
      />,
    );
    expect(screen.getByRole("slider", { name: "Character size" })).toHaveValue("14");
    expect(screen.queryByRole("slider", { name: "Colors" })).toBeNull();
    expect(screen.queryByRole("group", { name: "Background motion" })).toBeNull();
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

  it("folds the built-in pictures behind the chosen one until asked to change it", async () => {
    const user = userEvent.setup();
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
    // The catalog is a fold under the tiles that names the picture in use on
    // its closed row.
    const catalog = document.querySelector(".setgroup > details.settings-app-background__catalog");
    expect(catalog?.querySelector("summary")).toHaveTextContent("All pictures");
    expect(catalog?.querySelector("summary")).toHaveTextContent("Warm walnut");
    expect(catalog).not.toHaveAttribute("open");
    await user.click(screen.getByText("All pictures"));
    expect(catalog).toHaveAttribute("open");
    expect(screen.getByRole("radio", { name: "Warm walnut" })).toBeChecked();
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
    const still = screen.getByRole("radio", { name: "Warm walnut" });
    expect(still.querySelector(".settings-app-background__preset-motion")).toBeNull();
    const moving = screen.getByRole("radio", { name: "Waving dots animated" });
    expect(moving.querySelector(".settings-app-background__preset-motion")).toHaveTextContent(
      "Animated",
    );
  });

  it("starts a fresh install on the Ridges pixel ground", () => {
    const onChange = vi.fn();
    render(
      <AppBackgroundSettings
        background={DEFAULT_APP_BACKGROUND}
        library={library()}
        onChange={onChange}
      />,
    );

    expect(source("Pixels")).toBeChecked();
    expect(screen.getByRole("radio", { name: "Ridges", hidden: true })).toBeChecked();
    // The closed fold says how it is drawn and where it shows.
    expect(screen.getByText("Adjust").closest("summary")).toHaveTextContent(
      "Ridges · Dither · Shows on start screens",
    );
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

    expect(source("None")).toBeChecked();
    expect(screen.queryByText("Adjust")).toBeNull();
  });

  it("has no separate sidebar switch when the ground is behind everything", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    const walnut = {
      ...DEFAULT_APP_BACKGROUND,
      kind: "builtin" as const,
      presetId: "warm-walnut-planks" as never,
    };
    const { rerender } = render(
      <AppBackgroundSettings background={walnut} library={library()} onChange={onChange} />,
    );
    expect(screen.queryByRole("switch", { name: "Cover the sidebar" })).not.toBeInTheDocument();
    expect(screen.queryByRole("slider", { name: "Photo strength" })).not.toBeInTheDocument();

    await openAdjust(user);
    await user.click(
      within(screen.getByRole("group", { name: "Where the background shows" })).getByRole(
        "button",
        {
          name: "Everything",
        },
      ),
    );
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

  describe("character field customization", () => {
    const characters = { ...DEFAULT_APP_BACKGROUND, kind: "characters" as const };

    it("offers its characters only while the character field is the ground", async () => {
      const user = userEvent.setup();
      const { rerender } = render(
        <AppBackgroundSettings
          background={{ ...DEFAULT_APP_BACKGROUND, kind: "none" }}
          onChange={vi.fn()}
        />,
      );
      expect(screen.queryByText("Adjust")).toBeNull();
      rerender(<AppBackgroundSettings background={characters} onChange={vi.fn()} />);
      await openAdjust(user);
      expect(screen.getByRole("textbox", { name: "Characters" })).toBeInTheDocument();
    });

    it("updates the ground as a person types their own characters", async () => {
      const user = userEvent.setup();
      const onChange = vi.fn();
      render(<AppBackgroundSettings background={characters} onChange={onChange} />);
      await openAdjust(user);
      const field = screen.getByRole("textbox", { name: "Characters" });
      await user.clear(field);
      await user.type(field, "01");
      expect(onChange).toHaveBeenLastCalledWith(
        expect.objectContaining({ kind: "characters", characterSet: "01" }),
      );
    });

    it("keeps the last good set and says why when an emoji is typed", async () => {
      const user = userEvent.setup();
      const onChange = vi.fn();
      render(
        <AppBackgroundSettings
          background={{ ...characters, characterSet: "01" }}
          onChange={onChange}
        />,
      );
      await openAdjust(user);
      const field = screen.getByRole("textbox", { name: "Characters" });
      await user.type(field, "😀");
      expect(onChange).not.toHaveBeenCalled();
      expect(screen.getByText(/Emoji and spaces are left out/)).toBeInTheDocument();
    });

    it("moves density and speed on the ground", async () => {
      const user = userEvent.setup();
      const onChange = vi.fn();
      render(<AppBackgroundSettings background={characters} onChange={onChange} />);
      await openAdjust(user);
      fireEvent.change(screen.getByRole("slider", { name: "Density" }), {
        target: { value: "80" },
      });
      expect(onChange).toHaveBeenLastCalledWith(expect.objectContaining({ characterDensity: 80 }));
      fireEvent.change(screen.getByRole("slider", { name: "Speed" }), { target: { value: "0" } });
      expect(onChange).toHaveBeenLastCalledWith(expect.objectContaining({ characterSpeed: 0 }));
    });

    it("resets the characters, density and speed to the default field", async () => {
      const user = userEvent.setup();
      const onChange = vi.fn();
      render(
        <AppBackgroundSettings
          background={{
            ...characters,
            characterSet: "01",
            characterDensity: 80,
            characterSpeed: 10,
            characterPattern: "rings",
          }}
          onChange={onChange}
        />,
      );
      await openAdjust(user);
      await user.click(screen.getByRole("button", { name: "Reset" }));
      const next = onChange.mock.calls.at(-1)?.[0];
      expect(next).toMatchObject({ kind: "characters" });
      expect(next).not.toHaveProperty("characterSet");
      expect(next).not.toHaveProperty("characterDensity");
      expect(next).not.toHaveProperty("characterSpeed");
      expect(next).not.toHaveProperty("characterPattern");
    });

    it("saves the chosen pattern once on pick, and shows all in turn when none is stored", async () => {
      const user = userEvent.setup();
      const onChange = vi.fn();
      const onPreview = vi.fn();
      render(
        <AppBackgroundSettings background={characters} onChange={onChange} onPreview={onPreview} />,
      );
      await openAdjust(user);
      const pattern = screen.getByRole("combobox", { name: "Character pattern" });
      expect(pattern).toHaveTextContent("All in turn");
      await user.click(pattern);
      expect(await screen.findAllByRole("option")).toHaveLength(4);
      await user.click(screen.getByRole("option", { name: "Rings" }));
      expect(onChange).toHaveBeenCalledTimes(1);
      expect(onChange).toHaveBeenLastCalledWith(
        expect.objectContaining({ kind: "characters", characterPattern: "rings" }),
      );
    });

    it("keeps a saved character set alongside the built-in starters", async () => {
      const user = userEvent.setup();
      const copy = { ...characters, characterSet: "AB", characterDensity: 60 };
      render(<AppBackgroundSettings background={copy} onChange={vi.fn()} />);
      await openAdjust(user);
      await user.click(screen.getByRole("combobox", { name: "Starter character set" }));
      await screen.findByRole("option", { name: "Binary" });
      expect(screen.queryByText("From plugins")).toBeNull();
      expect(screen.getByRole("textbox", { name: "Characters" })).toHaveValue("AB");
    });

    it("previews slider and typing changes and saves once when the person lets go", async () => {
      const user = userEvent.setup();
      const onChange = vi.fn();
      const onPreview = vi.fn();
      render(
        <AppBackgroundSettings background={characters} onChange={onChange} onPreview={onPreview} />,
      );
      await openAdjust(user);
      const density = screen.getByRole("slider", { name: "Density" });
      fireEvent.change(density, { target: { value: "60" } });
      fireEvent.change(density, { target: { value: "70" } });
      expect(onPreview).toHaveBeenCalledTimes(2);
      expect(onChange).not.toHaveBeenCalled();
      fireEvent.pointerUp(density);
      expect(onChange).toHaveBeenCalledTimes(1);
      expect(onChange).toHaveBeenLastCalledWith(expect.objectContaining({ characterDensity: 70 }));
      const field = screen.getByRole("textbox", { name: "Characters" });
      await user.clear(field);
      await user.type(field, "01");
      expect(onChange).toHaveBeenCalledTimes(1);
      await user.keyboard("{Enter}");
      expect(onChange).toHaveBeenCalledTimes(2);
      expect(onChange).toHaveBeenLastCalledWith(expect.objectContaining({ characterSet: "01" }));
    });

    it("clears the typed text and the note when Reset is pressed", async () => {
      const user = userEvent.setup();
      render(<AppBackgroundSettings background={characters} onChange={vi.fn()} />);
      await openAdjust(user);
      const field = screen.getByRole("textbox", { name: "Characters" });
      await user.type(field, "😀");
      expect(screen.getByText(/Emoji and spaces are left out/)).toBeInTheDocument();
      await user.click(screen.getByRole("button", { name: "Reset" }));
      expect(screen.queryByText(/Emoji and spaces are left out/)).toBeNull();
      expect(field).toHaveValue(DEFAULT_CHARACTER_SET);
    });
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
        choose: async (name: string) => {
          await user.click(source(name));
        },
        /** Chooses a source and waits for the ground it brings. */
        bring: async (name: string) => {
          const before = saved.length;
          await user.click(source(name));
          await waitFor(() => expect(saved.length).toBeGreaterThan(before));
        },
        /** Changes how the ground in use is drawn, as a person does to try it. */
        tune: async (group: string, choice: string) => {
          await openAdjust(user);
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
      Pictures: ["Background effect", "ASCII"],
      Pixels: ["Background effect", "Dither"],
      ASCII: ["Background motion", "Still"],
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
      [
        "ASCII",
        {
          kind: "characters",
          characterSet: "01",
          characterDensity: 80,
          characterSpeed: 10,
          characterPattern: "rings",
          scope: "everywhere",
        },
      ],
      ["Pictures", { kind: "builtin", presetId: "soft-glow", photoOpacity: 30 }],
      ["Pixels", { kind: "pixels", scene: "picture", backgroundId: PHOTO_ID, effectTones: 6 }],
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
      await view.bring("Pictures");
      view.leave();

      const again = openBackground(view.saved.at(-1));
      const tile = source("Your photo").querySelector(".app-backdrop__photo");
      expect(tile).toHaveAttribute("data-effect", "pixelate");
      expect(tile).toHaveStyle({ opacity: "0.71" });
      await again.bring("Your photo");

      expect(drawn(again.saved.at(-1))).toEqual(drawn(tunedPhoto));
    });

    it("starts a first photo whole and with no effect, and leaves the ground before it its own", async () => {
      const field = { kind: "pixels", scene: "ridges", effect: "pixelate", effectTones: 6 };
      const view = openBackground(field);

      await view.choose("Your photo");
      expect(view.saved).toHaveLength(0);
      await view.user.click(await screen.findByRole("radio", { name: "harbour.png" }));
      expect(drawn(view.saved.at(-1))).toMatchObject({
        kind: "photo",
        photoOpacity: 1,
        effect: { kind: "none" },
      });

      await view.bring("Pixels");
      expect(drawn(view.saved.at(-1))).toEqual(drawn(field));
    });

    it.each([
      ["a picture", "Pictures", { kind: "builtin", presetId: "lofoten-night" }, "Pixels"],
      ["the pixel ground of a fresh install", "Pixels", DEFAULT_APP_BACKGROUND, "Pictures"],
      [
        "a pixel ground from before scenes",
        "Pixels",
        { kind: "pixels", motion: "still" },
        "Pictures",
      ],
      [
        "a photo in pixels",
        "Pixels",
        { kind: "pixels", scene: "picture", backgroundId: PHOTO_ID },
        "Pictures",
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
        "a picture printed as ASCII",
        { kind: "builtin", presetId: "lofoten-night", effect: "ascii" },
      ],
      ["a photo None put aside", { kind: "none", previous: oldPhoto }],
      ["a photo in pixels", { kind: "pixels", scene: "picture", backgroundId: PHOTO_ID }],
    ])("draws on every tile what choosing it brings, from %s", async (_, ground) => {
      const drawing = (name: string) => {
        const tile = source(name).querySelector<HTMLElement>(".app-backdrop");
        const layer = tile?.querySelector<HTMLElement>(":scope > *");
        return {
          ground: tile?.dataset["octantAppBackdrop"],
          scene: tile?.dataset["scene"],
          effect: layer?.dataset["effect"],
          strength: layer?.style.opacity,
          picture: layer?.style.getPropertyValue("--app-backdrop-image"),
        };
      };
      for (const name of ["Pictures", "Your photo", "Pixels", "ASCII", "Flowing"]) {
        const view = openBackground(ground);
        const before = drawing(name);
        if (before.ground !== undefined && source(name).getAttribute("aria-checked") !== "true") {
          await view.bring(name);
          expect(drawing(name)).toEqual(before);
        }
        view.leave();
      }
    });

    it("prints the photo the Your picture tile shows", async () => {
      const view = openBackground(oldPhoto);
      await view.bring("Pixels");
      await openAdjust(view.user);
      const scenes = within(screen.getByRole("radiogroup", { name: "Pixel ground scene" }));

      await view.user.click(scenes.getByRole("radio", { name: "Your picture" }));

      await waitFor(() =>
        expect(view.saved.at(-1)).toMatchObject({
          kind: "pixels",
          scene: "picture",
          backgroundId: PHOTO_ID,
        }),
      );
    });

    it("shows no photo on the Your picture tile while the pixel ground has none to print", async () => {
      // Your picture was chosen before there was a photo; the one added since is Your photo's.
      const view = openBackground({ kind: "pixels", scene: "picture" });
      await view.choose("Your photo");
      await view.user.click(await screen.findByRole("radio", { name: "harbour.png" }));
      await view.bring("Pixels");
      expect(drawn(view.saved.at(-1))).toMatchObject({ kind: "pixels", scene: "drift" });
      await openAdjust(view.user);

      const scenes = within(screen.getByRole("radiogroup", { name: "Pixel ground scene" }));
      const tile = scenes.getByRole("radio", { name: "Your picture" });
      expect(tile).toBeChecked();
      expect(tile.querySelector(".app-backdrop")).not.toBeInTheDocument();
      expect(tile.querySelector("svg")).toBeInTheDocument();

      await view.user.click(screen.getByRole("radio", { name: "harbour.png" }));
      expect(drawn(view.saved.at(-1))).toMatchObject({ scene: "picture", backgroundId: PHOTO_ID });
      expect(tile.querySelector(".app-backdrop")).toHaveAttribute("data-scene", "picture");
    });

    it("shows Dither on the pixel ground when the picture before it was printed as ASCII", async () => {
      const view = openBackground({ kind: "builtin", presetId: "lofoten-night", effect: "ascii" });

      await view.bring("Pixels");
      await openAdjust(view.user);

      const effect = within(screen.getByRole("group", { name: "Background effect" }));
      expect(effect.getByRole("button", { name: "Dither" })).toHaveAttribute(
        "aria-pressed",
        "true",
      );
    });

    it.each([
      [
        "a picture",
        { kind: "builtin", presetId: "lofoten-night", effect: "dither", effectCell: 4 },
      ],
      ["an old photo", oldPhoto],
    ])(
      "brings the print of %s back once ASCII or no effect has been tried on it",
      async (_, ground) => {
        const view = openBackground(ground);
        for (const tried of ["ASCII", "Off"]) {
          await view.tune("Background effect", tried);
          expect(drawn(view.saved.at(-1))).not.toEqual(drawn(ground));
          await view.tune("Background effect", "Dither");
          expect(drawn(view.saved.at(-1))).toEqual(drawn(ground));
        }
      },
    );

    it("draws the pixel ground at the pixel size when the picture before it was printed as ASCII", async () => {
      const picture = {
        kind: "builtin",
        presetId: "lofoten-night",
        effect: "dither",
        effectCell: 4,
      };
      const view = openBackground(picture);
      await view.tune("Background effect", "ASCII");

      await view.bring("Pixels");

      expect(drawn(view.saved.at(-1)).effect).toEqual({ kind: "dither", cell: 4, levels: 4 });
      expect(screen.getByRole("slider", { name: "Pixel size" })).toHaveValue("4");
    });

    it("shows the outline on a tile whose photo can no longer be read", async () => {
      openBackground(oldPhoto, { fetch: vi.fn(async () => Promise.reject(new Error("gone"))) });

      await waitFor(() => expect(source("Your photo").querySelector("svg")).toBeInTheDocument());
    });

    it("takes the outline off a tile that no longer asks for the photo it could not read", async () => {
      const view = openBackground(
        { kind: "pixels", scene: "picture", backgroundId: PHOTO_ID },
        {
          list: vi.fn(async () => []),
          fetch: vi.fn(async () => Promise.reject(new Error("gone"))),
        },
      );
      await view.bring("Flowing");
      const outline = () => source("Pixels").querySelector("svg");
      await waitFor(() => expect(outline()).toBeInTheDocument());

      await view.bring("Pixels");

      const drawing = source("Pixels").querySelector(".app-backdrop");
      expect(drawing).toHaveAttribute("data-scene", "drift");
      expect(outline()).not.toBeInTheDocument();
    });

    it("starts another source from its own defaults, not from what None put aside", async () => {
      const view = openBackground({ kind: "builtin", presetId: "soft-glow" });

      await view.choose("None");
      await view.choose("Pixels");

      expect(view.saved.at(-1)).toMatchObject({ kind: "pixels", scene: "ridges" });
      expect(view.saved.at(-1)).not.toHaveProperty("presetId");
    });

    it.each([
      ["None", "none"],
      ["Flowing", "flowing"],
    ])(
      "asks for a photo again after %s when the remembered one has left the library",
      async (other, kind) => {
        const list = vi.fn(async () => []);
        const view = openBackground({ kind: "photo", backgroundId: PHOTO_ID }, { list });

        await view.choose(other);
        await view.choose("Your photo");

        expect(await screen.findByRole("img", { name: "No photo chosen" })).toBeVisible();
        await waitFor(() => expect(list).toHaveBeenCalled());
        expect(view.saved).toHaveLength(1);
        expect(view.saved.at(-1)).toMatchObject({ kind });
      },
    );

    it("brings the pixel ground back without a photo that has left the library", async () => {
      const view = openBackground(
        { kind: "pixels", scene: "picture", backgroundId: PHOTO_ID },
        { list: vi.fn(async () => []) },
      );

      await view.bring("Pictures");
      await view.bring("Pixels");

      expect(view.saved.at(-1)).toMatchObject({ kind: "pixels", scene: "picture" });
      expect(view.saved.at(-1)).not.toHaveProperty("backgroundId");
    });

    it("keeps a setting changed while the library answers for the photo", async () => {
      const answers: Array<(photos: ReadonlyArray<SidebarBackgroundMetadata>) => void> = [];
      const view = openBackground(oldPhoto, {
        list: () => new Promise((resolve) => answers.push(resolve)),
      });
      await view.bring("Flowing");

      await view.choose("Your photo");
      await view.tune("Where the background shows", "Everything");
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
