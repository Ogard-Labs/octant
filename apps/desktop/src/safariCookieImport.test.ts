import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  createSafariCookieSource,
  macAppBundlePath,
  safariCookieCandidatePaths,
} from "./safariCookieImport";

const COCOA_EPOCH_OFFSET_SECONDS = 978_307_200;
const NOW_SECONDS = 1_800_000_000;
const FUTURE_SECONDS = NOW_SECONDS + 3_600;

const created: string[] = [];

afterEach(() => {
  for (const dir of created.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function tempHome(): string {
  const dir = mkdtempSync(join(tmpdir(), "octant-safari-test-"));
  created.push(dir);
  return dir;
}

function makeBinaryCookies(
  cookies: ReadonlyArray<{
    readonly domain: string;
    readonly name: string;
    readonly value: string;
    readonly path?: string;
    readonly flags?: number;
  }>,
): Uint8Array {
  const enc = new TextEncoder();
  const records = cookies.map((cookie) => {
    const domain = enc.encode(`${cookie.domain}\0`);
    const name = enc.encode(`${cookie.name}\0`);
    const path = enc.encode(`${cookie.path ?? "/"}\0`);
    const value = enc.encode(`${cookie.value}\0`);
    const urlOffset = 56;
    const nameOffset = urlOffset + domain.length;
    const pathOffset = nameOffset + name.length;
    const valueOffset = pathOffset + path.length;
    const size = valueOffset + value.length;
    const buf = new Uint8Array(size);
    const view = new DataView(buf.buffer);
    view.setUint32(0, size, true);
    view.setUint32(8, cookie.flags ?? 0x1, true);
    view.setUint32(16, urlOffset, true);
    view.setUint32(20, nameOffset, true);
    view.setUint32(24, pathOffset, true);
    view.setUint32(28, valueOffset, true);
    view.setFloat64(40, FUTURE_SECONDS - COCOA_EPOCH_OFFSET_SECONDS, true);
    buf.set(domain, urlOffset);
    buf.set(name, nameOffset);
    buf.set(path, pathOffset);
    buf.set(value, valueOffset);
    return buf;
  });
  const pageHeaderSize = 8 + records.length * 4 + 4;
  const pageSize = pageHeaderSize + records.reduce((sum, item) => sum + item.length, 0);
  const page = new Uint8Array(pageSize);
  const pageView = new DataView(page.buffer);
  pageView.setUint32(0, 0x00000100, false);
  pageView.setUint32(4, records.length, true);
  let cursor = pageHeaderSize;
  records.forEach((record, index) => {
    pageView.setUint32(8 + index * 4, cursor, true);
    page.set(record, cursor);
    cursor += record.length;
  });

  const out = new Uint8Array(12 + pageSize + 8);
  const view = new DataView(out.buffer);
  out.set(enc.encode("cook"), 0);
  view.setUint32(4, 1, false);
  view.setUint32(8, pageSize, false);
  out.set(page, 12);
  return out;
}

describe("Safari cookie source", () => {
  it("reports Full Disk Access required when macOS denies opening the Safari cookie container", () => {
    const home = tempHome();
    const source = createSafariCookieSource({
      home,
      platform: "darwin",
      probePath: () => "permission-denied",
    });
    expect(source.access()).toBe("full-disk-access-required");
    expect(source.read()).toEqual({ status: "refused", reason: "full-disk-access-required" });
  });

  it("reads cookies from a copy of Safari's container store and filters by site", () => {
    const home = tempHome();
    const [containerPath] = safariCookieCandidatePaths(home);
    if (containerPath === undefined) throw new Error("expected container candidate path");
    mkdirSync(dirname(containerPath), { recursive: true });
    writeFileSync(
      containerPath,
      makeBinaryCookies([
        { domain: ".github.com", name: "session", value: "gh-secret", flags: 0x1 | 0x4 | (5 << 3) },
        { domain: "other.example", name: "other", value: "skip-me" },
      ]),
    );

    const source = createSafariCookieSource({
      home,
      platform: "darwin",
      now: () => NOW_SECONDS * 1_000,
    });
    expect(source.access()).toBe("available");
    expect(source.read("gist.github.com")).toEqual({
      status: "read",
      skipped: 0,
      cookies: [
        {
          domain: ".github.com",
          hostOnly: false,
          name: "session",
          value: "gh-secret",
          path: "/",
          secure: true,
          httpOnly: true,
          expiresAt: FUTURE_SECONDS,
          sameSite: "lax",
        },
      ],
    });
  });

  it("reports unavailable off macOS", () => {
    const home = tempHome();
    const source = createSafariCookieSource({ home, platform: "linux" });
    expect(source.access()).toBe("unavailable");
    expect(source.read()).toEqual({ status: "refused", reason: "source-not-found" });
  });

  it("resolves the enclosing macOS .app bundle from an executable path", () => {
    expect(macAppBundlePath("/Applications/Octant.app/Contents/MacOS/Octant")).toBe(
      "/Applications/Octant.app",
    );
    expect(macAppBundlePath("/usr/local/bin/octant")).toBe("/usr/local/bin/octant");
  });
});
