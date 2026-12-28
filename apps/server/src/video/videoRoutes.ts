import { randomBytes } from "node:crypto";
import {
  decodeImageGenerationScopeId,
  decodeVideoClipTicketResponse,
  decodeVideoJob,
  decodeVideoJobId,
  decodeVideoJobsResponse,
  type ImageGenerationScopeId,
  type VideoJob,
  type VideoJobId,
  type VideoJobThreadKind,
  type WindowId,
} from "@octant/contracts";
import { principalIsDirectlyPaired, type ClientPrincipal } from "../clientPrincipal";
import { authenticateRoutePrincipal } from "../principalRouteContext";
import { isAllowedRendererOrigin, isLoopbackHostname } from "../shellRoutes";
import { WindowAuthorityError, type WindowAuthorityStore } from "../windowAuthorityStore";
import {
  readVideoFileRange,
  sniffVideoClipMediaType,
  streamVideoFile,
  type VideoClipRange,
  type VideoClipStream,
} from "./videoClipStore";
import type { VideoJobService } from "./videoJobService";

const PREFIX = "/api/video/";
const METHODS = "GET, POST, OPTIONS";
const HEADERS = "content-type, range, x-octant-window-capability";
const JOB_ROUTE = /^jobs\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\/stop$/i;
/** Long enough to watch a clip through and seek in it; renewed by asking again. */
export const VIDEO_CLIP_TICKET_TTL_MS = 10 * 60 * 1000;
const MAX_TICKETS = 512;
/** One range response at most; a player asks again for the next part. */
const MAX_RANGE_BYTES = 8 * 1024 * 1024;

/** A finished clip that lies apart from the video jobs, where an artifact keeps its own copy. */
export interface VideoClipFile {
  readonly path: string;
  readonly size: number;
}

/** A clip to watch, wherever it lies. */
interface WatchedClip {
  readonly size: number;
  readonly range: (range: {
    readonly start: number;
    readonly end: number;
  }) => Promise<VideoClipRange | undefined>;
  readonly stream: () => Promise<VideoClipStream | undefined>;
}

interface ClipTicketHolder {
  readonly windowId: WindowId;
  readonly principal: ClientPrincipal;
  readonly sessionNow?: () => number;
}

interface ClipTicket extends ClipTicketHolder {
  /** Looked up for every request, and allowed again then. */
  readonly clip: () => Promise<WatchedClip | undefined>;
  readonly expiresAt: number;
}

/** What an already-authorized Canvas video block shows. */
export type VideoClipTicketInput = ClipTicketHolder &
  (
    | { readonly jobId: VideoJobId; readonly authorize?: () => Promise<boolean> }
    /** The copy that lies with the artifact, for as long as that is there. */
    | { readonly file: () => Promise<VideoClipFile | undefined> }
  );

export interface IssuedVideoClipTicket {
  readonly url: string;
  readonly expiresAt: string;
}

export interface VideoRouteHandler {
  (request: Request): Promise<Response | undefined>;
  /** Drops the clip tickets a revoked window holds. */
  readonly revokeWindow: (windowId: WindowId) => void;
  /**
   * Mints a short-lived ranged clip ticket for an already-authorized Canvas
   * video block. Every ranged read still checks window/session liveness and
   * re-runs `authorize`, or looks for the file again.
   */
  readonly issueClipTicket: (input: VideoClipTicketInput) => IssuedVideoClipTicket | undefined;
}

export interface VideoRouteDependencies {
  readonly jobs: Pick<
    VideoJobService,
    "getById" | "listByScope" | "stop" | "readClipRange" | "streamClip"
  >;
  readonly authorizeScope: (
    windowId: WindowId,
    threadKind: VideoJobThreadKind,
    scopeId: ImageGenerationScopeId,
    principal?: ClientPrincipal,
  ) => Promise<boolean>;
  readonly isPairedDeviceSessionCurrent: (
    principal: Extract<ClientPrincipal, { kind: "remote-device" }>,
    sessionNow?: () => number,
  ) => boolean;
  readonly windowAuthorityStore: WindowAuthorityStore;
  readonly now?: () => number;
}

/**
 * A thread's video jobs, Stop, and its clips. Window authority first, then the
 * thread each job belongs to. Clips are served on a short-lived ticket because
 * a `<video>` element cannot send the window's credential; each ranged request
 * on a ticket checks the issuer's current session and thread authority.
 */
export function createVideoRouteHandler(dependencies: VideoRouteDependencies): VideoRouteHandler {
  const now = dependencies.now ?? Date.now;
  const tickets = new Map<string, ClipTicket>();

  const sweep = () => {
    const at = now();
    for (const [key, ticket] of tickets) if (ticket.expiresAt <= at) tickets.delete(key);
    while (tickets.size >= MAX_TICKETS) {
      const oldest = tickets.keys().next().value;
      if (oldest === undefined) break;
      tickets.delete(oldest);
    }
  };

  const authorizedJob = async (
    jobId: VideoJobId,
    windowId: WindowId,
    principal: ClientPrincipal,
  ): Promise<VideoJob | undefined> => {
    const job = dependencies.jobs.getById(jobId);
    if (job === undefined) return undefined;
    return (await dependencies.authorizeScope(windowId, job.threadKind, job.scopeId, principal))
      ? job
      : undefined;
  };

  const clipOf = (job: VideoJob | undefined): WatchedClip | undefined =>
    job?.clip === undefined
      ? undefined
      : {
          size: job.clip.size,
          range: (range) => dependencies.jobs.readClipRange(job, range),
          stream: () => dependencies.jobs.streamClip(job),
        };

  const clipInFile = async (file: VideoClipFile | undefined): Promise<WatchedClip | undefined> => {
    if (file === undefined) return undefined;
    const { path, size } = file;
    // It may have come from another computer, which can name anything a video.
    const start = await readVideoFileRange(path, { start: 0, end: 11 });
    if (start === undefined || sniffVideoClipMediaType(start.bytes) === undefined) return undefined;
    return {
      size,
      range: (range) => readVideoFileRange(path, range),
      stream: () => streamVideoFile(path),
    };
  };

  const issue = (
    { principal, sessionNow, windowId }: ClipTicketHolder,
    clip: ClipTicket["clip"],
  ): IssuedVideoClipTicket => {
    sweep();
    const key = randomBytes(32).toString("base64url");
    const expiresAt = now() + VIDEO_CLIP_TICKET_TTL_MS;
    tickets.set(key, {
      clip,
      windowId,
      principal,
      expiresAt,
      ...(sessionNow === undefined ? {} : { sessionNow }),
    });
    return decodeVideoClipTicketResponse({
      url: `${PREFIX}clip?ticket=${key}`,
      expiresAt: new Date(expiresAt).toISOString(),
    });
  };

  const serveClip = async (url: URL, request: Request, origin: string | null) => {
    const key = url.searchParams.get("ticket") ?? "";
    const ticket = tickets.get(key);
    if (ticket === undefined || ticket.expiresAt <= now()) {
      tickets.delete(key);
      return failure("This clip address has expired.", 404, origin);
    }
    if (
      ticket.principal.kind === "local-window" &&
      !dependencies.windowAuthorityStore
        .listWindowIds(now())
        .some((id) => String(id) === String(ticket.windowId))
    ) {
      tickets.delete(key);
      return failure("This clip address has expired.", 404, origin);
    }
    const clip = await ticket.clip();
    if (
      ticket.principal.kind === "remote-device" &&
      !dependencies.isPairedDeviceSessionCurrent(ticket.principal, ticket.sessionNow)
    ) {
      tickets.delete(key);
      return failure("This clip address has expired.", 404, origin);
    }
    if (clip === undefined) return failure("The clip is unavailable.", 404, origin);
    const { size } = clip;
    const range = parseRange(request.headers.get("range"), size);
    if (range === "unsatisfiable") {
      return new Response(null, {
        status: 416,
        headers: { ...corsHeaders(origin), "content-range": `bytes */${String(size)}` },
      });
    }
    if (range === undefined) {
      // A whole-clip fetch answers the full stream; ranged playback stays bounded.
      const streamed = await clip.stream();
      if (streamed === undefined) return failure("The clip is unavailable.", 404, origin);
      return new Response(streamed.body, {
        status: 200,
        headers: {
          ...corsHeaders(origin),
          "content-type": "video/mp4",
          "accept-ranges": "bytes",
          "content-length": String(streamed.size),
          "cache-control": "private, max-age=0, no-store",
        },
      });
    }
    const start = range.start;
    const end = Math.min(range.end ?? size - 1, start + MAX_RANGE_BYTES - 1);
    const read = await clip.range({ start, end });
    if (read === undefined) return failure("The clip is unavailable.", 404, origin);
    const partial = range !== undefined || read.end < read.size - 1;
    return new Response(Uint8Array.from(read.bytes), {
      status: partial ? 206 : 200,
      headers: {
        ...corsHeaders(origin),
        "content-type": "video/mp4",
        "accept-ranges": "bytes",
        "content-length": String(read.bytes.byteLength),
        ...(partial
          ? {
              "content-range": `bytes ${String(read.start)}-${String(read.end)}/${String(read.size)}`,
            }
          : {}),
        "cache-control": "private, max-age=0, no-store",
      },
    });
  };

  const handle = async (request: Request): Promise<Response | undefined> => {
    const url = new URL(request.url);
    if (!url.pathname.startsWith(PREFIX)) return undefined;
    const route = url.pathname.slice(PREFIX.length);
    const origin = request.headers.get("origin");
    if (!isLoopbackHostname(url.hostname)) {
      return failure("Video API requests must use loopback.", 400, null);
    }
    if (origin !== null && !isAllowedRendererOrigin(origin)) {
      return failure("Renderer origin is not allowed.", 400, origin);
    }
    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: corsHeaders(origin) });
    }
    // The ticket is the whole credential here: it was issued to an
    // authenticated window, and the thread is checked again below.
    if (route === "clip" && request.method === "GET") return serveClip(url, request, origin);

    let context;
    try {
      context = authenticateRoutePrincipal({
        request,
        store: dependencies.windowAuthorityStore,
        now: now(),
      });
    } catch (error) {
      return error instanceof WindowAuthorityError
        ? failure("Video request is unauthorized.", 401, origin)
        : failure("Video request is invalid.", 400, origin);
    }
    const windowId = context.scopeId;
    const principal = context.principal;
    const remote = principal.kind !== "local-window";
    // A device the host's person paired directly watches and downloads clips
    // of threads it can open at any access level, without stopping jobs.
    // Hub-introduced devices and agent grants stay refused.
    if (remote && !principalIsDirectlyPaired(principal)) {
      return failure("Video jobs are unavailable.", 404, origin);
    }

    try {
      if (route === "jobs" && request.method === "GET") {
        const threadKind = parseThreadKind(url.searchParams.get("threadKind"));
        const scopeId = parseScopeId(url.searchParams.get("scopeId"));
        if (threadKind === undefined || scopeId === undefined) {
          return failure("Video job list requires a thread.", 400, origin);
        }
        if (!(await dependencies.authorizeScope(windowId, threadKind, scopeId, principal))) {
          return failure("Video jobs are unavailable.", 404, origin);
        }
        return json(
          decodeVideoJobsResponse({
            jobs: dependencies.jobs
              .listByScope(scopeId)
              .filter((job) => job.threadKind === threadKind),
          }),
          200,
          origin,
        );
      }
      const match = JOB_ROUTE.exec(route);
      if (match !== null && request.method === "POST") {
        if (remote) return failure("Video jobs are unavailable.", 404, origin);
        const job = await authorizedJob(decodeVideoJobId(match[1]), windowId, principal);
        if (job === undefined) return failure("Video jobs are unavailable.", 404, origin);
        dependencies.jobs.stop(job.id);
        return json(decodeVideoJob(dependencies.jobs.getById(job.id) ?? job), 200, origin);
      }
      // A clip ticket is its own route, not a job action, so the remote
      // policy can admit it while Stop stays local-only.
      if (route === "clip" && request.method === "POST") {
        const body: unknown = await request.json().catch(() => undefined);
        let jobId: VideoJobId | undefined;
        try {
          jobId =
            typeof body === "object" &&
            body !== null &&
            "jobId" in body &&
            typeof body.jobId === "string"
              ? decodeVideoJobId(body.jobId)
              : undefined;
        } catch {
          jobId = undefined;
        }
        const job =
          jobId === undefined ? undefined : await authorizedJob(jobId, windowId, principal);
        if (job === undefined) return failure("Video jobs are unavailable.", 404, origin);
        if (job.status !== "completed" || job.clip === undefined) {
          return failure("The clip is not ready.", 409, origin);
        }
        const { sessionNow } = context;
        const holder = { windowId, principal, ...(sessionNow === undefined ? {} : { sessionNow }) };
        const issued = issue(holder, async () =>
          clipOf(await authorizedJob(job.id, windowId, principal)),
        );
        return json(issued, 200, origin);
      }
    } catch {
      return failure("Video request failed.", 500, origin);
    }
    return failure("Video request is invalid.", 405, origin);
  };

  return Object.assign(handle, {
    revokeWindow: (windowId: WindowId) => {
      for (const [key, ticket] of tickets) {
        if (String(ticket.windowId) === String(windowId)) tickets.delete(key);
      }
    },
    issueClipTicket: (input: VideoClipTicketInput): IssuedVideoClipTicket | undefined => {
      if ("file" in input) {
        return issue(input, async () => await clipInFile(await input.file()));
      }
      const { authorize, jobId } = input;
      const { jobs } = dependencies;
      const job = jobs.getById(jobId);
      if (job?.status !== "completed" || job.clip === undefined) return undefined;
      return issue(input, async () => {
        if (authorize === undefined) {
          return clipOf(await authorizedJob(jobId, input.windowId, input.principal));
        }
        return (await authorize()) ? clipOf(jobs.getById(jobId)) : undefined;
      });
    },
  });
}

/** One `bytes=` range, open-ended or suffix; several ranges are served as the first. */
export function parseRange(
  header: string | null,
  size: number,
): { readonly start: number; readonly end: number } | "unsatisfiable" | undefined {
  if (header === null) return undefined;
  const match = /^bytes=(\d*)-(\d*)/.exec(header.trim());
  if (match === null) return undefined;
  const [, from = "", to = ""] = match;
  if (from === "" && to === "") return undefined;
  if (from === "") {
    const suffix = Number(to);
    if (suffix === 0) return "unsatisfiable";
    return { start: Math.max(0, size - suffix), end: size - 1 };
  }
  const start = Number(from);
  if (start >= size) return "unsatisfiable";
  const end = to === "" ? size - 1 : Math.min(Number(to), size - 1);
  return end < start ? "unsatisfiable" : { start, end };
}

function parseThreadKind(value: string | null): VideoJobThreadKind | undefined {
  return value === "chat-thread" || value === "work-thread" || value === "code-thread"
    ? value
    : undefined;
}

function parseScopeId(value: string | null): ImageGenerationScopeId | undefined {
  if (value === null) return undefined;
  try {
    return decodeImageGenerationScopeId(value);
  } catch {
    return undefined;
  }
}

function json(body: unknown, status: number, origin: string | null): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders(origin), "content-type": "application/json" },
  });
}

function failure(message: string, status: number, origin: string | null): Response {
  return json({ error: message }, status, origin);
}

function corsHeaders(origin: string | null): Record<string, string> {
  return {
    ...(origin === null ? {} : { "access-control-allow-origin": origin }),
    "access-control-allow-methods": METHODS,
    "access-control-allow-headers": HEADERS,
    "access-control-expose-headers": "content-range, accept-ranges, content-length",
  };
}
