import { createHash, createHmac } from "node:crypto";
import {
  CANVAS_PUBLIC_SHARE_MAX_IMAGES_BODY_BYTES,
  CANVAS_PUBLIC_SHARE_MOST_LINKS_HEADER,
  CANVAS_PUBLIC_SHARE_WIRE_VERSION,
  canvasPublicShareDocumentTextBytes,
  type CanvasPublicShareDocument,
  type CanvasPublicShareRefusalCode,
  decodeCanvasPublicShareCreated,
  decodeCanvasPublicShareIncomingCreateRequest,
  decodeCanvasPublicShareReport,
  decodeCanvasPublicShareRevoked,
  decodeCanvasPublicShareStatus,
  decodeCanvasPublicShareUpdated,
  decodeCanvasPublicShareUpdateRequest,
  CONNECT_SHARE_END_PATH,
  CONNECT_SHARE_PASS_HEADER,
  connectShareEndPayload,
  connectSharePassIsTimely,
  connectSharePassPayload,
  type ConnectSharePassFacts,
  decodeConnectShareEndRequest,
  parseConnectSharePass,
} from "./shareKit.ts";
import { PRIVATE_HEADERS, type ServiceContext } from "./context.ts";
import {
  digestsMatch,
  hashOwnerSecret,
  isShareId,
  type ShareAccount,
  type StoredShare,
} from "./store.ts";

const DAY_MS = 86_400_000;
/** Room in a request body for the envelope around the document. */
const BODY_ENVELOPE_BYTES = 16 * 1024;
const REPORT_BODY_MAX_BYTES = 8 * 1024;
const ACCOUNT_END_BODY_MAX_BYTES = 1024;

const REFUSAL_STATUS: Readonly<Record<CanvasPublicShareRefusalCode, number>> = {
  malformed: 400,
  conflict: 409,
  "too-large": 413,
  unauthorized: 403,
  "not-found": 404,
  gone: 410,
  "rate-limited": 429,
  unavailable: 503,
};

export function jsonResponse(body: unknown, status: number): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...PRIVATE_HEADERS, "content-type": "application/json; charset=utf-8" },
  });
}

export function refusal(code: CanvasPublicShareRefusalCode, message: string): Response {
  return jsonResponse(
    {
      schemaVersion: CANVAS_PUBLIC_SHARE_WIRE_VERSION,
      kind: "canvas-public-share-refused",
      code,
      message,
    },
    REFUSAL_STATUS[code],
  );
}

type BodyRead =
  | { readonly status: "read"; readonly text: string }
  | { readonly status: "too-large" };

/** Reads at most `limit` bytes; a larger body is refused without being buffered whole. */
export async function readLimitedBody(request: Request, limit: number): Promise<BodyRead> {
  const declared = Number(request.headers.get("content-length") ?? "0");
  if (Number.isFinite(declared) && declared > limit) return { status: "too-large" };
  if (request.body === null) return { status: "read", text: "" };
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let received = 0;
  for (;;) {
    const chunk = await reader.read();
    if (chunk.done) break;
    received += chunk.value.byteLength;
    if (received > limit) {
      await reader.cancel();
      return { status: "too-large" };
    }
    chunks.push(chunk.value);
  }
  return { status: "read", text: Buffer.concat(chunks).toString("utf8") };
}

type Parsed<T> =
  | { readonly status: "parsed"; readonly value: T }
  | { readonly status: "refused"; readonly response: Response };

async function parseBody<T>(
  request: Request,
  limit: number,
  decode: (value: unknown) => T,
  /** The document's text budget, checked before the body is decoded. */
  documentBudget?: number,
): Promise<Parsed<T>> {
  const body = await readLimitedBody(request, limit);
  const tooLarge: Parsed<T> = {
    status: "refused",
    response: refusal("too-large", "The request body is larger than this service accepts."),
  };
  if (body.status === "too-large") return tooLarge;
  try {
    const value: unknown = JSON.parse(body.text);
    // The body may carry a share's images beside its document, so the read
    // allows for them; the document's own text is held to its budget here,
    // before a text too large to decode is mistaken for a malformed one.
    if (documentBudget !== undefined && rawDocumentTextBytes(value) > documentBudget) {
      return tooLarge;
    }
    return { status: "parsed", value: decode(value) };
  } catch {
    return {
      status: "refused",
      response: refusal("malformed", "The request body does not match the share contract."),
    };
  }
}

/** A request body's document text, before it is decoded, without its images. */
function rawDocumentTextBytes(value: unknown): number {
  if (typeof value !== "object" || value === null || !("document" in value)) return 0;
  const document = value.document;
  if (typeof document !== "object" || document === null) return 0;
  const { images: _images, ...text } = document as Record<string, unknown>;
  return Buffer.byteLength(JSON.stringify(text), "utf8");
}

// The document budget is the text; a share's images have their own
// budget, which the contract holds when it decodes the body.
function documentTextBytes(document: CanvasPublicShareDocument): number {
  return canvasPublicShareDocumentTextBytes(document);
}

function expiryOf(
  now: number,
  expiry: { readonly kind: "days"; readonly days: number } | { readonly kind: "never" },
): string | null {
  return expiry.kind === "never" ? null : iso(now + expiry.days * DAY_MS);
}
const iso = (at: number): string => new Date(at).toISOString();

const earlier = (one: string | null, other: string | null): string | null =>
  one === null || (other !== null && Date.parse(other) < Date.parse(one)) ? other : one;

/** The pass that came with a request, when Octant Connect made it and it is not over. */
function passOf(request: Request, ctx: ServiceContext): ConnectSharePassFacts | undefined {
  const { connectPassKey } = ctx.config;
  if (connectPassKey === undefined) return undefined;
  const pass = parseConnectSharePass(request.headers.get(CONNECT_SHARE_PASS_HEADER));
  if (pass === undefined || !connectSharePassIsTimely(pass.expiresAt, ctx.store.now())) {
    return undefined;
  }
  const payload = connectSharePassPayload({ ...pass, shareOrigin: ctx.publicOrigin });
  return isSignedWith(connectPassKey, payload, pass.signature) ? pass : undefined;
}

const isSignedWith = (key: string, payload: string, signature: string): boolean =>
  digestsMatch(createHmac("sha256", key).update(payload).digest("base64url"), signature);

/** Ends the links of an account that is gone. Only the Octant Connect beside it can ask. */
async function endAccount(
  request: Request,
  ctx: ServiceContext,
  client: string,
): Promise<Response> {
  const { connectPassKey } = ctx.config;
  if (connectPassKey === undefined || request.method !== "POST") {
    return refusal("not-found", "There is no such route.");
  }
  const parsed = await parseBody(request, ACCOUNT_END_BODY_MAX_BYTES, decodeConnectShareEndRequest);
  if (parsed.status === "refused") return parsed.response;
  const { expiresAt, mark, signature } = parsed.value;
  const payload = connectShareEndPayload({ shareOrigin: ctx.publicOrigin, mark, expiresAt });
  if (
    connectSharePassIsTimely(expiresAt, ctx.store.now()) &&
    isSignedWith(connectPassKey, payload, signature)
  ) {
    return jsonResponse({ ended: ctx.store.endAccount(mark) }, 200);
  }
  return ctx.limiter.allow("owner", client)
    ? refusal("unauthorized", "Only the Octant Connect beside this service may ask this.")
    : refusal("rate-limited", "Too many requests. Try again in a minute.");
}

/** What a link that is published or gets new days now keeps of its account. */
function accountOf({ limits }: ConnectSharePassFacts, now: number): ShareAccount | undefined {
  if (limits === undefined) return undefined;
  const { mark, mostDays } = limits;
  return { mark, endsBy: Number.isFinite(mostDays) ? iso(now + mostDays * DAY_MS) : null };
}

type Authorized =
  | { readonly status: "authorized"; readonly share: StoredShare }
  | { readonly status: "refused"; readonly response: Response };

/**
 * A wrong or missing secret and an id that does not exist both answer 403, so
 * the owner routes cannot be used to find out which ids are in use. A
 * legacy tombstone holds no secret hash; owned-create tombstones retain the
 * hash so only that owner receives an authenticated gone response.
 */
function authorizeOwner(ctx: ServiceContext, id: string, request: Request): Authorized {
  const unauthorized: Authorized = {
    status: "refused",
    response: refusal("unauthorized", "The owner secret is missing or wrong."),
  };
  const lookup = ctx.store.lookup(id);
  if (lookup.status === "gone") {
    if (lookup.tombstone.ownerSecretHash !== undefined) {
      const secret = /^Bearer (\S+)$/.exec(request.headers.get("authorization") ?? "")?.[1];
      if (
        secret === undefined ||
        !digestsMatch(hashOwnerSecret(secret), lookup.tombstone.ownerSecretHash)
      )
        return unauthorized;
    }
    return {
      status: "refused",
      response: refusal("gone", "This link was revoked or has expired."),
    };
  }
  if (lookup.status === "missing") return unauthorized;
  const header = request.headers.get("authorization") ?? "";
  const match = /^Bearer (\S+)$/.exec(header);
  const secret = match?.[1];
  if (secret === undefined) return unauthorized;
  if (!digestsMatch(hashOwnerSecret(secret), lookup.share.ownerSecretHash)) return unauthorized;
  return { status: "authorized", share: lookup.share };
}

function shareUrl(ctx: ServiceContext, id: string): string {
  return `${ctx.publicOrigin}/s/${id}`;
}

/** A missing-id cancellation may fence only the opaque id derived from this proof. */
function ownedId(ownerSecret: string): string {
  return createHash("sha256")
    .update("octant-canvas-public-share-id-v1\0" + ownerSecret)
    .digest()
    .subarray(0, 16)
    .toString("base64url");
}

async function createShare(
  request: Request,
  ctx: ServiceContext,
  client: string,
): Promise<Response> {
  if (!ctx.limiter.allow("create", client)) {
    return refusal("rate-limited", "Too many links created. Try again in a minute.");
  }
  // Beside Octant Connect only a signed-in computer publishes. The pass is
  // read before the body, so a stranger cannot make the service take one in.
  const needsPass = ctx.config.connectPassKey !== undefined;
  const pass = passOf(request, ctx);
  const noPass = () =>
    refusal(
      "unauthorized",
      "This service publishes only for computers signed in to its Octant Connect.",
    );
  if (needsPass && pass === undefined) return noPass();
  const parsed = await parseBody(
    request,
    ctx.config.maxDocumentBytes + CANVAS_PUBLIC_SHARE_MAX_IMAGES_BODY_BYTES + BODY_ENVELOPE_BYTES,
    decodeCanvasPublicShareIncomingCreateRequest,
    ctx.config.maxDocumentBytes,
  );
  if (parsed.status === "refused") return parsed.response;
  const { document, expiry, password } = parsed.value;
  const textBytes = documentTextBytes(document);
  if (textBytes > ctx.config.maxDocumentBytes) {
    return refusal("too-large", "The artifact is larger than this service accepts.");
  }
  const owned = parsed.value.kind === "canvas-public-share-owned-create" ? parsed.value : undefined;
  if (owned !== undefined && ownedId(owned.ownerSecret) !== String(owned.shareId))
    return refusal("unauthorized", "The owned id does not match its owner proof.");
  // The older form names no id for a pass to be for, so it is refused here.
  if (needsPass && String(owned?.shareId) !== pass?.shareId) return noPass();
  const requestDigest =
    owned === undefined
      ? undefined
      : createHmac("sha256", Buffer.from(owned.ownerSecret, "base64url"))
          .update(
            JSON.stringify({
              shareId: owned.shareId,
              document,
              expiry,
              passwordProtected: password !== undefined,
            }),
          )
          .digest("hex");
  // The digest records only whether a password was set. The password itself is
  // checked against the stored argon2id hash, so no fast hash of it is kept.
  const replayOwned = async (): Promise<Response | undefined> => {
    if (owned === undefined || requestDigest === undefined) return undefined;
    const existing = ctx.store.lookup(owned.shareId);
    if (existing.status === "missing") return undefined;
    if (existing.status === "gone") return refusal("gone", "This link was revoked or has expired.");
    if (!digestsMatch(hashOwnerSecret(owned.ownerSecret), existing.share.ownerSecretHash))
      return refusal("unauthorized", "The owner secret is missing or wrong.");
    if (
      existing.share.creation === undefined ||
      !digestsMatch(requestDigest, existing.share.creation.requestDigest)
    )
      return refusal("conflict", "This id already belongs to a different approved publication.");
    if (
      password !== undefined &&
      (existing.share.passwordHash === null ||
        !(await Bun.password.verify(password, existing.share.passwordHash)))
    )
      return refusal("conflict", "This id already belongs to a different approved publication.");
    return jsonResponse(
      decodeCanvasPublicShareCreated({
        schemaVersion: CANVAS_PUBLIC_SHARE_WIRE_VERSION,
        kind: "canvas-public-share-created",
        shareId: owned.shareId,
        url: shareUrl(ctx, owned.shareId),
        ownerSecret: owned.ownerSecret,
        expiresAt: existing.share.creation.expiresAt,
      }),
      201,
    );
  };
  const replay = await replayOwned();
  if (replay !== undefined) return replay;
  const now = ctx.store.now();
  const passwordHash =
    password === undefined ? null : await Bun.password.hash(password, { algorithm: "argon2id" });
  // Password hashing awaits. Another request may have completed this same id
  // while it ran, so repeat the authenticated idempotency check before write.
  const completed = await replayOwned();
  if (completed !== undefined) return completed;
  const ownerSecret = owned?.ownerSecret ?? ctx.store.newOwnerSecret();
  const account = pass === undefined ? undefined : accountOf(pass, now);
  // One that was asked to last longer than it may is not refused: its receipt says when it ends.
  const expiresAt = earlier(expiryOf(now, expiry), account?.endsBy ?? null);
  const share: StoredShare = {
    document,
    createdAt: ctx.store.iso(now),
    updatedAt: ctx.store.iso(now),
    expiresAt,
    ...(account === undefined ? {} : { account }),
    // What the share takes on disk, images included, counts toward the total.
    byteLength: Buffer.byteLength(JSON.stringify(document), "utf8"),
    passwordHash,
    ownerSecretHash: hashOwnerSecret(ownerSecret),
    ...(requestDigest === undefined ? {} : { creation: { requestDigest, expiresAt } }),
    revision: 1,
    viewCount: 0,
  };
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const id = owned?.shareId ?? ctx.store.newId();
    const receipt = decodeCanvasPublicShareCreated({
      schemaVersion: CANVAS_PUBLIC_SHARE_WIRE_VERSION,
      kind: "canvas-public-share-created",
      shareId: id,
      url: shareUrl(ctx, id),
      ownerSecret,
      expiresAt: share.expiresAt,
    });
    const outcome = ctx.store.create(id, share, pass?.limits?.mostLinks);
    if (outcome.status === "id-taken") {
      if (owned !== undefined) {
        // Another identical owned-create or cancellation may have won after
        // `replayOwned()` looked up the missing id; re-check before refusing.
        const raced = await replayOwned();
        if (raced !== undefined) return raced;
        return refusal("conflict", "This id already belongs to a publication.");
      }
      continue;
    }
    if (outcome.status === "too-many") {
      const full = refusal(
        "unauthorized",
        "This account has as many links as it may have at once.",
      );
      full.headers.set(CANVAS_PUBLIC_SHARE_MOST_LINKS_HEADER, String(pass?.limits?.mostLinks));
      return full;
    }
    if (outcome.status === "unavailable") {
      return refusal("unavailable", "This service is not accepting new links right now.");
    }
    return jsonResponse(receipt, 201);
  }
  return refusal("unavailable", "This service could not mint a link id. Try again.");
}

async function updateShare(request: Request, ctx: ServiceContext, id: string): Promise<Response> {
  const authorized = authorizeOwner(ctx, id, request);
  if (authorized.status === "refused") return authorized.response;
  const parsed = await parseBody(
    request,
    ctx.config.maxDocumentBytes + CANVAS_PUBLIC_SHARE_MAX_IMAGES_BODY_BYTES + BODY_ENVELOPE_BYTES,
    decodeCanvasPublicShareUpdateRequest,
    ctx.config.maxDocumentBytes,
  );
  if (parsed.status === "refused") return parsed.response;
  const { document, expiry, password } = parsed.value;
  const textBytes = documentTextBytes(document);
  if (textBytes > ctx.config.maxDocumentBytes) {
    return refusal("too-large", "The artifact is larger than this service accepts.");
  }
  const now = ctx.store.now();
  // Whoever holds the owner secret may update without a pass, and the link then ends when it had to.
  const pass = passOf(request, ctx);
  const renewed = pass?.shareId === id ? accountOf(pass, now) : undefined;
  // An absent password keeps the link's existing one; an update never removes it.
  const passwordHash =
    password === undefined
      ? undefined
      : await Bun.password.hash(password, { algorithm: "argon2id" });
  const outcome = ctx.store.replace(id, (current) => {
    // It goes on counting for the account that published it, and for none when it is from before.
    const account = renewed?.mark === current.account?.mark ? renewed : current.account;
    return {
      ...current,
      document,
      byteLength: Buffer.byteLength(JSON.stringify(document), "utf8"),
      expiresAt: earlier(expiryOf(now, expiry), account?.endsBy ?? null),
      ...(account === undefined ? {} : { account }),
      updatedAt: ctx.store.iso(now),
      passwordHash: passwordHash ?? current.passwordHash,
      revision: current.revision + 1,
    };
  });
  if (outcome.status === "missing") return refusal("gone", "This link was revoked or has expired.");
  if (outcome.status === "unavailable") {
    return refusal("unavailable", "This service is not accepting larger links right now.");
  }
  const { share } = outcome;
  return jsonResponse(
    decodeCanvasPublicShareUpdated({
      schemaVersion: CANVAS_PUBLIC_SHARE_WIRE_VERSION,
      kind: "canvas-public-share-updated",
      shareId: id,
      url: shareUrl(ctx, id),
      expiresAt: share.expiresAt,
      updatedAt: share.updatedAt,
      passwordProtected: share.passwordHash !== null,
    }),
    200,
  );
}

async function reportShare(request: Request, ctx: ServiceContext, id: string, client: string) {
  if (!ctx.limiter.allow("report", client)) {
    return refusal("rate-limited", "Too many reports. Try again in a minute.");
  }
  const parsed = await parseBody(request, REPORT_BODY_MAX_BYTES, decodeCanvasPublicShareReport);
  if (parsed.status === "refused") return parsed.response;
  const lookup = ctx.store.lookup(id);
  if (lookup.status === "missing") return refusal("not-found", "There is no such link.");
  if (lookup.status === "gone") return refusal("gone", "This link was revoked or has expired.");
  ctx.store.addReport({ shareId: id, reason: parsed.value.reason, detail: parsed.value.detail });
  return jsonResponse({ status: "accepted" }, 202);
}

/** The `/api/v1/shares` routes. Returns undefined for a path that is not one of them. */
export async function handleApi(
  request: Request,
  url: URL,
  ctx: ServiceContext,
  client: string,
): Promise<Response | undefined> {
  if (url.pathname === CONNECT_SHARE_END_PATH) return endAccount(request, ctx, client);
  const match = /^\/api\/v1\/shares(?:\/([^/]+)(\/reports)?)?$/.exec(url.pathname);
  if (match === null) return undefined;
  const id = match[1];
  const reports = match[2] !== undefined;
  if (id === undefined) {
    return request.method === "POST"
      ? createShare(request, ctx, client)
      : refusal("not-found", "There is no such route.");
  }
  if (reports) {
    return request.method === "POST" && isShareId(id)
      ? reportShare(request, ctx, id, client)
      : refusal("not-found", "There is no such route.");
  }
  if (request.method !== "PUT" && request.method !== "DELETE" && request.method !== "GET") {
    return refusal("not-found", "There is no such route.");
  }
  if (!ctx.limiter.allow("owner", client)) {
    return refusal("rate-limited", "Too many requests. Try again in a minute.");
  }
  if (request.method === "PUT") return updateShare(request, ctx, id);
  if (request.method === "DELETE") {
    const lookup = ctx.store.lookup(id);
    const secret = /^Bearer ([A-Za-z0-9_-]{43})$/.exec(
      request.headers.get("authorization") ?? "",
    )?.[1];
    if (
      lookup.status === "missing" ||
      (lookup.status === "gone" && lookup.tombstone.ownerSecretHash !== undefined)
    ) {
      if (
        secret === undefined ||
        ownedId(secret) !== id ||
        (lookup.status === "gone" &&
          !digestsMatch(hashOwnerSecret(secret), lookup.tombstone.ownerSecretHash ?? ""))
      )
        return refusal("unauthorized", "The owner secret is missing or wrong.");
      if (lookup.status === "missing") {
        if (!ctx.limiter.allow("create", client))
          return refusal("rate-limited", "Too many ownership records. Try again in a minute.");
        if (!ctx.store.cancelOwned(id, hashOwnerSecret(secret)))
          return refusal("unavailable", "This service could not record cancellation.");
      }
      return jsonResponse(
        decodeCanvasPublicShareRevoked({
          schemaVersion: CANVAS_PUBLIC_SHARE_WIRE_VERSION,
          kind: "canvas-public-share-revoked",
          shareId: id,
        }),
        200,
      );
    }
  }
  const authorized = authorizeOwner(ctx, id, request);
  if (authorized.status === "refused") return authorized.response;
  if (request.method === "DELETE") {
    ctx.store.remove(id, "revoked");
    return jsonResponse(
      decodeCanvasPublicShareRevoked({
        schemaVersion: CANVAS_PUBLIC_SHARE_WIRE_VERSION,
        kind: "canvas-public-share-revoked",
        shareId: id,
      }),
      200,
    );
  }
  const { share } = authorized;
  return jsonResponse(
    decodeCanvasPublicShareStatus({
      schemaVersion: CANVAS_PUBLIC_SHARE_WIRE_VERSION,
      kind: "canvas-public-share-status",
      shareId: id,
      url: shareUrl(ctx, id),
      createdAt: share.createdAt,
      updatedAt: share.updatedAt,
      expiresAt: share.expiresAt,
      passwordProtected: share.passwordHash !== null,
      byteLength: share.byteLength,
      viewCount: share.viewCount,
    }),
    200,
  );
}
