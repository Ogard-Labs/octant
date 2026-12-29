import { decodeConnectHostStatus, type ConnectHostSignIn } from "@octant/contracts/octant-connect";
import { describe, expect, it } from "vitest";
import {
  connectAskedAgo,
  connectCodeRefusalWords,
  connectCodeWords,
  connectJoinCodeFrom,
  connectJoinCodeProblem,
  connectLinkedWords,
  connectLinksWords,
  connectTermsWords,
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

describe("the eight digits a person types", () => {
  it("says why what was typed cannot be a code", () => {
    // A device that shows six runs an Octant from before eight, and is never taken.
    for (const few of ["", "  ", "48", "482-915", "4829 150"]) {
      expect(connectJoinCodeProblem(few)).toBe(
        "Type all eight digits. If the new device shows six, update Octant on it first.",
      );
    }
    for (const other of ["123456789", "4829150O", "ZZZZ-ZZZZ-ZZZZ-ZZZZ"]) {
      expect(connectJoinCodeProblem(other)).toBe("A code has eight digits.");
    }
  });

  it("takes a code however it was spaced, and nothing it has a problem with", () => {
    for (const typed of ["48291507", "4829-1507", " 4829 1507 ", "4829\u00a01507"]) {
      expect(connectJoinCodeProblem(typed)).toBeUndefined();
      expect(connectJoinCodeFrom(typed)).toBe("4829 1507");
    }
    for (const wrong of ["", "482915", "482 915", "4829150", "4829150O"]) {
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

describe("what the account's links may be", () => {
  it.each([
    [undefined, undefined],
    [{}, undefined],
    [{ most: 100 }, "Your account may have 100 at once."],
    [{ mostDays: 30 }, "Each lasts 30 days at most."],
    [{ most: 5, mostDays: 1 }, "Your account may have 5 at once, each for 1 day at most."],
  ])("is said for %o", (links, words) => {
    expect(connectLinksWords(links)).toBe(words);
  });
});

describe("what signing in accepts", () => {
  const pages = ["https://octant.example.com/terms", "https://octant.example.com/privacy"];

  it("names the service, and leads to its terms and then its privacy notice", () => {
    expect(connectLinkedWords(connectTermsWords("https://octant.example.com"), pages)).toEqual([
      { text: "By signing in you accept the " },
      { text: "terms", opens: pages[0] },
      { text: " of octant.example.com. Its " },
      { text: "privacy notice", opens: pages[1] },
      { text: " says what it keeps about you." },
    ]);
  });

  it("leads there also from the first and the last word of a sentence", () => {
    expect(connectLinkedWords("[Terms] before [privacy]", pages)).toEqual([
      { text: "Terms", opens: pages[0] },
      { text: " before " },
      { text: "privacy", opens: pages[1] },
    ]);
  });
});
