import { describe, expect, it, vi } from "vitest";
import {
  answerPasskeyAccounts,
  choosePasskeyAccount,
  passkeyPlatformOptions,
  type PasskeyAccount,
  type PasskeyAccountRequest,
  type PasskeyAccountSessionPort,
  type PasskeyAccountsOptions,
  type PasskeyPage,
} from "./browserPasskeyCeremony";

const alice: PasskeyAccount = { credentialId: "cred-a", displayName: "Alice", name: "alice@x.io" };
const bob: PasskeyAccount = { credentialId: "cred-b", displayName: "Bob", name: "Bob" };

function session() {
  let listener:
    | ((
        event: unknown,
        details: PasskeyAccountRequest,
        callback: (credentialId?: string | null) => void,
      ) => void)
    | undefined;
  const port: PasskeyAccountSessionPort = {
    on: vi.fn((_event, next) => {
      listener = next;
    }),
  };
  const request = async (details: PasskeyAccountRequest) => {
    const callback = vi.fn();
    listener?.({}, details, callback);
    await vi.waitFor(() => expect(callback).toHaveBeenCalled());
    // Let any late second answer surface before the caller checks the count.
    await new Promise((settle) => setTimeout(settle, 0));
    return callback;
  };
  return { port, request };
}

const pages: ReadonlyArray<PasskeyPage> = [
  { owner: "window", embedded: false, windowId: "window-a" },
  { owner: "window", embedded: true, windowId: "nightly-window" },
  { owner: "execution", embedded: false },
];

describe("passkey account choice", () => {
  it("answers with the only account at once on any Browser page, whoever drives it, unattended and Private pages included", async () => {
    for (const page of [...pages, undefined]) {
      const { port, request } = session();
      const chooseAccount = vi.fn(async () => undefined);
      answerPasskeyAccounts(port, { pageOf: () => page, chooseAccount });

      const callback = await request({ relyingPartyId: "x.io", accounts: [alice], frame: {} });

      expect(callback).toHaveBeenCalledTimes(1);
      expect(callback).toHaveBeenCalledWith("cred-a");
      expect(chooseAccount).not.toHaveBeenCalled();
    }
    // The only listener goes on the session it was given, once.
    const { port } = session();
    answerPasskeyAccounts(port, { pageOf: () => undefined, chooseAccount: async () => undefined });
    expect(port.on).toHaveBeenCalledTimes(1);
    expect(vi.mocked(port.on).mock.calls[0]?.[0]).toBe("select-webauthn-account");
  });

  it("asks with a native choice when several accounts match, at the page's window or with no parent when none is visible, and cancels when the person dismisses it", async () => {
    const windowA = { id: "a" };
    const shown: Array<{ parent: unknown; buttons: ReadonlyArray<string>; detail: string }> = [];
    let response = 1;
    const ports = {
      windowOf: (windowId: string) => (windowId === "window-a" ? windowA : undefined),
      show: vi.fn(
        async (
          parent: typeof windowA | undefined,
          dialog: { buttons: ReadonlyArray<string>; detail: string },
        ) => {
          shown.push({ parent, buttons: dialog.buttons, detail: dialog.detail });
          return { response };
        },
      ),
    };

    for (const page of [...pages, undefined]) {
      const { port, request } = session();
      answerPasskeyAccounts(port, {
        pageOf: () => page,
        chooseAccount: (choice) => choosePasskeyAccount(choice, ports),
      });
      const callback = await request({
        relyingPartyId: "x.io",
        accounts: [alice, bob],
        frame: {},
      });
      expect(callback).toHaveBeenCalledExactlyOnceWith("cred-b");
    }
    expect(shown.map(({ parent }) => parent)).toEqual([windowA, undefined, undefined, undefined]);
    expect(shown[0]?.buttons).toEqual(["Alice (alice@x.io)", "Bob", "Cancel"]);
    expect(shown[0]?.detail).toBe("x.io");

    // Cancel, the last button, answers nothing.
    response = 2;
    const { port, request } = session();
    answerPasskeyAccounts(port, {
      pageOf: () => pages[0],
      chooseAccount: (choice) => choosePasskeyAccount(choice, ports),
    });
    const dismissed = await request({ relyingPartyId: "x.io", accounts: [alice, bob], frame: {} });
    expect(dismissed).toHaveBeenCalledExactlyOnceWith();
  });

  it("answers each request exactly once and cancels when the page lookup or the choice fails", async () => {
    const several = { relyingPartyId: "x.io", accounts: [alice, bob], frame: {} };
    const failing: ReadonlyArray<PasskeyAccountsOptions> = [
      {
        pageOf: () => {
          throw new Error("frame gone");
        },
        chooseAccount: async () => "cred-a",
      },
      { pageOf: () => pages[0], chooseAccount: async () => Promise.reject(new Error("closed")) },
      {
        pageOf: () => pages[0],
        chooseAccount: () => {
          throw new Error("no dialog");
        },
      },
      // A credential Electron did not offer.
      { pageOf: () => pages[0], chooseAccount: async () => "cred-z" },
    ];
    for (const options of failing) {
      const { port, request } = session();
      answerPasskeyAccounts(port, options);
      const callback = await request(several);
      expect(callback).toHaveBeenCalledExactlyOnceWith();
    }

    // A page closed while the person chose answers nothing.
    let open = true;
    const { port, request } = session();
    answerPasskeyAccounts(port, {
      pageOf: () => (open ? pages[0] : undefined),
      chooseAccount: async () => {
        open = false;
        return "cred-a";
      },
    });
    expect(await request(several)).toHaveBeenCalledExactlyOnceWith();

    // No account at all cancels at once.
    const empty = session();
    answerPasskeyAccounts(empty.port, {
      pageOf: () => pages[0],
      chooseAccount: async () => "cred-a",
    });
    expect(
      await empty.request({ relyingPartyId: "x.io", accounts: [], frame: null }),
    ).toHaveBeenCalledExactlyOnceWith();
  });
});

describe("passkey platform configuration", () => {
  it("configures Touch ID with the Keychain group alone, only on macOS in a build that names the group", () => {
    const group = "ABCDE12345.app.octant.desktop.webauthn";
    expect(passkeyPlatformOptions({ octantPasskeyKeychainGroup: group }, "darwin")).toEqual({
      touchID: { keychainAccessGroup: group },
    });
    expect(
      Object.keys(passkeyPlatformOptions({ octantPasskeyKeychainGroup: group }, "darwin") ?? {}),
    ).toEqual(["touchID"]);

    for (const platform of ["win32", "linux"] as const)
      expect(passkeyPlatformOptions({ octantPasskeyKeychainGroup: group }, platform)).toBe(
        undefined,
      );
    for (const manifest of [
      undefined,
      null,
      {},
      { octantPasskeyKeychainGroup: 7 },
      { octantPasskeyKeychainGroup: "abcde12345.app.octant.desktop.webauthn" },
      { octantPasskeyKeychainGroup: "ABCDE12345.app.octant.nightly.webauthn" },
      { octantPasskeyKeychainGroup: `${group}.extra` },
      { octantPasskeyKeychainGroup: "*" },
    ])
      expect(passkeyPlatformOptions(manifest, "darwin")).toBe(undefined);
  });
});
