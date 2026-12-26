import { Schema } from "effect";
import { GuidString } from "./schemaPrimitives";
import {
  HomeWidgetGlyph,
  HomeWidgetRead,
  HomeWidgetSize,
  HomeWidgetView,
  homeWidgetFitsItsRead,
} from "./homeWidgets";
import {
  AppBackgroundCharacterPattern,
  AppBackgroundCharacterSet,
  AppBackgroundPercent,
} from "./theme";

// These component payloads survive in historical extension lifecycle events.
// Keep the original field and value checks for lossless, strict journal replay.

const token = Schema.Trimmed.check(
  Schema.isNonEmpty(),
  Schema.isMaxLength(64),
  Schema.isPattern(/^[a-z][a-z0-9-]*$/),
);
const unique = (values: ReadonlyArray<string>) => new Set(values).size === values.length;

export const LegacyCodeToolDeclaration = Schema.Struct({
  id: token.check(Schema.isMaxLength(16)),
  label: Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(128)),
  description: Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(1024)),
  operationIds: Schema.Array(token).check(Schema.isMaxLength(16), Schema.makeFilter(unique)),
  savedCommandIds: Schema.Array(GuidString).check(
    Schema.isMaxLength(16),
    Schema.makeFilter(unique),
  ),
}).check(
  Schema.makeFilter((value) => value.operationIds.length + value.savedCommandIds.length > 0),
);

const ExtensionThemeColor = Schema.String.check(Schema.isPattern(/^#[0-9a-fA-F]{6}$/));
const ExtensionThemeRole = /^[a-z][a-z0-9-]{0,63}$/;
const ExtensionThemeTokens = Schema.Record(Schema.String, ExtensionThemeColor).check(
  Schema.makeFilter((tokens) => {
    const roles = Object.keys(tokens);
    return roles.length <= 128 && roles.every((role) => ExtensionThemeRole.test(role));
  }),
);
const ExtensionThemeMode = Schema.Literals(["light", "dark"]);

export const LegacyThemeDeclaration = Schema.Struct({
  supportedModes: Schema.Array(ExtensionThemeMode).check(
    Schema.isMinLength(1),
    Schema.isMaxLength(2),
    Schema.makeFilter((modes) => new Set(modes).size === modes.length),
  ),
  tokens: Schema.Struct({
    light: Schema.optional(ExtensionThemeTokens),
    dark: Schema.optional(ExtensionThemeTokens),
  }),
  /** Inks for the application-ground dither, as the built-in presets carry. */
  patternPalette: Schema.optional(
    Schema.Array(ExtensionThemeColor).check(Schema.isMinLength(1), Schema.isMaxLength(6)),
  ),
}).pipe(
  // Colours are given for exactly the modes the theme says it supports.
  Schema.check(
    Schema.makeFilter((theme) =>
      ExtensionThemeMode.literals.every(
        (mode) => theme.supportedModes.includes(mode) === (theme.tokens[mode] !== undefined),
      ),
    ),
  ),
);

export const LegacyGroundDeclaration = Schema.Struct({
  characterSet: AppBackgroundCharacterSet,
  characterDensity: Schema.optional(AppBackgroundPercent),
  characterSpeed: Schema.optional(AppBackgroundPercent),
  characterPattern: Schema.optional(AppBackgroundCharacterPattern),
});

export const LegacyHomeWidgetDeclaration = Schema.Struct({
  glyph: HomeWidgetGlyph,
  sizes: Schema.Array(HomeWidgetSize).check(
    Schema.isMinLength(1),
    Schema.isMaxLength(3),
    Schema.makeFilter((sizes) => new Set(sizes).size === sizes.length),
  ),
  defaultSize: HomeWidgetSize,
  read: HomeWidgetRead,
  view: HomeWidgetView,
}).check(Schema.makeFilter(homeWidgetFitsItsRead));
