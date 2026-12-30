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
  type ConnectLeaving,
  type ConnectNotices,
  type ConnectTerms,
} from "@octant/contracts/octant-connect";
import { decodeUtcTimestamp } from "@octant/contracts/events";
import { ThemeProvider } from "../../design-system/theme";
import { messageTime } from "../ui/turnTime";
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
// The address Octant comes with is not set yet; a test that needs one says so.
const octant = vi.hoisted(() => ({ address: undefined as string | undefined }));
vi.mock("@octant/domain/public-octant-connect", () => ({
  get PUBLIC_OCTANT_CONNECT() {
    return octant.address;
  },
  PUBLIC_OCTANT_CONNECT_PAGES: {
    terms: "https://octant.example.com/terms",
    privacy: "https://octant.example.com/privacy",
  },
}));
vi.mock("expo-web-browser", () => ({ openAuthSessionAsync: async () => ({ type: "cancel" }) }));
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
const GOES_AT = decodeUtcTimestamp("2027-01-05T09:00:00.000Z");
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

const TERMS = {
  terms: "https://example.com/terms",
  privacy: "https://example.com/privacy",
  from: "2026-02-01",
} as ConnectTerms;

/** The phone's sign-in as the panel sees it, with every call it got. */
function phone(
  start: ConnectDeviceStatus,
  entries: ReadonlyArray<object> = [],
  service: { terms?: ConnectTerms; may?: ConnectLeaving; notices?: Partial<ConnectNotices> } = {},
) {
  const calls: Array<ReadonlyArray<unknown>> = [];
  const listeners = new Set<() => void>();
  let status = start;
  const become = (next: ConnectDeviceStatus) => {
    status = next;
    for (const listener of listeners) listener();
  };
  let codes = 0;
  const inBrowser = (via: ConnectHostSignIn["via"]) => {
    const { signIn } = waiting(via);
    become({ signIn: { ...signIn!, returns: true } });
    return undefined;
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
      codes += 1;
      const { signIn } = waiting({ kind: "email", email, delivery: "mail" });
      become({ signIn: { ...signIn!, requestId: `asked-${String(codes)}` as never } });
      return undefined;
    },
    offersPasskey: async () => false,
    askPasskey: async () => inBrowser({ kind: "passkey", openUrl: `${ADDRESS}/sign-in/passkey` }),
    askProvider: async () =>
      inBrowser({ kind: "provider", name: "Google" as never, openUrl: `${ADDRESS}/sign-in/go` }),
    returned: async () => undefined,
    enterCode: async (code) => {
      calls.push(["code", code]);
      if (code !== "1234 5678") return "code-refused";
      become(signedInAnd({ kind: "waiting", code: "1234 5607" }));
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
    tryAgain: async () => {
      calls.push(["try-again"]);
      become(signedInAnd({ kind: "waiting" }));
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
    terms: async () => service.terms,
    notices: async () => ({ status: "ok", value: { status: "ok", ...service.notices } }),
    acceptTerms: async (from) => {
      calls.push(["accept", from]);
      service.notices = { terms: { ...TERMS, acceptedAt: "2026-02-03T12:00:00.000Z" as never } };
      return undefined;
    },
    leaving: async () =>
      service.may === undefined
        ? { status: "refused", kind: "service-older" }
        : { status: "ok", value: service.may },
    deleteAccount: async (when) => {
      calls.push(["delete", when]);
      if (when === "now") become({});
      else service.notices = { goesAt: GOES_AT };
      return undefined;
    },
    keepAccount: async () => {
      calls.push(["keep"]);
      service.notices = {};
      return undefined;
    },
  };
  return { become, connect, calls };
}

/** The person's computers as this phone has them, with what it was told to do with one. */
function computersHere(shown: ReadonlyArray<ConnectComputerHere> = []) {
  const used: Array<readonly [string, boolean | "replace"]> = [];
  const computers: ConnectPanelProps["computers"] = {
    current: () => shown,
    subscribe: () => () => undefined,
    sync: async () => undefined,
    use: async (hostId, on) => void used.push([hostId, on]),
    replace: async (hostId) => void used.push([hostId, "replace"]),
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
  octant.address = undefined;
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
    expect(container.textContent).toContain("Type the code from the mail");
    expect(container.textContent).toContain(
      "If me@example.com may sign in to connect.example.com, an eight-digit code is on its way",
    );
    // A whole code is sent as it is finished; the button is there for a retry.
    await type("mobile-connect-code", "00000000");
    expect((seen("mobile-connect-code") as HTMLInputElement).value).toBe("0000 0000");
    expect(seen("mobile-connect-problem")?.textContent).toBe(
      "That code did not work. It must be the newest one for me@example.com.",
    );
    await type("mobile-connect-code", "12345678");
    expect(seen("mobile-connect-waiting")?.textContent).toContain("Accept this phone");
    expect(seen("mobile-connect-join-code")?.textContent).toBe("1234 5607");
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
    const { become, connect } = phone(signedInAnd({ kind: "waiting", code: "1234 5607" }));
    const { computers } = computersHere([
      { ...studio, identityFingerprint: "b".repeat(64), hostId: LAPTOP, here: "adding" },
      studio,
    ]);
    const onDone = vi.fn();
    const notificationStep = vi.fn((done: () => void) =>
      createElement("button", { "data-testid": "question", onClick: done }),
    );
    await show({ connect, computers, hosts: [paired], notificationStep, onDone });
    expect(seen("mobile-connect-arrival")).toBeNull();
    // Opened again long after, so it says when and not how many minutes ago.
    const at = new Date(Date.now() - 26 * 3_600_000).toISOString();
    const accepted = { by: FINGERPRINT, at };
    await act(async () => become(signedInAnd({ kind: "in", ...accepted })));
    const arrival = seen("mobile-connect-arrival");
    // A phone follows its first list without asking, so it says whose computer let it in.
    expect(arrival?.textContent).toContain(
      `Accepted on Studio Mac, ${messageTime(at, new Date())}.\nYour computers connect by themselves.`,
    );
    await press("mobile-connect-not-you");
    expect(alerts.at(-1)?.title).toBe("Sign out of Octant Connect?");
    expect(arrival?.textContent).toContain("Your computers are here");
    expect(seen(`mobile-connect-arrived-${STUDIO}`)?.textContent).toContain("Ready");
    expect(seen(`mobile-connect-arrived-${LAPTOP}`)?.textContent).toContain("Being added");
    // The question about notifications comes next, and leads on itself.
    expect(seen("mobile-connect-done")?.textContent).toBe("Continue");
    expect(notificationStep).not.toHaveBeenCalled();
    await press("mobile-connect-done");
    expect(seen("mobile-connect-arrival")).toBeNull();
    expect(onDone).not.toHaveBeenCalled();
    await press("question");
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
    expect(seen("mobile-connect-trip")?.textContent).toContain("Finish in your browser");
    expect(container.textContent).toContain("Octant goes on by itself when you are done.");
    expect(seen("mobile-connect-code")).toBeNull();
    await press("mobile-connect-open-again");
    expect(opened).toHaveLength(2);
    await press("mobile-connect-cancel");
    expect(seen("mobile-connect-provider")).not.toBeNull();
  });

  it("offers a passkey where the service says it can work, and says why the browser's answer failed", async () => {
    const { become, connect } = phone({});
    await show({ connect: { ...connect, offersPasskey: async (address) => address === ADDRESS } });
    await type("mobile-connect-address", "connect.example.com");
    await press("mobile-connect-address-submit");
    await press("mobile-connect-passkey");
    expect(opened).toEqual([`${ADDRESS}/sign-in/passkey`]);
    const { signIn } = (await connect.status()) as Required<ConnectDeviceStatus>;
    await act(async () => become({ failed: { signIn, refusal: "code-refused" } }));
    expect(container.textContent).toContain("That did not work. Start again.");
    expect(seen("mobile-connect-passkey")).not.toBeNull();
  });

  it("keeps what was typed when the lock closes the screens, until the phone is signed in", async () => {
    const { become, calls, connect } = phone({});
    const reopen = async () => {
      act(() => root.unmount());
      root = createRoot(container);
      await show({ connect });
    };
    const value = (id: string) => (seen(id) as HTMLInputElement | null)?.value;
    await show({ connect });
    await type("mobile-connect-address", "connect.exam");
    await reopen();
    expect(value("mobile-connect-address")).toBe("connect.exam");
    await type("mobile-connect-address", "connect.example.com");
    await press("mobile-connect-address-submit");
    await type("mobile-connect-email", "me@exa");
    await reopen();
    expect(value("mobile-connect-email")).toBe("me@exa");
    // The service answered already, so coming back asks it nothing.
    expect(calls).toEqual([["look", ADDRESS]]);
    await act(async () => become(signedIn));
    await act(async () => become({}));
    expect(value("mobile-connect-address")).toBe("");
  });

  it("starts again from the same address when the sign-in ended", async () => {
    const ended = { signedIn: { ...signedIn.signedIn, ended: true } } as ConnectDeviceStatus;
    await show({ connect: phone(ended).connect });
    expect(container.textContent).toContain("connect.example.com has ended");
    expect((seen("mobile-connect-address") as HTMLInputElement).value).toBe("connect.example.com");
  });
});

/** The links a sentence holds, by their words. */
const linkIn = (id: string, words: string): HTMLElement | undefined =>
  [...(seen(id)?.querySelectorAll<HTMLElement>('[role="link"]') ?? [])].find(
    ({ textContent }) => textContent === words,
  );

describe("the terms of a service, a deletion that waits, and deleting the account", () => {
  const SENTENCE = "mobile-connect-terms-sentence";

  it("names the terms and the notice above the email address, where the service has any", async () => {
    const toEmail = async (connect: PhoneConnect) => {
      await show({ connect });
      expect(seen(SENTENCE)).toBeNull();
      await type("mobile-connect-address", "connect.example.com");
      await press("mobile-connect-address-submit");
      expect(seen("mobile-connect-email")).not.toBeNull();
    };
    await toEmail(phone({}).connect);
    expect(seen(SENTENCE)).toBeNull();
    act(() => root.unmount());
    root = createRoot(container);
    const { connect } = phone({}, [], { terms: TERMS });
    await toEmail(connect);
    expect(seen(SENTENCE)?.textContent).toBe(
      "By signing in you accept the terms of connect.example.com. Its privacy notice says what it keeps about you.",
    );
    const above = seen(SENTENCE)!.compareDocumentPosition(seen("mobile-connect-email")!);
    expect(above & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    await act(async () => linkIn(SENTENCE, "terms")?.click());
    await act(async () => linkIn(SENTENCE, "privacy notice")?.click());
    expect(opened).toEqual([TERMS.terms, TERMS.privacy]);
  });

  it("names the pages of the service that Octant comes with, and asks nobody for them", async () => {
    octant.address = ADDRESS;
    const { calls, connect } = phone({});
    const terms = vi.fn(connect.terms);
    await show({ connect: { ...connect, terms } });
    await press("mobile-connect-use-octants");
    await act(async () => linkIn(SENTENCE, "terms")?.click());
    expect(opened).toEqual(["https://octant.example.com/terms"]);
    expect(calls).toEqual([]);
    await type("mobile-connect-email", "me@example.com");
    await press("mobile-connect-email-submit");
    expect(terms).not.toHaveBeenCalled();
  });

  it("shows which terms stand, and accepts new ones", async () => {
    const { calls, connect } = phone(signedIn, [], { notices: { terms: TERMS } });
    await show({ connect });
    const year = new Date().getFullYear() === 2026 ? "" : ", 2026";
    expect(seen("mobile-connect-terms")?.textContent).toContain(`New from Feb 1${year}`);
    await press("mobile-connect-terms");
    await press("mobile-connect-privacy");
    expect(opened).toEqual([TERMS.terms, TERMS.privacy]);
    await press("mobile-connect-accept-terms");
    expect(calls).toEqual([["accept", "2026-02-01"]]);
    expect(seen("mobile-connect-terms")?.textContent).toContain(`Accepted Feb 3${year}`);
    expect(seen("mobile-connect-accept-terms")).toBeNull();
  });

  it("says so when others stand there by now, and has no rows for a service without terms", async () => {
    const { connect } = phone(signedIn, [], { notices: { terms: TERMS } });
    await show({ connect: { ...connect, acceptTerms: async () => "terms-changed" } });
    await press("mobile-connect-accept-terms");
    expect(container.textContent).toContain("The terms changed just now. Read them again");
    act(() => root.unmount());
    root = createRoot(container);
    await show({ connect: phone(signedIn).connect });
    expect(seen("mobile-connect-account")?.textContent).toContain("Delete my account…");
    expect(seen("mobile-connect-terms")).toBeNull();
    expect(seen("mobile-connect-privacy")).toBeNull();
  });

  it("says first that the account goes, to a phone that waits too, until it is kept", async () => {
    for (const standing of [signedIn, signedInAnd({ kind: "waiting", code: "1234 5607" })]) {
      const { calls, connect } = phone(standing, [], { notices: { goesAt: GOES_AT } });
      await show({ connect });
      expect(container.textContent).toMatch(/^Your account will be deleted/);
      expect(seen("mobile-connect-goes")?.textContent).toContain(messageTime(GOES_AT, new Date()));
      await press("mobile-connect-keep-account");
      expect(calls).toEqual([["keep"]]);
      expect(seen("mobile-connect-goes")).toBeNull();
      act(() => root.unmount());
      root = createRoot(container);
    }
  });

  it("hears of an end asked for elsewhere while the page is open", async () => {
    vi.useFakeTimers({
      toFake: ["Date", "setTimeout", "clearTimeout", "setInterval", "clearInterval"],
    });
    try {
      const service: { notices?: Partial<ConnectNotices> } = {};
      const { connect } = phone(signedIn, [], service);
      await show({ connect });
      expect(seen("mobile-connect-goes")).toBeNull();
      service.notices = { goesAt: GOES_AT };
      await act(async () => vi.advanceTimersByTime(60_000));
      expect(seen("mobile-connect-goes")).not.toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it("deletes the account at once when no computer is on a list, once its address was typed", async () => {
    const { calls, connect } = phone(signedInAnd({ kind: "no-computer" }), [], { may: "now" });
    await show({ connect });
    await press("mobile-connect-delete-account");
    const page = seen("mobile-connect-delete");
    expect(page?.textContent).toContain(
      "connect.example.com deletes your sign-ins, passkeys and profile, the artifacts kept there and your public links. Nothing brings them back.",
    );
    expect(page?.textContent).toContain("Whatever is on none of your computers is lost.");
    expect(page?.textContent).not.toContain("seven days");
    expect(seen("mobile-connect-delete-address-submit")?.textContent).toBe("Delete account");
    await type("mobile-connect-delete-address", "you@example.com");
    await press("mobile-connect-delete-address-submit");
    expect(seen("mobile-connect-problem")?.textContent).toBe("Type me@example.com to delete it.");
    expect(calls).toEqual([]);
    await type("mobile-connect-delete-address", " Me@Example.com ");
    await press("mobile-connect-delete-address-submit");
    expect(calls).toEqual([["delete", "now"]]);
    expect(alerts.at(-1)).toMatchObject({
      title: "Your account is deleted",
      message:
        "This phone is signed out of connect.example.com. What you paired with a code stays.",
    });
    expect(seen("mobile-connect-delete")).toBeNull();
    expect(seen("mobile-connect-address")).not.toBeNull();
  });

  it("deletes it in seven days beside a computer, says what that leaves, and shows it", async () => {
    const { calls, connect } = phone(signedIn, [], { may: "later" });
    await show({ connect });
    await press("mobile-connect-delete-account");
    expect(seen("mobile-connect-delete")?.textContent).toContain(
      "It goes in seven days, and you can stop it until then. Your computers go on accepting each other",
    );
    expect(seen("mobile-connect-delete-address-submit")?.textContent).toBe("Delete in seven days");
    await type("mobile-connect-delete-address", "me@example.com");
    await press("mobile-connect-delete-address-submit");
    expect(calls).toEqual([["delete", "later"]]);
    expect(alerts).toEqual([]);
    expect(seen("mobile-connect-delete")).toBeNull();
    expect(seen("mobile-connect-goes")).not.toBeNull();
    expect(seen("mobile-connect-account")).not.toBeNull();
  });

  it("says what to do instead where the phone may not delete it or the service is older", async () => {
    await show({ connect: phone(signedIn, [], { may: "no" }).connect });
    await press("mobile-connect-delete-account");
    expect(seen("mobile-connect-delete")?.textContent).toContain(
      "This phone may not delete the account. Accept it on one of your computers first",
    );
    expect(seen("mobile-connect-delete-address")).toBeNull();
    expect(seen("mobile-connect-delete-cancel")?.textContent).toBe("Close");
    await press("mobile-connect-delete-cancel");
    expect(seen("mobile-connect-account")).not.toBeNull();
    act(() => root.unmount());
    root = createRoot(container);
    await show({ connect: phone(signedIn).connect });
    await press("mobile-connect-delete-account");
    expect(seen("mobile-connect-delete")?.textContent).toContain("is older than this app");
    expect(seen("mobile-connect-delete-address")).toBeNull();
    await press("mobile-connect-delete-cancel");
    expect(seen("mobile-connect-delete")).toBeNull();
  });

  it("offers it to a phone that waits only once no computer answers", async () => {
    vi.useFakeTimers();
    try {
      const { become, connect } = phone(signedInAnd({ kind: "waiting" }));
      await show({ connect });
      expect(seen("mobile-connect-sign-out")).not.toBeNull();
      expect(seen("mobile-connect-delete-account")).toBeNull();
      await act(async () => vi.advanceTimersByTime(10_000));
      expect(seen("mobile-connect-delete-account")).not.toBeNull();
      await act(async () => become(signedInAnd({ kind: "waiting", code: "1234 5607" })));
      expect(seen("mobile-connect-delete-account")).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("with a service that Octant comes with", () => {
  beforeEach(() => {
    octant.address = ADDRESS;
  });

  it("chooses Cloud explicitly and contacts nobody before Send code", async () => {
    const { calls, connect } = phone({});
    const onPairInstead = vi.fn();
    await show({ connect, onPairInstead });
    expect(seen("mobile-connect-address")).toBeNull();
    expect(seen("mobile-connect-email")).toBeNull();
    expect(seen("mobile-connect-use-octants")?.textContent).toBe("Octant Cloud");
    expect(seen("mobile-connect-use-own")?.textContent).toBe("Use your own Connect");
    await press("mobile-connect-pair-instead");
    expect(onPairInstead).toHaveBeenCalledOnce();
    expect(calls).toEqual([]);
    await press("mobile-connect-use-octants");
    expect(calls).toEqual([]);
    expect(seen("mobile-connect-address")).toBeNull();
    expect(container.textContent).toContain("connect.example.com mails you an eight-digit code.");
    expect(container.querySelector('[aria-label="Step 1 of 3"]')).not.toBeNull();
    await type("mobile-connect-email", "me@example.com");
    expect(calls).toEqual([]);
    await press("mobile-connect-email-submit");
    expect(calls).toEqual([
      ["look", ADDRESS],
      ["email", "me@example.com"],
    ]);
    expect(container.textContent).toContain("Type the code from the mail");
    await type("mobile-connect-code", "12345678");
    expect(seen("mobile-connect-waiting")?.textContent).toContain("Accept this phone");
  });

  it("offers a passkey at once, and says why when the service does not answer", async () => {
    const { connect } = phone({});
    let answers = false;
    const look: PhoneConnect["look"] = async (address) =>
      answers ? await connect.look(address) : { status: "refused", kind: "unreachable" };
    await show({ connect: { ...connect, look, offersPasskey: async () => true } });
    await press("mobile-connect-use-octants");
    await press("mobile-connect-passkey");
    expect(seen("mobile-connect-problem")?.textContent).toContain("did not answer");
    expect(opened).toEqual([]);
    answers = true;
    await press("mobile-connect-passkey");
    expect(opened).toEqual([`${ADDRESS}/sign-in/passkey`]);
  });

  it("still takes another server, which it says does not carry the notifications", async () => {
    octant.address = "https://octant.example";
    const { calls, connect } = phone({});
    const reopen = async () => {
      act(() => root.unmount());
      root = createRoot(container);
      await show({ connect });
    };
    await show({ connect });
    await reopen();
    expect(seen("mobile-connect-use-own")).not.toBeNull();
    await press("mobile-connect-use-own");
    expect(calls).toEqual([]);
    expect(seen("mobile-connect-own-notifications")?.textContent).toBe(
      "Notifications still come through octant.example, since only it can send to this app.",
    );
    await press("mobile-connect-use-octants");
    expect(seen("mobile-connect-email")).not.toBeNull();
    await press("mobile-connect-change-address");
    await type("mobile-connect-address", "connect.example.com");
    // The choice outlives the lock that closes the screens.
    await reopen();
    await press("mobile-connect-address-submit");
    expect(calls).toEqual([["look", ADDRESS]]);
    expect(container.textContent).toContain("connect.example.com mails you");
    expect(container.querySelector('[aria-label="Step 2 of 4"]')).not.toBeNull();
  });

  it("starts again at the server a sign-in that ended was made with", async () => {
    const ended = { signedIn: { ...signedIn.signedIn, ended: true } } as ConnectDeviceStatus;
    await show({ connect: phone(ended).connect });
    expect(container.textContent).toContain("connect.example.com has ended");
    expect((seen("mobile-connect-email") as HTMLInputElement).value).toBe("me@example.com");
    act(() => root.unmount());
    root = createRoot(container);
    octant.address = "https://octant.example";
    await show({ connect: phone(ended).connect });
    expect((seen("mobile-connect-address") as HTMLInputElement).value).toBe("connect.example.com");
  });
});

describe("the person's computers on this phone", () => {
  const id = (letter: string) =>
    `mobile-connect-entry-${letter.repeat(8)}-1111-4111-8111-111111111111`;

  it("says of one that Connect only finds where it can be reached", async () => {
    const { computers } = computersHere([{ ...studio, reachable: false }]);
    await show({ connect: phone(signedIn).connect, computers, hosts: [paired] });
    expect(seen(`mobile-connect-computer-${STUDIO}`)?.textContent).toContain(
      "Online · Not reached through Connect",
    );
  });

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

  it("does not offer to sign out a computer it shows, which only a computer can take off the list", async () => {
    await show({ connect: phone(signedIn).connect, computers: computersHere([studio]).computers });
    await hold(`mobile-connect-computer-${STUDIO}`);
    expect(alerts.at(-1)?.buttons.map(({ text }) => text)).toEqual([
      "Take off this phone",
      "Cancel",
    ]);
    expect(container.textContent).toContain(
      "Sign one out in Settings › Computers & devices on a computer.",
    );
  });

  it("puts another computer in the place of one paired with a code only when the person says so", async () => {
    const { computers, used } = computersHere([{ ...studio, here: "changed" }]);
    const onOpenComputer = vi.fn();
    await show({ connect: phone(signedIn).connect, computers, hosts: [paired], onOpenComputer });
    const row = `mobile-connect-computer-${STUDIO}`;
    expect(seen(row)?.textContent).toContain("Not the computer you paired with");
    await press(row);
    expect(onOpenComputer).not.toHaveBeenCalled();
    await answer("Replace…");
    expect(alerts.at(-1)).toMatchObject({
      title: "Replace Studio Mac?",
      message: expect.stringContaining("only if you reinstalled Octant there"),
    });
    expect(used).toEqual([]);
    await answer("Replace");
    expect(used).toEqual([[STUDIO, "replace"]]);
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
    expect(seen("mobile-connect-no-computer")?.textContent).toContain(
      "Studio is signed in, but its Octant is older than this app",
    );
    act(() => root.unmount());
    root = createRoot(container);
    // It waited while the last one on the list signed out, and is not too old at all.
    // It is not named either: the first one on the account could be a stranger's.
    const left = signedInAnd({ kind: "no-computer", left: true });
    const waited = phone(left, [entry("a", { computer: { ...computer, reachable: true } })]);
    await show({ connect: waited.connect });
    const nobodyLeft = seen("mobile-connect-no-computer")?.textContent;
    expect(nobodyLeft).toContain("No computer is on your list");
    expect(nobodyLeft).toContain(
      "Open Octant on one of your computers. Settings › Computers & devices says there how to go on.",
    );
    expect(nobodyLeft).not.toContain("Studio");
    act(() => root.unmount());
    root = createRoot(container);
    await show({ connect: phone(left).connect });
    expect(seen("mobile-connect-no-computer")?.textContent).toContain(
      "On one, open Octant › Settings › Computers & devices and sign in as me@example.com.",
    );
    act(() => root.unmount());
    root = createRoot(container);
    await show({ connect: phone(signedInAnd({ kind: "service-older" })).connect });
    expect(seen("mobile-connect-older")?.textContent).toContain("Update it where it runs");
  });

  it("asks whether the person typed the code when another list took the place of theirs, and signs out when not", async () => {
    const again = signedInAnd({ kind: "confirm", code: "4180 5207" });
    const { calls, connect } = phone(again);
    await show({ connect });
    expect(seen("mobile-connect-confirm")?.textContent).toContain(
      "Your list of computers is another one now. Say yes only if you typed 4180 5207 on one of your computers.",
    );
    await press("mobile-connect-accepted-it");
    expect(calls).toEqual([["confirm", "4180 5207"]]);
    expect(seen("mobile-connect-confirm")).toBeNull();
    act(() => root.unmount());
    root = createRoot(container);
    await show({ connect: phone(again).connect });
    await press("mobile-connect-not-accepted");
    expect(seen("mobile-connect-address")).not.toBeNull();
    // Its computers may not have heard, and it does not claim that they did.
    expect(alerts.at(-1)?.title).toBe("Signed out on this phone");
  });

  it("says to turn a computer on when none has answered, and what to do when the code kept changing", async () => {
    vi.useFakeTimers();
    try {
      const { become, calls, connect } = phone(signedInAnd({ kind: "waiting" }));
      await show({ connect });
      expect(seen("mobile-connect-waiting")?.textContent).toContain("Asking your computers…");
      await act(async () => vi.advanceTimersByTime(10_000));
      expect(seen("mobile-connect-waiting")?.textContent).toContain(
        "No computer has answered yet. Open Octant on one you already use. After several tries, a new code can take ten minutes.",
      );
      await act(async () => become(signedInAnd({ kind: "waiting", code: "1234 5607" })));
      expect(seen("mobile-connect-waiting")?.textContent).toContain("Give this code to nobody.");
      await act(async () => become(signedInAnd({ kind: "stopped" })));
      expect(seen("mobile-connect-stopped")?.textContent).toContain("The code kept changing");
      expect(seen("mobile-connect-stopped")?.textContent).toContain(
        "Try again when you are at your computer. If it happens again, ask whoever runs your Octant Connect to look at that server.",
      );
      expect(seen("mobile-connect-join-code")).toBeNull();
      await press("mobile-connect-try-again");
      expect(calls).toEqual([["try-again"]]);
      expect(seen("mobile-connect-waiting")?.textContent).toContain("Asking your computers…");
    } finally {
      vi.useRealTimers();
    }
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
