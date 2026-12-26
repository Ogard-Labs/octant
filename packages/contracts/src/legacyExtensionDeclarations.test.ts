import { Schema } from "effect";
import { describe, expect, it } from "vitest";
import {
  LegacyCodeToolDeclaration,
  LegacyGroundDeclaration,
  LegacyHomeWidgetDeclaration,
  LegacyThemeDeclaration,
} from "./legacyExtensionDeclarations";

const contribution = {
  id: "check",
  label: "Check account",
  description: "Request an approved account status read.",
  operationIds: ["linear-account-check"],
  savedCommandIds: [],
};
const decode = Schema.decodeUnknownResult(LegacyCodeToolDeclaration, { onExcessProperty: "error" });

describe("historical Code tool declarations", () => {
  it("accepts only existing-operation and saved-binding selectors", () => {
    expect(decode(contribution)._tag).toBe("Success");
    expect(
      decode({
        ...contribution,
        operationIds: [],
        savedCommandIds: ["94000000-0000-4000-8000-000000000001"],
      })._tag,
    ).toBe("Success");
  });
  it.each(["name", "url", "command", "environment", "credentialRef", "accepted"])(
    "refuses an author-supplied %s outside the bounded selectors",
    (field) => {
      expect(decode({ ...contribution, [field]: "not-a-capability" })._tag).toBe("Failure");
    },
  );
  it("refuses empty, repeated, excessive or invalid selectors", () => {
    expect(decode({ ...contribution, operationIds: [] })._tag).toBe("Failure");
    expect(decode({ ...contribution, operationIds: ["check", "check"] })._tag).toBe("Failure");
    expect(
      decode({
        ...contribution,
        operationIds: Array.from({ length: 17 }, (_, value) => `check-${value}`),
      })._tag,
    ).toBe("Failure");
    expect(decode({ ...contribution, savedCommandIds: ["arbitrary-command"] })._tag).toBe(
      "Failure",
    );
  });
});

describe("historical appearance and Home declarations", () => {
  const strict = { onExcessProperty: "error" } as const;
  it("preserves the exact theme fields and refuses extra payloads", () => {
    const theme = { supportedModes: ["dark"], tokens: { dark: { workspace: "#101418" } } };
    const decodeTheme = Schema.decodeUnknownSync(LegacyThemeDeclaration, strict);
    expect(decodeTheme(theme)).toEqual(theme);
    expect(() => decodeTheme({ ...theme, script: "theme.js" })).toThrow();
    expect(() => decodeTheme({ ...theme, supportedModes: ["light"] })).toThrow();
  });

  it("retains character settings with the original bounds", () => {
    const ground = { characterSet: "·•●", characterDensity: 60, characterPattern: "rings" };
    const decodeGround = Schema.decodeUnknownSync(LegacyGroundDeclaration, strict);
    expect(decodeGround(ground)).toEqual(ground);
    expect(() => decodeGround({ ...ground, characterDensity: 101 })).toThrow();
    expect(() => decodeGround({ ...ground, image: "extra" })).toThrow();
  });

  it("requires a widget view and size supported by its read", () => {
    const widget = {
      glyph: "list",
      sizes: ["wide"],
      defaultSize: "wide",
      read: "working-threads",
      view: { piece: "list" },
    };
    const decodeWidget = Schema.decodeUnknownSync(LegacyHomeWidgetDeclaration, strict);
    expect(decodeWidget(widget)).toEqual(widget);
    expect(() => decodeWidget({ ...widget, read: "plan-usage" })).toThrow();
    expect(() => decodeWidget({ ...widget, defaultSize: "large" })).toThrow();
    expect(() => decodeWidget({ ...widget, view: { piece: "list", url: "/" } })).toThrow();
  });
});
