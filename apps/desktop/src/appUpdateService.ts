import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import type {
  AppReleaseRing,
  AppUpdateProduct,
  AppUpdateRelease,
  AppUpdateState,
  AppVersion,
} from "@octant/contracts/app-updates";
import {
  resolveUpdateInstallReadiness,
  resolveUpdateOffer,
  ringForVersion,
  type UpdateWorkInFlight,
} from "@octant/domain";
import {
  createFeedVerifier,
  fetchUpdateFeed,
  fetchVerifiedArtifact,
  type FeedVerifier,
  isEmptyFeedMarker,
  updateFeedUrl,
} from "./appUpdateFeed";
import type { PortableImageApplyResult, PortableImagePort } from "./portableImageUpdate";
import type { WindowsInstallerApplyResult, WindowsInstallerPort } from "./windowsInstallerUpdate";

/**
 * Platforms that publish a signed desktop update feed.
 *
 * Linux publishes the same kind of feed. Reading it is not the same as being
 * able to install: a package or archive launch still refuses before any
 * request, because the only file this service will replace is the portable
 * image it was started from.
 *
 * Windows publishes one too, and packaged Windows builds wire the signed
 * per-user installer hand-off so updates check the signed feed, verify the
 * downloaded installer's SHA-256 and Authenticode publisher, stop the owned
 * host, and relaunch only when the person asks. Without the hand-off (such as
 * an unpackaged development build), Windows refuses fail-closed.
 */
export function supportsSignedDesktopUpdateChannel(
  platform: string,
  windowsInstaller: "wired" | "absent" = "absent",
): boolean {
  return (
    platform === "darwin" ||
    platform === "linux" ||
    (platform === "win32" && windowsInstaller === "wired")
  );
}

/**
 * The slice of Electron's `autoUpdater` this service drives.
 *
 * A port rather than the module itself, so the ordering below — verify, then
 * and only then let the platform updater see a URL — is testable without an
 * Electron runtime.
 */
export interface AppUpdaterPort {
  setFeedURL(options: { readonly url: string; readonly serverType?: "json" | "default" }): void;
  checkForUpdates(): void;
  quitAndInstall(): void;
  on(
    event: "update-downloaded" | "error" | "update-not-available",
    listener: (...args: readonly unknown[]) => void,
  ): void;
}

export interface AppUpdateServiceOptions {
  readonly updater: AppUpdaterPort;
  /**
   * The base every feed address is built from. Not a single URL: the ring can
   * change while the app runs, and each ring is its own feed.
   */
  readonly feedBaseUrl: string;
  /**
   * The largest release Octant will read into memory to verify. A release is a
   * known size; a body far past it is not one.
   */
  readonly maxArtifactBytes?: number;
  readonly app: {
    readonly version: AppVersion;
    readonly platform: string;
    readonly arch: string;
    /** Which app this is; a signed release for the other app is refused. */
    readonly product: AppUpdateProduct;
  };
  readonly automaticChecks: boolean;
  /**
   * The ring to follow before the persisted preference arrives. Defaults to
   * the ring this build belongs to, which is read from its own version — a
   * preview build follows previews unless it is told otherwise.
   */
  readonly ring?: AppReleaseRing;
  readonly allowedRings?: ReadonlyArray<AppReleaseRing>;
  readonly verifier?: FeedVerifier;
  readonly fetchImpl?: typeof globalThis.fetch;
  readonly clock?: () => string;
  /** Injected so the automatic schedule is testable without waiting on a clock. */
  readonly schedule?: (delayMs: number, callback: () => void) => () => void;
  readonly onState?: (state: AppUpdateState) => void;
  /**
   * How a Linux portable image is found and replaced.
   *
   * Absent on macOS, where the platform updater applies a verified artifact.
   * On Linux the service never asks that updater to swap anything: the image
   * is replaced only after the signed hash matches, and only at the path the
   * runtime named.
   */
  readonly portableImage?: PortableImagePort;
  /**
   * How a Windows copy hands a verified installer over.
   *
   * Absent means Windows has no signed update channel. When present, only a
   * copy the per-user installer placed is offered anything, and the installer
   * runs only after its Authenticode signature names Octant's publisher.
   */
  readonly windowsInstaller?: WindowsInstallerPort;
}

/**
 * Check for, stage, and apply an update — in that order, and never past a gate
 * that refused.
 *
 * Two independent checks stand between the feed and a running binary. This
 * service owns the first: an Ed25519 signature over the release, and a version
 * that is strictly newer and built for this machine. The platform updater owns
 * the second, verifying the replacement's code signature against the running
 * app's designated requirement before it swaps anything.
 *
 * Neither substitutes for the other, so the platform updater is never given a
 * URL this service has not verified. That is why the verified URL is handed
 * over through a loopback feed of our own rather than by pointing the platform
 * updater at the public feed: if it fetched the feed itself it would download
 * before we had checked anything, which is the ordering the whole design exists
 * to prevent.
 */
export function createAppUpdateService(options: AppUpdateServiceOptions) {
  const verifier = options.verifier ?? createFeedVerifier();
  const clock = options.clock ?? (() => new Date().toISOString());
  const schedule =
    options.schedule ??
    ((delayMs, callback) => {
      const timer = setTimeout(callback, delayMs);
      // Never hold the app open for a version check.
      timer.unref?.();
      return () => clearTimeout(timer);
    });
  let automaticChecks = options.automaticChecks;
  let ring: AppReleaseRing = options.ring ?? ringForVersion(options.app.version);
  if (options.allowedRings !== undefined && !options.allowedRings.includes(ring)) {
    throw new TypeError("This app cannot follow the configured release ring.");
  }
  let state: AppUpdateState = {
    status: "idle",
    currentVersion: options.app.version,
    automaticChecks,
    ring,
    ...(options.allowedRings === undefined ? {} : { allowedRings: options.allowedRings }),
  };
  let staged: { readonly feedUrl: string; readonly close: () => void } | undefined;
  let stagedImage:
    | { readonly bytes: Uint8Array; readonly sha256: string; readonly version: AppVersion }
    | undefined;
  let cancelScheduled: (() => void) | undefined;
  let generation = 0;
  let nativeDownloadGeneration: number | undefined;
  let installing = false;

  const publish = (next: Partial<AppUpdateState>): AppUpdateState => {
    state = { ...state, ...next, currentVersion: options.app.version, automaticChecks, ring };
    options.onState?.(state);
    return state;
  };

  /**
   * Publish a state that offers nothing, dropping any release a previous check
   * had verified.
   *
   * `download` already refuses unless the status says a release is on offer, so
   * this is not the thing standing between a refusal and a download. It is so
   * that no caller can later read a stale `available` and take it for a current
   * answer — the state should not remember an offer that has been withdrawn.
   */
  const publishWithoutOffer = (next: Partial<AppUpdateState>): AppUpdateState => {
    // The release a previous check verified, the sentence it published and its
    // refusal all describe *that* check. Keeping any of them lets a later
    // answer carry a withdrawn offer, or read "Up to date" beside "No release
    // is available in this channel." - which is what happened.
    const { available: _withdrawn, message: _stale, refusal: _previous, ...rest } = state;
    state = { ...rest, ...next, currentVersion: options.app.version, automaticChecks, ring };
    stagedImage = undefined;
    options.onState?.(state);
    return state;
  };

  options.updater.on("update-downloaded", () => {
    if (nativeDownloadGeneration === undefined) return;
    const current = nativeDownloadGeneration === generation && state.status === "downloading";
    nativeDownloadGeneration = undefined;
    releaseLoopback();
    if (!current) return;
    // Staged, not applied. Relaunching is the person's to ask for.
    publish({ status: "ready" });
  });
  options.updater.on("error", () => {
    if (nativeDownloadGeneration === undefined) return;
    const current = nativeDownloadGeneration === generation && state.status === "downloading";
    nativeDownloadGeneration = undefined;
    releaseLoopback();
    if (!current) return;
    publish({ status: "failed", message: "The update could not be downloaded." });
  });
  options.updater.on("update-not-available", () => {
    if (nativeDownloadGeneration === undefined) return;
    const current = nativeDownloadGeneration === generation && state.status === "downloading";
    nativeDownloadGeneration = undefined;
    releaseLoopback();
    if (!current) return;
    publish({ status: "failed", message: "The update could not be downloaded." });
  });

  function releaseLoopback(): void {
    staged?.close();
    staged = undefined;
    stagedImage = undefined;
  }

  function scheduleNextCheck(delayMs: number): void {
    cancelScheduled = schedule(delayMs, () => {
      cancelScheduled = undefined;
      if (!automaticChecks) return;
      void service.check().finally(() => {
        if (automaticChecks) scheduleNextCheck(AUTOMATIC_CHECK_INTERVAL_MS);
      });
    });
  }

  /**
   * Refuse a Linux launch this service cannot replace, before any request.
   *
   * A missing runtime path is a package or archive. A path that is not
   * writable cannot be swapped atomically, so offering a download would only
   * fetch bytes we have already decided not to use.
   */
  async function linuxLaunchRefusal(
    requestedGeneration = generation,
  ): Promise<AppUpdateState | undefined> {
    if (options.app.platform !== "linux") return undefined;
    let location: Awaited<ReturnType<PortableImagePort["locate"]>>;
    try {
      location = await (options.portableImage?.locate() ??
        Promise.resolve({ kind: "not-portable" as const }));
    } catch {
      location = { kind: "not-portable" };
    }
    if (requestedGeneration !== generation) return state;
    if (location.kind === "portable") return undefined;
    return publishWithoutOffer({
      status: "refused",
      refusal: location.kind === "not-writable" ? "not-writable" : "unsupported-install",
      checkedAt: clock() as AppUpdateState["checkedAt"],
      message:
        location.kind === "not-writable" ? NOT_WRITABLE_MESSAGE : UNSUPPORTED_INSTALL_MESSAGE,
    });
  }

  /**
   * Refuse a Windows copy the installer did not place, before any request:
   * running the installer would write a second copy, not replace this one.
   */
  async function windowsLaunchRefusal(
    requestedGeneration = generation,
  ): Promise<AppUpdateState | undefined> {
    if (options.app.platform !== "win32" || options.windowsInstaller === undefined) {
      return undefined;
    }
    let location: Awaited<ReturnType<WindowsInstallerPort["locate"]>>;
    try {
      location = await options.windowsInstaller.locate();
    } catch {
      location = { kind: "not-installed" };
    }
    if (requestedGeneration !== generation) return state;
    if (location.kind === "installed") return undefined;
    return publishWithoutOffer({
      status: "refused",
      refusal: "unsupported-install",
      checkedAt: clock() as AppUpdateState["checkedAt"],
      message: WINDOWS_UNSUPPORTED_INSTALL_MESSAGE,
    });
  }

  async function launchRefusal(
    requestedGeneration = generation,
  ): Promise<AppUpdateState | undefined> {
    return (
      (await linuxLaunchRefusal(requestedGeneration)) ??
      (await windowsLaunchRefusal(requestedGeneration))
    );
  }

  async function applyWindowsInstaller(): Promise<
    | { readonly kind: "installing" }
    | {
        readonly kind: "wait";
        readonly activeAgentCount: number;
        readonly activityUnconfirmed: boolean;
      }
    | { readonly kind: "not-ready" }
  > {
    const installer = stagedImage;
    const port = options.windowsInstaller;
    if (installer === undefined || port === undefined) return { kind: "not-ready" };
    const blocked = await windowsLaunchRefusal();
    if (blocked !== undefined) return { kind: "not-ready" };
    let applied: WindowsInstallerApplyResult;
    try {
      applied = await port.verifyAndRun(installer.bytes, installer.sha256);
    } catch {
      applied = { kind: "launch-failed" };
    }
    switch (applied.kind) {
      case "launched":
        stagedImage = undefined;
        return { kind: "installing" };
      case "wait":
        // Work started while Windows verified the installer: keep the verified
        // update ready so the person can retry once the active turn finishes.
        return applied;
      case "corrupt":
        publishWithoutOffer({
          status: "refused",
          refusal: "corrupt-artifact",
          message: "The downloaded update did not match the signed release, so it was discarded.",
        });
        return { kind: "not-ready" };
      case "untrusted-publisher":
        publishWithoutOffer({
          status: "refused",
          refusal: "untrusted-signature",
          message:
            applied.reason === "unsigned"
              ? "The downloaded installer is unsigned, so in-app installation is unavailable and it was discarded."
              : "The downloaded installer is not signed by Octant's publisher, so it was discarded.",
        });
        return { kind: "not-ready" };
      case "not-installed":
        publishWithoutOffer({
          status: "refused",
          refusal: "unsupported-install",
          checkedAt: clock() as AppUpdateState["checkedAt"],
          message: WINDOWS_UNSUPPORTED_INSTALL_MESSAGE,
        });
        return { kind: "not-ready" };
      case "check-unavailable":
        stagedImage = undefined;
        publish({
          status: "failed",
          message: "Windows could not check the installer's signature, so nothing was installed.",
        });
        return { kind: "not-ready" };
      case "host-stop-failed":
        stagedImage = undefined;
        publish({
          status: "failed",
          message:
            "Octant could not stop its local host before starting the installer, so nothing was installed.",
        });
        return { kind: "not-ready" };
      case "launch-failed":
        stagedImage = undefined;
        publish({
          status: "failed",
          message: "Octant could not start the installer, so nothing was installed.",
        });
        return { kind: "not-ready" };
    }
  }

  async function applyPortableImage(): Promise<
    { readonly kind: "installing" } | { readonly kind: "not-ready" }
  > {
    const image = stagedImage;
    const port = options.portableImage;
    if (image === undefined || port === undefined) return { kind: "not-ready" };
    const blocked = await linuxLaunchRefusal();
    if (blocked !== undefined) return { kind: "not-ready" };
    let applied: PortableImageApplyResult;
    try {
      applied = await port.replaceAndRelaunch(image.bytes, image.sha256, String(image.version));
    } catch {
      publish({
        status: "failed",
        message: "Octant could not replace the portable image, so nothing was installed.",
      });
      return { kind: "not-ready" };
    }
    if (applied.kind === "relaunched") return { kind: "installing" };
    if (applied.kind === "rolled-back") {
      const { refusal: _previous, ...rest } = state;
      state = {
        ...rest,
        status: "ready",
        message: ROLLED_BACK_MESSAGE,
        currentVersion: options.app.version,
        automaticChecks,
        ring,
      };
      options.onState?.(state);
      return { kind: "not-ready" };
    }
    if (applied.kind === "restore-failed") {
      stagedImage = undefined;
      publish({ status: "failed", message: RESTORE_FAILED_MESSAGE });
      return { kind: "not-ready" };
    }
    if (applied.kind === "corrupt") {
      publishWithoutOffer({
        status: "refused",
        refusal: "corrupt-artifact",
        message: "The downloaded update did not match the signed release, so it was discarded.",
      });
      return { kind: "not-ready" };
    }
    publishWithoutOffer({
      status: "refused",
      refusal: applied.kind === "not-writable" ? "not-writable" : "unsupported-install",
      checkedAt: clock() as AppUpdateState["checkedAt"],
      message: applied.kind === "not-writable" ? NOT_WRITABLE_MESSAGE : UNSUPPORTED_INSTALL_MESSAGE,
    });
    return { kind: "not-ready" };
  }

  const service = Object.freeze({
    state: (): AppUpdateState => state,

    /**
     * Follow a different ring from now on.
     *
     * Any release this service had verified is dropped: it was verified
     * against the ring that was being followed then, and carrying it across
     * would let a preview offer install after someone chose stable. The next
     * check answers for the new ring from scratch.
     */
    setRing(next: AppReleaseRing): AppUpdateState {
      if (options.allowedRings !== undefined && !options.allowedRings.includes(next)) {
        generation += 1;
        releaseLoopback();
        return publishWithoutOffer({
          status: "refused",
          refusal: "wrong-ring",
          message: refusalMessage("wrong-ring", options.app.product),
        });
      }
      if (next === ring) return state;
      generation += 1;
      ring = next;
      releaseLoopback();
      return publishWithoutOffer({ status: "idle" });
    },

    setAutomaticChecks(enabled: boolean): AppUpdateState {
      // Off means no request is made at all, not a quiet check whose answer is
      // withheld: the point of the switch is what leaves the machine. So the
      // schedule is torn down rather than left running with its result
      // discarded.
      automaticChecks = enabled;
      cancelScheduled?.();
      cancelScheduled = undefined;
      // Turning it on is also what starts the schedule, so the host never
      // checks before the persisted preference has reached it.
      if (enabled) scheduleNextCheck(FIRST_AUTOMATIC_CHECK_DELAY_MS);
      return publish({});
    },

    async check(signal?: AbortSignal): Promise<AppUpdateState> {
      const requestedGeneration = ++generation;
      const requestedRing = ring;
      // A successful retry must not keep the old failure beside its new offer.
      publishWithoutOffer({ status: "checking" });
      const blocked = await launchRefusal();
      if (requestedGeneration !== generation) return state;
      if (blocked !== undefined) return blocked;
      if (
        !supportsSignedDesktopUpdateChannel(
          options.app.platform,
          options.windowsInstaller === undefined ? "absent" : "wired",
        )
      ) {
        return publishWithoutOffer({
          status: "refused",
          refusal: "untrusted-signature",
          checkedAt: clock() as AppUpdateState["checkedAt"],
          message:
            "This platform has no signed update channel yet, so Octant will not install an update.",
        });
      }
      if (!verifier.configured(requestedRing)) {
        // No release key compiled in means nothing can be proven, so nothing is
        // offered. A build in this state is not a build that updates quietly.
        return publishWithoutOffer({
          status: "refused",
          refusal: "untrusted-signature",
          checkedAt: clock() as AppUpdateState["checkedAt"],
          message: "This build carries no update signing key, so it cannot verify an update.",
        });
      }
      const fetched = await fetchUpdateFeed(
        updateFeedUrl(options.feedBaseUrl, {
          ring: requestedRing,
          platform: options.app.platform,
          arch: options.app.arch,
        }),
        {
          version: String(options.app.version),
          platform: options.app.platform,
          arch: options.app.arch,
        },
        options.fetchImpl,
        signal,
      );
      if (requestedGeneration !== generation) return state;
      if (fetched.kind !== "fetched") {
        return publishWithoutOffer({
          status: "refused",
          refusal: fetched.kind,
          checkedAt: clock() as AppUpdateState["checkedAt"],
          message:
            fetched.kind === "unreachable"
              ? "The update service could not be reached."
              : "The update service answered with something Octant could not read.",
        });
      }
      const document = fetched.document;
      // The feed can report an unpublished channel, but that unsigned marker
      // proves nothing about the installed version and must never carry an offer.
      if (isEmptyFeedMarker(document)) {
        return publishWithoutOffer({
          status: "idle",
          checkedAt: clock() as AppUpdateState["checkedAt"],
          message: "No release is available in this channel.",
        });
      }
      const offer = resolveUpdateOffer({
        document: fetched.document,
        app: { ...options.app, ring: requestedRing },
        verifySignature: verifier.verify,
      });
      if (offer.kind === "refuse") {
        return publishWithoutOffer({
          status: offer.refusal === "not-newer" ? "up-to-date" : "refused",
          refusal: offer.refusal,
          checkedAt: clock() as AppUpdateState["checkedAt"],
          ...(offer.refusal === "not-newer"
            ? {}
            : { message: refusalMessage(offer.refusal, options.app.product) }),
        });
      }
      return publish({
        status: "available",
        available: offer.release,
        checkedAt: clock() as AppUpdateState["checkedAt"],
      });
    },

    /**
     * Download the release this service already verified.
     *
     * Refuses unless the current state is one it produced from a verified feed,
     * so a caller cannot skip the check and ask for bytes directly.
     */
    async download(signal?: AbortSignal): Promise<AppUpdateState> {
      const requestedGeneration = generation;
      const release = state.available;
      if (state.status !== "available" || release === undefined) return state;
      if (nativeDownloadGeneration !== undefined) {
        return publish({
          message: "Wait for the previous update download to finish, then try again.",
        });
      }
      const blocked = await launchRefusal();
      if (requestedGeneration !== generation) return state;
      if (blocked !== undefined) return blocked;
      releaseLoopback();
      publish({ status: "downloading" });
      // Downloaded and hashed here, before the platform updater is told
      // anything. The feed said where the bytes are and what they must hash to,
      // and both were inside the signature — checking it is what turns a signed
      // notice into a verified artifact. Whoever serves the download, on
      // whatever host, cannot substitute anything.
      const artifact = await fetchVerifiedArtifact(
        {
          url: release.url,
          sha256: release.sha256,
          maxBytes: options.maxArtifactBytes ?? MAX_ARTIFACT_BYTES,
        },
        options.fetchImpl,
        signal,
      );
      if (requestedGeneration !== generation) return state;
      if (artifact.kind !== "verified") {
        return publishWithoutOffer({
          status: "refused",
          refusal: artifact.kind === "corrupt" ? "corrupt-artifact" : "unreachable",
          message:
            artifact.kind === "corrupt"
              ? "The downloaded update did not match the signed release, so it was discarded."
              : "The update could not be downloaded.",
        });
      }
      if (
        options.app.platform === "linux" ||
        (options.app.platform === "win32" && options.windowsInstaller !== undefined)
      ) {
        // The hash already matched. Hold the bytes until the person asks to
        // relaunch — writing now would replace the image (or start the
        // installer) under work that has not been asked to stop. The platform
        // updater is not told about the URL: it does not perform this replace,
        // and giving it one would be a second fetch of bytes we have already
        // verified.
        stagedImage = { bytes: artifact.bytes, sha256: release.sha256, version: release.version };
        const { message: _stale, refusal: _previous, ...rest } = state;
        state = {
          ...rest,
          status: "ready",
          currentVersion: options.app.version,
          automaticChecks,
          ring,
        };
        options.onState?.(state);
        return state;
      }
      try {
        const prepared = await serveVerifiedArtifact(release, artifact.bytes);
        if (requestedGeneration !== generation) {
          prepared.close();
          return state;
        }
        staged = prepared;
      } catch {
        if (requestedGeneration !== generation) return state;
        return publish({ status: "failed", message: "The update could not be prepared." });
      }
      options.updater.setFeedURL({ url: staged.feedUrl, serverType: "json" });
      nativeDownloadGeneration = requestedGeneration;
      options.updater.checkForUpdates();
      return publish({ status: "downloading" });
    },

    /**
     * Apply a staged update, or say what is still running.
     *
     * Never a delay that expires: while a turn or agent run is live this
     * refuses, and the person finishes or checkpoints the work first.
     */
    async install(work: UpdateWorkInFlight): Promise<
      | { readonly kind: "installing" }
      | {
          readonly kind: "wait";
          readonly activeAgentCount: number;
          readonly activityUnconfirmed: boolean;
        }
      | { readonly kind: "not-ready" }
    > {
      if (state.status !== "ready" || installing) return { kind: "not-ready" };
      const readiness = resolveUpdateInstallReadiness(work);
      if (readiness.kind === "wait") return readiness;
      installing = true;
      try {
        if (options.app.platform === "linux") return await applyPortableImage();
        if (options.app.platform === "win32") return await applyWindowsInstaller();
        options.updater.quitAndInstall();
        return { kind: "installing" };
      } finally {
        installing = false;
      }
    },

    dispose(): void {
      generation += 1;
      automaticChecks = false;
      cancelScheduled?.();
      cancelScheduled = undefined;
      releaseLoopback();
    },
  });
  return service;
}

/**
 * How long after launch the first automatic check waits, and how often it
 * repeats.
 *
 * Once a day is enough to learn about a release, and infrequent enough that the
 * request says almost nothing about when the app is used. The delay keeps a
 * version check out of the way of starting up.
 */
const FIRST_AUTOMATIC_CHECK_DELAY_MS = 10 * 60 * 1000;
const AUTOMATIC_CHECK_INTERVAL_MS = 24 * 60 * 60 * 1000;

const UNSUPPORTED_INSTALL_MESSAGE =
  "This install cannot replace itself. Octant updates a portable image in place; a package or archive has to be replaced by hand.";
const WINDOWS_UNSUPPORTED_INSTALL_MESSAGE =
  "This copy was not placed by the Octant installer, so it cannot update itself. Install Octant with its installer to receive updates.";
const NOT_WRITABLE_MESSAGE =
  "Octant cannot write a replacement beside this portable image, so it will not install an update.";
const ROLLED_BACK_MESSAGE =
  "Octant could not relaunch the update, so the previous copy was restored.";
const RESTORE_FAILED_MESSAGE =
  "Octant could not relaunch the update and could not restore the previous copy. Replace the image by hand.";

function refusalMessage(refusal: string, product: AppUpdateProduct): string {
  switch (refusal) {
    case "wrong-app":
      return product === "octant"
        ? "This update is for Octant Nightly, not Octant."
        : "This update is for Octant, not Octant Nightly.";
    case "untrusted-signature":
      return "The update was not signed by Octant, so it was refused.";
    case "malformed":
      return "The update service answered with something Octant could not read.";
    case "wrong-platform":
      return "That update is not built for this computer.";
    case "wrong-ring":
      return "That update belongs to a different release ring, so it was refused.";
    default:
      return "The update service could not be reached.";
  }
}

/**
 * Serve one already-verified artifact to the platform updater over loopback.
 *
 * The bytes here have been downloaded and hashed against the signed release, so
 * this hands over the verified artifact itself rather than a URL to fetch
 * again. That closes the gap a second fetch would open — nothing can change
 * between the check and the install — and it means the platform updater never
 * makes a network request of its own, so wherever the artifact was hosted, it
 * is contacted exactly once.
 *
 * The server binds to 127.0.0.1, lives only as long as the install, and has two
 * routes: the feed the platform updater expects, and the bytes it names.
 */
async function serveVerifiedArtifact(
  release: AppUpdateRelease,
  bytes: Uint8Array,
): Promise<{ readonly feedUrl: string; readonly close: () => void }> {
  const artifactPath = `/artifact/${String(release.version)}.zip`;
  const body = Buffer.from(bytes);
  let feed = "";
  const server = createServer((request, response) => {
    if (request.method !== "GET") {
      response.writeHead(405).end();
      return;
    }
    if (request.url === artifactPath) {
      response.writeHead(200, {
        "content-type": "application/zip",
        "content-length": String(body.byteLength),
      });
      response.end(body);
      return;
    }
    if (request.url === "/feed") {
      response.writeHead(200, { "content-type": "application/json" });
      response.end(JSON.stringify({ url: feed }));
      return;
    }
    response.writeHead(404).end();
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      server.off("error", reject);
      resolve();
    });
  });
  const address = server.address() as AddressInfo | null;
  if (address === null) {
    server.close();
    throw new Error("Octant could not prepare the update hand-off.");
  }
  feed = `http://127.0.0.1:${address.port}${artifactPath}`;
  return {
    feedUrl: `http://127.0.0.1:${address.port}/feed`,
    close: () => {
      server.close();
      server.closeAllConnections();
    },
  };
}

/**
 * How large a release Octant will read in to verify it. Generous for a packaged
 * Electron app and far below what would exhaust memory.
 */
const MAX_ARTIFACT_BYTES = 600 * 1024 * 1024;
