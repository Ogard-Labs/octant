// @vitest-environment jsdom
import { createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { act } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { MobileRemoteTransport } from "@octant/client-runtime";
import type { BiometricAuthenticator } from "../security/BiometricGate";
import { ThemeProvider } from "../../design-system/theme";
import { catalogueFor } from "../language/catalogues";
import { APP_LANGUAGES } from "../language/languages";
import { ThreadSecretCards } from "./ThreadSecretCard";

vi.mock("react-native", () => vi.importActual("react-native-web"));
vi.mock("expo-blur", () => ({ BlurView: () => null }));
vi.mock("expo-local-authentication", () => ({}));
vi.mock("expo-clipboard", () => ({ setStringAsync: vi.fn(async () => true) }));
vi.mock("@expo/vector-icons", () => ({
  Ionicons: (props: { readonly name: string }) => createElement("i", { "data-icon": props.name }),
}));
vi.mock("../../design-system", async () => ({
  ...(await import("../../design-system/theme")),
  ...(await import("../../design-system/tokens")),
  ...(await import("../../design-system/GlassChip")),
}));

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const threadId = "00000000-0000-4000-8000-000000000020";
const ID = "00000000-0000-4000-8000-000000000030";
const REMEMBERED = "00000000-0000-4000-8000-000000000031";
const card = {
  id: ID,
  threadId,
  name: "DEPLOY_TOKEN",
  label: "Deploy token",
  kind: "token",
  reason: "Publish the preview build.",
  delivery: "file",
  fields: [{ name: "DEPLOY_TOKEN", label: "Deploy token", secret: true }],
  lifetimes: ["this-turn", "24-hours", "remember"],
  defaultLifetime: "24-hours",
  sources: ["pasted"],
  remembered: [],
  state: "pending",
};
const roots: Root[] = [];

afterEach(() => {
  while (roots.length > 0) {
    const root = roots.pop();
    act(() => root?.unmount());
  }
  document.body.replaceChildren();
});

async function show(
  over: Record<string, unknown> = {},
  reply: () => Response = () => Response.json({ status: "accepted" }),
  confirmed: "confirmed" | "denied" = "confirmed",
) {
  const answers: unknown[] = [];
  const transport: MobileRemoteTransport = {
    hostId: "00000000-0000-4000-8000-0000000000aa",
    authenticatedFetch: async ({ body }) => {
      const sent = JSON.parse(String(body)) as { kind: string; answer?: unknown };
      if (sent.kind === "answer") {
        answers.push(sent.answer);
        return reply();
      }
      return Response.json({ requests: [{ ...card, ...over }], active: [] });
    },
  };
  const authenticator: BiometricAuthenticator = {
    hasDeviceCredential: vi.fn(async () => true),
    authenticate: vi.fn(async () => confirmed),
  };
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  roots.push(root);
  await act(async () => {
    root.render(
      createElement(ThemeProvider, {
        preference: "light",
        surfaceStyle: "flat",
        children: createElement(ThreadSecretCards, {
          transport,
          authenticator,
          threadId,
          refreshIntervalMs: 60_000,
        }),
      }),
    );
  });
  const input = (label = "Deploy token") =>
    container.querySelector<HTMLInputElement>(`input[aria-label="${label}"]`);
  return {
    container,
    answers,
    authenticator,
    input,
    type: async (value: string, label?: string) =>
      act(async () => {
        const target = input(label);
        if (target === null) throw new Error("No such field.");
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(
          target,
          value,
        );
        target.dispatchEvent(new Event("input", { bubbles: true }));
      }),
    press: async (label: string) =>
      act(async () => {
        const target = [
          ...container.querySelectorAll<HTMLElement>('[role="button"], [role="radio"]'),
        ].find((node) => node.textContent?.trim() === label);
        if (target === undefined) throw new Error(`No ${label}.`);
        target.click();
      }),
  };
}

describe("a secret's card on the phone", () => {
  it.each([
    ["saved", "Deploy token · Saved securely"],
    ["declined", "Deploy token · Declined"],
  ])("keeps a quiet row for a card that was %s, with nothing to answer", async (state, text) => {
    const view = await show({ state });
    expect(view.container.textContent).toBe(text);
    expect(view.input()).toBeNull();
  });

  it("masks the value, sends it exactly as typed after the phone's own confirmation, and clears it", async () => {
    const view = await show();
    expect(view.container.textContent).toContain("Deploy token");
    expect(view.container.textContent).toContain("Publish the preview build.");
    expect(view.container.querySelector('[data-icon="key-outline"]')).not.toBeNull();
    expect(view.input()?.type).toBe("password");
    await view.type(" private value ");
    await view.press("This turn");
    await view.press("Save securely");
    expect(view.authenticator.authenticate).toHaveBeenCalledOnce();
    expect(view.answers).toEqual([
      {
        id: ID,
        action: "save",
        lifetime: "this-turn",
        fields: [{ name: "DEPLOY_TOKEN", source: "pasted", value: " private value " }],
      },
    ]);
    expect(view.input()?.value).toBe("");
  });

  it.each([
    ["Deploy token", "Paste token"],
    ["Password", "Enter password"],
    ["Search API key", "Paste key"],
    ["Verification code", "Enter code"],
    ["Client secret", "Enter value"],
  ])("says in an empty %s field what goes there", async (label, hint) => {
    const view = await show({ fields: [{ name: "DEPLOY_TOKEN", label, secret: true }] });
    expect(view.input(label)?.placeholder).toBe(hint);
  });

  it("asks for a value in a field that shows what is typed, and lets the agent's hint go first", async () => {
    const view = await show({
      name: "SERVICE",
      fields: [
        { name: "EMAIL", label: "Email", secret: false },
        { name: "PASSWORD", label: "Password", placeholder: "At least 12 letters", secret: true },
      ],
    });
    expect(view.input("Email")?.placeholder).toBe("Enter value");
    expect(view.input("Password")?.placeholder).toBe("At least 12 letters");
  });

  it("sends nothing without the confirmation, and keeps what was typed", async () => {
    const view = await show({}, undefined, "denied");
    await view.type("private-value");
    await view.press("Save securely");
    expect(view.answers).toEqual([]);
    expect(view.input()?.value).toBe("private-value");
  });

  it("declines without a confirmation", async () => {
    const view = await show();
    await view.press("Decline");
    expect(view.authenticator.authenticate).not.toHaveBeenCalled();
    expect(view.answers).toEqual([{ id: ID, action: "decline" }]);
  });

  it("offers a remembered value and drops what was typed for it", async () => {
    const view = await show({
      sources: ["pasted", "remembered"],
      remembered: [{ id: REMEMBERED, name: "DEPLOY_TOKEN", source: "pasted" }],
    });
    await view.type("discarded");
    await view.press("Remembered DEPLOY_TOKEN");
    await view.press("Save securely");
    expect(view.answers).toMatchObject([
      { fields: [{ name: "DEPLOY_TOKEN", source: "remembered", rememberedId: REMEMBERED }] },
    ]);
    await view.press("Enter it");
    expect(view.input()?.value).toBe("");
  });

  it("collects several fields, showing one that is not secret as it is typed", async () => {
    const view = await show({
      name: "SERVICE",
      fields: [
        { name: "EMAIL", label: "Email", secret: false },
        { name: "PASSWORD", label: "Password", secret: true },
      ],
    });
    expect(view.input("Email")?.type).not.toBe("password");
    await view.type("person@example.com", "Email");
    await view.press("Save securely");
    expect(view.answers).toEqual([]);
    await view.type("private-value", "Password");
    await view.press("Save securely");
    expect(view.answers).toMatchObject([
      { fields: [{ name: "EMAIL" }, { name: "PASSWORD", value: "private-value" }] },
    ]);
  });

  it.each([
    [
      "every field is hidden",
      "file",
      [true],
      "Kept out of messages. Commands in this thread can read it while it lasts.",
    ],
    [
      "every one of several is hidden",
      "handle",
      [true, true],
      "Kept out of messages. Only an Octant tool can use it.",
    ],
    [
      "some fields are shown",
      "environment",
      [false, true],
      "Hidden fields are kept out of messages. Octant passes it only as a variable to commands in this thread, with no file on disk.",
    ],
    ["no field is hidden", "file", [false], "Commands in this thread can read it while it lasts."],
  ] as const)(
    "promises to keep out of messages only what it hides when %s",
    async (_when, delivery, hidden, words) => {
      const view = await show({
        delivery,
        fields: hidden.map((secret, index) => ({
          name: `FIELD_${index}`,
          label: `Field ${index}`,
          secret,
        })),
      });
      const lines = [...view.container.querySelectorAll("*")]
        .filter((node) => node.childElementCount === 0)
        .map((node) => node.textContent);
      expect(lines).toContain(words);
      // Each sentence is a phrase of its own, so every language can say the line.
      const sentences = words.split(/(?<=\.) /);
      for (const { code } of APP_LANGUAGES.filter((language) => language.code !== "en")) {
        const known = catalogueFor(code) ?? {};
        expect(
          sentences.filter((sentence) => !(sentence in known)),
          code,
        ).toEqual([]);
      }
    },
  );

  it("promises nothing for a value too short to hide, one it cannot see, or a one-time code", async () => {
    const reads = "Commands in this thread can read it while it lasts.";
    const tooShort = "Too short to hide.";
    const line = ({ container }: { readonly container: HTMLElement }) =>
      [...container.querySelectorAll("*")]
        .filter((node) => node.childElementCount === 0)
        .map((node) => node.textContent)
        .find((text) => text?.endsWith(reads));
    const view = await show({
      sources: ["pasted", "remembered"],
      remembered: [{ id: REMEMBERED, name: "DEPLOY_TOKEN", source: "pasted" }],
    });
    await view.type("hunter");
    expect(line(view)).toBe(`${tooShort} ${reads}`);
    await view.type("hunter-2");
    expect(line(view)).toBe(`Kept out of messages. ${reads}`);
    await view.press("Remembered DEPLOY_TOKEN");
    expect(line(view)).toBe(reads);
    await view.press("Enter it");
    await view.type("hunter");
    // Sent, and its field empty again: nothing new is known of it.
    await view.press("Save securely");
    expect(view.input()?.value).toBe("");
    expect(line(view)).toBe(`${tooShort} ${reads}`);

    const code = await show({
      fields: [{ name: "DEPLOY_TOKEN", label: "One-time code", secret: true }],
    });
    expect(line(code)).toBe(reads);
    for (const { code: language } of APP_LANGUAGES.filter(({ code }) => code !== "en")) {
      expect(catalogueFor(language) ?? {}, language).toHaveProperty([tooShort]);
    }
  });

  it("warns for an account password", async () => {
    const view = await show({ kind: "account-password", lifetimes: ["this-turn", "24-hours"] });
    expect(view.container.textContent).toContain("unlocks that whole computer");
    expect(view.container.textContent).not.toContain("Remember");
  });

  it("keeps a refused value to try again, and clears one whose outcome is not known", async () => {
    let reply = () => Response.json({ status: "refused", failure: "refused-by-strict" });
    const view = await show({}, () => reply());
    await view.type("private-value");
    await view.press("Save securely");
    expect(view.container.textContent).toContain("Choose a shorter time");
    expect(view.input()?.value).toBe("private-value");
    reply = () => Response.json({}, { status: 502 });
    await view.press("Save securely");
    expect(view.container.textContent).toContain("The result is not known");
    expect(view.input()?.value).toBe("");
  });
});
