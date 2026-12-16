import { afterEach, describe, expect, it } from "vitest";
import {
  HIDE_ACCOUNT_IDENTITIES_EVENT,
  HIDE_ACCOUNT_IDENTITIES_STORAGE_KEY,
  hiddenIdentityName,
  readHideAccountIdentities,
  revealIdentityHint,
  spokenIdentity,
  writeHideAccountIdentities,
} from "./hideAccountIdentities";

function memoryStorage(): Pick<Storage, "getItem" | "setItem" | "removeItem"> {
  const values = new Map<string, string>();
  return {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => void values.set(key, value),
    removeItem: (key) => void values.delete(key),
  };
}

describe("hiding account identities", () => {
  afterEach(() => writeHideAccountIdentities(false));

  it("is off by default and keeps this client's choice", () => {
    const storage = memoryStorage();
    expect(readHideAccountIdentities(storage)).toBe(false);
    writeHideAccountIdentities(true, storage);
    expect(readHideAccountIdentities(storage)).toBe(true);
    expect(storage.getItem(HIDE_ACCOUNT_IDENTITIES_STORAGE_KEY)).toBe("on");
    writeHideAccountIdentities(false, storage);
    expect(readHideAccountIdentities(storage)).toBe(false);
    expect(storage.getItem(HIDE_ACCOUNT_IDENTITIES_STORAGE_KEY)).toBeNull();
  });

  it("stays off, and keeps a choice for this window, when the browser blocks storage", () => {
    const before = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
    Object.defineProperty(globalThis, "localStorage", {
      configurable: true,
      get: () => {
        throw new DOMException("Access denied", "SecurityError");
      },
    });
    try {
      expect(readHideAccountIdentities()).toBe(false);
      writeHideAccountIdentities(true);
      expect(readHideAccountIdentities()).toBe(true);
      writeHideAccountIdentities(false);
      expect(readHideAccountIdentities()).toBe(false);
    } finally {
      if (before === undefined) Reflect.deleteProperty(globalThis, "localStorage");
      else Object.defineProperty(globalThis, "localStorage", before);
    }
  });

  it("tells this window when the choice changes", () => {
    let seen = 0;
    const onChange = () => {
      seen += 1;
    };
    globalThis.addEventListener?.(HIDE_ACCOUNT_IDENTITIES_EVENT, onChange);
    try {
      writeHideAccountIdentities(true);
      writeHideAccountIdentities(false);
      if (typeof globalThis.addEventListener === "function") {
        expect(seen).toBe(2);
      }
    } finally {
      globalThis.removeEventListener?.(HIDE_ACCOUNT_IDENTITIES_EVENT, onChange);
    }
  });

  it("speaks a placeholder that does not name the value", () => {
    expect(spokenIdentity("email", "ada@example.test", true)).toBe("hidden email");
    expect(spokenIdentity("email", "ada@example.test", false)).toBe("ada@example.test");
    expect(hiddenIdentityName("username")).toBe("hidden username");
    expect(revealIdentityHint("email")).toBe("Click to reveal email");
  });
});
