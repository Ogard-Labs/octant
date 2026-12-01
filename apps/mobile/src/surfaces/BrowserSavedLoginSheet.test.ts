// @vitest-environment jsdom
import { createElement, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { act } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { MobileRemoteTransport } from "@octant/client-runtime";
import { ThemeProvider } from "../../design-system/theme";
import { BrowserSavedLoginSheet } from "./BrowserSavedLoginSheet";

vi.mock("react-native", () => vi.importActual("react-native-web"));
vi.mock("expo-blur", () => ({ BlurView: () => null }));
vi.mock("@expo/vector-icons", () => ({ Ionicons: () => null }));
vi.mock("../../design-system", async () => ({
  ...(await import("../../design-system/theme")),
  ...(await import("../../design-system/tokens")),
  ...(await import("../../design-system/tone")),
  ...(await import("../../design-system/GlassChip")),
  ...(await import("../../design-system/GlassSurface")),
}));

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const page = { contextId: id(1), threadId: id(2), mode: "work" as const };
const site = "https://login.example:8443";
const item = {
  store: "onepassword",
  accountId: "a".repeat(26),
  vaultId: "v".repeat(26),
  itemId: "i".repeat(26),
};
const target = {
  ...page,
  projectId: id(3),
  profile: { kind: "project", projectId: id(3) },
  topOrigin: site,
  frame: { kind: "top", origin: site },
};
const metadata = {
  item,
  title: "Fixture login",
  version: 1,
  websiteOrigins: [site],
  storeRevision: "link-1",
};
const grant = {
  kind: "browser-credential-grant",
  grantId: id(5),
  hostSessionId: id(6),
  metadata,
  target,
  scope: { kind: "task", projectId: id(3), threadId: page.threadId, contextId: page.contextId },
  createdAt: "2026-12-01T10:00:00.000Z",
  expiresAt: "2026-12-01T18:00:00.000Z",
};
const roots: Root[] = [];

afterEach(() => {
  while (roots.length > 0) {
    const root = roots.pop();
    act(() => {
      root?.unmount();
    });
  }
  document.body.replaceChildren();
});

function host() {
  const commands: Array<Record<string, unknown>> = [];
  let allowed = false;
  const transport: MobileRemoteTransport = {
    hostId: "00000000-0000-4000-8000-0000000000aa",
    authenticatedFetch: async ({ path, body }) => {
      if (path !== "/api/browser/credential-use") return Response.json({}, { status: 404 });
      const command = JSON.parse(String(body)) as Record<string, unknown>;
      commands.push(command);
      switch (command.kind) {
        case "list-browser-credential-candidates":
          return Response.json({
            kind: "browser-credential-candidates",
            topOrigin: site,
            candidates: [
              { item, accountName: "Personal", vaultName: "Private", title: "Fixture login" },
            ],
            truncated: false,
          });
        case "review-browser-credential":
          return Response.json({
            kind: "browser-credential-review",
            reviewId: id(4),
            metadata,
            target,
            expiresAt: "2026-12-01T10:03:00.000Z",
          });
        case "allow-browser-credential":
          allowed = true;
          return Response.json({ kind: "browser-credential-grants", grants: [grant] });
        case "list-browser-credential-grants":
          return Response.json({
            kind: "browser-credential-grants",
            grants: allowed ? [grant] : [],
          });
        case "prepare-browser-credential-fill":
          return Response.json({
            kind: "browser-credential-fill-review",
            planId: id(8),
            grantId: grant.grantId,
            metadata,
            target,
            usernameLabel: "Email",
            passwordLabel: "Password",
            submissionOrigin: site,
            expiresAt: "2026-12-01T10:03:00.000Z",
          });
        case "confirm-browser-credential-fill":
          return Response.json({
            kind: "browser-credential-fill-outcome",
            planId: id(8),
            status: "filled",
            effect: "completed",
            message: "The selected fields were filled. Sign-in is not confirmed.",
          });
        default:
          return Response.json({
            kind: "browser-credential-fill-outcome",
            planId: id(8),
            status: "authentication-required",
            effect: "completed",
            message: "Complete MFA or CAPTCHA in the page. Sign-in is not confirmed.",
          });
      }
    },
  };
  return { transport, commands };
}

async function render(element: ReactElement) {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  roots.push(root);
  await act(async () => {
    root.render(
      createElement(ThemeProvider, {
        preference: "light",
        surfaceStyle: "flat",
        children: element,
      }),
    );
  });
}

function byTestId(testId: string): HTMLElement {
  const node = document.querySelector(`[data-testid="${testId}"]`);
  if (!(node instanceof HTMLElement)) throw new Error(`No element ${testId}.`);
  return node;
}

async function press(testId: string) {
  await act(async () => {
    byTestId(testId).click();
  });
}

const text = () => document.body.textContent ?? "";

describe("signing in with a saved login from the phone", () => {
  it("names the site, profile and item before Allow, then fills and submits only on separate taps", async () => {
    const { transport, commands } = host();
    await render(
      createElement(BrowserSavedLoginSheet, {
        visible: true,
        onClose: () => undefined,
        transport,
        page,
      }),
    );
    await vi.waitFor(() => expect(text()).toContain(`Saved logins for ${site}`));
    expect(text()).toContain("Fixture login");
    expect(text()).toContain("Private · Personal");
    await press("mobile-saved-login-candidate-0");
    await vi.waitFor(() => expect(text()).toContain("Exact site: https://login.example:8443"));
    expect(text()).toContain("Item: Fixture login");
    expect(text()).toContain("Vault: Private");
    expect(text()).toContain("Account: Personal");
    expect(text()).toContain("Profile: Project");
    expect(text()).toContain("Ends eight hours after you allow it, or when Octant restarts.");
    expect(commands.map((command) => command.kind)).not.toContain("allow-browser-credential");
    await press("mobile-saved-login-allow-task");
    await vi.waitFor(() =>
      expect(commands.at(-1)).toMatchObject({
        kind: "allow-browser-credential",
        reviewId: id(4),
        scope: "task",
        ...page,
      }),
    );
    await press("mobile-saved-login-fill-review-0");
    await vi.waitFor(() => expect(text()).toContain("Fields: Email and Password"));
    expect(text()).toContain(`Submit to: ${site}`);
    expect(commands.map((command) => command.kind)).not.toContain(
      "confirm-browser-credential-fill",
    );
    await press("mobile-saved-login-fill");
    await vi.waitFor(() =>
      expect(text()).toContain("The selected fields were filled. Sign-in is not confirmed."),
    );
    expect(commands.map((command) => command.kind)).not.toContain("submit-browser-credential-fill");
    await press("mobile-saved-login-submit");
    await vi.waitFor(() =>
      expect(text()).toContain("Complete MFA or CAPTCHA in the page. Sign-in is not confirmed."),
    );
    expect(commands.map((command) => command.kind)).toEqual([
      "list-browser-credential-grants",
      "list-browser-credential-candidates",
      "review-browser-credential",
      "allow-browser-credential",
      "prepare-browser-credential-fill",
      "confirm-browser-credential-fill",
      "submit-browser-credential-fill",
    ]);
  });

  it("keeps the review when a new frame hands it the same page again", async () => {
    const { transport, commands } = host();
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    roots.push(root);
    // The panel builds the page anew on every streamed frame, with the same ids.
    const sheet = () =>
      createElement(ThemeProvider, {
        preference: "light",
        surfaceStyle: "flat",
        children: createElement(BrowserSavedLoginSheet, {
          visible: true,
          onClose: () => undefined,
          transport,
          page: { ...page },
        }),
      });
    await act(async () => root.render(sheet()));
    await vi.waitFor(() => expect(text()).toContain(`Saved logins for ${site}`));
    await press("mobile-saved-login-candidate-0");
    await vi.waitFor(() => expect(text()).toContain("Item: Fixture login"));

    await act(async () => root.render(sheet()));
    await act(async () => root.render(sheet()));

    expect(text()).toContain("Item: Fixture login");
    expect(commands.map((command) => command.kind)).toEqual([
      "list-browser-credential-grants",
      "list-browser-credential-candidates",
      "review-browser-credential",
    ]);
  });

  it("revokes a permission it allowed earlier", async () => {
    const allowedEarlier = host();
    const commands = allowedEarlier.commands;
    let revoked = false;
    const transport: MobileRemoteTransport = {
      hostId: allowedEarlier.transport.hostId,
      authenticatedFetch: async (request) => {
        const command = JSON.parse(String(request.body)) as Record<string, unknown>;
        if (
          command.kind !== "list-browser-credential-grants" &&
          command.kind !== "revoke-browser-credential"
        )
          return allowedEarlier.transport.authenticatedFetch(request);
        commands.push(command);
        revoked ||= command.kind === "revoke-browser-credential";
        return Response.json({
          kind: "browser-credential-grants",
          grants: revoked ? [] : [grant],
        });
      },
    };
    await render(
      createElement(BrowserSavedLoginSheet, {
        visible: true,
        onClose: () => undefined,
        transport,
        page,
      }),
    );
    await vi.waitFor(() => expect(text()).toContain("Allowed on this page"));
    await press("mobile-saved-login-revoke-0");
    await vi.waitFor(() => expect(text()).toContain("Login permission revoked."));
    expect(commands.at(-1)).toMatchObject({ kind: "revoke-browser-credential", grantId: id(5) });
  });
});
