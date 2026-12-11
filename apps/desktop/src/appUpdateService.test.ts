import { createHash, generateKeyPairSync, sign } from "node:crypto";
import { EventEmitter } from "node:events";
import { Server } from "node:http";
import { Readable } from "node:stream";
import { gzipSync } from "node:zlib";
import type {
  AppReleaseRing,
  AppUpdateProduct,
  AppUpdateRelease,
  AppVersion,
} from "@octant/contracts/app-updates";
import {
  OCTANT_UPDATE_CHECK_DISCLOSURE,
  OCTANT_UPDATE_CHECK_INFERENCE,
} from "@octant/contracts/app-updates";
import { canonicalReleaseBytes, canonicalReleaseBytesWithoutProduct } from "@octant/domain";
import { DESKTOP_FLAVOR_IDENTITIES, RELEASE_TRUSTED_KEYS } from "@octant/host-runtime";
import { describe, expect, it, vi } from "vitest";
import {
  createFeedVerifier,
  DEFAULT_OCTANT_UPDATE_FEED_BASE_URL,
  OCTANT_UPDATE_PREVIEW_PUBLIC_KEY,
  OCTANT_UPDATE_PUBLIC_KEY,
  OCTANT_UPDATE_TRUSTED_KEYS,
  fetchUpdateFeed,
  fetchVerifiedArtifact,
  resolveUpdateFeedBaseUrl,
  UPDATE_CHECK_USER_AGENT,
  UPDATE_FEED_BASE_URL_ENVIRONMENT_VARIABLE,
  updateFeedUrl,
} from "./appUpdateFeed";
import { createPinnedUpdateFetch, isPrivateAddress } from "@octant/host-runtime";
import {
  createPackagedWindowsInstallerPort,
  OCTANT_WINDOWS_PUBLISHER,
  type WindowsInstallerApplyResult,
  type WindowsInstallerFiles,
  type WindowsInstallerPort,
  type WindowsInstallLocation,
} from "./windowsInstallerUpdate";
import {
  createAppUpdateService,
  supportsSignedDesktopUpdateChannel,
  type AppUpdaterPort,
} from "./appUpdateService";

const keys = generateKeyPairSync("ed25519");
const publicKeyBase64 = keys.publicKey.export({ format: "der", type: "spki" }).toString("base64");

type RingKeys = Readonly<Record<AppReleaseRing, ReadonlyArray<string>>>;

/** One key trusted everywhere, for tests about what a feed proves rather than which ring signs it. */
function onEveryRing(publicKey: string): RingKeys {
  return { stable: [publicKey], preview: [publicKey], candidate: [publicKey] };
}

const artifactBytes = Buffer.from("octant-0.3.0-arm64-release");
const artifactDigest = createHash("sha256").update(artifactBytes).digest("hex");

/** A response body from bytes, in the shape `Response` accepts. */
function served(bytes: Buffer): ArrayBuffer {
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
}

const release = {
  product: "octant",
  version: "0.3.0",
  platform: "darwin",
  arch: "arm64",
  ring: "stable",
  url: "https://updates.example.test/Octant-0.3.0-arm64.zip",
  sha256: artifactDigest,
  releasedAt: "2026-08-19T09:00:00.000Z",
} as unknown as AppUpdateRelease;

function signedFeed(over: Partial<Record<string, unknown>> = {}): unknown {
  const payload = { ...release, ...over } as AppUpdateRelease;
  return {
    schemaVersion: 1,
    release: payload,
    signature: sign(null, canonicalReleaseBytes(payload), keys.privateKey).toString("base64"),
  };
}

function updater(): AppUpdaterPort & {
  readonly emit: (event: string) => void;
  readonly calls: { setFeedURL: string[]; checkForUpdates: number; quitAndInstall: number };
} {
  const listeners = new Map<string, (...args: readonly unknown[]) => void>();
  const calls = { setFeedURL: [] as string[], checkForUpdates: 0, quitAndInstall: 0 };
  return {
    calls,
    emit: (event) => listeners.get(event)?.(),
    on: (event, listener) => void listeners.set(event, listener),
    setFeedURL: (options) => void calls.setFeedURL.push(options.url),
    checkForUpdates: () => void (calls.checkForUpdates += 1),
    quitAndInstall: () => void (calls.quitAndInstall += 1),
  };
}

const FEED_BASE_URL = "https://updates.example.test";
const FEED_URL = `${FEED_BASE_URL}/stable/darwin-arm64.json`;

function service(
  options: {
    readonly document?: unknown;
    readonly fetchFails?: boolean;
    readonly publicKey?: string;
    readonly trust?: RingKeys;
    readonly currentVersion?: string;
    readonly feedBaseUrl?: string;
    readonly ring?: AppReleaseRing;
    readonly allowedRings?: ReadonlyArray<AppReleaseRing>;
    /** What the artifact host actually serves, when it disagrees with the signed hash. */
    readonly serves?: Buffer;
    readonly artifactUnreachable?: boolean;
    readonly product?: AppUpdateProduct;
  } = {},
) {
  const port = updater();
  const feedBaseUrl = options.feedBaseUrl ?? FEED_BASE_URL;
  const feedUrl = updateFeedUrl(feedBaseUrl, {
    ring: options.ring ?? "stable",
    platform: "darwin",
    arch: "arm64",
  });
  const fetchImpl = vi.fn(async (input: string) => {
    if (options.fetchFails === true) throw new Error("offline");
    if (input.startsWith(feedUrl)) {
      return new Response(JSON.stringify(options.document ?? signedFeed()), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }
    if (options.artifactUnreachable === true) return new Response("", { status: 404 });
    return new Response(served(options.serves ?? artifactBytes), { status: 200 });
  }) as unknown as typeof globalThis.fetch;
  const updates = createAppUpdateService({
    updater: port,
    feedBaseUrl,
    app: {
      version: (options.currentVersion ?? "0.2.0") as AppVersion,
      platform: "darwin",
      arch: "arm64",
      product: options.product ?? "octant",
    },
    ...(options.ring === undefined ? {} : { ring: options.ring }),
    ...(options.allowedRings === undefined ? {} : { allowedRings: options.allowedRings }),
    automaticChecks: true,
    verifier: createFeedVerifier(
      options.trust ?? onEveryRing(options.publicKey ?? publicKeyBase64),
    ),
    fetchImpl,
    clock: () => "2026-08-19T10:00:00.000Z",
  });
  return { fetchImpl, port, updates };
}

describe("update verification", () => {
  it("shows an empty channel without claiming the installed build is current or offering a download", async () => {
    const { updates, port, fetchImpl } = service({
      document: { schemaVersion: 1, status: "empty" },
    });
    expect(await updates.check()).toMatchObject({
      status: "idle",
      message: "No release is available in this channel.",
    });
    expect(updates.state().available).toBeUndefined();
    await updates.download();
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(port.calls.setFeedURL).toHaveLength(0);
  });

  it("clears an earlier offer when the channel becomes empty", async () => {
    const { updates, port, fetchImpl } = service();
    await updates.check();
    expect(updates.state().available).toBeDefined();
    vi.mocked(fetchImpl).mockResolvedValueOnce(
      new Response(JSON.stringify({ schemaVersion: 1, status: "empty" })),
    );
    await updates.check();
    expect(updates.state().status).toBe("idle");
    expect(updates.state().available).toBeUndefined();
    await updates.download();
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    expect(port.calls.setFeedURL).toHaveLength(0);
  });

  it("drops the previous check's message when a later check answers without one", async () => {
    // "No release is available in this channel." describes one check. Left in
    // place it is read beside a later "Up to date" - or beside a later
    // failure's own sentence - as if both were current.
    const { updates, fetchImpl } = service({ document: { schemaVersion: 1, status: "empty" } });
    await updates.check();
    expect(updates.state().message).toBe("No release is available in this channel.");

    vi.mocked(fetchImpl).mockResolvedValueOnce(
      new Response(JSON.stringify(signedFeed({ version: "0.1.0" })), {
        status: 200,
        headers: { "content-type": "application/json" },
      }),
    );
    await updates.check();
    expect(updates.state().status).toBe("up-to-date");
    expect(updates.state().message).toBeUndefined();
    vi.mocked(fetchImpl).mockRejectedValueOnce(new Error("offline"));
    expect((await updates.check()).refusal).toBe("unreachable");
    expect(updates.state().message).toBeDefined();
    vi.mocked(fetchImpl).mockResolvedValueOnce(
      new Response(JSON.stringify(signedFeed()), { status: 200 }),
    );
    expect((await updates.check()).status).toBe("available");
    expect(updates.state().message).toBeUndefined();
    expect(updates.state().refusal).toBeUndefined();
  });

  it("does not treat a release disguised as an empty channel as an empty response", async () => {
    const { updates } = service({ document: { schemaVersion: 1, status: "empty", release } });
    expect(await updates.check()).toMatchObject({ status: "refused", refusal: "malformed" });
  });

  it("offers a release its own key signed", async () => {
    const { updates } = service();

    const state = await updates.check();

    expect(state.status).toBe("available");
    expect(String(state.available?.version)).toBe("0.3.0");
  });

  it("carries signed feed notes on an offered release", async () => {
    const { updates } = service({ document: signedFeed({ notes: "The dock keeps pins." }) });

    const state = await updates.check();

    expect(state.status).toBe("available");
    expect(state.available?.notes).toBe("The dock keeps pins.");
  });

  it("refuses a release signed by a key that is not ours", async () => {
    const other = generateKeyPairSync("ed25519");
    const payload = release;
    const { updates } = service({
      document: {
        schemaVersion: 1,
        release: payload,
        signature: sign(null, canonicalReleaseBytes(payload), other.privateKey).toString("base64"),
      },
    });

    const state = await updates.check();

    expect(state).toMatchObject({ status: "refused", refusal: "untrusted-signature" });
    expect(state.available).toBeUndefined();
  });

  it("does not surface notes from an untrusted feed", async () => {
    const other = generateKeyPairSync("ed25519");
    const payload = { ...release, notes: "Install this." } as AppUpdateRelease;
    const { updates } = service({
      document: {
        schemaVersion: 1,
        release: payload,
        signature: sign(null, canonicalReleaseBytes(payload), other.privateKey).toString("base64"),
      },
    });

    const state = await updates.check();

    expect(state).toMatchObject({ status: "refused", refusal: "untrusted-signature" });
    expect(state.available).toBeUndefined();
  });

  it("refuses a release whose payload was swapped after signing", async () => {
    // The signature covers where the bytes come from, so redirecting the
    // download invalidates it rather than riding along on it.
    const feed = signedFeed() as { release: AppUpdateRelease; signature: string };
    const { updates } = service({
      document: {
        ...feed,
        release: { ...feed.release, url: "https://attacker.invalid/Octant.zip" },
      },
    });

    const state = await updates.check();

    expect(state).toMatchObject({ status: "refused", refusal: "untrusted-signature" });
  });

  it("refuses everything when the build carries no signing key", async () => {
    // A build that cannot prove provenance offers nothing rather than trusting
    // whatever answers.
    const { updates } = service({ publicKey: "" });

    const state = await updates.check();

    expect(state).toMatchObject({ status: "refused", refusal: "untrusted-signature" });
    expect(state.message).toContain("no update signing key");
  });

  it("says the server is unreachable rather than calling it a bad signature", async () => {
    // A person deciding whether to worry needs the difference.
    const { updates } = service({ fetchFails: true });

    expect(await updates.check()).toMatchObject({ status: "refused", refusal: "unreachable" });
  });

  it("reports being up to date when the feed offers what is already running", async () => {
    const { updates } = service({ currentVersion: "0.3.0" });

    expect(await updates.check()).toMatchObject({ status: "up-to-date", refusal: "not-newer" });
  });

  it("holds a feed served from somewhere else to exactly the same bar", async () => {
    // Somebody self-hosting, or a team pointing Octant at their own endpoint,
    // changes where the answer comes from and nothing about what it must prove.
    const other = generateKeyPairSync("ed25519");
    const payload = release;
    const { updates } = service({
      feedBaseUrl: "https://updates.acme-internal.test",
      document: {
        schemaVersion: 1,
        release: payload,
        signature: sign(null, canonicalReleaseBytes(payload), other.privateKey).toString("base64"),
      },
    });

    expect(await updates.check()).toMatchObject({
      status: "refused",
      refusal: "untrusted-signature",
    });
  });
});

describe("a feed behind a cross-host redirect", () => {
  it("follows the 302 to a file served from another host and still verifies it", async () => {
    let seenPath = "";
    const fetchImpl = vi.fn(async (input: string) => {
      const url = new URL(input);
      if (url.hostname === "updates.example.test") {
        const file = url.pathname.split("/").pop();
        return new Response(null, {
          status: 302,
          headers: {
            location: `https://github.com/Ogard-Labs/octant/releases/download/feed-stable/${file}`,
          },
        });
      }
      seenPath = url.pathname;
      return new Response(JSON.stringify(signedFeed()), { status: 200 });
    }) as unknown as typeof globalThis.fetch;

    const fetched = await fetchUpdateFeed(
      FEED_URL,
      { version: "0.2.0", platform: "darwin", arch: "arm64" },
      fetchImpl,
    );

    expect(fetched.kind).toBe("fetched");
    expect(seenPath).toBe("/Ogard-Labs/octant/releases/download/feed-stable/darwin-arm64.json");
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    expect(vi.mocked(fetchImpl).mock.calls[0]?.[1]).toMatchObject({ redirect: "manual" });
    const document = (fetched as { document: { release: AppUpdateRelease; signature: string } })
      .document;
    expect(
      createFeedVerifier(onEveryRing(publicKeyBase64)).verify(
        canonicalReleaseBytes(document.release),
        document.signature,
        "stable",
      ),
    ).toBe(true);
  });

  it("follows a relative redirect on the explicitly authorized origin", async () => {
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(null, { status: 307, headers: { location: "next.json" } }),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify(signedFeed()), { status: 200 }),
      ) as unknown as typeof globalThis.fetch;

    expect(
      await fetchUpdateFeed(
        FEED_URL,
        { version: "0.2.0", platform: "darwin", arch: "arm64" },
        fetchImpl,
      ),
    ).toMatchObject({ kind: "fetched" });
    expect(vi.mocked(fetchImpl).mock.calls[1]?.[0]).toBe(
      "https://updates.example.test/stable/next.json",
    );
  });

  it.each([
    "http://attacker.test/feed.json",
    "https://127.0.0.1/feed.json",
    "https://169.254.169.254/latest/meta-data",
    "https://[::ffff:127.0.0.1]/feed.json",
    "https://localhost/feed.json",
  ])("refuses a redirect that widens the request to %s", async (location) => {
    const fetchImpl = vi.fn(
      async () => new Response(null, { status: 302, headers: { location } }),
    ) as unknown as typeof globalThis.fetch;

    await expect(
      fetchUpdateFeed(FEED_URL, { version: "0.2.0", platform: "darwin", arch: "arm64" }, fetchImpl),
    ).resolves.toEqual({ kind: "unreachable" });
    expect(fetchImpl).toHaveBeenCalledOnce();
  });

  it("bounds redirect chains and refuses an incomplete redirect", async () => {
    const looping = vi.fn(
      async () => new Response(null, { status: 302, headers: { location: "/again" } }),
    ) as unknown as typeof globalThis.fetch;
    const incomplete = vi.fn(
      async () => new Response(null, { status: 302 }),
    ) as unknown as typeof globalThis.fetch;
    const identity = { version: "0.2.0", platform: "darwin", arch: "arm64" };

    await expect(fetchUpdateFeed(FEED_URL, identity, looping)).resolves.toEqual({
      kind: "unreachable",
    });
    expect(looping).toHaveBeenCalledTimes(6);
    await expect(fetchUpdateFeed(FEED_URL, identity, incomplete)).resolves.toEqual({
      kind: "unreachable",
    });
  });
});

describe("the update network boundary", () => {
  const identity = { version: "0.2.0", platform: "darwin", arch: "arm64" };

  it("retains the authority of an explicitly configured private initial origin", async () => {
    const fetchImpl = vi.fn(
      async () => new Response(JSON.stringify(signedFeed()), { status: 200 }),
    ) as unknown as typeof globalThis.fetch;

    await expect(
      fetchUpdateFeed("https://127.0.0.1/feed.json", identity, fetchImpl),
    ).resolves.toMatchObject({ kind: "fetched" });
    expect(fetchImpl).toHaveBeenCalledOnce();
  });

  it("cancels a feed as soon as streamed bytes exceed the feed limit", async () => {
    const cancel = vi.fn();
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new Uint8Array(64 * 1024));
        controller.enqueue(new Uint8Array(1));
      },
      cancel,
    });
    const fetchImpl = vi.fn(
      async () => new Response(body, { status: 200 }),
    ) as unknown as typeof globalThis.fetch;

    await expect(fetchUpdateFeed(FEED_URL, identity, fetchImpl)).resolves.toEqual({
      kind: "malformed",
    });
    expect(cancel).toHaveBeenCalledOnce();
  });

  it("rejects a declared oversized feed before reading its body", async () => {
    const cancel = vi.fn();
    const body = new ReadableStream<Uint8Array>({ cancel });
    const fetchImpl = vi.fn(
      async () =>
        new Response(body, { status: 200, headers: { "content-length": String(64 * 1024 + 1) } }),
    ) as unknown as typeof globalThis.fetch;

    await expect(fetchUpdateFeed(FEED_URL, identity, fetchImpl)).resolves.toEqual({
      kind: "malformed",
    });
    expect(cancel).toHaveBeenCalledOnce();
  });

  it("ends a feed request at its deadline", async () => {
    const deadline = new AbortController();
    const timeout = vi.spyOn(AbortSignal, "timeout").mockReturnValue(deadline.signal);
    try {
      const fetchImpl = vi.fn(
        async (_input: string, init?: RequestInit) =>
          new Promise<Response>((_resolve, reject) => {
            init?.signal?.addEventListener("abort", () => reject(init.signal?.reason), {
              once: true,
            });
          }),
      ) as unknown as typeof globalThis.fetch;

      const pending = fetchUpdateFeed(FEED_URL, identity, fetchImpl);
      deadline.abort(new DOMException("The operation timed out", "TimeoutError"));
      await expect(pending).resolves.toEqual({ kind: "unreachable" });
      expect(timeout).toHaveBeenCalledWith(30 * 1000);
    } finally {
      timeout.mockRestore();
    }
  });

  it("aborts while a feed body is still being read", async () => {
    const caller = new AbortController();
    let bodyController: ReadableStreamDefaultController<Uint8Array> | undefined;
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        bodyController = controller;
        controller.enqueue(new TextEncoder().encode("{"));
      },
    });
    const fetchImpl = vi.fn(async (_input: string, init?: RequestInit) => {
      init?.signal?.addEventListener(
        "abort",
        () => bodyController?.error(new DOMException("The operation was aborted", "AbortError")),
        { once: true },
      );
      return new Response(body, { status: 200 });
    }) as unknown as typeof globalThis.fetch;

    const pending = fetchUpdateFeed(FEED_URL, identity, fetchImpl, caller.signal);
    await vi.waitFor(() => expect(fetchImpl).toHaveBeenCalledOnce());
    caller.abort();

    await expect(pending).resolves.toEqual({ kind: "unreachable" });
  });

  it("refuses private DNS answers in the connect-time pinned transport", async () => {
    const fetchImpl = createPinnedUpdateFetch({
      resolveAll: async () => ["93.184.216.34", "127.0.0.1"],
    });

    await expect(
      fetchImpl("https://updates.example.test/feed.json", {
        signal: AbortSignal.timeout(1_000),
      }),
    ).rejects.toThrow(/private-address/);
  });

  it.each([204, 205, 304])(
    "converts the null-body HTTP status %s without throwing",
    async (status) => {
      const incoming = Object.assign(Readable.from([]), {
        statusCode: status,
        statusMessage: "No body",
        headers: {},
      });
      const requestPort = Object.assign(new EventEmitter(), { end: vi.fn() });
      const request = vi.fn((_options: unknown, respond: (message: typeof incoming) => void) => {
        queueMicrotask(() => respond(incoming));
        return requestPort;
      }) as unknown as typeof import("node:https").request;
      const fetchImpl = createPinnedUpdateFetch({
        resolveAll: async () => ["93.184.216.34"],
        request,
      });

      const response = await fetchImpl("https://updates.example.test/feed.json");

      expect(response.status).toBe(status);
      expect(response.body).toBeNull();
    },
  );

  it("rejects an HTTP status Fetch cannot represent instead of throwing asynchronously", async () => {
    const incoming = Object.assign(Readable.from([]), {
      statusCode: 600,
      statusMessage: "Invalid",
      headers: {},
    });
    const requestPort = Object.assign(new EventEmitter(), { end: vi.fn() });
    const request = vi.fn((_options: unknown, respond: (message: typeof incoming) => void) => {
      queueMicrotask(() => respond(incoming));
      return requestPort;
    }) as unknown as typeof import("node:https").request;
    const fetchImpl = createPinnedUpdateFetch({
      resolveAll: async () => ["93.184.216.34"],
      request,
    });

    await expect(fetchImpl("https://updates.example.test/feed.json")).rejects.toThrow(
      /invalid HTTP status/,
    );
    expect(incoming.destroyed).toBe(true);
  });

  it("decodes compressed responses before the updater applies its byte limit", async () => {
    const document = JSON.stringify(signedFeed());
    const compressed = gzipSync(document);
    const incoming = Object.assign(Readable.from([compressed]), {
      statusCode: 200,
      statusMessage: "OK",
      headers: {
        "content-encoding": "gzip",
        "content-length": String(compressed.byteLength),
      },
    });
    const requestPort = Object.assign(new EventEmitter(), { end: vi.fn() });
    const request = vi.fn((_options: unknown, respond: (message: typeof incoming) => void) => {
      queueMicrotask(() => respond(incoming));
      return requestPort;
    }) as unknown as typeof import("node:https").request;
    const fetchImpl = createPinnedUpdateFetch({
      resolveAll: async () => ["93.184.216.34"],
      request,
    });

    const response = await fetchImpl("https://updates.example.test/feed.json");

    await expect(response.text()).resolves.toBe(document);
    expect(response.headers.get("content-encoding")).toBeNull();
    expect(response.headers.get("content-length")).toBeNull();
  });

  it("counts decoded rather than compressed feed bytes against the limit", async () => {
    const compressed = gzipSync(JSON.stringify({ value: "a".repeat(64 * 1024) }));
    const incoming = Object.assign(Readable.from([compressed]), {
      statusCode: 200,
      statusMessage: "OK",
      headers: {
        "content-encoding": "gzip",
        "content-length": String(compressed.byteLength),
      },
    });
    const requestPort = Object.assign(new EventEmitter(), { end: vi.fn() });
    const request = vi.fn((_options: unknown, respond: (message: typeof incoming) => void) => {
      queueMicrotask(() => respond(incoming));
      return requestPort;
    }) as unknown as typeof import("node:https").request;
    const fetchImpl = createPinnedUpdateFetch({
      resolveAll: async () => ["93.184.216.34"],
      request,
    });

    await expect(fetchUpdateFeed(FEED_URL, identity, fetchImpl)).resolves.toEqual({
      kind: "malformed",
    });
  });

  it("rejects an invalid compressed body without an uncaught stream error", async () => {
    const incoming = Object.assign(Readable.from([Buffer.from("not gzip")]), {
      statusCode: 200,
      statusMessage: "OK",
      headers: { "content-encoding": "gzip" },
    });
    const requestPort = Object.assign(new EventEmitter(), { end: vi.fn() });
    const request = vi.fn((_options: unknown, respond: (message: typeof incoming) => void) => {
      queueMicrotask(() => respond(incoming));
      return requestPort;
    }) as unknown as typeof import("node:https").request;
    const fetchImpl = createPinnedUpdateFetch({
      resolveAll: async () => ["93.184.216.34"],
      request,
    });

    const response = await fetchImpl("https://updates.example.test/feed.json");

    await expect(response.arrayBuffer()).rejects.toThrow();
  });

  it.each([
    "127.0.0.1",
    "169.254.169.254",
    "10.0.0.1",
    "192.168.0.1",
    "::1",
    "fe80::1",
    "fd00::1",
    "::ffff:127.0.0.1",
    "4000::1",
    "8000::1",
  ])("classifies %s as a non-public update destination", (address) => {
    expect(isPrivateAddress(address)).toBe(true);
  });

  it("keeps allocated global unicast IPv6 reachable", () => {
    expect(isPrivateAddress("2001:4860:4860::8888")).toBe(false);
  });
});

describe("per-ring signing keys", () => {
  const stableKeys = generateKeyPairSync("ed25519");
  const previewKeys = generateKeyPairSync("ed25519");
  const exported = (pair: typeof stableKeys) =>
    pair.publicKey.export({ format: "der", type: "spki" }).toString("base64");
  const trust: RingKeys = {
    stable: [exported(stableKeys)],
    preview: [exported(previewKeys), exported(stableKeys)],
    candidate: [exported(previewKeys), exported(stableKeys)],
  };
  const signedBy = (pair: typeof stableKeys, over: Partial<Record<string, unknown>> = {}) => {
    const payload = { ...release, ...over } as AppUpdateRelease;
    return {
      schemaVersion: 1,
      release: payload,
      signature: sign(null, canonicalReleaseBytes(payload), pair.privateKey).toString("base64"),
    };
  };
  const previewRelease = { version: "0.3.0-preview.20260828.4", ring: "preview" };

  it("refuses a preview-key signed feed that claims the stable ring", async () => {
    // What code running in the preview workflow could forge with the key it
    // can read: a perfectly formed stable release.
    const forged = signedBy(previewKeys);
    const stableApp = service({ trust, document: forged });
    const previewApp = service({ trust, document: forged, ring: "preview" });

    expect(await stableApp.updates.check()).toMatchObject({
      status: "refused",
      refusal: "untrusted-signature",
    });
    expect(await previewApp.updates.check()).toMatchObject({
      status: "refused",
      refusal: "untrusted-signature",
    });
  });

  it("offers a stable feed signed by the stable key", async () => {
    const { updates } = service({ trust, document: signedBy(stableKeys) });

    expect(await updates.check()).toMatchObject({ status: "available" });
  });

  it("refuses a genuine Octant Nightly build offered to Octant, and the reverse", async () => {
    const nightlyBuild = { ...previewRelease, product: "octant-nightly" };
    const octant = service({
      trust,
      ring: "preview",
      document: signedBy(previewKeys, nightlyBuild),
    });
    expect(await octant.updates.check()).toMatchObject({
      status: "refused",
      refusal: "wrong-app",
      message: "This update is for Octant Nightly, not Octant.",
    });
    expect(octant.port.calls.setFeedURL).toEqual([]);

    const nightly = service({
      trust,
      ring: "preview",
      product: "octant-nightly",
      document: signedBy(previewKeys, previewRelease),
    });
    expect(await nightly.updates.check()).toMatchObject({
      status: "refused",
      refusal: "wrong-app",
      message: "This update is for Octant, not Octant Nightly.",
    });
  });

  it("refuses a signed feed that does not name its app", async () => {
    const { product: _product, ...unnamed } = release;
    const document = {
      schemaVersion: 1,
      release: unnamed,
      signature: sign(
        null,
        canonicalReleaseBytesWithoutProduct(unnamed),
        stableKeys.privateKey,
      ).toString("base64"),
    };
    const { updates } = service({ trust, document });

    expect(await updates.check()).toMatchObject({ status: "refused", refusal: "malformed" });
  });

  it("offers a preview feed signed by the preview key", async () => {
    const { updates } = service({
      trust,
      ring: "preview",
      document: signedBy(previewKeys, previewRelease),
    });

    expect(await updates.check()).toMatchObject({ status: "available" });
  });

  it("offers a preview feed signed by the stable key, so older installs can reach the preview key", async () => {
    const { updates } = service({
      trust,
      ring: "preview",
      document: signedBy(stableKeys, previewRelease),
    });

    expect(await updates.check()).toMatchObject({ status: "available" });
  });

  const candidateRelease = { version: "0.3.0-candidate.20261105.1", ring: "candidate" };
  const octantRings = DESKTOP_FLAVOR_IDENTITIES.stable.rings;

  it("lets Octant on Preview read the candidate feed signed by the preview key", async () => {
    const { fetchImpl, updates } = service({
      trust,
      ring: "candidate",
      allowedRings: octantRings,
      document: signedBy(previewKeys, candidateRelease),
    });

    expect(await updates.check()).toMatchObject({ status: "available", ring: "candidate" });
    const [requested] = vi.mocked(fetchImpl).mock.calls[0] as [string];
    expect(requested).toContain("/candidate/darwin-arm64.octant.json");
  });

  it("never accepts a preview-key signature for a stable release, even while Octant follows Preview", async () => {
    const forged = signedBy(previewKeys);
    const onStable = service({ trust, allowedRings: octantRings, document: forged });
    const onPreview = service({
      trust,
      ring: "candidate",
      allowedRings: octantRings,
      document: forged,
    });

    expect(await onStable.updates.check()).toMatchObject({
      status: "refused",
      refusal: "untrusted-signature",
    });
    expect(await onPreview.updates.check()).toMatchObject({
      status: "refused",
      refusal: "untrusted-signature",
    });
  });

  it("refuses a Nightly build in Octant's Preview feed", async () => {
    const { updates } = service({
      trust,
      ring: "candidate",
      allowedRings: octantRings,
      document: signedBy(previewKeys, previewRelease),
    });

    expect(await updates.check()).toMatchObject({ status: "refused", refusal: "wrong-ring" });
  });

  it("refuses a candidate build in Nightly's feed", async () => {
    const { updates } = service({
      trust,
      ring: "preview",
      allowedRings: DESKTOP_FLAVOR_IDENTITIES.nightly.rings,
      currentVersion: "0.2.0-preview.20261101.1",
      document: signedBy(previewKeys, candidateRelease),
    });

    expect(await updates.check()).toMatchObject({ status: "refused", refusal: "wrong-ring" });
  });

  it("refuses everything on a ring that has no usable key", async () => {
    const { updates } = service({
      trust: { ...trust, preview: [""] },
      ring: "preview",
      document: signedBy(previewKeys, previewRelease),
    });

    const state = await updates.check();

    expect(state).toMatchObject({ status: "refused", refusal: "untrusted-signature" });
    expect(state.message).toContain("no update signing key");
  });
});

describe("release rings", () => {
  it("follows the ring a build's own version says it was made on", async () => {
    // Nothing configured it: the version carries the ring, so a preview build
    // reads the preview feed on its first check.
    const { fetchImpl, updates } = service({ currentVersion: "0.2.0-preview.20260828.4" });
    await updates.check();
    const [requested] = vi.mocked(fetchImpl).mock.calls[0] as [string];

    expect(updates.state().ring).toBe("preview");
    expect(requested).toContain("/preview/darwin-arm64.octant-nightly.json");
  });

  it("refuses a stable feed's release while following preview", async () => {
    // The stable document is genuinely signed; it is simply not this ring's.
    const { updates } = service({ ring: "preview" });

    expect(await updates.check()).toMatchObject({ status: "refused", refusal: "wrong-ring" });
  });

  it("lets Octant choose Stable or Preview and keeps Nightly on its one ring", async () => {
    const octant = service({ allowedRings: DESKTOP_FLAVOR_IDENTITIES.stable.rings }).updates;
    expect(octant.setRing("preview")).toMatchObject({
      ring: "stable",
      status: "refused",
      refusal: "wrong-ring",
    });
    expect(octant.setRing("candidate")).toMatchObject({ ring: "candidate", status: "idle" });
    expect(octant.setRing("stable")).toMatchObject({ ring: "stable", status: "idle" });
    const nightly = service({
      ring: "preview",
      allowedRings: DESKTOP_FLAVOR_IDENTITIES.nightly.rings,
      currentVersion: "0.1.0-preview.20261103.1",
    }).updates;
    for (const other of ["stable", "candidate"] as const) {
      expect(nightly.setRing(other)).toMatchObject({
        ring: "preview",
        status: "refused",
        refusal: "wrong-ring",
      });
    }
  });

  it("refuses to start Octant on the Nightly ring or Nightly on an Octant ring", () => {
    expect(() =>
      service({ ring: "preview", allowedRings: DESKTOP_FLAVOR_IDENTITIES.stable.rings }),
    ).toThrow();
    expect(() =>
      service({ ring: "candidate", allowedRings: DESKTOP_FLAVOR_IDENTITIES.nightly.rings }),
    ).toThrow();
  });

  it("does not resurrect Stable's offer when its check finishes after Octant switched to Preview", async () => {
    let answer: (response: Response) => void = () => {
      throw new Error("No pending feed");
    };
    const response = new Promise<Response>((resolve) => {
      answer = resolve;
    });
    const fetchImpl = vi.fn(async () => response);
    const updates = createAppUpdateService({
      updater: updater(),
      feedBaseUrl: FEED_BASE_URL,
      app: { version: "0.2.0" as AppVersion, platform: "darwin", arch: "arm64", product: "octant" },
      automaticChecks: false,
      ring: "stable",
      allowedRings: DESKTOP_FLAVOR_IDENTITIES.stable.rings,
      verifier: createFeedVerifier(onEveryRing(publicKeyBase64)),
      fetchImpl,
    });
    const pending = updates.check();
    await vi.waitFor(() => expect(fetchImpl).toHaveBeenCalledOnce());
    updates.setRing("candidate");
    answer(new Response(JSON.stringify(signedFeed())));
    expect(await pending).toMatchObject({ ring: "candidate", status: "idle" });
    expect(updates.state().available).toBeUndefined();
  });

  it("does not resurrect an old ring's offer when its pending check finishes", async () => {
    let answer: (response: Response) => void = () => {
      throw new Error("No pending feed");
    };
    const response = new Promise<Response>((resolve) => {
      answer = resolve;
    });
    const fetchImpl = vi.fn(async () => response);
    const updates = createAppUpdateService({
      updater: updater(),
      feedBaseUrl: FEED_BASE_URL,
      app: { version: "0.2.0" as AppVersion, platform: "darwin", arch: "arm64", product: "octant" },
      automaticChecks: false,
      ring: "stable",
      allowedRings: ["stable"],
      verifier: createFeedVerifier(onEveryRing(publicKeyBase64)),
      fetchImpl,
    });
    const pending = updates.check();
    await vi.waitFor(() => expect(fetchImpl).toHaveBeenCalledOnce());
    updates.setRing("preview");
    answer(new Response(JSON.stringify(signedFeed())));
    expect(await pending).toMatchObject({
      ring: "stable",
      status: "refused",
      refusal: "wrong-ring",
    });
    expect(updates.state().available).toBeUndefined();
  });

  it("does not replace a ring refusal with an older hand-off failure", async () => {
    const { updates, port } = service({ allowedRings: ["stable"] });
    await updates.check();
    const listen = vi.spyOn(Server.prototype, "listen").mockImplementation(function (this: Server) {
      updates.setRing("preview");
      this.emit("error", new Error("The older hand-off failed"));
      return this;
    });
    try {
      expect(await updates.download()).toMatchObject({ status: "refused", refusal: "wrong-ring" });
      expect(port.calls.checkForUpdates).toBe(0);
    } finally {
      listen.mockRestore();
    }
  });

  it("does not replace a ring refusal with an older Linux launch refusal", async () => {
    let answer: (location: { readonly kind: "not-portable" }) => void = () => {
      throw new Error("No pending location");
    };
    const location = new Promise<{ readonly kind: "not-portable" }>((resolve) => {
      answer = resolve;
    });
    const locate = vi.fn(async () => location);
    const fetchImpl = vi.fn(async () => new Response());
    const updates = createAppUpdateService({
      updater: updater(),
      feedBaseUrl: FEED_BASE_URL,
      app: { version: "0.2.0" as AppVersion, platform: "linux", arch: "x64", product: "octant" },
      automaticChecks: false,
      ring: "stable",
      allowedRings: ["stable"],
      fetchImpl,
      portableImage: { locate, replaceAndRelaunch: async () => ({ kind: "relaunched" }) },
    });
    const pending = updates.check();
    await vi.waitFor(() => expect(locate).toHaveBeenCalledOnce());
    updates.setRing("preview");
    answer({ kind: "not-portable" });
    expect(await pending).toMatchObject({ status: "refused", refusal: "wrong-ring" });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("ignores a native download's completion after its offer was withdrawn", async () => {
    const { updates, port } = service({ allowedRings: ["stable"] });
    await updates.check();
    await updates.download();
    updates.setRing("preview");
    port.emit("update-downloaded");
    expect(updates.state()).toMatchObject({ status: "refused", refusal: "wrong-ring" });
    expect(updates.state().available).toBeUndefined();
  });

  it("closes an older native hand-off after a new check without replacing the newer offer", async () => {
    const { updates, port } = service();
    try {
      await updates.check();
      await updates.download();
      const feed = port.calls.setFeedURL[0];
      if (feed === undefined) throw new Error("No native hand-off was staged");
      expect((await fetch(feed)).status).toBe(200);
      await updates.check();
      const current = updates.state();
      port.emit("update-downloaded");
      expect(updates.state()).toEqual(current);
      await expect(fetch(feed)).rejects.toThrow();
    } finally {
      updates.dispose();
    }
  });

  it("fails the download and closes the loopback hand-off when the native updater reports update-not-available", async () => {
    const { updates, port } = service();
    try {
      await updates.check();
      await updates.download();
      const feed = port.calls.setFeedURL[0];
      if (feed === undefined) throw new Error("No native hand-off was staged");
      expect(updates.state().status).toBe("downloading");
      expect((await fetch(feed)).status).toBe(200);
      port.emit("update-not-available");
      expect(updates.state()).toMatchObject({
        status: "failed",
        message: "The update could not be downloaded.",
      });
      await expect(fetch(feed)).rejects.toThrow();
    } finally {
      updates.dispose();
    }
  });

  it("does not stage a pending download after the service is disposed", async () => {
    let answer: (response: Response) => void = () => {
      throw new Error("No pending artifact");
    };
    const artifact = new Promise<Response>((resolve) => {
      answer = resolve;
    });
    const fetchImpl = vi.fn(async (input: string | URL | Request) =>
      String(input).includes("/stable/") ? new Response(JSON.stringify(signedFeed())) : artifact,
    );
    const port = updater();
    const updates = createAppUpdateService({
      updater: port,
      feedBaseUrl: FEED_BASE_URL,
      app: { version: "0.2.0" as AppVersion, platform: "darwin", arch: "arm64", product: "octant" },
      automaticChecks: false,
      verifier: createFeedVerifier(onEveryRing(publicKeyBase64)),
      fetchImpl,
    });
    try {
      await updates.check();
      const pending = updates.download();
      await vi.waitFor(() => expect(fetchImpl).toHaveBeenCalledTimes(2));
      updates.dispose();
      answer(new Response(served(artifactBytes)));
      await pending;
      expect(port.calls.setFeedURL).toEqual([]);
      expect(port.calls.checkForUpdates).toBe(0);
    } finally {
      updates.dispose();
    }
  });

  it("drops a verified offer when the ring changes", async () => {
    // The offer was verified against the ring being followed then. Carrying it
    // across would let a preview release install after somebody chose stable.
    const { updates } = service();
    expect(await updates.check()).toMatchObject({ status: "available" });

    const switched = updates.setRing("preview");

    expect(switched.ring).toBe("preview");
    expect(switched.status).toBe("idle");
    expect(switched.available).toBeUndefined();
  });
});

describe("where the feed is", () => {
  it("uses the published endpoint when nothing is configured", () => {
    expect(resolveUpdateFeedBaseUrl({})).toBe(DEFAULT_OCTANT_UPDATE_FEED_BASE_URL);
    expect(DEFAULT_OCTANT_UPDATE_FEED_BASE_URL.startsWith("https://")).toBe(true);
  });

  it("lets a team point Octant at their own endpoint", () => {
    // The endpoint is configuration: the signature is what is trusted, so
    // moving the feed is a deployment choice rather than a security one.
    expect(
      resolveUpdateFeedBaseUrl({
        [UPDATE_FEED_BASE_URL_ENVIRONMENT_VARIABLE]: "https://updates.acme-internal.test/octant",
      }),
    ).toBe("https://updates.acme-internal.test/octant");
  });

  it("addresses a feed by ring and machine, so a ring is a directory rather than a rewrite", () => {
    // Preview and candidate read names that carry the app; the older names
    // are left to installs that predate the preview key or the product field.
    // The shape the publisher writes and the app reads. Adding a platform is a
    // new file at a known path, not a change to how anything is addressed.
    expect(
      updateFeedUrl("https://octant.sh/updates", {
        ring: "preview",
        platform: "darwin",
        arch: "arm64",
      }),
    ).toBe("https://octant.sh/updates/preview/darwin-arm64.octant-nightly.json");
    expect(
      updateFeedUrl("https://octant.sh/updates/", {
        ring: "stable",
        platform: "darwin",
        arch: "arm64",
      }),
    ).toBe("https://octant.sh/updates/stable/darwin-arm64.json");
    expect(
      updateFeedUrl("https://octant.sh/updates", {
        ring: "preview",
        platform: "linux",
        arch: "x64",
      }),
    ).toBe("https://octant.sh/updates/preview/linux-x64.octant-nightly.json");
    expect(
      updateFeedUrl("https://octant.sh/updates", {
        ring: "candidate",
        platform: "darwin",
        arch: "arm64",
      }),
    ).toBe("https://octant.sh/updates/candidate/darwin-arm64.octant.json");
    expect(
      updateFeedUrl("https://octant.sh/updates", {
        ring: "stable",
        platform: "win32",
        arch: "x64",
      }),
    ).toBe("https://octant.sh/updates/stable/win32-x64.json");
    expect(
      updateFeedUrl("https://octant.sh/updates", {
        ring: "candidate",
        platform: "win32",
        arch: "x64",
      }),
    ).toBe("https://octant.sh/updates/candidate/win32-x64.octant.json");
    expect(
      updateFeedUrl("https://octant.sh/updates", {
        ring: "preview",
        platform: "win32",
        arch: "x64",
      }),
    ).toBe("https://octant.sh/updates/preview/win32-x64.octant-nightly.json");
  });

  it("refuses a configured endpoint it cannot reach securely rather than falling back", () => {
    // Silently using the public feed would update somebody from a place they
    // did not choose, which is worse than not updating.
    expect(() =>
      resolveUpdateFeedBaseUrl({
        [UPDATE_FEED_BASE_URL_ENVIRONMENT_VARIABLE]: "http://updates.test",
      }),
    ).toThrow(/https/);
  });
});

describe("artifact integrity", () => {
  it("accepts bytes that hash to the signed release", async () => {
    const fetchImpl = vi.fn(
      async () => new Response(served(artifactBytes), { status: 200 }),
    ) as unknown as typeof globalThis.fetch;

    const outcome = await fetchVerifiedArtifact(
      { url: release.url, sha256: artifactDigest, maxBytes: 1024 },
      fetchImpl,
    );

    expect(outcome.kind).toBe("verified");
  });

  it("rejects bytes the artifact host substituted", async () => {
    // The host serving the download is not trusted, wherever it is: the signed
    // hash is what decides whether these are the bytes that were published.
    const fetchImpl = vi.fn(
      async () => new Response(served(Buffer.from("something else entirely")), { status: 200 }),
    ) as unknown as typeof globalThis.fetch;

    expect(
      await fetchVerifiedArtifact(
        { url: release.url, sha256: artifactDigest, maxBytes: 1024 },
        fetchImpl,
      ),
    ).toEqual({ kind: "corrupt" });
  });

  it("refuses to read a body far larger than a release", async () => {
    const cancel = vi.fn();
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new Uint8Array(64));
        controller.enqueue(new Uint8Array(1));
      },
      cancel,
    });
    const fetchImpl = vi.fn(
      async () => new Response(body, { status: 200 }),
    ) as unknown as typeof globalThis.fetch;

    expect(
      await fetchVerifiedArtifact(
        { url: release.url, sha256: artifactDigest, maxBytes: 64 },
        fetchImpl,
      ),
    ).toEqual({ kind: "corrupt" });
    expect(cancel).toHaveBeenCalledOnce();
  });

  it("accepts an artifact exactly at the configured byte limit", async () => {
    const fetchImpl = vi.fn(
      async () => new Response(served(artifactBytes), { status: 200 }),
    ) as unknown as typeof globalThis.fetch;

    await expect(
      fetchVerifiedArtifact(
        { url: release.url, sha256: artifactDigest, maxBytes: artifactBytes.byteLength },
        fetchImpl,
      ),
    ).resolves.toMatchObject({ kind: "verified" });
  });

  it("cancels an artifact whose declared length exceeds the configured limit", async () => {
    const cancel = vi.fn();
    const body = new ReadableStream<Uint8Array>({ cancel });
    const fetchImpl = vi.fn(
      async () => new Response(body, { status: 200, headers: { "content-length": "65" } }),
    ) as unknown as typeof globalThis.fetch;

    await expect(
      fetchVerifiedArtifact({ url: release.url, sha256: artifactDigest, maxBytes: 64 }, fetchImpl),
    ).resolves.toEqual({ kind: "corrupt" });
    expect(cancel).toHaveBeenCalledOnce();
  });
});

describe("download hand-off", () => {
  it("never lets the platform updater see a URL that was not verified", async () => {
    // The platform updater is handed a loopback feed of ours naming bytes we
    // already downloaded and hashed, not the public one: pointing it at the
    // public feed would have it download before we had checked anything.
    const { port, updates } = service();
    await updates.check();

    await updates.download();

    expect(port.calls.setFeedURL).toHaveLength(1);
    const handedOver = port.calls.setFeedURL[0] ?? "";
    expect(handedOver).toMatch(/^http:\/\/127\.0\.0\.1:\d+\//);
    expect(port.calls.checkForUpdates).toBe(1);
    const answer = (await (await fetch(handedOver)).json()) as { url: string };
    expect(answer.url).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/artifact\/0\.3\.0\.zip$/);
    expect(Buffer.from(await (await fetch(answer.url)).arrayBuffer())).toEqual(artifactBytes);
    updates.dispose();
  });

  it("refuses an artifact whose bytes are not the ones that were signed", async () => {
    // A genuine notice and a substituted delivery: the signature was fine and
    // the bytes were not, which is a different thing to tell somebody.
    const { port, updates } = service({ serves: Buffer.from("not the release") });
    await updates.check();

    const state = await updates.download();

    expect(state).toMatchObject({ status: "refused", refusal: "corrupt-artifact" });
    expect(port.calls.setFeedURL).toHaveLength(0);
    expect(port.calls.checkForUpdates).toBe(0);
  });

  it("says the artifact could not be fetched rather than staging nothing quietly", async () => {
    const { port, updates } = service({ artifactUnreachable: true });
    await updates.check();

    expect(await updates.download()).toMatchObject({ status: "refused", refusal: "unreachable" });
    expect(port.calls.setFeedURL).toHaveLength(0);
  });

  it("forgets a release once a later check withdraws the offer", async () => {
    // State should not remember an offer that has been withdrawn, so no later
    // reader can take a stale one for a current answer.
    const { port, updates } = service();
    await updates.check();
    expect(updates.state().available).toBeDefined();

    // Same service, now answering with a feed signed by somebody else.
    const other = generateKeyPairSync("ed25519");
    const stale = createAppUpdateService({
      updater: port,
      feedBaseUrl: FEED_BASE_URL,
      app: { version: "0.2.0" as AppVersion, platform: "darwin", arch: "arm64", product: "octant" },
      automaticChecks: false,
      verifier: createFeedVerifier(onEveryRing(publicKeyBase64)),
      fetchImpl: (() => {
        let call = 0;
        return async () =>
          new Response(
            JSON.stringify(
              call++ === 0
                ? signedFeed()
                : {
                    schemaVersion: 1,
                    release,
                    signature: sign(
                      null,
                      canonicalReleaseBytes(release),
                      other.privateKey,
                    ).toString("base64"),
                  },
            ),
            { status: 200 },
          );
      })() as unknown as typeof globalThis.fetch,
      clock: () => "2026-08-19T10:00:00.000Z",
    });
    await stale.check();
    expect(stale.state().available).toBeDefined();

    await stale.check();

    expect(stale.state().status).toBe("refused");
    expect(stale.state().available).toBeUndefined();
  });

  it("downloads nothing when the check refused", async () => {
    const { fetchImpl, port, updates } = service({ publicKey: "" });
    await updates.check();

    await updates.download();

    expect(fetchImpl).not.toHaveBeenCalled();
    expect(port.calls.setFeedURL).toHaveLength(0);
    expect(port.calls.checkForUpdates).toBe(0);
  });

  it("stages a downloaded update instead of applying it", async () => {
    const { port, updates } = service();
    await updates.check();
    await updates.download();

    port.emit("update-downloaded");

    expect(updates.state().status).toBe("ready");
    expect(port.calls.quitAndInstall).toBe(0);
  });
});

describe("applying an update", () => {
  async function staged() {
    const { port, updates } = service();
    await updates.check();
    await updates.download();
    port.emit("update-downloaded");
    return { port, updates };
  }

  it("applies only when the person asks and nothing is running", async () => {
    const { port, updates } = await staged();

    expect(await updates.install({ activeAgentCount: 0, activityUnconfirmed: false })).toEqual({
      kind: "installing",
    });
    expect(port.calls.quitAndInstall).toBe(1);
  });

  it("refuses to replace the app under work in flight", async () => {
    const { port, updates } = await staged();

    expect(await updates.install({ activeAgentCount: 1, activityUnconfirmed: false })).toEqual({
      kind: "wait",
      activeAgentCount: 1,
      activityUnconfirmed: false,
    });
    expect(port.calls.quitAndInstall).toBe(0);
  });

  it("refuses to apply an update that was never staged", async () => {
    const { port, updates } = service();
    await updates.check();

    expect(await updates.install({ activeAgentCount: 0, activityUnconfirmed: false })).toEqual({
      kind: "not-ready",
    });
    expect(port.calls.quitAndInstall).toBe(0);
  });

  it("refuses a Linux launch that is not a portable image without contacting the feed", async () => {
    const fetchImpl = vi.fn() as unknown as typeof globalThis.fetch;
    const updates = createAppUpdateService({
      updater: updater(),
      feedBaseUrl: FEED_BASE_URL,
      app: { version: "0.2.0" as AppVersion, platform: "linux", arch: "x64", product: "octant" },
      automaticChecks: false,
      fetchImpl,
    });
    const state = await updates.check();
    expect(state).toMatchObject({
      status: "refused",
      refusal: "unsupported-install",
      message:
        "This install cannot replace itself. Octant updates a portable image in place; a package or archive has to be replaced by hand.",
    });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("reads the signed feed on macOS, Linux, and wired Windows builds, and refuses unwired Windows builds", () => {
    expect(supportsSignedDesktopUpdateChannel("darwin")).toBe(true);
    expect(supportsSignedDesktopUpdateChannel("linux")).toBe(true);
    expect(supportsSignedDesktopUpdateChannel("win32")).toBe(false);
    expect(supportsSignedDesktopUpdateChannel("win32", "absent")).toBe(false);
    expect(supportsSignedDesktopUpdateChannel("win32", "wired")).toBe(true);
  });
});

describe("portable image updates", () => {
  const linuxRelease = {
    ...release,
    platform: "linux",
    arch: "x64",
    url: "https://updates.example.test/Octant-0.3.0-linux-x64.AppImage",
  } as unknown as AppUpdateRelease;

  function imagePort(
    location:
      | { readonly kind: "portable"; readonly path: string }
      | { readonly kind: "not-portable" }
      | {
          readonly kind: "not-writable";
          readonly path: string;
        } = { kind: "portable", path: "/opt/Octant.AppImage" },
    applied: "relaunched" | "rolled-back" | "restore-failed" = "relaunched",
  ) {
    const calls: Array<{ readonly bytes: Uint8Array; readonly sha256: string }> = [];
    return {
      calls,
      port: {
        locate: async () => location,
        replaceAndRelaunch: async (bytes: Uint8Array, sha256: string) => {
          calls.push({ bytes, sha256 });
          return { kind: applied } as const;
        },
      },
    };
  }

  function linuxService(
    options: {
      readonly document?: unknown;
      readonly serves?: Buffer;
      readonly publicKey?: string;
      readonly location?: Parameters<typeof imagePort>[0];
      readonly applied?: "relaunched" | "rolled-back" | "restore-failed";
    } = {},
  ) {
    const port = updater();
    const image = imagePort(options.location, options.applied);
    const feedUrl = updateFeedUrl(FEED_BASE_URL, {
      ring: "stable",
      platform: "linux",
      arch: "x64",
    });
    const fetchImpl = vi.fn(async (input: string) => {
      if (input.startsWith(feedUrl)) {
        return new Response(JSON.stringify(options.document ?? signedFeed(linuxRelease)), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }
      return new Response(served(options.serves ?? artifactBytes), { status: 200 });
    }) as unknown as typeof globalThis.fetch;
    const updates = createAppUpdateService({
      updater: port,
      portableImage: image.port,
      feedBaseUrl: FEED_BASE_URL,
      app: { version: "0.2.0" as AppVersion, platform: "linux", arch: "x64", product: "octant" },
      automaticChecks: false,
      verifier: createFeedVerifier(onEveryRing(options.publicKey ?? publicKeyBase64)),
      fetchImpl,
      clock: () => "2026-08-19T10:00:00.000Z",
    });
    return { fetchImpl, image, port, updates };
  }

  it("offers a release the same key signed, and does not ask the platform updater to fetch it", async () => {
    const { image, port, updates } = linuxService();

    expect(await updates.check()).toMatchObject({ status: "available" });
    expect(await updates.download()).toMatchObject({ status: "ready" });
    expect(port.calls.setFeedURL).toHaveLength(0);
    expect(port.calls.checkForUpdates).toBe(0);
    expect(image.calls).toHaveLength(0);
  });

  it("refuses a bad signature before any bytes are written", async () => {
    const other = generateKeyPairSync("ed25519");
    const { fetchImpl, image, updates } = linuxService({
      document: {
        schemaVersion: 1,
        release: linuxRelease,
        signature: sign(null, canonicalReleaseBytes(linuxRelease), other.privateKey).toString(
          "base64",
        ),
      },
    });

    expect(await updates.check()).toMatchObject({
      status: "refused",
      refusal: "untrusted-signature",
    });
    await updates.download();
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(image.calls).toHaveLength(0);
  });

  it("discards a download that does not match the signed hash and does not replace the image", async () => {
    const { image, port, updates } = linuxService({ serves: Buffer.from("not the release") });
    await updates.check();

    expect(await updates.download()).toMatchObject({
      status: "refused",
      refusal: "corrupt-artifact",
    });
    expect(image.calls).toHaveLength(0);
    expect(port.calls.setFeedURL).toHaveLength(0);
  });

  it("refuses a portable image it cannot write, and says so", async () => {
    const { fetchImpl, image, updates } = linuxService({
      location: { kind: "not-writable", path: "/opt/Octant.AppImage" },
    });

    expect(await updates.check()).toMatchObject({
      status: "refused",
      refusal: "not-writable",
      message:
        "Octant cannot write a replacement beside this portable image, so it will not install an update.",
    });
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(image.calls).toHaveLength(0);
  });

  it("replaces the image only when nothing is running, and passes the signed hash", async () => {
    const { image, port, updates } = linuxService();
    await updates.check();
    await updates.download();

    expect(await updates.install({ activeAgentCount: 1, activityUnconfirmed: false })).toEqual({
      kind: "wait",
      activeAgentCount: 1,
      activityUnconfirmed: false,
    });
    expect(image.calls).toHaveLength(0);

    expect(await updates.install({ activeAgentCount: 0, activityUnconfirmed: false })).toEqual({
      kind: "installing",
    });
    expect(image.calls).toHaveLength(1);
    expect(image.calls[0]?.sha256).toBe(artifactDigest);
    expect(Buffer.from(image.calls[0]?.bytes ?? new Uint8Array())).toEqual(artifactBytes);
    expect(port.calls.quitAndInstall).toBe(0);
  });

  it("keeps the previous image available to retry when relaunch fails", async () => {
    const { image, updates } = linuxService({ applied: "rolled-back" });
    await updates.check();
    await updates.download();

    expect(await updates.install({ activeAgentCount: 0, activityUnconfirmed: false })).toEqual({
      kind: "not-ready",
    });
    expect(updates.state()).toMatchObject({
      status: "ready",
      message: "Octant could not relaunch the update, so the previous copy was restored.",
    });
    expect(image.calls).toHaveLength(1);
  });
});

describe("Windows installer updates", () => {
  const windowsRelease = {
    ...release,
    platform: "win32",
    arch: "x64",
    url: "https://updates.example.test/Octant-0.3.0-win32-x64-setup.exe",
  } as unknown as AppUpdateRelease;

  function windowsService(
    options: {
      readonly installer?: "omitted";
      readonly location?: WindowsInstallLocation;
      readonly applied?: WindowsInstallerApplyResult;
    } = {},
  ) {
    const port = updater();
    const calls: Array<{ readonly bytes: Uint8Array; readonly sha256: string }> = [];
    const installer: WindowsInstallerPort = {
      locate: async () =>
        options.location ?? { kind: "installed", installDirectory: "C:\\Programs\\Octant" },
      verifyAndRun: async (bytes, sha256) => {
        calls.push({ bytes, sha256 });
        return options.applied ?? { kind: "launched" };
      },
    };
    const feedUrl = updateFeedUrl(FEED_BASE_URL, {
      ring: "stable",
      platform: "win32",
      arch: "x64",
    });
    const fetchImpl = vi.fn(async (input: string) => {
      if (input.startsWith(feedUrl)) {
        return new Response(JSON.stringify(signedFeed(windowsRelease)), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }
      return new Response(served(artifactBytes), { status: 200 });
    }) as unknown as typeof globalThis.fetch;
    const updates = createAppUpdateService({
      updater: port,
      ...(options.installer === "omitted" ? {} : { windowsInstaller: installer }),
      feedBaseUrl: FEED_BASE_URL,
      app: { version: "0.2.0" as AppVersion, platform: "win32", arch: "x64", product: "octant" },
      automaticChecks: false,
      verifier: createFeedVerifier(onEveryRing(publicKeyBase64)),
      fetchImpl,
      clock: () => "2026-08-19T10:00:00.000Z",
    });
    return { calls, fetchImpl, port, updates };
  }

  it("keeps refusing Windows when the app was not given the installer hand-off", async () => {
    const { fetchImpl, updates } = windowsService({ installer: "omitted" });

    expect(await updates.check()).toMatchObject({
      status: "refused",
      refusal: "untrusted-signature",
    });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("refuses a copy the installer did not place without contacting the feed", async () => {
    const { fetchImpl, updates } = windowsService({ location: { kind: "not-installed" } });

    expect(await updates.check()).toMatchObject({
      status: "refused",
      refusal: "unsupported-install",
    });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("hands the verified bytes to the installer only when the person relaunches with nothing running", async () => {
    const { calls, port, updates } = windowsService();

    expect(await updates.check()).toMatchObject({ status: "available" });
    expect(await updates.download()).toMatchObject({ status: "ready" });
    expect(port.calls.setFeedURL).toHaveLength(0);
    expect(calls).toHaveLength(0);

    expect(await updates.install({ activeAgentCount: 1, activityUnconfirmed: false })).toEqual({
      kind: "wait",
      activeAgentCount: 1,
      activityUnconfirmed: false,
    });
    expect(calls).toHaveLength(0);

    expect(await updates.install({ activeAgentCount: 0, activityUnconfirmed: false })).toEqual({
      kind: "installing",
    });
    expect(calls).toHaveLength(1);
    expect(calls[0]?.sha256).toBe(artifactDigest);
    expect(port.calls.quitAndInstall).toBe(0);
  });

  it("discards an installer that is not signed by Octant's publisher", async () => {
    const { updates } = windowsService({
      applied: { kind: "untrusted-publisher", reason: "other-publisher" },
    });
    await updates.check();
    await updates.download();

    expect(await updates.install({ activeAgentCount: 0, activityUnconfirmed: false })).toEqual({
      kind: "not-ready",
    });
    expect(updates.state()).toMatchObject({
      status: "refused",
      refusal: "untrusted-signature",
      message: "The downloaded installer is not signed by Octant's publisher, so it was discarded.",
    });
    expect(updates.state().available).toBeUndefined();
  });

  it("says an unsigned installer cannot be installed in-app, and discards it", async () => {
    const { updates } = windowsService({
      applied: { kind: "untrusted-publisher", reason: "unsigned" },
    });
    await updates.check();
    await updates.download();

    expect(await updates.install({ activeAgentCount: 0, activityUnconfirmed: false })).toEqual({
      kind: "not-ready",
    });
    expect(updates.state()).toMatchObject({
      status: "refused",
      refusal: "untrusted-signature",
      message:
        "The downloaded installer is unsigned, so in-app installation is unavailable and it was discarded.",
    });
    expect(updates.state().available).toBeUndefined();
  });

  it("reports failure without installing when the owned host cannot be stopped first", async () => {
    const { updates } = windowsService({ applied: { kind: "host-stop-failed" } });
    await updates.check();
    await updates.download();

    expect(await updates.install({ activeAgentCount: 0, activityUnconfirmed: false })).toEqual({
      kind: "not-ready",
    });
    expect(updates.state()).toMatchObject({
      status: "failed",
      message:
        "Octant could not stop its local host before starting the installer, so nothing was installed.",
    });
  });

  it("says the signature check could not run, and installs nothing", async () => {
    const { updates } = windowsService({ applied: { kind: "check-unavailable" } });
    await updates.check();
    await updates.download();

    expect(await updates.install({ activeAgentCount: 0, activityUnconfirmed: false })).toEqual({
      kind: "not-ready",
    });
    expect(updates.state()).toMatchObject({
      status: "failed",
      message: "Windows could not check the installer's signature, so nothing was installed.",
    });
  });

  it("completes the full packaged Windows installer hand-off end to end with Authenticode, host stop, and relaunch", async () => {
    const installerBytes = Buffer.alloc(0x90);
    installerBytes.write("MZ", 0, "latin1");
    installerBytes.writeUInt32LE(0x40, 0x3c);
    installerBytes.write("PE\0\0", 0x40, "latin1");
    installerBytes.write("octant-win32-installer", 0x80, "latin1");
    const installerSha = createHash("sha256").update(installerBytes).digest("hex");
    const peRelease = { ...windowsRelease, sha256: installerSha } as unknown as AppUpdateRelease;

    const written = new Map<string, Uint8Array>();
    const files: WindowsInstallerFiles = {
      makePrivateDirectory: async () => "C:\\Users\\person\\AppData\\Local\\Temp\\octant-update-9",
      writeFile: async (path, bytes) => void written.set(path, bytes),
      readFile: async (path) => {
        const stored = written.get(path);
        if (stored === undefined) throw new Error("missing");
        return stored;
      },
      removeDirectory: async () => void written.clear(),
    };
    const events: string[] = [];
    const localAppData = "C:\\Users\\person\\AppData\\Local";
    const installDir = `${localAppData}\\Programs\\Octant`;
    const windowsInstaller = createPackagedWindowsInstallerPort({
      platform: "win32",
      packaged: true,
      productName: "Octant",
      executablePath: `${installDir}\\Octant.exe`,
      environment: { LOCALAPPDATA: localAppData },
      exists: async (path) =>
        path.toLowerCase() === `${installDir}\\uninstall octant.exe`.toLowerCase(),
      files,
      readSignature: async () => {
        events.push("authenticode");
        return { kind: "read", status: "Valid", publisher: OCTANT_WINDOWS_PUBLISHER };
      },
      beforeLaunch: async () => {
        events.push("stop-host");
      },
      launch: async (path, args) => {
        events.push(`launch:${path}:${args.join(" ")}`);
      },
      quit: () => {
        events.push("quit");
      },
    });
    expect(windowsInstaller).toBeDefined();

    const feedUrl = updateFeedUrl(FEED_BASE_URL, {
      ring: "stable",
      platform: "win32",
      arch: "x64",
    });
    const fetchImpl = vi.fn(async (input: string) => {
      if (input.startsWith(feedUrl)) {
        return new Response(JSON.stringify(signedFeed(peRelease)), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }
      return new Response(served(installerBytes), { status: 200 });
    }) as unknown as typeof globalThis.fetch;

    const port = updater();
    const updates = createAppUpdateService({
      updater: port,
      ...(windowsInstaller === undefined ? {} : { windowsInstaller }),
      feedBaseUrl: FEED_BASE_URL,
      app: { version: "0.2.0" as AppVersion, platform: "win32", arch: "x64", product: "octant" },
      automaticChecks: false,
      verifier: createFeedVerifier(onEveryRing(publicKeyBase64)),
      fetchImpl,
      clock: () => "2026-08-19T10:00:00.000Z",
    });

    expect(await updates.check()).toMatchObject({ status: "available" });
    expect(await updates.download()).toMatchObject({ status: "ready" });
    // Download alone never verifies, stops the host, or runs the installer.
    expect(events).toEqual([]);
    expect(port.calls.setFeedURL).toHaveLength(0);

    // Explicit install hands off in strict order and refuses a duplicate concurrent call.
    const first = updates.install({ activeAgentCount: 0, activityUnconfirmed: false });
    const duplicate = updates.install({ activeAgentCount: 0, activityUnconfirmed: false });
    expect(await duplicate).toEqual({ kind: "not-ready" });
    expect(await first).toEqual({ kind: "installing" });
    expect(events).toEqual([
      "authenticode",
      "stop-host",
      "launch:C:\\Users\\person\\AppData\\Local\\Temp\\octant-update-9\\octant-update-setup.exe:/S /relaunch",
      "quit",
    ]);
    expect(port.calls.quitAndInstall).toBe(0);
  });
});

describe("automatic checking", () => {
  function scheduled(automaticChecks: boolean) {
    const port = updater();
    const fetchImpl = vi.fn(
      async () => new Response(JSON.stringify(signedFeed()), { status: 200 }),
    ) as unknown as typeof globalThis.fetch;
    const timers: Array<() => void> = [];
    const updates = createAppUpdateService({
      updater: port,
      feedBaseUrl: FEED_BASE_URL,
      app: { version: "0.2.0" as AppVersion, platform: "darwin", arch: "arm64", product: "octant" },
      automaticChecks,
      verifier: createFeedVerifier(onEveryRing(publicKeyBase64)),
      fetchImpl,
      clock: () => "2026-08-19T10:00:00.000Z",
      schedule: (_delayMs, callback) => {
        timers.push(callback);
        return () => void timers.splice(timers.indexOf(callback), 1);
      },
    });
    return { fetchImpl, timers, updates };
  }

  it("schedules nothing until the persisted preference says it may", () => {
    // The host starts with automatic checks off, so a person who turned them
    // off does not get one check per launch before the setting is read.
    const { timers, updates } = scheduled(false);

    expect(timers).toHaveLength(0);
    expect(updates.state().available).toBeUndefined();
  });

  it("checks on a schedule once switched on", async () => {
    const { fetchImpl, timers, updates } = scheduled(false);
    updates.setAutomaticChecks(true);

    expect(timers).toHaveLength(1);
    timers[0]?.();
    await vi.waitFor(() => expect(fetchImpl).toHaveBeenCalledOnce());
    updates.dispose();
  });

  it("makes no request at all once switched off", async () => {
    // Off is not a check whose answer is discarded: nothing leaves the machine.
    const { fetchImpl, timers, updates } = scheduled(false);
    updates.setAutomaticChecks(true);
    updates.setAutomaticChecks(false);

    expect(timers).toHaveLength(0);
    expect(fetchImpl).not.toHaveBeenCalled();
    updates.dispose();
  });
});

describe("what an update check discloses", () => {
  const identity = { version: "0.2.0", platform: "darwin", arch: "arm64" };

  it("sends the version and the machine it needs a build for, and nothing else", async () => {
    // Three parameters select a release. Anything beyond them would be
    // something this path had no reason to carry.
    const fetchImpl = vi.fn(
      async () => new Response("{}", { status: 200 }),
    ) as unknown as typeof globalThis.fetch;

    await fetchUpdateFeed(FEED_URL, identity, fetchImpl);

    const [sent, init] = vi.mocked(fetchImpl).mock.calls[0] as [string, RequestInit];
    const parameters = new URL(sent).searchParams;
    expect([...parameters.keys()].sort()).toEqual(["arch", "platform", "version"]);
    expect(parameters.get("version")).toBe("0.2.0");
    const headers = init.headers as Record<string, string>;
    expect(headers["user-agent"]).toBe(UPDATE_CHECK_USER_AGENT);
    // Not the default agent string, which would add the Electron and OS build.
    expect(headers["user-agent"]).not.toMatch(/\d/);
    expect(init.credentials).toBe("omit");
    expect(Object.keys(headers).sort()).toEqual(["accept", "user-agent"]);
  });

  it("compiles a usable release public key", () => {
    expect(OCTANT_UPDATE_PUBLIC_KEY).not.toBe("");
    expect(createFeedVerifier().configured("stable")).toBe(true);
    expect(createFeedVerifier(onEveryRing("")).configured("stable")).toBe(false);
  });

  it("trusts only the stable key for the stable ring", () => {
    // The preview key is reachable from unreviewed main; nothing it signs may
    // verify as stable.
    expect(OCTANT_UPDATE_TRUSTED_KEYS.stable).toEqual([OCTANT_UPDATE_PUBLIC_KEY]);
    expect(OCTANT_UPDATE_TRUSTED_KEYS.stable).not.toContain(OCTANT_UPDATE_PREVIEW_PUBLIC_KEY);
    for (const ring of ["preview", "candidate"] as const) {
      expect(OCTANT_UPDATE_TRUSTED_KEYS[ring]).toContain(OCTANT_UPDATE_PREVIEW_PUBLIC_KEY);
      expect(OCTANT_UPDATE_TRUSTED_KEYS[ring]).toContain(OCTANT_UPDATE_PUBLIC_KEY);
    }
  });

  it("trusts the same release keys a headless host reads", () => {
    // The release tooling rewrites the keys in appUpdateFeed.ts; a rotation that
    // misses the shared list would leave a hub refusing feeds the app accepts.
    expect(OCTANT_UPDATE_TRUSTED_KEYS).toEqual(RELEASE_TRUSTED_KEYS);
  });

  it("refuses to fetch a feed over plain HTTP", async () => {
    const fetchImpl = vi.fn() as unknown as typeof globalThis.fetch;

    expect(
      await fetchUpdateFeed("http://updates.example.test/feed.json", identity, fetchImpl),
    ).toEqual({ kind: "unreachable" });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("keeps the documented disclosure to what the request actually sends", () => {
    // If the request ever carries more than this, the list is wrong.
    expect(OCTANT_UPDATE_CHECK_DISCLOSURE).toHaveLength(5);
    expect(OCTANT_UPDATE_CHECK_DISCLOSURE.join(" ")).not.toMatch(
      /account|identifier|thread|Project|usage/i,
    );
  });

  it("says what a server can work out, not only what is sent", () => {
    // "We send almost nothing" is easy to say; the inference is the part
    // somebody assessing this actually needs.
    expect(OCTANT_UPDATE_CHECK_INFERENCE.join(" ")).toMatch(/IP address/);
    expect(OCTANT_UPDATE_CHECK_INFERENCE.join(" ")).toMatch(/no cookie/i);
  });
});
