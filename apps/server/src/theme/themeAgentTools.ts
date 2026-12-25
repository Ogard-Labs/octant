import {
  ThemePresetId,
  ThemeSemanticOverrides,
  type ProviderExecutionPolicy,
  type ThemeBootstrap,
  type ThemeCommand,
  type ThemeCommandResult,
  type ThemeSettings,
} from "@octant/contracts";
import { THEME_PRESETS, type ThemePreset } from "@octant/theme";
import { decideProfileToolConstraint, isToolAllowedByAllowlist } from "@octant/domain";
import type {
  PlatformThemeHostPort,
  PlatformToolHostPort,
} from "@octant/plugin-host/ports/platform-tools";
import {
  THEME_TOOL_DEFINITION,
  THEME_TOOL_NAME,
  builtinThemeToolPlugin,
  composeBuiltinPlatformToolSet,
} from "@octant/plugin-host/platform-tools";
import { Schema } from "effect";
import type { AppManagedToolSet } from "../providers/appManagedToolSet";

const decodeThemePresetId = Schema.decodeUnknownSync(ThemePresetId);
const decodeThemeSemanticOverrides = Schema.decodeUnknownSync(ThemeSemanticOverrides);

export { THEME_TOOL_DEFINITION, THEME_TOOL_NAME };

const COLOR_ROLE_GUIDE = [
  "workspace (main background)",
  "surface (card/elevated panels)",
  "surface-subtle (secondary panels)",
  "text-strong (titles and headings; follows text-primary when only that is set)",
  "text-primary (reading ink for body text)",
  "text-secondary (muted ink)",
  "text-faint (placeholders and disabled text)",
  "accent (primary action / ring color)",
  "border (hairline borders)",
  "palette-orange / palette-teal / palette-pink / palette-purple / palette-green / palette-blue (Project and tag colours; charts keep their own series)",
];

export interface ThemeAgentToolDeps {
  readonly readPosture?: () => ProviderExecutionPolicy | undefined;
  /** Whether the turn's thread runs under Strict; absent reads as Strict. */
  readonly readStrict?: () => boolean;
  readonly bootstrap: () => ThemeBootstrap;
  readonly execute: (command: ThemeCommand) => ThemeCommandResult;
  readonly contributedThemes?: () => ReadonlyArray<ThemePreset>;
  readonly askConfirm?: (
    summary: string,
    signal?: AbortSignal,
  ) => Promise<"approved" | "denied" | "cancelled" | "expired" | "unavailable">;
  readonly onChanged?: () => void;
  readonly toolConstraints?: ReadonlyArray<string>;
  readonly profileDisplayName?: string;
}

/** Host-side capability adapter for `PlatformThemeHostPort`. */
export function createThemeHostPort(deps: ThemeAgentToolDeps): PlatformThemeHostPort {
  return {
    read: () => {
      const boot = deps.bootstrap();
      const contributed = deps.contributedThemes?.() ?? [];
      const available = [
        ...THEME_PRESETS.map((theme) => ({
          id: theme.id,
          name: theme.displayName,
          source: "built-in" as const,
        })),
        ...contributed.map((theme) => ({
          id: theme.id,
          name: theme.displayName,
          source: "plugin" as const,
        })),
      ];
      return {
        status: "read",
        active: boot.settings,
        version: boot.version,
        themes: available,
        colorRoles: COLOR_ROLE_GUIDE,
      };
    },
    set: async ({ themeId, appearance, semanticOverrides, clearOverrides }) => {
      const boot = deps.bootstrap();
      const current = boot.settings;
      let overrides: ThemeSettings["semanticOverrides"] | undefined;
      if (semanticOverrides !== undefined) {
        try {
          overrides = decodeThemeSemanticOverrides(
            semanticOverrides.map((entry) => ({
              role: entry.tokenId,
              color: entry.value,
              ...(entry.mode === undefined ? {} : { mode: entry.mode }),
            })),
          );
        } catch {
          return {
            status: "refused",
            error: "invalid-input",
            message: "semanticOverrides must use valid role names and hex colors (#rrggbb).",
          };
        }
      }
      let lightPresetId = current.lightPresetId;
      let darkPresetId = current.darkPresetId;
      if (themeId !== undefined) {
        let nextPresetId: ThemePresetId;
        try {
          nextPresetId = decodeThemePresetId(themeId);
        } catch {
          return {
            status: "refused",
            error: "invalid-input",
            message: "themeId is invalid.",
          };
        }
        const allPresets = [...THEME_PRESETS, ...(deps.contributedThemes?.() ?? [])];
        const matchedPreset = allPresets.find(
          (preset) => String(preset.id) === String(nextPresetId),
        );
        if (matchedPreset === undefined) {
          return {
            status: "refused",
            error: "unknown-theme",
            message: `Unknown themeId "${themeId}". Call read first to list available theme ids.`,
          };
        }
        const targetMode = appearance ?? current.mode;
        const supportsLight = matchedPreset.supportedModes.includes("light");
        const supportsDark = matchedPreset.supportedModes.includes("dark");
        if (targetMode === "light" && supportsLight) {
          lightPresetId = nextPresetId;
        } else if (targetMode === "dark" && supportsDark) {
          darkPresetId = nextPresetId;
        } else {
          if (supportsLight) lightPresetId = nextPresetId;
          if (supportsDark) darkPresetId = nextPresetId;
        }
      }
      const nextSettings: ThemeSettings = {
        ...current,
        ...(lightPresetId === undefined ? {} : { lightPresetId }),
        ...(darkPresetId === undefined ? {} : { darkPresetId }),
        ...(appearance === undefined ? {} : { mode: appearance }),
        ...(clearOverrides
          ? { semanticOverrides: [] }
          : overrides === undefined
            ? {}
            : { semanticOverrides: overrides }),
      };
      try {
        const result = deps.execute({
          kind: "update-theme-settings",
          expectedVersion: boot.version,
          settings: nextSettings,
        });
        deps.onChanged?.();
        return {
          status: "updated",
          theme: { settings: result.settings, version: result.version },
        };
      } catch (error) {
        return {
          status: "refused",
          error: "theme-update-failed",
          message: error instanceof Error ? error.message : "Could not apply theme settings.",
        };
      }
    },
  };
}

export function createThemeAgentTools(deps: ThemeAgentToolDeps): AppManagedToolSet {
  const allowlist = deps.toolConstraints ?? [];
  const port: PlatformToolHostPort = {
    turn: {
      mode: "code",
      inPlan: () => deps.readPosture?.() === "plan",
      fullAccess: () => deps.readPosture?.() === "full-access",
      ...(deps.readStrict === undefined ? {} : { strict: deps.readStrict }),
      allowed: () => true,
    },
    ...(deps.askConfirm === undefined ? {} : { confirm: deps.askConfirm }),
    theme: createThemeHostPort(deps),
  };
  const set = composeBuiltinPlatformToolSet({
    plugins: [builtinThemeToolPlugin],
    port,
    allowTool: (name) => isToolAllowedByAllowlist(allowlist, name),
  });
  return {
    definitions: set.definitions,
    execute: async ({ name, inputJson, signal }) => {
      const profile = decideProfileToolConstraint({
        toolId: THEME_TOOL_NAME,
        toolConstraints: allowlist,
        profileDisplayName: deps.profileDisplayName ?? "the bound profile",
      });
      if (profile.status === "refused") {
        return {
          result: { error: "profile-tool-refused", message: profile.reason },
          isError: true,
        };
      }
      const outcome = await set.execute({
        name,
        inputJson,
        ...(signal === undefined ? {} : { signal }),
      });
      return {
        result: outcome.result,
        isError: outcome.isError === true,
      };
    },
  };
}
