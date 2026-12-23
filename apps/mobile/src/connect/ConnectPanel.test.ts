// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ConnectComputerHere } from "@octant/client-runtime/connect-computers";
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
import { groupedCode } from "./ConnectSignIn";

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
const LAPTOP = "22222222-2222-4222-8222-222222222222";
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
type Standing = NonNullable<ConnectDeviceStatus["signedIn"]>["standing"];
const signedInAnd = (standing: Standing): ConnectDeviceStatus => ({
  signedIn: {
    address: ADDRESS,
    email: "me@example.com",
    entryId: "f".repeat(8) as never,
    ended: false,
    standing,
  },
});
const signedIn = signedInAnd({ kind: "in" });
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
  let codes = 0;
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
      codes += 1;
      const { signIn } = waiting({ kind: "email", email, delivery: "mail" });
      become({ signIn: { ...signIn!, requestId: `asked-${String(codes)}` as never } });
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
      become(signedInAnd({ kind: "waiting", code: "123 456" }));
      return undefined;
    },
    stopSignIn: async () => {
      become({});
      return undefined;
    },
    account: async () => ({ status: "ok", value: account(entries) }),
    confirm: async (code) => {
      calls.push(["confirm", code]);
      become(signedInAnd({ kind: "in" }));
      return undefined;
    },
    signOut: async () => {
      become({});
      return "unreachable";
    },
    signOutEntry: async (entryId) => {
      calls.push(["sign-out", entryId]);
      return undefined;
    },
  };
  return { become, connect, calls };
}

/** The person's computers as this phone has them, with what it was told to do with one. */
function computersHere(shown: ReadonlyArray<ConnectComputerHere> = []) {
  const used: Array<readonly [string, boolean]> = [];
  const computers: ConnectPanelProps["computers"] = {
    current: () => shown,
    subscribe: () => () => undefined,
    sync: async () => undefined,
    use: async (hostId, on) => void used.push([hostId, on]),
  };
  return { computers, used };
}
const paired = {
  hostId: STUDIO,
  origin: "https://100.101.102.103:8443",
  label: "Studio Mac",
  keyId: "key",
  credentialGeneration: 1,
  hostKeyFingerprint: FINGERPRINT,
};
const studio: ConnectComputerHere = {
  hostId: STUDIO,
  entryId: "aaaaaaaa-1111-4111-8111-111111111111" as never,
  identityFingerprint: FINGERPRINT,
  name: "whatever it says",
  platform: "macos",
  online: true,
  reachable: true,
  here: "on",
};
const NONE = computersHere().computers;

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
        children: createElement(ConnectPanel, {
          computers: NONE,
          hosts: [],
          offersProvider: false,
          ...props,
        }),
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
/** Touch and hold, through the action a screen reader names. */
async function hold(id: string): Promise<void> {
  const found = seen(id);
  if (found === null) throw new Error(`No ${id}.`);
  await act(async () => {
    found.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, button: 0 }));
    await new Promise((resolve) => setTimeout(resolve, 600));
    document.dispatchEvent(new MouseEvent("mouseup", { bubbles: true, button: 0 }));
  });
}
async function answer(text: string): Promise<void> {
  const button = alerts.at(-1)?.buttons.find((each) => each.text === text);
  if (button === undefined) throw new Error(`Nothing asked with ${text}.`);
  await act(async () => button.onPress?.());
}

describe("signing this phone in to Octant Connect", () => {
  it("contacts nothing before Continue, then goes from the address to a mailed code to being accepted", async () => {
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
    // A whole code is sent as it is finished; the button is there for a retry.
    await type("mobile-connect-code", "00000000");
    expect((seen("mobile-connect-code") as HTMLInputElement).value).toBe("0000 0000");
    expect(seen("mobile-connect-problem")?.textContent).toBe(
      "That code did not work. It must be the newest one for me@example.com.",
    );
    await type("mobile-connect-code", "12345678");
    expect(seen("mobile-connect-waiting")?.textContent).toContain("Accept this phone");
    expect(seen("mobile-connect-join-code")?.textContent).toBe("123 456");
    expect(container.textContent).not.toContain("Your computers");
    expect(calls.map(([kind]) => kind)).toEqual(["look", "look", "email", "code", "code"]);
  });

  it("asks for a new code from the code page, and leads back to another email address", async () => {
    const { calls, connect } = phone(
      waiting({ kind: "email", email: "wrong@example.com", delivery: "mail" } as never),
    );
    await show({ connect });
    expect(container.textContent).toContain("wrong@example.com");
    expect(container.textContent).not.toContain("Only the newest works");
    await press("mobile-connect-new-code");
    expect(calls).toEqual([
      ["look", ADDRESS],
      ["email", "wrong@example.com"],
    ]);
    expect(container.textContent).toContain("Only the newest works");
    await press("mobile-connect-cancel");
    expect((seen("mobile-connect-email") as HTMLInputElement).value).toBe("wrong@example.com");
    await press("mobile-connect-change-address");
    expect((seen("mobile-connect-address") as HTMLInputElement).value).toBe("connect.example.com");
  });

  it("leaves a code that was printed for the person to send, in the groups it is printed in", async () => {
    const { calls, connect } = phone(
      waiting({ kind: "email", email: "me@example.com", delivery: "not-set-up" } as never),
    );
    await show({ connect });
    expect(seen("mobile-connect-new-code")).toBeNull();
    await type("mobile-connect-code", "abcd efgh");
    expect((seen("mobile-connect-code") as HTMLInputElement).value).toBe("ABCD-EFGH");
    expect(calls).toEqual([]);
    expect(groupedCode("abcdefgh23456789zz")).toBe("ABCD-EFGH-2345-6789");
    expect(groupedCode("1234")).toBe("1234");
    expect(groupedCode("12345")).toBe("1234 5");
  });

  it("offers pairing with a code to a person who has no Octant Connect", async () => {
    const onPairInstead = vi.fn();
    await show({ connect: phone({}).connect, onPairInstead });
    await press("mobile-connect-pair-instead");
    expect(onPairInstead).toHaveBeenCalledOnce();
  });

  it("shows the computers as they come once this phone is accepted, then leads to the threads", async () => {
    const { become, connect } = phone(signedInAnd({ kind: "waiting", code: "123 456" }));
    const { computers } = computersHere([studio, { ...studio, hostId: LAPTOP, here: "adding" }]);
    const onDone = vi.fn();
    const props = { connect, computers, hosts: [paired], notifications: "Notifications", onDone };
    await show(props);
    expect(seen("mobile-connect-arrival")).toBeNull();
    await act(async () => become(signedIn));
    const arrival = seen("mobile-connect-arrival");
    expect(arrival?.textContent).toContain("Your computers are here");
    expect(arrival?.textContent).toContain("Notifications");
    expect(seen(`mobile-connect-arrived-${STUDIO}`)?.textContent).toContain("Ready");
    expect(seen(`mobile-connect-arrived-${LAPTOP}`)?.textContent).toContain("Being added");
    await press("mobile-connect-done");
    expect(onDone).toHaveBeenCalledOnce();
    // The page behind it is the list from then on.
    expect(seen("mobile-connect-arrival")).toBeNull();
    expect(seen(`mobile-connect-computer-${STUDIO}`)).not.toBeNull();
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
    expect(seen("mobile-connect-provider")).not.toBeNull();
  });

  it("starts again from the same address when the sign-in ended", async () => {
    const ended = { signedIn: { ...signedIn.signedIn, ended: true } } as ConnectDeviceStatus;
    await show({ connect: phone(ended).connect });
    expect(container.textContent).toContain("connect.example.com has ended");
    expect((seen("mobile-connect-address") as HTMLInputElement).value).toBe("connect.example.com");
  });
});

describe("the person's computers on this phone", () => {
  const id = (letter: string) =>
    `mobile-connect-entry-${letter.repeat(8)}-1111-4111-8111-111111111111`;

  it("shows them once this phone is accepted, opens one, and takes one off", async () => {
    const { computers, used } = computersHere([
      studio,
      { ...studio, hostId: LAPTOP, name: "Laptop", here: "waiting", refusal: "removed-there" },
    ]);
    const onOpenComputer = vi.fn();
    await show({ connect: phone(signedIn).connect, computers, hosts: [paired], onOpenComputer });
    const row = `mobile-connect-computer-${STUDIO}`;
    expect(seen(row)?.textContent).toContain("Studio Mac");
    expect(seen(row)?.textContent).toContain("Online");
    const waitingRow = `mobile-connect-computer-${LAPTOP}`;
    expect(seen(waitingRow)?.textContent).toContain("Not on this phone yet");
    expect(seen(waitingRow)?.textContent).toContain("was removed there");
    await press(row);
    expect(onOpenComputer).toHaveBeenCalledWith(STUDIO);
    expect(alerts).toEqual([]);
    await hold(row);
    await answer("Take off this phone");
    // One that is not here has no page to open, so a tap asks what to do with it.
    await press(waitingRow);
    await answer("Take off this phone");
    expect(used).toEqual([
      [STUDIO, false],
      [LAPTOP, false],
    ]);
    expect(onOpenComputer).toHaveBeenCalledOnce();
  });

  it("signs out the computer it shows, not another sign-in that calls itself the same", async () => {
    const same = {
      hostId: STUDIO,
      identityFingerprint: FINGERPRINT,
      online: true,
      reachable: true,
    };
    const { calls, connect } = phone(signedIn, [
      entry("b", { name: "Rogue", computer: same }),
      entry("a", { computer: same }),
    ]);
    await show({ connect, computers: computersHere([studio]).computers });
    await hold(`mobile-connect-computer-${STUDIO}`);
    await answer("Sign out…");
    await answer("Sign out");
    expect(calls).toEqual([["sign-out", studio.entryId]]);
  });

  it("says why the computers could not be read, instead of waiting for ever", async () => {
    const { connect } = phone(signedIn);
    const account: PhoneConnect["account"] = async () => ({
      status: "refused",
      kind: "unreachable",
    });
    const computers = { ...NONE, current: () => undefined };
    await show({ connect: { ...connect, account }, computers });
    const problem = seen("mobile-connect-list-problem");
    expect(problem?.textContent).toContain("Octant Connect did not answer");
    expect(container.textContent).toContain("Your computers");
    expect(seen("mobile-connect-sign-out")).not.toBeNull();
  });

  it("shows a computer that is signed in and not accepted, and signs it out", async () => {
    const computer = {
      hostId: LAPTOP,
      identityFingerprint: FINGERPRINT,
      online: true,
      reachable: true,
    };
    const { calls, connect } = phone(signedIn, [entry("b", { name: "Laptop", computer })]);
    await show({ connect });
    expect(seen(id("b"))?.textContent).toBe("LaptopOnline · Not accepted yet");
    expect(container.textContent).not.toContain("No computer is signed in now");
    await press(id("b"));
    await answer("Sign out");
    expect(calls).toEqual([["sign-out", "bbbbbbbb-1111-4111-8111-111111111111"]]);
  });

  it("says when nobody can accept this phone, and when the service is older", async () => {
    const nobody = signedInAnd({ kind: "no-computer" });
    await show({ connect: phone(nobody).connect });
    expect(seen("mobile-connect-no-computer")?.textContent).toContain(
      "None of your computers is signed in yet",
    );
    act(() => root.unmount());
    root = createRoot(container);
    // Signed in with an Octant that keeps no list: signing in again would change nothing.
    const computer = { hostId: STUDIO, identityFingerprint: FINGERPRINT, online: true };
    const older = phone(nobody, [entry("a", { computer: { ...computer, reachable: true } })]);
    await show({ connect: older.connect });
    expect(seen("mobile-connect-no-computer")?.textContent).toContain("Update Octant there");
    act(() => root.unmount());
    root = createRoot(container);
    await show({ connect: phone(signedInAnd({ kind: "service-older" })).connect });
    expect(seen("mobile-connect-older")?.textContent).toContain("Update it where it runs");
  });

  it("asks about the code when the list was started over, and signs out when it differs", async () => {
    const again = signedInAnd({ kind: "confirm", code: "418 052" });
    const { calls, connect } = phone(again);
    await show({ connect });
    expect(seen("mobile-connect-join-code")?.textContent).toBe("418 052");
    await press("mobile-connect-same-code");
    expect(calls).toEqual([["confirm", "418 052"]]);
    expect(seen("mobile-connect-confirm")).toBeNull();
    act(() => root.unmount());
    root = createRoot(container);
    await show({ connect: phone(again).connect });
    await press("mobile-connect-not-same");
    expect(seen("mobile-connect-address")).not.toBeNull();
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
    expect(alerts.at(-1)?.message).toContain("sign it out on one of your computers instead");
    expect(calls).toEqual([]);
    await answer("Sign out");
    expect(calls).toEqual([["sign-out", "cccccccc-1111-4111-8111-111111111111"]]);
  });

  it("signs this phone out though the service does not hear, and says so", async () => {
    await show({ connect: phone(signedIn).connect });
    await press("mobile-connect-sign-out");
    await answer("Sign out");
    expect(alerts.at(-1)?.title).toBe("Signed out on this phone");
    expect(alerts.at(-1)?.message).toContain("connect.example.com could not tell your computers");
    expect(seen("mobile-connect-address")).not.toBeNull();
  });
});
