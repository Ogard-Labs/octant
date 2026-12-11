// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { MobileRemoteTransport } from "@octant/client-runtime";
import { ThemeProvider } from "../../design-system/theme";
import { DesktopSettingsPanel } from "./DesktopSettingsPanel";

vi.mock("react-native", () => vi.importActual("react-native-web"));
vi.mock("expo-blur", () => ({ BlurView: () => null }));
vi.mock("@expo/vector-icons", () => ({ Ionicons: () => null }));
vi.mock("../../design-system", async () => ({
  ...(await import("../../design-system/theme")),
  ...(await import("../../design-system/tokens")),
  ...(await import("../../design-system/GlassChip")),
}));

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const projectId = "65000000-0000-4000-8000-000000000010";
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

function createTransport(options?: {
  readonly actsAsHostPerson?: boolean;
  readonly initialCap?: number | undefined;
  readonly initialRecipe?: unknown;
  readonly refuseSpendCap?: boolean;
}) {
  let cap: number | undefined = options?.initialCap ?? 5_000;
  let version = 1;
  let recipe: unknown = options?.initialRecipe;
  const requests: Array<{ method: string; path: string; body: unknown }> = [];

  const transport: MobileRemoteTransport = {
    hostId: "host-1",
    authenticatedFetch: async ({ method, path, body }) => {
      const parsed: unknown = typeof body === "string" ? JSON.parse(body) : undefined;
      requests.push({ method, path, body: parsed });
      if (path === "/api/remote/session") {
        return Response.json({
          actsAsHostPerson: options?.actsAsHostPerson !== false,
          accessLevel: options?.actsAsHostPerson === false ? "read-only" : "full",
          admittedBy: options?.actsAsHostPerson === false ? "hub" : "host-person",
        });
      }
      if (path === "/api/projects/bootstrap") {
        return Response.json({
          active: [
            {
              id: projectId,
              name: "Octant Repo",
              type: "code",
              lifecycle: "active",
              pinned: false,
              rank: "1/1",
              createdAt: "2026-12-01T00:00:00.000Z",
              updatedAt: "2026-12-01T00:00:00.000Z",
              version,
              binding: { canonicalRoot: "/repo/octant" },
              bindingRevisionId: "65000000-0000-4000-8000-000000000099",
              codeAccessPersistence: "current-session",
              ...(recipe === undefined ? {} : { desktopRecipe: recipe }),
            },
          ],
          archived: [],
          availability: [],
          memory: [],
        });
      }
      if (path === "/api/projects/commands") {
        const command = parsed as { readonly recipe?: unknown };
        recipe = command.recipe === null ? undefined : command.recipe;
        version += 1;
        return Response.json({
          kind: "code-project-desktop-recipe-changed",
          project: {
            id: projectId,
            name: "Octant Repo",
            type: "code",
            lifecycle: "active",
            pinned: false,
            rank: "1/1",
            createdAt: "2026-12-01T00:00:00.000Z",
            updatedAt: "2026-12-01T00:00:00.000Z",
            version,
            binding: { canonicalRoot: "/repo/octant" },
            bindingHistory: [
              {
                revisionId: "65000000-0000-4000-8000-000000000099",
                revision: 1,
                currentBinding: { canonicalRoot: "/repo/octant" },
                actor: { kind: "local-user", actorId: "65000000-0000-4000-8000-000000000088" },
                changedAt: "2026-12-01T00:00:00.000Z",
              },
            ],
            codeAccessPersistence: "current-session",
            ...(recipe === undefined ? {} : { desktopRecipe: recipe }),
          },
        });
      }
      if (path === "/api/code/desktops") {
        const req = parsed as { readonly kind: string; readonly monthlyCapUsdCents?: number };
        if (req.kind === "spend" || req.kind === "set-spend-cap") {
          if (options?.refuseSpendCap === true) {
            return Response.json({ status: "refused", reason: "spend-cap-local-only" });
          }
          if (req.kind === "set-spend-cap") cap = req.monthlyCapUsdCents;
          return Response.json({
            status: "spend",
            summary: {
              month: "2026-12",
              spentUsdCents: 150,
              ...(cap === undefined ? {} : { monthlyCapUsdCents: cap }),
            },
          });
        }
        if (req.kind === "recipe-providers") {
          return Response.json({
            status: "recipe-providers",
            providers: [
              {
                providerId: "e2b",
                displayName: "E2B cloud desktop",
                locality: "cloud",
                billed: true,
              },
              {
                providerId: "cua-spaces",
                displayName: "Cua Spaces",
                locality: "host-local",
                billed: false,
                daemon: true,
                placements: [
                  {
                    placementId: "this-computer",
                    displayName: "This computer",
                    locality: "host-local",
                    billed: false,
                  },
                ],
              },
            ],
          });
        }
        if (req.kind === "recipe-key") {
          return Response.json({ status: "recipe-key", key: "none", store: "available" });
        }
      }
      return new Response("Not found", { status: 404 });
    },
  };
  return { transport, requests };
}

async function flush() {
  for (let i = 0; i < 6; i += 1) {
    await act(async () => {
      await Promise.resolve();
    });
  }
}

async function mount(props: {
  readonly transport: MobileRemoteTransport;
  readonly actsAsHostPerson?: boolean;
}) {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  roots.push(root);
  await act(async () => {
    root.render(
      createElement(ThemeProvider, {
        preference: "light",
        children: createElement(DesktopSettingsPanel, props),
      }),
    );
  });
  await flush();
  return container;
}

function setInputValue(input: HTMLInputElement, value: string) {
  const descriptor = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value");
  descriptor?.set?.call(input, value);
  input.dispatchEvent(new Event("input", { bubbles: true }));
}

describe("DesktopSettingsPanel", () => {
  it("hides desktop spend cap and recipe controls for restricted or hub-introduced devices", async () => {
    const { transport, requests } = createTransport({ actsAsHostPerson: false });
    const container = await mount({ transport, actsAsHostPerson: false });
    expect(container.querySelector('[data-testid="mobile-desktop-settings"]')).toBeNull();
    expect(requests).toEqual([]);
  });

  it("reads, updates, and clears the monthly spend cap and saves a Project desktop recipe from a Full paired phone", async () => {
    const { transport, requests } = createTransport({ initialCap: 5_000 });
    const container = await mount({ transport, actsAsHostPerson: true });

    expect(
      container.querySelector('[data-testid="mobile-desktop-spend-status"]')?.textContent,
    ).toBe("$1.50 of $50.00 counted this month (UTC).");

    const capInput = container.querySelector(
      '[data-testid="mobile-desktop-spend-cap-input"]',
    ) as HTMLInputElement;
    await act(async () => {
      setInputValue(capInput, "20");
    });
    const saveCap = container.querySelector(
      '[data-testid="mobile-desktop-spend-cap-save"]',
    ) as HTMLElement;
    await act(async () => {
      saveCap.click();
    });
    await flush();

    expect(requests).toContainEqual({
      method: "POST",
      path: "/api/code/desktops",
      body: { kind: "set-spend-cap", monthlyCapUsdCents: 2_000 },
    });
    expect(
      container.querySelector('[data-testid="mobile-desktop-spend-status"]')?.textContent,
    ).toBe("$1.50 of $20.00 counted this month (UTC).");

    // Configure an E2B recipe with allowed outbound network, hourly cost, and key.
    await act(async () => {
      (
        container.querySelector('[data-testid="mobile-desktop-network-allow"]') as HTMLElement
      ).click();
    });
    await act(async () => {
      setInputValue(
        container.querySelector('[data-testid="mobile-desktop-hourly-cost"]') as HTMLInputElement,
        "0.40",
      );
      setInputValue(
        container.querySelector('[data-testid="mobile-desktop-recipe-key"]') as HTMLInputElement,
        "e2b_mobile_secret",
      );
    });
    await act(async () => {
      (
        container.querySelector('[data-testid="mobile-desktop-recipe-save"]') as HTMLElement
      ).click();
    });
    await flush();

    expect(requests).toContainEqual({
      method: "POST",
      path: "/api/projects/commands",
      body: {
        kind: "change-code-project-desktop-recipe",
        projectId,
        expectedVersion: 1,
        recipe: {
          providerId: "e2b",
          screen: { width: 1280, height: 800 },
          network: "allow",
          leaseMinutes: 30,
          maximumLeaseMinutes: 240,
          idleMinutes: 15,
          hourlyCostUsdCents: 40,
        },
        key: { action: "enter", key: "e2b_mobile_secret" },
      },
    });
    // The entered API key is cleared immediately after save and never kept in the field.
    expect(
      (container.querySelector('[data-testid="mobile-desktop-recipe-key"]') as HTMLInputElement)
        .value,
    ).toBe("");
    // Switching from an allow-network recipe to a placed provider refuses silently dropping network.
    await act(async () => {
      (
        container.querySelector('[data-testid="mobile-desktop-provider-cua-spaces"]') as HTMLElement
      ).click();
    });
    expect(
      container.querySelector('[data-testid="mobile-desktop-network-error"]')?.textContent,
    ).toContain("does not allow outbound network");
  });

  it("clears and omits an entered API key when switching to a keyless provider before saving", async () => {
    const { transport, requests } = createTransport({ initialCap: 5_000 });
    const container = await mount({ transport, actsAsHostPerson: true });

    await act(async () => {
      setInputValue(
        container.querySelector('[data-testid="mobile-desktop-recipe-key"]') as HTMLInputElement,
        "e2b_typed_before_switch",
      );
    });
    await act(async () => {
      (
        container.querySelector('[data-testid="mobile-desktop-provider-cua-spaces"]') as HTMLElement
      ).click();
    });
    await act(async () => {
      (
        container.querySelector('[data-testid="mobile-desktop-recipe-save"]') as HTMLElement
      ).click();
    });
    await flush();

    const saveCommand = requests.find((entry) => entry.path === "/api/projects/commands");
    expect(saveCommand?.body).toEqual({
      kind: "change-code-project-desktop-recipe",
      projectId,
      expectedVersion: 1,
      recipe: {
        providerId: "cua-spaces",
        placementId: "this-computer",
        screen: { width: 1280, height: 800 },
        network: "none",
        leaseMinutes: 30,
        maximumLeaseMinutes: 240,
        idleMinutes: 15,
      },
    });
  });
});
