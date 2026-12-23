import { decodeConnectHostStatus, type ConnectHostSignIn } from "@octant/contracts/octant-connect";
import { describe, expect, it } from "vitest";
import {
  connectAskedAgo,
  connectCodeRefusalWords,
  connectCodeWords,
  connectJoinCodeFrom,
  connectJoinCodeProblem,
} from "./connectWords";

const signIn = (over: object): ConnectHostSignIn => {
  const status = decodeConnectHostStatus({
    signIn: {
      address: "https://octant.example.com",
      requestId: "44444444-4444-4444-8444-444444444444",
      expiresAt: "2027-01-02T10:10:00.000Z",
      triesLeft: 5,
      via: { kind: "email", email: "ada@example.com", delivery: "mail" },
      ...over,
    },
    standing: { kind: "unknown" },
    asking: [],
    reachable: true,
    remoteAccess: "on",
    profile: { kind: "off" },
  });
  if (status.signIn === undefined) throw new Error("No sign-in in the fixture.");
  return status.signIn;
};
const openUrl = "https://octant.example.com/sign-in/provider?request=1";
const provider = { kind: "provider", name: "Google", openUrl };

describe("the six digits a person types", () => {
  it("says why what was typed cannot be a code", () => {
    for (const few of ["", "  ", "48", "482-91"]) {
      expect(connectJoinCodeProblem(few)).toBe("Type the six digits.");
    }
    for (const mailed of ["12345678", "1234 5678"]) {
      expect(connectJoinCodeProblem(mailed)).toBe(
        "That is the code from the mail. Type the six digits on the new device's screen.",
      );
    }
    for (const other of ["1234567", "123456789", "48291O", "ZZZZ-ZZZZ-ZZZZ-ZZZZ"]) {
      expect(connectJoinCodeProblem(other)).toBe("A code has six digits.");
    }
  });

  it("takes a code however it was spaced, and nothing it has a problem with", () => {
    for (const typed of ["482915", "482-915", " 482 915 ", "482\u00a0915"]) {
      expect(connectJoinCodeProblem(typed)).toBeUndefined();
      expect(connectJoinCodeFrom(typed)).toBe("482 915");
    }
    for (const wrong of ["", "48291", "12345678", "48291O"]) {
      expect(connectJoinCodeFrom(wrong)).toBeUndefined();
    }
  });
});

describe("when a request was made", () => {
  it("is said in whole minutes, and as now when the clocks differ", () => {
    const askedAt = "2027-01-02T10:00:00.000Z";
    const after = (seconds: number) =>
      connectAskedAgo(askedAt, Date.parse(askedAt) + seconds * 1000);
    expect(after(0)).toBe("just now");
    expect(after(59)).toBe("just now");
    expect(after(-300)).toBe("just now");
    expect(after(60)).toBe("1 minute ago");
    expect(after(119)).toBe("1 minute ago");
    expect(after(12 * 60 + 30)).toBe("12 minutes ago");
  });
});

describe("a sign-in under way", () => {
  it("says how long a mailed code is, and not whether the address may sign in", () => {
    expect(connectCodeWords(signIn({}))).toBe(
      "If ada@example.com may sign in to octant.example.com, an eight-digit code is on its way to that address.",
    );
  });

  it("asks for no code once the browser hands its answer back", () => {
    const passkey = signIn({ via: { kind: "passkey", openUrl }, returns: true });
    const back = signIn({ via: provider, returns: true });
    for (const waiting of [passkey, back]) {
      expect(connectCodeWords(waiting)).toBe("Octant goes on by itself when you are done.");
      expect(connectCodeRefusalWords("code-refused", waiting)).toBe(
        "That did not work. Start again.",
      );
    }
    const typed = signIn({ via: provider });
    expect(connectCodeWords(typed)).toContain("then type the code it shows");
    expect(connectCodeRefusalWords("code-refused", typed)).toContain("That code did not work");
  });
});
