// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { ThemeProvider } from "../../design-system/theme";
import { PrivacySecurityPanel } from "./PrivacySecurityPanel";
import { createUnavailableDeviceIntegrityPort } from "./deviceIntegrityPort";
import { createSecureWindowScreenshotPrivacyPort } from "./deviceProtectionModule";
import { createUnavailableKeyStorageProtectionPort } from "./keyStorageProtectionPort";
import { createUnavailableScreenshotPrivacyPort } from "./screenshotPrivacyPort";

vi.mock("react-native", () => vi.importActual("react-native-web"));
vi.mock("@expo/vector-icons", () => ({ Ionicons: () => null }));
vi.mock("../../design-system", async () => ({
  ...(await import("../../design-system/theme")),
  ...(await import("../../design-system/tokens")),
}));

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

describe("mobile privacy settings", () => {
  it.each(["applied", "unavailable"] as const)(
    "explains the device response (%s) without promising protection if applying fails",
    async (response) => {
      const element = document.createElement("div");
      const root = createRoot(element);
      const screenshotPrivacy = createSecureWindowScreenshotPrivacyPort(
        { setSecureWindow: async () => response, keyStorageProtection: async () => "unknown" },
        "app-switcher-and-recording",
      );
      await act(async () =>
        root.render(
          createElement(ThemeProvider, {
            preference: "light",
            children: createElement(PrivacySecurityPanel, {
              hostHealth: "ready",
              integrity: createUnavailableDeviceIntegrityPort(),
              keyStorage: createUnavailableKeyStorageProtectionPort(),
              screenshotPrivacy,
            }),
          }),
        ),
      );
      const find = (id: string) =>
        element.querySelector<HTMLElement>(`[data-testid="mobile-screenshot-${id}"]`);
      await act(async () => find("hide-recents")?.click());
      expect(find("native-apply")?.textContent).toBe(
        response === "applied"
          ? "Screenshot setting applied."
          : "This device couldn’t apply the screenshot setting.",
      );
      expect(find("coverage") !== null).toBe(response === "applied");
      expect(element.textContent).not.toContain("Native apply");
      act(() => root.unmount());
    },
  );

  it("explains unavailable capture protection before offering a privacy preference", () => {
    const markup = renderToStaticMarkup(
      createElement(ThemeProvider, {
        preference: "light",
        children: createElement(PrivacySecurityPanel, {
          hostHealth: "ready",
          integrity: createUnavailableDeviceIntegrityPort(),
          keyStorage: createUnavailableKeyStorageProtectionPort(),
          screenshotPrivacy: createUnavailableScreenshotPrivacyPort(),
        }),
      }),
    );

    expect(markup).toContain(
      "Screenshot and app-switcher protection is unavailable in this build.",
    );
    expect(markup).not.toContain("Hide in recents");
    expect(markup).not.toContain("Use standard capture");
    expect(markup).not.toContain("Push and recents stay redacted");
  });

  it("on iOS names what the protection covers and that a screenshot is not blocked", () => {
    const markup = renderToStaticMarkup(
      createElement(ThemeProvider, {
        preference: "light",
        children: createElement(PrivacySecurityPanel, {
          hostHealth: "ready",
          integrity: createUnavailableDeviceIntegrityPort(),
          keyStorage: createUnavailableKeyStorageProtectionPort(),
          screenshotPrivacy: createSecureWindowScreenshotPrivacyPort(
            { setSecureWindow: async () => "applied", keyStorageProtection: async () => "unknown" },
            "app-switcher-and-recording",
          ),
        }),
      }),
    );

    expect(markup).toContain("The app switcher and a recorded or mirrored screen show no Octant");
    expect(markup).toContain("iOS cannot block a screenshot");
    expect(markup).not.toContain("Screenshots, screen recordings");
    expect(markup).toContain("Use standard capture");
  });
});
