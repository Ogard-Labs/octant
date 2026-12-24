import type { ConnectHostRefusalKind, ConnectHostSignIn } from "@octant/contracts/octant-connect";
import { connectReturnLink } from "@octant/domain/octant-connect-policy";
import { beforeEach, expect, it, vi } from "vitest";
import { isMobileHighRiskPromptActive } from "../security/mobileAuthPromptState";
import { hearConnectReturns, openConnectTrip } from "./connectTrip";

const phone = vi.hoisted(() => ({
  os: "ios",
  opened: [] as string[],
  initial: null as string | null,
  hear: undefined as ((event: { readonly url: string }) => void) | undefined,
  sheet: undefined as (() => Promise<{ readonly type: string; readonly url?: string }>) | undefined,
}));
vi.mock("react-native", () => ({
  Platform: {
    get OS() {
      return phone.os;
    },
  },
  Linking: {
    openURL: async (url: string) => void phone.opened.push(url),
    getInitialURL: async () => phone.initial,
    addEventListener: (_event: "url", listener: NonNullable<typeof phone.hear>) => {
      phone.hear = listener;
    },
  },
}));
vi.mock("expo-web-browser", () => ({
  openAuthSessionAsync: async (url: string, back: string) => {
    phone.opened.push(url, back);
    return await phone.sheet?.();
  },
}));

const REQUEST = "b2a5cb44-7a55-4d1d-9a30-1d8f0f9d5c22";
const PAGE = "https://connect.example.com/sign-in/passkey?request=1";
const LINK = connectReturnLink({ requestId: REQUEST, code: "c".repeat(32) });
const signIn = { via: { kind: "passkey", openUrl: PAGE }, returns: true } as ConnectHostSignIn;

function signingIn() {
  const calls: string[] = [];
  const said = async (call: string): Promise<ConnectHostRefusalKind | undefined> => {
    calls.push(call);
    return undefined;
  };
  return { calls, connect: { returned: said, stopSignIn: () => said("stopped") } };
}

beforeEach(() => {
  Object.assign(phone, { os: "ios", initial: null, hear: undefined, sheet: undefined });
  phone.opened.length = 0;
});

it("keeps the app open under the page on iPhone, and signs in with what it answers", async () => {
  const { calls, connect } = signingIn();
  phone.sheet = async () => {
    expect(isMobileHighRiskPromptActive()).toBe(true);
    return { type: "success", url: LINK };
  };
  await openConnectTrip(signIn, connect);
  expect(phone.opened).toEqual([PAGE, "octant://connect/return"]);
  expect(calls).toEqual([LINK]);
  expect(isMobileHighRiskPromptActive()).toBe(false);
});

it("ends the sign-in when the page is closed or cannot open, and lets the app lock again", async () => {
  const { calls, connect } = signingIn();
  phone.sheet = async () => ({ type: "cancel" });
  await openConnectTrip(signIn, connect);
  phone.sheet = async () => {
    throw new Error("No browser.");
  };
  await openConnectTrip(signIn, connect);
  expect(calls).toEqual(["stopped", "stopped"]);
  expect(isMobileHighRiskPromptActive()).toBe(false);
});

it("opens the person's own browser on Android, which locks the app like any other", async () => {
  phone.os = "android";
  const { calls, connect } = signingIn();
  await openConnectTrip(signIn, connect);
  expect(phone.opened).toEqual([PAGE]);
  expect(isMobileHighRiskPromptActive()).toBe(false);
  expect(calls).toEqual([]);
});

it("hears the link while the app runs, and the one that opened it, and no other", async () => {
  const { calls, connect } = signingIn();
  phone.initial = LINK;
  hearConnectReturns(connect);
  await vi.waitFor(() => expect(calls).toEqual([LINK]));
  phone.hear?.({ url: "octant://thread/1" });
  phone.hear?.({ url: LINK });
  expect(calls).toEqual([LINK, LINK]);
});
