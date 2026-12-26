import { expect, test } from "bun:test";
import { mailboxOf, readAddress, siteOf } from "./address.ts";

test("an address has one spelling, and nothing in it that shows as something else", () => {
  expect(readAddress("New@Example.org")).toBe("new@example.org");
  expect(readAddress("øyvind@example.no")).toBe("øyvind@example.no");
  for (const text of [
    "new",
    "a b@example.org",
    "a@example.org.",
    "a@example..org",
    "a\u001b[2J@example.org",
    "a\u202eb@example.org",
  ]) {
    expect(readAddress(text)).toBeUndefined();
  }
});

test("a limit for a mail domain counts its subdomains, and not a whole country", () => {
  expect(siteOf("a@example.org")).toBe("example.org");
  expect(siteOf("a@one.two.example.org")).toBe("example.org");
  expect(siteOf("a@mail.example.co.uk")).toBe("example.co.uk");
  expect(siteOf("a@x.example.no")).toBe("example.no");
});

test("a limit for a mailbox counts its spellings", () => {
  expect(mailboxOf("some.one+news@example.org")).toBe("some.one@example.org");
  expect(mailboxOf("some.one+news@googlemail.com")).toBe("someone@gmail.com");
  expect(mailboxOf("+tag@example.org")).toBe("+tag@example.org");
});
