import { ThemeClientFailure, type ThemeClient } from "@octant/client-runtime/theme-client";
import {
  decodeThemeSemanticOverrides,
  DEFAULT_THEME_SETTINGS,
  type ThemeSettings,
} from "@octant/contracts/theme";
import { act, renderHook, waitFor } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { overridesForAccent } from "./accentSwatches";
import { useThemeController } from "./useThemeController";

/**
 * A server that answers in the order it was asked, and refuses any write whose
 * expected version is not the one it currently holds — the same optimistic
 * concurrency the real control plane enforces.
 */
function versionedClient() {
  const seen: Array<{ mode: string; expectedVersion: number }> = [];
  let version = 1;
  // Cast at the seam: the client's own package publishes built types, so a
  // literal written against the source contracts is a structurally identical
  // but nominally different `ThemeSettings`.
  const client = {
    bootstrap: async () => ({ settings: DEFAULT_THEME_SETTINGS, version }),
    execute: async (command: { settings: ThemeSettings; expectedVersion: number }) => {
      seen.push({ mode: command.settings.mode, expectedVersion: command.expectedVersion });
      if (command.expectedVersion !== version) {
        throw new Error(`conflict: expected ${String(version)}`);
      }
      version += 1;
      return { settings: command.settings, version };
    },
  } as unknown as ThemeClient;
  return { client, seen };
}

/** A host that refuses some themes as invalid, and saves and lists every other one. */
function refusingClient(
  refuses: (settings: ThemeSettings) => boolean,
  saved: ThemeSettings = DEFAULT_THEME_SETTINGS,
) {
  const sent: Array<ThemeSettings> = [];
  let version = 1;
  const client = {
    bootstrap: async () => ({ settings: saved, version }),
    execute: async (command: { settings: ThemeSettings }) => {
      sent.push(command.settings);
      if (refuses(command.settings))
        throw new ThemeClientFailure({ category: "invalid", message: "Theme command is invalid." });
      version += 1;
      return { settings: command.settings, version };
    },
  } as unknown as ThemeClient;
  return { client, sent };
}

/** Flowing as a person left it, and with what the ground before it was left with. */
const flowing: ThemeSettings["appBackground"] = {
  ...DEFAULT_THEME_SETTINGS.appBackground,
  kind: "flowing",
};
const flowingAfterPixels: ThemeSettings["appBackground"] = {
  ...flowing,
  remembered: { pixels: { print: { effectCell: 6, effectTones: 5, motion: "wave" } } },
};

function mount(client: ThemeClient) {
  return renderHook(() =>
    useThemeController({ client, serverUrl: "http://127.0.0.1:0", windowCapability: "test" }),
  );
}

describe("useThemeController", () => {
  it("refuses a pasted theme that is not JSON with a reason for its field, leaving the theme alone", async () => {
    const { client, seen } = versionedClient();
    const view = mount(client);
    await waitFor(() => expect(view.result.current.status).toBe("ready"));

    let outcome: ReturnType<typeof view.result.current.importJson> | undefined;
    act(() => {
      outcome = view.result.current.importJson("{ not a theme");
    });

    expect(outcome).toEqual({ status: "refused", reason: "This is not valid JSON." });
    expect(view.result.current.error).toBeUndefined();
    expect(view.result.current.draft).toEqual(DEFAULT_THEME_SETTINGS);
    expect(seen).toEqual([]);
  });

  it("updates the rendered draft before the authoritative save returns", async () => {
    let release: (() => void) | undefined;
    const client = {
      bootstrap: async () => ({ settings: DEFAULT_THEME_SETTINGS, version: 1 }),
      execute: async (command: { settings: ThemeSettings }) => {
        await new Promise<void>((resolve) => {
          release = resolve;
        });
        return { settings: command.settings, version: 2 };
      },
    } as unknown as ThemeClient;
    const view = mount(client);
    await waitFor(() => expect(view.result.current.status).toBe("ready"));

    let write: Promise<boolean> | undefined;
    act(() => {
      write = view.result.current.applyPatch({
        typography: {
          ...DEFAULT_THEME_SETTINGS.typography,
          ui: { ...DEFAULT_THEME_SETTINGS.typography.ui, size: 17 },
        },
      });
    });
    expect(view.result.current.draft?.typography.ui.size).toBe(17);

    await waitFor(() => expect(release).toBeTypeOf("function"));
    release?.();
    await act(async () => expect(await write).toBe(true));
  });

  it("does not let a second immediate change race the first", async () => {
    const { client, seen } = versionedClient();
    const view = mount(client);
    await waitFor(() => expect(view.result.current.status).toBe("ready"));

    // Two presses in one tick. Both are built from the same render, so without
    // a queue they claim the same version and the server rejects the second —
    // leaving whichever arrived first, not the one the user chose last.
    await act(async () => {
      const first = view.result.current.applyPatch({ mode: "light" });
      const second = view.result.current.applyPatch({ mode: "dark" });
      expect(await first).toBe(true);
      expect(await second).toBe(true);
    });

    expect(seen).toEqual([
      { mode: "light", expectedVersion: 1 },
      { mode: "dark", expectedVersion: 2 },
    ]);
    expect(view.result.current.settings?.mode).toBe("dark");
    expect(view.result.current.status).toBe("ready");
  });

  it("does not replace a newer optimistic preview when an older save completes", async () => {
    const releases: Array<() => void> = [];
    let version = 1;
    const client = {
      bootstrap: async () => ({ settings: DEFAULT_THEME_SETTINGS, version }),
      execute: async (command: { settings: ThemeSettings }) => {
        await new Promise<void>((resolve) => releases.push(resolve));
        version += 1;
        return { settings: command.settings, version };
      },
    } as unknown as ThemeClient;
    const view = mount(client);
    await waitFor(() => expect(view.result.current.status).toBe("ready"));

    let first: Promise<boolean> | undefined;
    let second: Promise<boolean> | undefined;
    act(() => {
      first = view.result.current.applyPatch({ mode: "light" });
      second = view.result.current.applyPatch({ mode: "dark" });
    });
    expect(view.result.current.draft?.mode).toBe("dark");
    await waitFor(() => expect(releases).toHaveLength(1));

    releases[0]?.();
    await act(async () => expect(await first).toBe(true));
    await waitFor(() => expect(releases).toHaveLength(2));
    expect(view.result.current.draft?.mode).toBe("dark");

    releases[1]?.();
    await act(async () => expect(await second).toBe(true));
  });

  /** A host other windows save to as well: `elsewhere` is such a save. */
  function sharedClient() {
    let saved: ThemeSettings = DEFAULT_THEME_SETTINGS;
    let version = 1;
    const client = {
      bootstrap: async () => ({ settings: saved, version }),
      execute: async (command: { settings: ThemeSettings; expectedVersion: number }) => {
        if (command.expectedVersion !== version) {
          throw new ThemeClientFailure({
            category: "conflict",
            message: "Reload first.",
            expectedVersion: 1 as never,
            actualVersion: 2 as never,
          });
        }
        saved = command.settings;
        version += 1;
        return { settings: saved, version };
      },
    } as unknown as ThemeClient;
    return {
      client,
      saved: () => saved,
      elsewhere: (patch: Partial<ThemeSettings>) => {
        saved = { ...saved, ...patch };
        version += 1;
      },
    };
  }
  const withSize = (theme: ThemeSettings, size: number): ThemeSettings["typography"] => ({
    ...theme.typography,
    ui: { ...theme.typography.ui, size },
  });

  it("saves every change made here onto what another window saved meanwhile", async () => {
    const host = sharedClient();
    const view = mount(host.client);
    await waitFor(() => expect(view.result.current.status).toBe("ready"));
    const { typography } = DEFAULT_THEME_SETTINGS;
    host.elsewhere({
      semanticOverrides: overridesForAccent([], "teal"),
      typography: { ...typography, editor: { ...typography.editor, size: 20 } },
    });

    await act(async () => {
      const first = view.result.current.applyPatch({
        typography: withSize(DEFAULT_THEME_SETTINGS, 17),
      });
      const second = view.result.current.applyPatch({ mode: "dark" });
      expect(await first).toBe(true);
      expect(await second).toBe(true);
    });

    expect(host.saved().typography.ui.size).toBe(17);
    expect(host.saved().typography.editor.size).toBe(20);
    expect(host.saved().mode).toBe("dark");
    expect(host.saved().semanticOverrides).toEqual(overridesForAccent([], "teal"));
    expect(view.result.current.draft).toEqual(host.saved());
    expect(view.result.current.error).toBeUndefined();
  });

  it("keeps another window's accent when a change is made while its save is being read", async () => {
    const host = sharedClient();
    let whileReading: (() => void) | undefined;
    const client = {
      ...host.client,
      bootstrap: async () => {
        const read = await host.client.bootstrap();
        whileReading?.();
        return read;
      },
    } as ThemeClient;
    const view = mount(client);
    await waitFor(() => expect(view.result.current.status).toBe("ready"));
    host.elsewhere({ semanticOverrides: overridesForAccent([], "teal") });

    // As a field does when Enter saves it and leaving it saves it once more.
    const typography = withSize(DEFAULT_THEME_SETTINGS, 17);
    let again: Promise<boolean> | undefined;
    whileReading = () => {
      whileReading = undefined;
      again = view.result.current.applyPatch({ typography });
    };
    await act(async () => {
      expect(await view.result.current.applyPatch({ typography })).toBe(true);
      expect(await again).toBe(true);
    });

    expect(host.saved().typography.ui.size).toBe(17);
    expect(host.saved().semanticOverrides).toEqual(overridesForAccent([], "teal"));
    expect(view.result.current.draft).toEqual(host.saved());
  });

  it("saves the last choice when it goes back on one that is still being saved", async () => {
    const host = sharedClient();
    const view = mount(host.client);
    await waitFor(() => expect(view.result.current.status).toBe("ready"));
    host.elsewhere({ semanticOverrides: overridesForAccent([], "teal") });

    // Undo pressed before the choice it undoes is saved.
    await act(async () => {
      const chosen = view.result.current.applyPatch({ mode: "light" });
      const undone = view.result.current.applyPatch({ mode: DEFAULT_THEME_SETTINGS.mode });
      expect(await chosen).toBe(true);
      expect(await undone).toBe(true);
    });

    expect(host.saved().mode).toBe(DEFAULT_THEME_SETTINGS.mode);
    expect(host.saved().semanticOverrides).toEqual(overridesForAccent([], "teal"));
    expect(view.result.current.draft).toEqual(host.saved());
  });

  it("saves a choice the host could not be reached for with the next one, unless it was cancelled", async () => {
    for (const cancelled of [false, true]) {
      const host = sharedClient();
      let reached = false;
      const client = {
        ...host.client,
        execute: async (command: Parameters<ThemeClient["execute"]>[0]) => {
          if (!reached) throw new Error("The host cannot be reached.");
          return host.client.execute(command);
        },
      } as ThemeClient;
      const view = mount(client);
      await waitFor(() => expect(view.result.current.status).toBe("ready"));
      await act(async () => {
        expect(await view.result.current.applyPatch({ mode: "light" })).toBe(false);
      });
      if (cancelled) act(() => view.result.current.cancel());
      reached = true;
      host.elsewhere({ semanticOverrides: overridesForAccent([], "teal") });

      await act(async () => {
        const typography = withSize(DEFAULT_THEME_SETTINGS, 17);
        expect(await view.result.current.applyPatch({ typography })).toBe(true);
      });

      expect(host.saved().mode).toBe(cancelled ? DEFAULT_THEME_SETTINGS.mode : "light");
      expect(host.saved().typography.ui.size).toBe(17);
      expect(host.saved().semanticOverrides).toEqual(overridesForAccent([], "teal"));
      expect(view.result.current.draft).toEqual(host.saved());
      view.unmount();
    }
  });

  it("shows the accent chosen here when another window had turned Mono on", async () => {
    const host = sharedClient();
    const view = mount(host.client);
    await waitFor(() => expect(view.result.current.status).toBe("ready"));
    host.elsewhere({ style: "mono" });

    await act(async () => {
      const semanticOverrides = overridesForAccent([], "teal");
      expect(await view.result.current.applyPatch({ semanticOverrides })).toBe(true);
    });

    expect(host.saved().style).toBeUndefined();
    expect(host.saved().semanticOverrides).toEqual(overridesForAccent([], "teal"));
  });

  it("resets the whole theme, what another window saved meanwhile included", async () => {
    const host = sharedClient();
    const view = mount(host.client);
    await waitFor(() => expect(view.result.current.status).toBe("ready"));
    host.elsewhere({ mode: "dark" });

    await act(async () => view.result.current.reset());

    await waitFor(() => expect(host.saved()).toEqual(DEFAULT_THEME_SETTINGS));
  });

  it("says so and keeps the choice when other windows never let it be saved", async () => {
    const client = {
      bootstrap: async () => ({ settings: DEFAULT_THEME_SETTINGS, version: 1 }),
      execute: async () => {
        throw new ThemeClientFailure({
          category: "conflict",
          message: "Reload first.",
          expectedVersion: 1 as never,
          actualVersion: 2 as never,
        });
      },
    } as unknown as ThemeClient;
    const view = mount(client);
    await waitFor(() => expect(view.result.current.status).toBe("ready"));

    await act(async () => {
      expect(await view.result.current.applyPatch({ mode: "light" })).toBe(false);
    });

    expect(view.result.current.draft?.mode).toBe("light");
    expect(view.result.current.error).toMatch(/not saved, because another window/);
  });

  it("saves a background on an older host, which refuses what the grounds before it were left with", async () => {
    const remembers = (settings: ThemeSettings) => settings.appBackground.remembered !== undefined;
    const { client, sent } = refusingClient(remembers);
    const view = mount(client);
    await waitFor(() => expect(view.result.current.status).toBe("ready"));

    await act(async () => {
      expect(await view.result.current.applyPatch({ appBackground: flowingAfterPixels })).toBe(
        true,
      );
    });
    expect(view.result.current.settings?.appBackground).toEqual(flowing);
    expect(view.result.current.draft).toEqual(view.result.current.settings);
    expect(view.result.current.error).toBeUndefined();
    expect(view.result.current.status).toBe("ready");

    // The host is known now: the next one goes out once, without the field.
    await act(async () => {
      const next = { mode: "dark", appBackground: flowingAfterPixels } as const;
      expect(await view.result.current.applyPatch(next)).toBe(true);
    });
    expect(sent.map(remembers)).toEqual([true, false, false]);
    expect(view.result.current.settings).toMatchObject({ mode: "dark", appBackground: flowing });
  });

  it("saves a landscape on a host from before Strength, and still what it knows of the others", async () => {
    const strong = (settings: ThemeSettings) =>
      JSON.stringify(settings.appBackground).includes('"strength"');
    const { client, sent } = refusingClient(strong);
    const view = mount(client);
    await waitFor(() => expect(view.result.current.status).toBe("ready"));
    const faint: ThemeSettings["appBackground"] = {
      ...flowing,
      remembered: {
        pixels: { print: { effectCell: 5, effectTones: 8, strength: 40 as never } },
        builtin: { presetId: "soft-glow", print: { effectCell: 3, effectTones: 8 } },
      },
    };

    await act(async () => {
      expect(await view.result.current.applyPatch({ appBackground: faint })).toBe(true);
    });
    expect(view.result.current.settings?.appBackground.remembered).toEqual({
      pixels: { print: { effectCell: 5, effectTones: 8 } },
      builtin: { presetId: "soft-glow", print: { effectCell: 3, effectTones: 8 } },
    });

    // The host is known now: the next one goes out once, without the field.
    await act(async () => {
      const appBackground = { ...DEFAULT_THEME_SETTINGS.appBackground, strength: 40 as never };
      expect(await view.result.current.applyPatch({ appBackground })).toBe(true);
    });
    expect(sent.map(strong)).toEqual([true, false, false]);
    expect(view.result.current.settings?.appBackground).toEqual(
      DEFAULT_THEME_SETTINGS.appBackground,
    );
  });

  it.each([
    ["scenery", { scene: "aurora" }],
    ["picture", { kind: "builtin", presetId: "tide" }],
  ] as const)(
    "puts the %s back that an older host does not have, and says where to update",
    async (_, chosen) => {
      const { client, sent } = refusingClient(
        ({ appBackground }) =>
          appBackground.scene === "aurora" ||
          (appBackground.kind === "builtin" && appBackground.presetId === "tide"),
      );
      const view = mount(client);
      await waitFor(() => expect(view.result.current.status).toBe("ready"));

      await act(async () => {
        const appBackground = { ...DEFAULT_THEME_SETTINGS.appBackground, ...chosen };
        expect(await view.result.current.applyPatch({ appBackground })).toBe(false);
      });
      expect(view.result.current.draft).toEqual(DEFAULT_THEME_SETTINGS);
      expect(view.result.current.error).toMatch(/is older and does not have this background/);

      // Left in the draft, it would have every later change refused with it.
      await act(async () => {
        expect(await view.result.current.applyPatch({ mode: "dark" })).toBe(true);
      });
      expect(sent).toHaveLength(2);
      expect(view.result.current.error).toBeUndefined();
    },
  );

  const pines: ThemeSettings["appBackground"] = {
    ...DEFAULT_THEME_SETTINGS.appBackground,
    scene: "pines",
  };
  const plain: ThemeSettings["appBackground"] = {
    ...DEFAULT_THEME_SETTINGS.appBackground,
    kind: "none",
    previous: { kind: "pixels" },
  };
  const choices: ReadonlyArray<readonly [string, Partial<ThemeSettings>, Partial<ThemeSettings>]> =
    [
      ["None", { appBackground: { ...plain, scene: "pines" } }, { appBackground: plain }],
      ["another setting", { density: "compact" }, { density: "compact" }],
    ];
  it.each(choices)(
    "saves %s chosen before an older host refused a scenery, and every change after it",
    async (_, chosen, expected) => {
      const { client } = refusingClient((theme) => JSON.stringify(theme).includes('"pines"'));
      const view = mount(client);
      await waitFor(() => expect(view.result.current.status).toBe("ready"));

      await act(async () => {
        const first = view.result.current.applyPatch({ appBackground: pines });
        const second = view.result.current.applyPatch(chosen);
        expect(await Promise.all([first, second])).toEqual([false, true]);
      });
      const saved = { ...DEFAULT_THEME_SETTINGS, ...expected };
      expect(view.result.current.settings).toEqual(saved);
      expect(view.result.current.draft).toEqual(saved);
      // The scenery went back, and why stays to be read until the next press.
      expect(view.result.current.error).toMatch(/is older and does not have this background/);

      await act(async () => {
        expect(await view.result.current.applyPatch({ mode: "dark" })).toBe(true);
      });
      expect(view.result.current.settings).toEqual({ ...saved, mode: "dark" });
      expect(view.result.current.error).toBeUndefined();
    },
  );

  it("says nothing more of a change that failed once a later save holds it too", async () => {
    let asked = 0;
    const client = {
      bootstrap: async () => ({ settings: DEFAULT_THEME_SETTINGS, version: 1 }),
      execute: async (command: { readonly settings: ThemeSettings }) => {
        asked += 1;
        if (asked === 1)
          throw new ThemeClientFailure({ category: "unavailable", message: "Not reachable." });
        return { settings: command.settings, version: 1 + asked };
      },
    } as unknown as ThemeClient;
    const view = mount(client);
    await waitFor(() => expect(view.result.current.status).toBe("ready"));

    await act(async () => {
      const first = view.result.current.applyPatch({ density: "compact" });
      const second = view.result.current.applyPatch({ mode: "dark" });
      expect(await Promise.all([first, second])).toEqual([false, true]);
    });
    expect(view.result.current.settings).toMatchObject({ density: "compact", mode: "dark" });
    expect(view.result.current.error).toBeUndefined();
  });

  it("does not call the host older when it is a colour that it refuses", async () => {
    const { client } = refusingClient(({ semanticOverrides }) => semanticOverrides.length > 0);
    const view = mount(client);
    await waitFor(() => expect(view.result.current.status).toBe("ready"));
    // The dark page's own colour, so text in it could not be read there.
    const unreadable = decodeThemeSemanticOverrides([
      { role: "text-primary", color: "#131417", mode: "dark" },
    ]);

    await act(async () => {
      expect(await view.result.current.applyPatch({ semanticOverrides: unreadable })).toBe(false);
      expect(await view.result.current.applyPatch({ appBackground: pines })).toBe(false);
    });
    expect(view.result.current.error).toBe("Theme command is invalid.");
  });

  it("puts a choice back that is refused without that too, so the next one is saved", async () => {
    const saved = { ...DEFAULT_THEME_SETTINGS, appBackground: flowingAfterPixels };
    const { client, sent } = refusingClient(({ density }) => density === "compact", saved);
    const view = mount(client);
    await waitFor(() => expect(view.result.current.status).toBe("ready"));

    await act(async () => {
      expect(await view.result.current.applyPatch({ density: "compact" })).toBe(false);
    });
    expect(sent).toHaveLength(2);
    expect(view.result.current.draft).toEqual(saved);
    expect(view.result.current.error).toBe("Theme command is invalid.");

    await act(async () => {
      expect(await view.result.current.applyPatch({ mode: "dark" })).toBe(true);
    });
    // This host reads the field, so one refusal does not cost the person theirs.
    expect(view.result.current.settings).toEqual({ ...saved, mode: "dark" });
    expect(sent).toHaveLength(3);
  });

  it("hands over the ground as it is drawn, not the retired one it was saved as", async () => {
    const saved: ThemeSettings = {
      ...DEFAULT_THEME_SETTINGS,
      appBackground: {
        ...DEFAULT_THEME_SETTINGS.appBackground,
        kind: "characters",
        scene: "dunes",
      },
    };
    const { client } = refusingClient(() => false, saved);
    const view = mount(client);
    await waitFor(() => expect(view.result.current.status).toBe("ready"));
    const handed = JSON.parse(view.result.current.exportJson() ?? "{}");
    expect(JSON.stringify(handed)).not.toContain("characters");
    expect(JSON.stringify(handed)).toContain('"kind":"pixels"');
  });

  it("asks once, and keeps the choice on the page, when the host cannot be reached", async () => {
    let asked = 0;
    const client = {
      bootstrap: async () => ({ settings: DEFAULT_THEME_SETTINGS, version: 1 }),
      execute: async () => {
        asked += 1;
        throw new ThemeClientFailure({ category: "unavailable", message: "Not reachable." });
      },
    } as unknown as ThemeClient;
    const view = mount(client);
    await waitFor(() => expect(view.result.current.status).toBe("ready"));

    await act(async () => {
      expect(await view.result.current.applyPatch({ appBackground: flowingAfterPixels })).toBe(
        false,
      );
    });
    expect(asked).toBe(1);
    expect(view.result.current.draft?.appBackground).toEqual(flowingAfterPixels);
    expect(view.result.current.error).toBe("Not reachable.");
  });

  it("saves the value pressed, not the draft as it stood before the press", async () => {
    const { client, seen } = versionedClient();
    const view = mount(client);
    await waitFor(() => expect(view.result.current.status).toBe("ready"));

    // `updateDraft` schedules a state update, so a control that takes effect on
    // press cannot save through the draft: it would save the previous value.
    await act(async () => {
      view.result.current.updateDraft({ mode: "light" });
      await view.result.current.applyPatch({ mode: "dark" });
    });

    expect(seen.map((write) => write.mode)).toEqual(["dark"]);
  });
});
