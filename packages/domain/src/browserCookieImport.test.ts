import { describe, expect, it } from "vitest";
import { parseSafariBinaryCookies } from "./browserCookieImport";

const COCOA_EPOCH_OFFSET_SECONDS = 978_307_200;
const NOW = 1_800_000_000;
const FUTURE = NOW + 86_400;
const PAST = NOW - 60;

interface TestCookieSpec {
  readonly domain: string;
  readonly name: string;
  readonly path: string;
  readonly value: string;
  readonly flags?: number;
  readonly expiresUnixSeconds?: number;
}

function encodeCookieRecord(spec: TestCookieSpec): Uint8Array {
  const enc = new TextEncoder();
  const domain = enc.encode(`${spec.domain}\0`);
  const name = enc.encode(`${spec.name}\0`);
  const path = enc.encode(`${spec.path}\0`);
  const value = enc.encode(`${spec.value}\0`);
  const urlOffset = 56;
  const nameOffset = urlOffset + domain.length;
  const pathOffset = nameOffset + name.length;
  const valueOffset = pathOffset + path.length;
  const size = valueOffset + value.length;
  const out = new Uint8Array(size);
  const view = new DataView(out.buffer);
  view.setUint32(0, size, true);
  view.setUint32(4, 0, true);
  view.setUint32(8, spec.flags ?? 0, true);
  view.setUint32(12, 0, true);
  view.setUint32(16, urlOffset, true);
  view.setUint32(20, nameOffset, true);
  view.setUint32(24, pathOffset, true);
  view.setUint32(28, valueOffset, true);
  view.setFloat64(
    40,
    spec.expiresUnixSeconds === undefined
      ? 0
      : spec.expiresUnixSeconds - COCOA_EPOCH_OFFSET_SECONDS,
    true,
  );
  view.setFloat64(48, NOW - COCOA_EPOCH_OFFSET_SECONDS, true);
  out.set(domain, urlOffset);
  out.set(name, nameOffset);
  out.set(path, pathOffset);
  out.set(value, valueOffset);
  return out;
}

function encodePage(cookies: ReadonlyArray<TestCookieSpec>): Uint8Array {
  const encoded = cookies.map(encodeCookieRecord);
  const headerSize = 8 + encoded.length * 4 + 4;
  const totalSize = headerSize + encoded.reduce((sum, item) => sum + item.length, 0);
  const out = new Uint8Array(totalSize);
  const view = new DataView(out.buffer);
  view.setUint32(0, 0x00000100, false);
  view.setUint32(4, encoded.length, true);
  let offset = headerSize;
  encoded.forEach((record, index) => {
    view.setUint32(8 + index * 4, offset, true);
    out.set(record, offset);
    offset += record.length;
  });
  return out;
}

function encodeBinaryCookies(pages: ReadonlyArray<ReadonlyArray<TestCookieSpec>>): Uint8Array {
  const encodedPages = pages.map(encodePage);
  const headerSize = 8 + encodedPages.length * 4;
  const footerSize = 8;
  const total = headerSize + encodedPages.reduce((sum, p) => sum + p.length, 0) + footerSize;
  const out = new Uint8Array(total);
  const view = new DataView(out.buffer);
  out.set(new TextEncoder().encode("cook"), 0);
  view.setUint32(4, encodedPages.length, false);
  let offset = headerSize;
  encodedPages.forEach((page, index) => {
    view.setUint32(8 + index * 4, page.length, false);
    out.set(page, offset);
    offset += page.length;
  });
  return out;
}

describe("parseSafariBinaryCookies", () => {
  it("parses Safari pages with flags, SameSite bits, expiry, and skipped invalid entries", () => {
    const file = encodeBinaryCookies([
      [
        {
          domain: ".github.com",
          name: "user_session",
          path: "/",
          value: "tok-1",
          flags: 0x1 | 0x4 | (5 << 3),
          expiresUnixSeconds: FUTURE,
        },
        {
          domain: "app.example.com",
          name: "strict_sid",
          path: "/app",
          value: "tok-2",
          flags: 0x1 | (7 << 3),
          expiresUnixSeconds: FUTURE,
        },
      ],
      [
        {
          domain: "expired.example.com",
          name: "old",
          path: "/",
          value: "gone",
          expiresUnixSeconds: PAST,
        },
        {
          domain: "cross.example.com",
          name: "none_tok",
          path: "/",
          value: "tok-3",
          flags: 0x1 | (4 << 3),
        },
      ],
    ]);

    expect(parseSafariBinaryCookies(file, { nowSeconds: NOW })).toEqual({
      status: "read",
      skipped: 1,
      cookies: [
        {
          domain: ".github.com",
          hostOnly: false,
          name: "user_session",
          value: "tok-1",
          path: "/",
          secure: true,
          httpOnly: true,
          expiresAt: FUTURE,
          sameSite: "lax",
        },
        {
          domain: "app.example.com",
          hostOnly: true,
          name: "strict_sid",
          value: "tok-2",
          path: "/app",
          secure: true,
          httpOnly: false,
          expiresAt: FUTURE,
          sameSite: "strict",
        },
        {
          domain: "cross.example.com",
          hostOnly: true,
          name: "none_tok",
          value: "tok-3",
          path: "/",
          secure: true,
          httpOnly: false,
          sameSite: "no_restriction",
        },
      ],
    });
  });

  it("filters to one site and its parent domain cookies without counting other sites as skipped", () => {
    const file = encodeBinaryCookies([
      [
        {
          domain: ".github.com",
          name: "parent_domain",
          path: "/",
          value: "yes",
          expiresUnixSeconds: FUTURE,
        },
        {
          domain: "github.com",
          name: "parent_host_only",
          path: "/",
          value: "no",
          expiresUnixSeconds: FUTURE,
        },
        {
          domain: "gist.github.com",
          name: "exact_host",
          path: "/",
          value: "yes-2",
          expiresUnixSeconds: FUTURE,
        },
        {
          domain: "gist.github.com",
          name: "expired_here",
          path: "/",
          value: "no",
          expiresUnixSeconds: PAST,
        },
        {
          domain: "other.example",
          name: "expired_other",
          path: "/",
          value: "no",
          expiresUnixSeconds: PAST,
        },
      ],
    ]);

    const result = parseSafariBinaryCookies(file, { nowSeconds: NOW, site: "gist.github.com" });
    expect(result.status).toBe("read");
    if (result.status !== "read") return;
    expect(result.cookies.map((cookie) => cookie.name)).toEqual(["parent_domain", "exact_host"]);
    expect(result.skipped).toBe(1);
  });

  it("reads an empty Safari cookie file with zero pages", () => {
    expect(parseSafariBinaryCookies(encodeBinaryCookies([]), { nowSeconds: NOW })).toEqual({
      status: "read",
      cookies: [],
      skipped: 0,
    });
  });

  it("refuses malformed or truncated binary cookie files as unreadable", () => {
    expect(parseSafariBinaryCookies(new Uint8Array([1, 2, 3]), { nowSeconds: NOW })).toEqual({
      status: "unreadable",
    });
    expect(
      parseSafariBinaryCookies(new TextEncoder().encode("nope0000"), { nowSeconds: NOW }),
    ).toEqual({ status: "unreadable" });

    const valid = encodeBinaryCookies([
      [{ domain: "example.com", name: "a", path: "/", value: "b", expiresUnixSeconds: FUTURE }],
    ]);
    expect(parseSafariBinaryCookies(valid.subarray(0, 20), { nowSeconds: NOW })).toEqual({
      status: "unreadable",
    });
  });
});
