import { isDeepStrictEqual } from "node:util";
import { Schema } from "effect";
import {
  MAX_PROVIDER_FILE_REVIEW_ANCHORS,
  MAX_PROVIDER_FILE_REVIEW_SCOPES,
  MAX_PROVIDER_FILE_REVIEW_TEXT,
  ProviderFileReviewPath,
  decodeProviderFileReviewRead,
  type ProviderFileReviewRead,
  type ProviderFileReviewDecision,
  type ProviderFileReviewSnapshot,
} from "@octant/contracts/provider-file-review";

const owner = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("agent"),
    turnId: Schema.Int.pipe(Schema.check(Schema.isBetween({ minimum: 0, maximum: 2_147_483_647 }))),
  }),
  Schema.Struct({
    kind: Schema.Literal("manual"),
    index: Schema.Int.pipe(Schema.check(Schema.isBetween({ minimum: 0, maximum: 2_147_483_646 }))),
  }),
]);
const nativePath = Schema.String.pipe(Schema.check(Schema.isMaxLength(4_096)));
const state = Schema.Struct({
  files: Schema.Array(
    Schema.Struct({
      path: nativePath,
      regions: Schema.optional(
        Schema.Array(
          Schema.Struct({
            kind: Schema.String,
            owner,
            decision: Schema.String,
            dependsOn: Schema.Array(Schema.Unknown),
          }),
        ).pipe(Schema.check(Schema.isMaxLength(MAX_PROVIDER_FILE_REVIEW_ANCHORS))),
      ),
    }),
  ).pipe(Schema.check(Schema.isMaxLength(1_024))),
  scopes: Schema.Array(
    Schema.Struct({
      owner,
      files: Schema.Array(Schema.Struct({ path: nativePath })).pipe(
        Schema.check(Schema.isMaxLength(1_024)),
      ),
    }),
  ).pipe(Schema.check(Schema.isMaxLength(MAX_PROVIDER_FILE_REVIEW_SCOPES))),
});
const baseline = Schema.Struct({
  content: Schema.String.pipe(Schema.check(Schema.isMaxLength(MAX_PROVIDER_FILE_REVIEW_TEXT))),
});
const diff = Schema.Struct({
  status: Schema.Literals(["modified", "created", "deleted", "binary_or_undecodable"]),
  baseline: Schema.String.pipe(Schema.check(Schema.isMaxLength(MAX_PROVIDER_FILE_REVIEW_TEXT))),
  current: Schema.String.pipe(Schema.check(Schema.isMaxLength(MAX_PROVIDER_FILE_REVIEW_TEXT))),
});
const hunks = Schema.Struct({
  hunks: Schema.Array(
    Schema.Struct({
      side: Schema.Literals(["additions", "deletions"]),
      line: Schema.Int.pipe(Schema.check(Schema.isBetween({ minimum: 0, maximum: 2_147_483_646 }))),
    }),
  ).pipe(Schema.check(Schema.isMaxLength(MAX_PROVIDER_FILE_REVIEW_ANCHORS))),
});
const decodeState = Schema.decodeUnknownResult(state);
const decodeBaseline = Schema.decodeUnknownResult(baseline);
const decodeDiff = Schema.decodeUnknownResult(diff);
const decodeHunks = Schema.decodeUnknownResult(hunks);
const validPath = Schema.is(ProviderFileReviewPath);
type Refused = Extract<ProviderFileReviewRead, { readonly status: "refused" }>;
const refused = (reason: Refused["reason"]): Refused => ({ status: "refused", reason });
const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  value !== null && typeof value === "object" && !Array.isArray(value);

export interface AcpFileReviewRead {
  readonly sourceSessionId: string;
  readonly path: string;
  readonly root?: string;
  readonly scopeId?: string;
  readonly signal?: AbortSignal;
  readonly current: () => boolean;
  readonly call: (method: string, params: Readonly<Record<string, unknown>>) => Promise<unknown>;
}

function reviewTransport(input: AcpFileReviewRead) {
  const deadline = Date.now() + 8_000;
  const current = (): Refused | undefined =>
    input.signal?.aborted === true
      ? refused("cancelled")
      : !input.current()
        ? refused("stale")
        : undefined;
  const call = async (
    method:
      | "_review/state"
      | "_review/hunks"
      | "_review/baseline"
      | "_review/turnDiff"
      | "_review/approve"
      | "_review/revert",
    parameters: Readonly<Record<string, unknown>>,
  ): Promise<{ readonly status: "value"; readonly value: unknown } | Refused> => {
    const invalid = current();
    if (invalid !== undefined) return invalid;
    const remaining = deadline - Date.now();
    if (remaining <= 0) return refused("timeout");
    let timeout: ReturnType<typeof setTimeout> | undefined;
    let abort: (() => void) | undefined;
    try {
      const stopped = new Promise<Refused>((resolve) => {
        timeout = setTimeout(() => resolve(refused("timeout")), remaining);
        abort = () => resolve(refused("cancelled"));
        input.signal?.addEventListener("abort", abort, { once: true });
      });
      const answer = await Promise.race([
        Promise.resolve().then(async () => {
          const invalid = current();
          if (invalid !== undefined) return invalid;
          try {
            const value = await input.call(method, {
              sessionId: input.sourceSessionId,
              ...parameters,
            });
            return { status: "value", value } as const;
          } catch {
            return refused("unavailable");
          }
        }),
        stopped,
      ]);
      // A successful revert changes the very disk fingerprint that admitted it.
      return method === "_review/approve" || method === "_review/revert"
        ? answer
        : (current() ?? answer);
    } finally {
      if (timeout !== undefined) clearTimeout(timeout);
      if (abort !== undefined) input.signal?.removeEventListener("abort", abort);
    }
  };
  return { current, call };
}

type Target = { kind: "scopeFile"; owner: { kind: "agent"; turnId: number }; path: string };
async function snapshot(
  input: AcpFileReviewRead,
  { current, call }: ReturnType<typeof reviewTransport>,
  eligible: (target: Target) => void,
): Promise<ProviderFileReviewRead> {
  if (!validPath(input.path)) return refused("path-refused");
  if (input.sourceSessionId.length === 0) return refused("no-session");
  // Asking Vibe for hunks at a different spelling of a tracked path can
  // create a manual checkpoint. Discover its spelling before touching a file.
  const initial = await call("_review/state", {});
  if (initial.status === "refused") return initial;
  const parsed = decodeState(initial.value);
  if (parsed._tag === "Failure") return refused("malformed");
  const matches = (file: { path: string }) =>
    file.path === input.path ||
    (input.root !== undefined && file.path === input.root.replace(/\/$/, "") + "/" + input.path);
  const files = parsed.success.files.filter(matches);
  const path = files[0]?.path;
  if (path === undefined) return refused("cold-unavailable");
  if (files.length !== 1) return refused("stale");
  // A native read can reconcile manual tracking metadata. Read the resulting
  // owner list afterwards rather than inventing an agent owner for that edit.
  const firstHunks = await call("_review/hunks", { path });
  if (firstHunks.status === "refused") return firstHunks;
  if (decodeHunks(firstHunks.value)._tag === "Failure") return refused("malformed");
  const stateRead = await call("_review/state", {});
  if (stateRead.status === "refused") return stateRead;
  const decodedState = decodeState(stateRead.value);
  if (decodedState._tag === "Failure") return refused("malformed");
  const tracked = decodedState.success.files.filter(matches);
  if (tracked.length !== 1 || tracked[0]?.path !== path) return refused("stale");
  const scopes = decodedState.success.scopes
    .filter((scope) => scope.files.some((file) => file.path === path))
    .map((scope) => ({
      nativeOwner: scope.owner,
      id:
        scope.owner.kind === "agent"
          ? `native-turn:${scope.owner.turnId}`
          : `manual:${scope.owner.index}`,
      label:
        scope.owner.kind === "agent"
          ? `Provider turn ${scope.owner.turnId}`
          : `Manual edit ${scope.owner.index + 1}`,
      source: scope.owner.kind === "agent" ? ("provider-turn" as const) : ("manual-edit" as const),
    }));
  if (new Set(scopes.map((scope) => scope.id)).size !== scopes.length) return refused("malformed");
  const selected =
    input.scopeId === undefined
      ? scopes.at(-1)
      : scopes.find((scope) => scope.id === input.scopeId);
  if (input.scopeId !== undefined && selected === undefined) return refused("stale");
  const baseRead = await call("_review/baseline", { path });
  if (baseRead.status === "refused") return baseRead;
  if (
    isRecord(baseRead.value) &&
    typeof baseRead.value.content === "string" &&
    baseRead.value.content.length > MAX_PROVIDER_FILE_REVIEW_TEXT
  )
    return refused("too-large");
  const decodedBase = decodeBaseline(baseRead.value);
  if (decodedBase._tag === "Failure") return refused("malformed");
  const normalizedScopes = scopes.map(({ id, label, source }) => ({ id, label, source }));
  if (selected === undefined)
    return {
      status: "ready",
      file: {
        path: input.path,
        checkpoint: decodedBase.success.content,
        scopes: normalizedScopes,
        anchors: [],
      },
    };
  const scopedRead = await call("_review/turnDiff", {
    path,
    owner: selected.nativeOwner,
  });
  if (scopedRead.status === "refused") return scopedRead;
  if (
    isRecord(scopedRead.value) &&
    [scopedRead.value.baseline, scopedRead.value.current].some(
      (text) => typeof text === "string" && text.length > MAX_PROVIDER_FILE_REVIEW_TEXT,
    )
  )
    return refused("too-large");
  const decodedDiff = decodeDiff(scopedRead.value);
  if (decodedDiff._tag === "Failure") return refused("malformed");
  const scopedHunks = await call("_review/hunks", {
    path,
    owner: selected.nativeOwner,
  });
  if (scopedHunks.status === "refused") return scopedHunks;
  const decodedHunks = decodeHunks(scopedHunks.value);
  if (decodedHunks._tag === "Failure") return refused("malformed");
  const selectedOwner = selected.nativeOwner;
  // Vibe retains resolved regions when a later turn edits the same file.
  // They no longer belong to its pending scopes or to this decision.
  const regions = tracked[0].regions?.filter(
    (region) =>
      !(
        selectedOwner.kind === "agent" &&
        region.owner.kind === "agent" &&
        region.owner.turnId < selectedOwner.turnId &&
        (region.decision === "revert" || region.decision === "keep")
      ),
  );
  // scopeFile can cascade to dependent edits. Only allow a complete, pending
  // text change owned by this one turn, with no dependency on another edit.
  const decidable =
    selectedOwner.kind === "agent" &&
    scopes.length === 1 &&
    decodedDiff.success.status !== "binary_or_undecodable" &&
    regions !== undefined &&
    regions.length > 0 &&
    regions.every(
      (region) =>
        region.kind === "text" &&
        region.owner.kind === "agent" &&
        region.owner.turnId === selectedOwner.turnId &&
        region.decision === "pending" &&
        region.dependsOn.length === 0,
    );
  if (decidable) eligible({ kind: "scopeFile", owner: selectedOwner, path });
  return (
    current() ??
    decodeProviderFileReviewRead({
      status: "ready",
      ...(decidable ? { decidable: true } : {}),
      file: {
        path: input.path,
        checkpoint: decodedBase.success.content,
        scopes: normalizedScopes,
        comparison: {
          scopeId: selected.id,
          change:
            decodedDiff.success.status === "binary_or_undecodable"
              ? "opaque"
              : decodedDiff.success.status,
          before: decodedDiff.success.baseline,
          after: decodedDiff.success.current,
        },
        anchors: decodedHunks.success.hunks.map((hunk) => ({
          side: hunk.side === "additions" ? "after" : "before",
          line: hunk.line + 1,
        })),
      },
    })
  );
}

export async function readAcpFileReview(input: AcpFileReviewRead) {
  return snapshot(input, reviewTransport(input), () => {});
}

export async function decideAcpFileReview(
  input: AcpFileReviewRead & {
    readonly scopeId: string;
    readonly decision: "approve" | "revert";
    readonly expected: ProviderFileReviewSnapshot;
  },
): Promise<ProviderFileReviewDecision> {
  const transport = reviewTransport(input);
  let target: Target | undefined;
  const fresh = await snapshot(input, transport, (value) => {
    target = value;
  });
  if (fresh.status === "refused") return fresh;
  if (target === undefined || !isDeepStrictEqual(input.expected, fresh.file))
    return refused("stale");
  const reply = await transport.call(
    input.decision === "approve" ? "_review/approve" : "_review/revert",
    { target },
  );
  if (reply.status === "refused") return reply;
  if (!isRecord(reply.value) || Object.keys(reply.value).length !== 0) return refused("malformed");
  return { status: "applied" };
}
