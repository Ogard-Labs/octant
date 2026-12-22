// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ConnectDeviceStatus } from "@octant/client-runtime/connect-device";
import {
  decodeConnectAbout,
  decodeConnectAccount,
  type ConnectAccount,
  type ConnectHostSignIn,
} from "@octant/contracts/octant-connect";
import { decodeUtcTimestamp } from "@octant/contracts/events";
import { ThemeProvider } from "../../design-system/theme";
import { ConnectPanel, type ConnectPanelProps, type PhoneConnect } from "./ConnectPanel";

interface Asked {
  readonly title: string;
  readonly message: string | undefined;
  readonly buttons: ReadonlyArray<{ readonly text: string; readonly onPress?: () => void }>;
}
const { alerts, opened } = vi.hoisted(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  return { alerts: [] as Array<Asked>, opened: [] as Array<string> };
});
vi.mock("react-native", async () => ({
  ...(await vi.importActual<Record<string, unknown>>("react-native-web")),
  Alert: {
    alert: (title: string, message?: string, buttons: Asked["buttons"] = []) =>
      alerts.push({ title, message, buttons }),
  },
  Linking: { openURL: async (url: string) => void opened.push(url) },
}));
vi.mock("@expo/vector-icons", () => ({ Ionicons: () => null }));
vi.mock("../../design-system", async () => ({
  ...(await vi.importActual<Record<string, unknown>>("../../design-system/theme")),
  ...(await vi.importActual<Record<string, unknown>>("../../design-system/tokens")),
}));

const ADDRESS = "https://connect.example.com";
const STUDIO = "11111111-1111-4111-8111-111111111111";
const FINGERPRINT = "a".repeat(64);
const about = decodeConnectAbout({
  service: "octant-connect",
  wireVersion: 1,
  address: ADDRESS,
  email: true,
  provider: { name: "Google" },
});
const entry = (id: string, change: object) => ({
  entryId: `${id.repeat(8)}-1111-4111-8111-111111111111`,
  name: "Studio",
  platform: "macos",
  role: "desktop",
  current: false,
  signedInAt: "2026-12-20T09:00:00.000Z",
  signedInBy: "email",
  lastUsedAt: "2026-12-20T09:00:00.000Z",
  ...change,
});
const account = (entries: ReadonlyArray<object>): ConnectAccount =>
  decodeConnectAccount({ status: "ok", email: "me@example.com", entries, providerLinks: [] });
const signedIn: ConnectDeviceStatus = {
  signedIn: {
    address: ADDRESS,
    email: "me@example.com",
    entryId: "f".repeat(8) as never,
    ended: false,
  },
};
const waiting = (via: ConnectHostSignIn["via"]): ConnectDeviceStatus => ({
  signIn: {
    address: ADDRESS,
    requestId: "waiting" as never,
    expiresAt: decodeUtcTimestamp("2026-12-22T09:10:00.000Z"),
    triesLeft: 5,
    via,
  },
});

/** The phone's sign-in as the panel sees it, with every call it got. */
function phone(start: ConnectDeviceStatus, entries: ReadonlyArray<object> = []) {
  const calls: Array<ReadonlyArray<unknown>> = [];
  const listeners = new Set<() => void>();
  let status = start;
  const become = (next: ConnectDeviceStatus) => {
    status = next;
    for (const listener of listeners) listener();
  };
  const connect: PhoneConnect = {
    status: async () => status,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    look: async (address) => {
      calls.push(["look", address]);
      return address === ADDRESS
        ? { status: "ok", value: about }
        : { status: "refused", kind: "not-connect" };
    },
    askEmailCode: async (_about, email) => {
      calls.push(["email", email]);
      become(waiting({ kind: "email", email, delivery: "mail" }));
      return undefined;
    },
    askProvider: async () => {
      become(
        waiting({ kind: "provider", name: "Google" as never, openUrl: `${ADDRESS}/sign-in/go` }),
      );
      return undefined;
    },
    enterCode: async (code) => {
      calls.push(["code", code]);
      if (code !== "1234 5678") return "code-refused";
      become(signedIn);
      return undefined;
    },
    stopSignIn: async () => {
      become({});
      return undefined;
    },
    account: async () => ({ status: "ok", value: account(entries) }),
    signOut: async () => {
      become({});
      return "unreachable";
    },
    signOutEntry: async (entryId) => {
      calls.push(["sign-out", entryId]);
      return undefined;
    },
  };
  return { connect, calls };
}

let container: HTMLDivElement;
let root: Root;
beforeEach(() => {
  alerts.length = 0;
  opened.length = 0;
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

async function show(props: Pick<ConnectPanelProps, "connect"> & Partial<ConnectPanelProps>) {
  await act(async () =>
    root.render(
      createElement(ThemeProvider, {
        preference: "light",
        children: createElement(ConnectPanel, { hosts: [], offersProvider: false, ...props }),
      }),
    ),
  );
}
const seen = (id: string) => container.querySelector<HTMLElement>(`[data-testid="${id}"]`);
async function press(id: string): Promise<void> {
  const found = seen(id);
  if (found === null) throw new Error(`No ${id}.`);
  await act(async () => found.click());
}
async function type(id: string, text: string): Promise<void> {
  const field = seen(id) as HTMLInputElement | null;
  if (field === null) throw new Error(`No ${id}.`);
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(field, text);
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
async function answer(text: string): Promise<void> {
  const button = alerts.at(-1)?.buttons.find((each) => each.text === text);
  if (button === undefined) throw new Error(`Nothing asked with ${text}.`);
  await act(async () => button.onPress?.());
}

describe("signing this phone in to Octant Connect", () => {
  it("contacts nothing before Continue, then goes from the address to a mailed code to the list", async () => {
    const { calls, connect } = phone({});
    await show({ connect });
    await type("mobile-connect-address", "other.example.com");
    expect(calls).toEqual([]);
    await press("mobile-connect-address-submit");
    expect(seen("mobile-connect-problem")?.textContent).toBe(
      "That address is not an Octant Connect.",
    );
    await type("mobile-connect-address", "connect.example.com");
    await press("mobile-connect-address-submit");
    await type("mobile-connect-email", "not an address");
    await press("mobile-connect-email-submit");
    expect(seen("mobile-connect-problem")?.textContent).toBe("That is not an email address.");
    await type("mobile-connect-email", "me@example.com");
    await press("mobile-connect-email-submit");
    expect(container.textContent).toContain("If me@example.com may sign in to connect.example.com");
    await type("mobile-connect-code", "0000 0000");
    await press("mobile-connect-code-submit");
    expect(seen("mobile-connect-problem")?.textContent).toContain("That code did not work");
    await type("mobile-connect-code", "1234 5678");
    await press("mobile-connect-code-submit");
    expect(seen("mobile-connect-account")?.textContent).toContain("me@example.com");
    expect(calls.map(([kind]) => kind)).toEqual(["look", "look", "email", "code", "code"]);
  });

  it("offers the service's provider only where the phone may, and opens its page in the browser", async () => {
    const toEmail = async (offersProvider: boolean) => {
      await show({ connect: phone({}).connect, offersProvider });
      await type("mobile-connect-address", "connect.example.com");
      await press("mobile-connect-address-submit");
    };
    await toEmail(false);
    expect(seen("mobile-connect-email")).not.toBeNull();
    expect(seen("mobile-connect-provider")).toBeNull();
    act(() => root.unmount());
    root = createRoot(container);
    await toEmail(true);
    await press("mobile-connect-provider");
    expect(opened).toEqual([`${ADDRESS}/sign-in/go`]);
    expect(container.textContent).toContain("type the code it shows");
    await press("mobile-connect-cancel");
    expect(seen("mobile-connect-address")).not.toBeNull();
  });

  it("starts again from the same address when the sign-in ended", async () => {
    const ended = { signedIn: { ...signedIn.signedIn, ended: true } } as ConnectDeviceStatus;
    await show({ connect: phone(ended).connect });
    expect(container.textContent).toContain("connect.example.com has ended");
    expect((seen("mobile-connect-address") as HTMLInputElement).value).toBe("connect.example.com");
  });
});

describe("the account's list on this phone", () => {
  const computer = {
    hostId: STUDIO,
    identityFingerprint: FINGERPRINT,
    online: true,
    reachable: true,
  };
  const paired = {
    hostId: STUDIO,
    origin: "https://100.101.102.103:8443",
    label: "Studio Mac",
    keyId: "key",
    credentialGeneration: 1,
    hostKeyFingerprint: FINGERPRINT,
  };
  const id = (letter: string) =>
    `mobile-connect-entry-${letter.repeat(8)}-1111-4111-8111-111111111111`;

  it("names a computer from this phone's pairing record, and calls one with another identity not paired", async () => {
    const { connect } = phone(signedIn, [
      entry("a", { name: "whatever it says", computer }),
      entry("b", {
        name: "Studio Mac",
        computer: { ...computer, identityFingerprint: "b".repeat(64), online: false },
      }),
    ]);
    const onAddComputer = vi.fn();
    const onOpenComputer = vi.fn();
    await show({ connect, hosts: [paired], onAddComputer, onOpenComputer });
    expect(seen(id("a"))?.textContent).toBe(
      "Studio MacOnline · Reachable through Connect · Paired",
    );
    expect(seen(id("b"))?.textContent).toContain("Not paired");
    await press(id("a"));
    await answer("Open");
    expect(onOpenComputer).toHaveBeenCalledWith(STUDIO);
    await press(id("b"));
    await answer("Add computer");
    expect(onAddComputer).toHaveBeenCalledOnce();
  });

  it("asks before it signs another device out, and leaves this phone's own row to Sign out", async () => {
    const { calls, connect } = phone(signedIn, [
      entry("c", { name: "Old phone", platform: "ios", role: "device" }),
      entry("d", { name: "iPhone", platform: "ios", role: "device", current: true }),
    ]);
    await show({ connect });
    await press(id("d"));
    expect(alerts).toEqual([]);
    await press(id("c"));
    expect(alerts.at(-1)?.message).toContain("revoke it on each computer too");
    expect(calls).toEqual([]);
    await answer("Sign out");
    expect(calls).toEqual([["sign-out", "cccccccc-1111-4111-8111-111111111111"]]);
  });

  it("signs this phone out though the service does not hear, and says so", async () => {
    await show({ connect: phone(signedIn).connect });
    await press("mobile-connect-sign-out");
    await answer("Sign out");
    expect(alerts.at(-1)?.title).toBe("Signed out on this phone");
    expect(alerts.at(-1)?.message).toContain("connect.example.com did not hear of it");
    expect(seen("mobile-connect-address")).not.toBeNull();
  });
});
