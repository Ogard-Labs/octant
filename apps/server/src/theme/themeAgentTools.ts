import {
  ThemePresetId,
  ThemeSemanticOverrides,
  type ProviderExecutionPolicy,
  type ProviderToolDefinition,
  type ThemeBootstrap,
  type ThemeCommandResult,
  type ThemeSettings,
} from "@octant/contracts";
import { THEME_PRESETS, type ThemePreset } from "@octant/theme";
import { decideProfileToolConstraint, isToolAllowedByAllowlist } from "@octant/domain";
import { Schema } from "effect";
import { withToolFamilyHelp, type AppManagedToolSet } from "../providers/appManagedToolSet";

const decodeThemePresetId = Schema.decodeUnknownSync(ThemePresetId);
const decodeThemeSemanticOverrides = Schema.decodeUnknownSync(ThemeSemanticOverrides);

export const THEME_TOOL_NAME = "octant_theme";

export const THEME_TOOL_DEFINITION: ProviderToolDefinition = {
  name: THEME_TOOL_NAME,
  description:
    "Read Octant's current theme, available built-in/plugin themes, and color token roles, or restyle Octant (only when the person asks) by switching themeId, appearance (light/dark/system), or validated semantic color overrides. read is Plan-safe; set is refused in Plan and asks below Full access.",
  inputSchema: {
    type: "object",
    properties: {
      operation: { type: "string", enum: ["help", "read", "set"] },
      themeId: { type: "string", maxLength: 128 },
      appearance: { type: "string", enum: ["light", "dark", "system"] },
      semanticOverrides: {
        type: "array",
        items: {
          type: "object",
          properties: {
            tokenId: { type: "string", maxLength: 64 },
            value: { type: "string", maxLength: 64 },
            mode: { type: "string", enum: ["light", "dark"] },
          },
          required: ["tokenId", "value"],
        },
        maxItems: 40,
      },
      clearOverrides: { type: "boolean" },
    },
    required: ["operation"],
    additionalProperties: false,
  },
};

const COLOR_ROLE_GUIDE = [
  "workspace (main background)",
  "surface (card/elevated panels)",
  "surface-subtle (secondary panels)",
  "text-primary (main ink)",
  "text-secondary (muted ink)",
  "accent (primary action / ring color)",
  "border (hairline borders)",
  "palette-orange / palette-teal / palette-pink / palette-purple / palette-green / palette-blue (chart & tag series)",
];

const HELP = [
  "read: returns active theme settings, version, built-in and plugin theme IDs, and semantic color role names (Plan-safe). Always call read before set.",
  "set { themeId?, appearance?, semanticOverrides?, clearOverrides? }: switch Octant's theme or appearance (light/dark/system) or apply contrast-validated semantic color overrides. Use only when the person asks to restyle Octant. Refused in Plan; asks below Full access.",
].join("\n");

export interface ThemeAgentToolDeps {
  readonly readPosture?: () => ProviderExecutionPolicy | undefined;
  readonly bootstrap: () => ThemeBootstrap;
  readonly execute: (command: unknown) => ThemeCommandResult;
  readonly contributedThemes?: () => ReadonlyArray<ThemePreset>;
  readonly askConfirm?: (
    summary: string,
    signal?: AbortSignal,
  ) => Promise<"approved" | "denied" | "cancelled" | "expired" | "unavailable">;
  readonly onChanged?: () => void;
  readonly toolConstraints?: ReadonlyArray<string>;
  readonly profileDisplayName?: string;
}

function fail(error: string, message?: string) {
  return { result: { error, ...(message === undefined ? {} : { message }) }, isError: true };
}

function ok(result: unknown) {
  return { result, isError: false };
}

export function createThemeAgentTools(deps: ThemeAgentToolDeps): AppManagedToolSet {
  const allowlist = deps.toolConstraints ?? [];
  const tools: AppManagedToolSet = {
    definitions: isToolAllowedByAllowlist(allowlist, THEME_TOOL_NAME)
      ? [THEME_TOOL_DEFINITION]
      : [],
    execute: async ({ name, inputJson, signal }) => {
      if (signal?.aborted) return fail("tool-interrupted");
      if (name !== THEME_TOOL_NAME) return fail("tool-unavailable");
      const profile = decideProfileToolConstraint({
        toolId: THEME_TOOL_NAME,
        toolConstraints: allowlist,
        profileDisplayName: deps.profileDisplayName ?? "the bound profile",
      });
      if (profile.status === "refused") return fail("profile-tool-refused", profile.reason);

      let parsed: unknown;
      try {
        parsed = JSON.parse(inputJson);
      } catch {
        return fail("invalid-input", "Tool input must be a JSON object.");
      }
      if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
        return fail("invalid-input", "Tool input must be a JSON object.");
      }
      const fields = parsed as Record<string, unknown>;

      if (fields.operation === "read") {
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
        return ok({
          status: "read",
          active: boot.settings,
          version: boot.version,
          themes: available,
          colorRoles: COLOR_ROLE_GUIDE,
        });
      }

      if (fields.operation === "set") {
        const posture = deps.readPosture?.();
        if (posture === "plan") {
          return fail("plan-mode-read-only", "Plan mode cannot change Octant's theme.");
        }
        const boot = deps.bootstrap();
        const current = boot.settings;
        const themeId =
          typeof fields.themeId === "string" && fields.themeId.trim().length > 0
            ? fields.themeId.trim()
            : undefined;
        const appearance =
          fields.appearance === "light" ||
          fields.appearance === "dark" ||
          fields.appearance === "system"
            ? fields.appearance
            : undefined;
        if (fields.appearance !== undefined && appearance === undefined) {
          return fail("invalid-input", 'appearance must be "light", "dark", or "system".');
        }
        const clearOverrides = fields.clearOverrides === true;
        let overrides: ThemeSettings["semanticOverrides"] | undefined;
        if (fields.semanticOverrides !== undefined) {
          if (!Array.isArray(fields.semanticOverrides) || fields.semanticOverrides.length > 40) {
            return fail(
              "invalid-input",
              "semanticOverrides must be an array of at most 40 entries.",
            );
          }
          const parsedOverrides: Array<{
            readonly tokenId: string;
            readonly value: string;
            readonly mode?: "light" | "dark";
          }> = [];
          for (const entry of fields.semanticOverrides) {
            if (typeof entry !== "object" || entry === null || Array.isArray(entry)) {
              return fail("invalid-input", "Each semanticOverride must be an object.");
            }
            const rec = entry as Record<string, unknown>;
            if (
              typeof rec.tokenId !== "string" ||
              rec.tokenId.trim().length === 0 ||
              typeof rec.value !== "string" ||
              rec.value.trim().length === 0 ||
              (rec.mode !== undefined && rec.mode !== "light" && rec.mode !== "dark")
            ) {
              return fail(
                "invalid-input",
                "Each semanticOverride requires tokenId and value (optional mode: light|dark).",
              );
            }
            parsedOverrides.push({
              tokenId: rec.tokenId.trim(),
              value: rec.value.trim(),
              ...(rec.mode === undefined ? {} : { mode: rec.mode }),
            });
          }
          try {
            overrides = decodeThemeSemanticOverrides(
              parsedOverrides.map((entry) => ({
                role: entry.tokenId,
                value: entry.value,
                ...(entry.mode === undefined ? {} : { mode: entry.mode }),
              })),
            );
          } catch {
            return fail(
              "invalid-input",
              "semanticOverrides must use valid role names and hex colors (#rrggbb).",
            );
          }
        }
        if (
          themeId === undefined &&
          appearance === undefined &&
          overrides === undefined &&
          !clearOverrides
        ) {
          return fail(
            "invalid-input",
            "set requires at least one of themeId, appearance, semanticOverrides, or clearOverrides.",
          );
        }
        if (posture !== "full-access") {
          if (deps.askConfirm === undefined) {
            return fail(
              "approval-unavailable",
              "Human confirmation is required to change Octant's theme.",
            );
          }
          const changes: string[] = [];
          if (themeId !== undefined) changes.push(`theme=${themeId}`);
          if (appearance !== undefined) changes.push(`appearance=${appearance}`);
          if (overrides !== undefined) changes.push(`${overrides.length} color override(s)`);
          if (clearOverrides) changes.push("clear color overrides");
          const answer = await deps.askConfirm(
            `Apply Octant theme change (${changes.join(", ")})?`,
            signal,
          );
          if (answer !== "approved") {
            return fail(
              `theme-approval-${answer}`,
              answer === "denied" ? "The person declined." : "Not approved.",
            );
          }
        }
        const nextSettings: ThemeSettings = {
          ...current,
          ...(themeId === undefined ? {} : { presetId: decodeThemePresetId(themeId) }),
          ...(appearance === undefined ? {} : { mode: appearance }),
          ...(clearOverrides
            ? { semanticOverrides: [] }
            : overrides === undefined
              ? {}
              : { semanticOverrides: overrides }),
        };
        try {
          const result = deps.execute({
            kind: "replace-theme-settings",
            expectedVersion: boot.version,
            settings: nextSettings,
          });
          deps.onChanged?.();
          return ok({ status: "applied", settings: result.settings, version: result.version });
        } catch (error) {
          return fail(
            "theme-update-failed",
            error instanceof Error ? error.message : "Could not apply theme settings.",
          );
        }
      }

      return fail("invalid-input", 'operation must be "read", "set", or "help".');
    },
  };
  return withToolFamilyHelp(tools, { [THEME_TOOL_NAME]: HELP });
}
