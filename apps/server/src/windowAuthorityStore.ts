import { createHash, timingSafeEqual } from "node:crypto";
import { uptime } from "node:os";
import type { WindowId } from "@octant/contracts";
import type { WindowRevocation } from "./windowRevocations";

export const WINDOW_AUTHORITY_TTL_MS = 24 * 60 * 60 * 1_000;
export const NATIVE_WINDOW_LEASE_MS = 15_000;
const MAX_NATIVE_WINDOWS = 128;
const OPAQUE_256_BIT_TOKEN = /^[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$/;

export function isCanonical256BitToken(value: unknown): value is string {
  return typeof value === "string" && OPAQUE_256_BIT_TOKEN.test(value);
}

export class WindowAuthorityError extends Error {
  readonly category: "invalid" | "unauthorized" | "unavailable" | "conflict";

  constructor(category: WindowAuthorityError["category"], message: string) {
    super(message);
    this.name = "WindowAuthorityError";
    this.category = category;
  }
}

export interface NativeWindowSource {
  readonly kind: "native-nightly";
  readonly processRegistration: string;
  readonly incarnation: string;
  readonly generation: number;
}

interface NativeLease {
  readonly source: NativeWindowSource;
  readonly elapsedExpiry: number;
  readonly lifetime: AbortController;
  cancel: () => void;
}

export interface DesktopRendererProfile {
  readonly rendererGeneration: number;
  readonly previewProfile: boolean;
  readonly expectedOrigin: string | null;
}

export function isWorktreeRendererOrigin(origin: unknown): origin is string {
  return typeof origin === "string" && /^octant-worktree:\/\/[0-9a-f]{48}$/.test(origin);
}

interface DesktopRenderer {
  readonly profile: DesktopRendererProfile;
  readonly lifetime: AbortController;
  /** Shared across renderer rotations, never across a window revocation. */
  readonly windowLifetime: AbortController;
}

interface AuthorityRecord {
  readonly renderer?: DesktopRenderer;
  readonly windowId: WindowId;
  readonly expiresAt: number;
  readonly native?: NativeLease;
  readonly rendererIdentity?: string;
  /** Main-only token of a native window; never sent to or by its renderer. */
  readonly nativeMainToken?: string;
}

// Main can lose the response to a rotation or a restart registration.
// A byte-for-byte match on the active authority is safe to acknowledge
// without changing its expiry, interrupting readers or minting new trust.
function sameRenderer(
  record: AuthorityRecord,
  identity: string,
  profile: DesktopRendererProfile,
): boolean {
  const current = record.renderer?.profile;
  return (
    record.rendererIdentity === identity &&
    current?.rendererGeneration === profile.rendererGeneration &&
    current.expectedOrigin === profile.expectedOrigin &&
    current.previewProfile === profile.previewProfile
  );
}

// Provider turns are owned by the logical window. Its native lease generation
// is independent of which local renderer is currently presenting that window.
function authorityOf(windowId: WindowId, record: AuthorityRecord | undefined) {
  return {
    windowId,
    ...(record?.native === undefined ? {} : { generation: record.native.source.generation }),
    ...record?.renderer?.profile,
  } as const;
}

export interface WindowAuthorityStoreOptions {
  readonly worktreePreviewEnabled?: boolean;
  readonly elapsedNow?: () => number;
  readonly schedule?: (delayMs: number, callback: () => void) => () => void;
  /**
   * Clamp every caller-supplied wall-clock reading against a
   * shared, server-owned process-monotonic bound (see `ProcessAuthorityClock`) before
   * it is used for expiry math. Every route that reaches this store still
   * passes its own raw `Date.now()`-derived value unchanged; the store itself
   * refuses to trust a reading that has moved backward past what has already
   * been observed, so a host wall-clock rollback cannot revive an expired
   * window-authority capability. Defaults to the identity function so
   * existing callers/tests that pass deterministic fake clocks are unaffected.
   */
  readonly clampNow?: (wallClockMs: number) => number;
  /**
   * When the shared clock posture is `recovery-required` (the
   * wall clock is unsafe — a large rollback, malformed reading, or an
   * implausible forward jump), refuse to mint or extend a window-authority
   * capability rather than granting trust against an unsafe clock. Without
   * this gate a rollback beyond tolerance clamps `now` to the frozen
   * high-water mark yet still mints a fresh 24-hour capability, which after a
   * day-long rollback lasts roughly two real days. Existing capabilities
   * continue to be checked via the monotonic clamp regardless of posture,
   * matching the fail-closed issuance policy used by Code approval
   * (`CodeOperationApprovalStore`) and launch sessions (`LaunchSessionStore`).
   * Defaults to a posture of `ok`.
   */
  readonly clockPosture?: () => "ok" | "recovery-required";
}

export class WindowAuthorityStore {
  #nativeClosed = false;
  readonly #worktreePreviewEnabled: boolean;
  readonly #byCapability = new Map<string, AuthorityRecord>();
  readonly #capabilityByWindow = new Map<WindowId, string>();
  readonly #clampNow: (wallClockMs: number) => number;
  readonly #clockPosture: () => "ok" | "recovery-required";
  readonly #elapsedNow: () => number;
  readonly #schedule: (delayMs: number, callback: () => void) => () => void;

  constructor(
    private readonly onRevoked?: (windowId: WindowId, revocation?: WindowRevocation) => void,
    options?: WindowAuthorityStoreOptions,
  ) {
    this.#worktreePreviewEnabled = options?.worktreePreviewEnabled === true;
    this.#clampNow = options?.clampNow ?? ((wallClockMs) => wallClockMs);
    this.#clockPosture = options?.clockPosture ?? (() => "ok");
    this.#elapsedNow = options?.elapsedNow ?? (() => uptime() * 1_000);
    this.#schedule =
      options?.schedule ??
      ((delay, callback) => {
        const timer = setTimeout(callback, delay);
        timer.unref();
        return () => clearTimeout(timer);
      });
  }

  register(input: {
    readonly profile?: DesktopRendererProfile;
    readonly windowId: WindowId;
    readonly capability: string;
    readonly rendererIdentity?: string;
    readonly now: number;
  }) {
    const now = this.#clampNow(input.now);
    this.#requireIssuancePosture();
    this.#removeExpired(now);
    if (!isCanonical256BitToken(input.capability)) {
      throw new WindowAuthorityError("invalid", "Window authority registration is invalid.");
    }
    validateRendererIdentity(input.rendererIdentity);
    const current = this.#byCapability.get(input.capability);
    if (input.profile !== undefined) {
      if (
        !this.#worktreePreviewEnabled ||
        !input.rendererIdentity ||
        input.profile.rendererGeneration <= 0
      ) {
        throw new WindowAuthorityError("invalid", "Window renderer registration is unavailable.");
      }
      if (
        current?.windowId === input.windowId &&
        sameRenderer(current, input.rendererIdentity, input.profile)
      )
        return;
    }
    if (current !== undefined || this.#capabilityByWindow.has(input.windowId)) {
      throw new WindowAuthorityError("conflict", "Window authority is already registered.");
    }
    let renderer: DesktopRenderer | undefined;
    if (this.#worktreePreviewEnabled && input.rendererIdentity !== undefined) {
      const profile = input.profile ?? {
        rendererGeneration: 0,
        previewProfile: false,
        expectedOrigin: null,
      };
      this.#requireFreshRenderer(input.capability, input.rendererIdentity, profile);
      renderer = {
        profile: { ...profile },
        lifetime: new AbortController(),
        windowLifetime: new AbortController(),
      };
    }
    this.#byCapability.set(input.capability, {
      ...(renderer === undefined ? {} : { renderer }),
      windowId: input.windowId,
      expiresAt: now + WINDOW_AUTHORITY_TTL_MS,
      ...(input.rendererIdentity === undefined ? {} : { rendererIdentity: input.rendererIdentity }),
    });
    this.#capabilityByWindow.set(input.windowId, input.capability);
  }

  #requireFreshRenderer(
    capability: string,
    identity: string,
    profile: DesktopRendererProfile,
  ): void {
    if (
      !isCanonical256BitToken(capability) ||
      !isCanonical256BitToken(identity) ||
      capability === identity ||
      !Number.isSafeInteger(profile.rendererGeneration) ||
      profile.rendererGeneration < 0 ||
      (profile.previewProfile
        ? !isWorktreeRendererOrigin(profile.expectedOrigin)
        : profile.expectedOrigin !== null)
    ) {
      throw new WindowAuthorityError("invalid", "Window renderer registration is invalid.");
    }
    for (const [token, record] of this.#byCapability) {
      if (
        token === capability ||
        token === identity ||
        record.rendererIdentity === capability ||
        record.rendererIdentity === identity ||
        (profile.expectedOrigin !== null &&
          record.renderer?.profile.expectedOrigin === profile.expectedOrigin)
      ) {
        throw new WindowAuthorityError("conflict", "Window renderer is already registered.");
      }
    }
  }

  rotateRenderer(input: {
    readonly windowId: WindowId;
    readonly expectedGeneration: number;
    readonly newCapability: string;
    readonly newRendererIdentity: string;
    readonly newExpectedOrigin: string | null;
    readonly previewProfile: boolean;
    readonly now: number;
  }): void {
    if (
      !this.#worktreePreviewEnabled ||
      !Number.isSafeInteger(input.expectedGeneration) ||
      input.expectedGeneration < 0 ||
      input.expectedGeneration >= Number.MAX_SAFE_INTEGER
    ) {
      throw new WindowAuthorityError("invalid", "Window renderer rotation is unavailable.");
    }
    const now = this.#clampNow(input.now);
    this.#requireIssuancePosture();
    this.#removeExpired(now);
    const capability = this.#capabilityByWindow.get(input.windowId);
    const current = capability === undefined ? undefined : this.#byCapability.get(capability);
    if (capability === undefined || current?.renderer === undefined) {
      throw new WindowAuthorityError("conflict", "Window renderer is not current.");
    }
    const previous = current.renderer;
    const profile = {
      rendererGeneration: input.expectedGeneration + 1,
      expectedOrigin: input.newExpectedOrigin,
      previewProfile: input.previewProfile,
    };
    if (
      capability === input.newCapability &&
      sameRenderer(current, input.newRendererIdentity, profile)
    )
      return;
    if (previous.profile.rendererGeneration !== input.expectedGeneration) {
      throw new WindowAuthorityError("conflict", "Window renderer is not current.");
    }
    this.#requireFreshRenderer(input.newCapability, input.newRendererIdentity, profile);
    // Install the new authority before aborting readers, whose callbacks can
    // run synchronously. No window-revocation hook runs on this path.
    this.#byCapability.delete(capability);
    this.#byCapability.set(input.newCapability, {
      windowId: input.windowId,
      expiresAt: now + WINDOW_AUTHORITY_TTL_MS,
      rendererIdentity: input.newRendererIdentity,
      renderer: {
        profile,
        lifetime: new AbortController(),
        windowLifetime: previous.windowLifetime,
      },
    });
    this.#capabilityByWindow.set(input.windowId, input.newCapability);
    previous.lifetime.abort();
  }

  registerOrRefresh(input: {
    readonly windowId: WindowId;
    readonly capability: string;
    readonly rendererIdentity?: string;
    readonly now: number;
  }) {
    const now = this.#clampNow(input.now);
    this.#requireIssuancePosture();
    this.#removeExpired(now);
    if (!isCanonical256BitToken(input.capability)) {
      throw new WindowAuthorityError("invalid", "Window authority registration is invalid.");
    }
    validateRendererIdentity(input.rendererIdentity);
    const existingByCapability = this.#byCapability.get(input.capability);
    const existingByWindow = this.#capabilityByWindow.get(input.windowId);
    if (existingByCapability?.native !== undefined) {
      throw new WindowAuthorityError(
        "conflict",
        "Native window authority requires its current lease.",
      );
    }
    if (existingByCapability !== undefined && existingByCapability.windowId !== input.windowId) {
      throw new WindowAuthorityError("conflict", "Window authority is already registered.");
    }
    if (existingByWindow !== undefined && existingByWindow !== input.capability) {
      throw new WindowAuthorityError("conflict", "Window authority is already registered.");
    }
    const rendererIdentity = input.rendererIdentity ?? existingByCapability?.rendererIdentity;
    const renderer = existingByCapability?.renderer;
    if (renderer !== undefined && rendererIdentity !== existingByCapability?.rendererIdentity) {
      throw new WindowAuthorityError("conflict", "Window renderer is not current.");
    }
    this.#byCapability.set(input.capability, {
      ...(renderer === undefined ? {} : { renderer }),
      windowId: input.windowId,
      expiresAt: now + WINDOW_AUTHORITY_TTL_MS,
      ...(rendererIdentity === undefined ? {} : { rendererIdentity }),
    });
    this.#capabilityByWindow.set(input.windowId, input.capability);
  }

  registerNative(input: {
    readonly windowId: WindowId;
    readonly capability: string;
    readonly rendererIdentity: string;
    readonly nativeMainToken?: string;
    readonly source: NativeWindowSource;
    readonly now: number;
  }): { readonly expiresAt: number; readonly generation: number } {
    const now = this.#clampNow(input.now);
    if (this.#nativeClosed)
      throw new WindowAuthorityError("unavailable", "Native window authority is closed.");
    this.#requireIssuancePosture();
    this.#removeExpired(now);
    validateNativeSource(input.source);
    if (
      !isCanonical256BitToken(input.capability) ||
      !isCanonical256BitToken(input.rendererIdentity) ||
      (input.nativeMainToken !== undefined &&
        (!isCanonical256BitToken(input.nativeMainToken) ||
          input.nativeMainToken === input.capability ||
          input.nativeMainToken === input.rendererIdentity))
    ) {
      throw new WindowAuthorityError("invalid", "Native window authority is invalid.");
    }
    if (this.#byCapability.has(input.capability) || this.#capabilityByWindow.has(input.windowId)) {
      throw new WindowAuthorityError("conflict", "Window authority is already registered.");
    }
    if (
      [...this.#byCapability.values()].filter((record) => record.native !== undefined).length >=
      MAX_NATIVE_WINDOWS
    ) {
      throw new WindowAuthorityError("unavailable", "Native window authority is at capacity.");
    }
    const record = this.#nativeRecord(
      input.windowId,
      input.rendererIdentity,
      input.nativeMainToken,
      input.source,
      now,
    );
    this.#byCapability.set(input.capability, record);
    this.#capabilityByWindow.set(input.windowId, input.capability);
    this.#scheduleExpiry(input.capability, record);
    return { expiresAt: record.expiresAt, generation: input.source.generation };
  }

  renewNative(input: {
    readonly windowId: WindowId;
    readonly capability: string;
    readonly source: NativeWindowSource;
    readonly now: number;
  }): { readonly expiresAt: number; readonly generation: number } {
    const now = this.#clampNow(input.now);
    if (this.#nativeClosed)
      throw new WindowAuthorityError("unavailable", "Native window authority is closed.");
    this.#requireIssuancePosture();
    validateNativeSource(input.source);
    const existing = this.#authenticateRecord(input.capability, now);
    const source = existing.native?.source;
    if (
      existing.windowId !== input.windowId ||
      source === undefined ||
      source.processRegistration !== input.source.processRegistration ||
      source.incarnation !== input.source.incarnation ||
      source.generation !== input.source.generation ||
      existing.rendererIdentity === undefined
    ) {
      throw new WindowAuthorityError("unauthorized", "Native window lease is invalid.");
    }
    const replacement = this.#nativeRecord(
      existing.windowId,
      existing.rendererIdentity,
      existing.nativeMainToken,
      source,
      now,
      existing.native?.lifetime,
    );
    existing.native?.cancel();
    this.#byCapability.set(input.capability, replacement);
    this.#scheduleExpiry(input.capability, replacement);
    return { expiresAt: replacement.expiresAt, generation: source.generation };
  }

  revokeNative(input: {
    readonly windowId: WindowId;
    readonly capability: string;
    readonly source: NativeWindowSource;
  }): void {
    validateNativeSource(input.source);
    const record = this.#byCapability.get(input.capability);
    if (record === undefined) return;
    const source = record.native?.source;
    if (
      record.windowId !== input.windowId ||
      source === undefined ||
      source.processRegistration !== input.source.processRegistration ||
      source.incarnation !== input.source.incarnation ||
      source.generation !== input.source.generation
    ) {
      throw new WindowAuthorityError("unauthorized", "Native window lease is invalid.");
    }
    this.#delete(input.capability, input.windowId);
  }

  authenticate(capability: string, rawNow: number): WindowId {
    return this.#authenticateRecord(capability, this.#clampNow(rawNow)).windowId;
  }

  authenticateAuthority(capability: string, rawNow: number) {
    const windowId = this.authenticate(capability, rawNow);
    return authorityOf(windowId, this.#byCapability.get(capability));
  }

  rendererRequest(capability: string, rawNow: number) {
    const renderer = this.#byCapability.get(capability)?.renderer;
    if (renderer === undefined) return undefined;
    this.#authenticateRecord(capability, this.#clampNow(rawNow));
    return {
      ...renderer.profile,
      signal: renderer.lifetime.signal,
      windowSignal: renderer.windowLifetime.signal,
    };
  }

  hasWorktreeOrigin(origin: string, rawNow: number): boolean {
    if (!this.#worktreePreviewEnabled || !isWorktreeRendererOrigin(origin)) return false;
    this.#removeExpired(this.#clampNow(rawNow));
    for (const { renderer } of this.#byCapability.values()) {
      if (renderer?.profile.expectedOrigin === origin) return true;
    }
    return false;
  }

  authenticateRenderer(capability: string, rendererIdentity: string, rawNow: number): WindowId {
    if (!isCanonical256BitToken(rendererIdentity)) {
      throw new WindowAuthorityError("unauthorized", "Renderer identity is invalid.");
    }
    const record = this.#authenticateRecord(capability, this.#clampNow(rawNow));
    if (record.rendererIdentity !== rendererIdentity) {
      throw new WindowAuthorityError("unauthorized", "Renderer identity is invalid.");
    }
    return record.windowId;
  }

  /**
   * Admit a native window's main process. The token is valid only with the
   * live native lease of exactly the window it was registered with: expiry,
   * revocation and lease loss delete that record and the token with it.
   */
  authenticateNativeMain(capability: string, nativeMainToken: string, rawNow: number): WindowId {
    if (!isCanonical256BitToken(nativeMainToken)) {
      throw new WindowAuthorityError("unauthorized", "Native main authority is invalid.");
    }
    const record = this.#authenticateRecord(capability, this.#clampNow(rawNow));
    if (
      record.native === undefined ||
      record.nativeMainToken === undefined ||
      !tokensEqual(record.nativeMainToken, nativeMainToken)
    ) {
      throw new WindowAuthorityError("unauthorized", "Native main authority is invalid.");
    }
    return record.windowId;
  }

  #authenticateRecord(capability: string, now: number): AuthorityRecord {
    if (!isCanonical256BitToken(capability)) {
      throw new WindowAuthorityError("unauthorized", "Window authority is invalid.");
    }
    const record = this.#byCapability.get(capability);
    if (record === undefined || this.#expired(record, now)) {
      if (record !== undefined) this.#delete(capability, record.windowId);
      throw new WindowAuthorityError("unauthorized", "Window authority is invalid.");
    }
    return record;
  }

  #nativeRecord(
    windowId: WindowId,
    rendererIdentity: string,
    nativeMainToken: string | undefined,
    source: NativeWindowSource,
    now: number,
    lifetime = new AbortController(),
  ): AuthorityRecord {
    const elapsed = this.#elapsedNow();
    if (!Number.isFinite(now) || !Number.isFinite(elapsed)) {
      throw new WindowAuthorityError("unavailable", "Native window time is unavailable.");
    }
    return {
      windowId,
      rendererIdentity,
      ...(nativeMainToken === undefined ? {} : { nativeMainToken }),
      expiresAt: now + NATIVE_WINDOW_LEASE_MS,
      native: {
        source: Object.freeze({ ...source }),
        elapsedExpiry: elapsed + NATIVE_WINDOW_LEASE_MS,
        lifetime,
        cancel: () => {},
      },
    };
  }

  #scheduleExpiry(capability: string, record: AuthorityRecord): void {
    const native = record.native;
    if (native === undefined) return;
    const expire = () => {
      if (this.#byCapability.get(capability) !== record) return;
      const remaining = native.elapsedExpiry - this.#elapsedNow();
      if (!Number.isFinite(remaining) || remaining <= 0) this.#delete(capability, record.windowId);
      else {
        try {
          native.cancel = this.#schedule(remaining, expire);
        } catch {
          this.#delete(capability, record.windowId);
          console.warn("Octant could not maintain native window expiry.");
        }
      }
    };
    try {
      native.cancel = this.#schedule(NATIVE_WINDOW_LEASE_MS, expire);
    } catch {
      this.#delete(capability, record.windowId);
      throw new WindowAuthorityError("unavailable", "Native window expiry is unavailable.");
    }
  }

  #expired(record: AuthorityRecord, now: number): boolean {
    if (now >= record.expiresAt) return true;
    if (record.native === undefined) return false;
    const elapsed = this.#elapsedNow();
    return (
      !Number.isFinite(now) || !Number.isFinite(elapsed) || elapsed >= record.native.elapsedExpiry
    );
  }

  revokeNativeLeases(): void {
    this.#nativeClosed = true;
    for (const [capability, record] of this.#byCapability) {
      if (record.native !== undefined) this.#delete(capability, record.windowId);
    }
  }

  nativePresentationAuthority(
    capability: string,
    rawNow: number,
  ):
    | {
        readonly windowId: WindowId;
        readonly source: NativeWindowSource;
        readonly signal: AbortSignal;
      }
    | undefined {
    const record = this.#authenticateRecord(capability, this.#clampNow(rawNow));
    if (record.native === undefined) return undefined;
    return {
      windowId: record.windowId,
      source: { ...record.native.source },
      signal: record.native.lifetime.signal,
    };
  }

  nativeRequestSignal(capability: string, rawNow: number): AbortSignal | undefined {
    const native = this.#byCapability.get(capability)?.native;
    if (native === undefined) return undefined;
    this.#authenticateRecord(capability, this.#clampNow(rawNow));
    return native.lifetime.signal;
  }

  revokeDesktop(
    windowId: WindowId,
    rendererGeneration: number,
    revocation: WindowRevocation,
  ): boolean {
    const capability = this.#capabilityByWindow.get(windowId);
    if (capability === undefined) return false;
    const current = this.#byCapability.get(capability);
    if (!current || (current.renderer?.profile.rendererGeneration ?? 0) !== rendererGeneration)
      return false;
    this.#delete(capability, windowId, revocation);
    return true;
  }

  revoke(windowId: WindowId, revocation?: WindowRevocation): void {
    const capability = this.#capabilityByWindow.get(windowId);
    if (capability !== undefined) this.#delete(capability, windowId, revocation);
  }

  size(): number {
    return this.#byCapability.size;
  }

  /**
   * The authority a registered local window holds now, as the capability
   * header would authenticate it: its id and its native lease's generation.
   * Absent for a window that is not registered or has expired. A turn that
   * runs in this window acts as this principal, never as one built for it.
   */
  currentAuthority(windowId: WindowId, rawNow: number = Date.now()) {
    const now = this.#clampNow(rawNow);
    this.#removeExpired(now);
    const capability = this.#capabilityByWindow.get(windowId);
    const record = capability === undefined ? undefined : this.#byCapability.get(capability);
    return record === undefined ? undefined : authorityOf(windowId, record);
  }

  /** Snapshot of currently registered (non-expired) local window ids. */
  listWindowIds(rawNow: number = Date.now()): ReadonlyArray<WindowId> {
    const now = this.#clampNow(rawNow);
    this.#removeExpired(now);
    return [...this.#capabilityByWindow.keys()];
  }

  /** Both desktop bridges bind a renderer identity. Browser launch sessions do not. */
  listDesktopWindowIds(rawNow: number = Date.now()): ReadonlyArray<WindowId> {
    this.#removeExpired(this.#clampNow(rawNow));
    return [...this.#byCapability.values()]
      .filter((record) => record.rendererIdentity !== undefined)
      .map((record) => record.windowId);
  }

  /**
   * Fail closed on issuing or extending a window-authority capability while
   * the shared clock posture is `recovery-required`. Minting from a clamped
   * reading is the dangerous case: the clamp already froze `now` at the
   * high-water mark, so a fresh capability would inherit that frozen time and
   * live well past its nominal TTL once the wall clock is corrected.
   */
  #requireIssuancePosture(): void {
    if (this.#clockPosture() === "recovery-required") {
      throw new WindowAuthorityError(
        "unavailable",
        "Window authority is unavailable while host time recovery is required.",
      );
    }
  }

  #removeExpired(now: number): void {
    for (const [capability, record] of this.#byCapability) {
      if (this.#expired(record, now)) this.#delete(capability, record.windowId);
    }
  }

  #delete(capability: string, windowId: WindowId, revocation?: WindowRevocation): void {
    const record = this.#byCapability.get(capability);
    const native = record?.native;
    this.#byCapability.delete(capability);
    this.#capabilityByWindow.delete(windowId);
    record?.renderer?.windowLifetime.abort();
    record?.renderer?.lifetime.abort();
    native?.lifetime.abort();
    native?.cancel();
    try {
      this.onRevoked?.(windowId, revocation);
    } catch (error) {
      if (native === undefined) throw error;
      // Expiry runs outside a request's catch boundary. State and streams are
      // already revoked; cleanup failure must not resurrect it or kill the host.
      console.warn("Octant could not finish cleaning up a revoked native window.");
    }
  }
}

function tokensEqual(expected: string, actual: string): boolean {
  return timingSafeEqual(
    createHash("sha256").update(expected, "utf8").digest(),
    createHash("sha256").update(actual, "utf8").digest(),
  );
}

function validateRendererIdentity(rendererIdentity: string | undefined): void {
  if (rendererIdentity !== undefined && !isCanonical256BitToken(rendererIdentity)) {
    throw new WindowAuthorityError("invalid", "Window renderer identity is invalid.");
  }
}

function validateNativeSource(source: NativeWindowSource): void {
  if (
    source.kind !== "native-nightly" ||
    !isCanonical256BitToken(source.processRegistration) ||
    !/^[0-9a-f]{64}$/.test(source.incarnation) ||
    !Number.isSafeInteger(source.generation) ||
    source.generation < 1
  ) {
    throw new WindowAuthorityError("invalid", "Native window source is invalid.");
  }
}
