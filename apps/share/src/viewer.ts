import {
  CANVAS_PUBLIC_SHARE_REPORT_DETAIL_MAX_CHARS,
  CANVAS_PUBLIC_SHARE_WIRE_VERSION,
  decodeCanvasPublicShareReport,
} from "./shareKit.ts";
import { readLimitedBody } from "./api.ts";
import { isHttps, type ServiceContext } from "./context.ts";
import { carriedImageResponse } from "./images.ts";
import { VIEWER_FACE_PREFIX, faceResponse, shareLookStylesheet } from "./look.ts";
import {
  escapeHtml as e,
  inPageHref,
  renderBlocks,
  renderContents,
  renderDocumentHead,
  renderNotes,
  runningSlideAnchors,
  shareSlideFitStylesheet,
} from "./render.ts";
import { isShareId, type StoredShare } from "./store.ts";
import { mintFrameToken, mintViewGrant, viewGrantIsValid } from "./tokens.ts";
import { VIEWER_CSS } from "./viewerStyles.ts";

const COOKIE_NAME = "octant_share_view";
const FORM_BODY_MAX_BYTES = 8 * 1024;
const REPORT_REASONS: ReadonlyArray<readonly [string, string]> = [
  ["spam", "Spam"],
  ["phishing", "Phishing"],
  ["malware", "Malware"],
  ["illegal", "Illegal content"],
  ["harassment", "Harassment"],
  ["privacy", "Private information"],
  ["other", "Something else"],
];

/** Every viewer response carries these, whatever it says. */
function viewerHeaders(ctx: ServiceContext, contentType: string): Record<string, string> {
  const frameSource = new URL(ctx.usercontentOrigin).origin;
  return {
    "content-type": contentType,
    "x-robots-tag": "noindex, nofollow, noarchive",
    "referrer-policy": "no-referrer",
    "x-content-type-options": "nosniff",
    "cross-origin-opener-policy": "same-origin",
    "permissions-policy": "camera=(), microphone=(), geolocation=()",
    "cache-control": "no-store",
    ...(isHttps(ctx.publicOrigin)
      ? { "strict-transport-security": "max-age=31536000; includeSubDomains" }
      : {}),
    "content-security-policy": `default-src 'none'; script-src 'none'; style-src 'self'; font-src 'self'; img-src 'self' data:; frame-src ${frameSource}; form-action 'self'; base-uri 'none'; frame-ancestors 'none'`,
  };
}

interface PageInput {
  readonly title: string;
  readonly description: string;
  readonly path: string;
  readonly body: string;
  readonly footer?: string;
  /** Stylesheets of the share's own, after the viewer's: its look and its slides' sizes. */
  readonly stylesheets?: ReadonlyArray<string>;
}

function page(
  ctx: ServiceContext,
  input: PageInput,
  status: number,
  extra?: HeadersInit,
): Response {
  const url = `${ctx.publicOrigin}${input.path}`;
  const html = [
    "<!doctype html>",
    '<html lang="en"><head><meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    '<meta name="robots" content="noindex, nofollow">',
    `<title>${e(input.title)}</title>`,
    `<meta property="og:title" content="${e(input.title)}">`,
    `<meta property="og:description" content="${e(input.description)}">`,
    '<meta property="og:type" content="article">',
    `<meta property="og:url" content="${e(url)}">`,
    '<meta name="twitter:card" content="summary">',
    '<link rel="stylesheet" href="/static/viewer.css">',
    ...(input.stylesheets ?? []).map((href) => `<link rel="stylesheet" href="${e(href)}">`),
    `</head><body><main>${input.body}</main><footer>${input.footer ?? ""}<p>Shared with Octant</p>${
      ctx.config.abuseContact === undefined
        ? ""
        : `<p>Abuse contact: ${e(ctx.config.abuseContact)}</p>`
    }</footer></body></html>`,
  ].join("");
  const headers = new Headers(viewerHeaders(ctx, "text/html; charset=utf-8"));
  for (const [name, value] of new Headers(extra)) headers.append(name, value);
  return new Response(html, { status, headers });
}

function notice(
  ctx: ServiceContext,
  status: number,
  title: string,
  message: string,
  backLink?: { readonly href: string; readonly label: string },
): Response {
  return page(
    ctx,
    {
      title,
      description: title,
      path: "/",
      body: `<h1>${e(title)}</h1><p>${e(message)}</p>${
        backLink === undefined
          ? ""
          : `<p><a href="${e(backLink.href)}">${e(backLink.label)}</a></p>`
      }`,
    },
    status,
  );
}

function lockedPage(ctx: ServiceContext, id: string, failed: boolean, status: number): Response {
  return page(
    ctx,
    {
      title: "Password-protected artifact",
      description: "Password-protected artifact",
      path: `/s/${id}`,
      body: `<h1>Password-protected artifact</h1><p>Enter the password to view it.</p>${
        failed ? '<p class="error" role="alert">That password was not right.</p>' : ""
      }<form method="post" action="/s/${e(id)}"><label>Password <input type="password" name="password" autocomplete="current-password" required autofocus></label> <button type="submit">View</button></form>`,
    },
    status,
  );
}

function cookieValue(request: Request): string | undefined {
  for (const part of (request.headers.get("cookie") ?? "").split(";")) {
    const [name, ...rest] = part.trim().split("=");
    if (name === COOKIE_NAME) return rest.join("=");
  }
  return undefined;
}

function hasViewGrant(
  ctx: ServiceContext,
  request: Request,
  id: string,
  share: Pick<StoredShare, "revision">,
) {
  const token = cookieValue(request);
  return (
    token !== undefined &&
    viewGrantIsValid(ctx.store.frameKey(), id, share.revision, ctx.store.now(), token)
  );
}

function reportForm(id: string): string {
  const options = REPORT_REASONS.map(
    ([value, label]) => `<option value="${e(value)}">${e(label)}</option>`,
  ).join("");
  return `<details class="report"><summary>Report this artifact</summary><form method="post" action="/s/${e(
    id,
  )}/report"><label>Reason <select name="reason">${options}</select></label><label>Details (optional) <textarea name="detail" maxlength="${String(
    CANVAS_PUBLIC_SHARE_REPORT_DETAIL_MAX_CHARS,
  )}" rows="3"></textarea></label><button type="submit">Send report</button></form></details>`;
}

function renderShare(
  ctx: ServiceContext,
  id: string,
  share: StoredShare,
  runParameter: string | null,
  runFrameParameter: string | null,
  runSlideParameter: string | null,
): Response {
  const { document } = share;
  const key = ctx.store.frameKey();
  const now = ctx.store.now();
  const named = document.blocks.find(
    (block) =>
      block.kind === "design" &&
      block.runsScript === true &&
      String(block.blockId) === runParameter,
  );
  // A slide runs only where a deck of this share shows the prototype on it,
  // and an address that names any other slide runs nothing at all.
  const runnable =
    named === undefined ||
    runSlideParameter === null ||
    document.blocks.some(
      (block) =>
        block.kind === "deck" &&
        block.slides.some(
          (slide) =>
            String(slide.slideId) === runSlideParameter &&
            String(slide.blockId) === String(named.blockId),
        ),
    )
      ? named
      : undefined;
  const run = {
    runBlockId: runnable === undefined ? undefined : String(runnable.blockId),
    runSlideId: runnable === undefined ? undefined : (runSlideParameter ?? undefined),
  };
  // While a slide runs, the contents list leaves it as the deck's own links do.
  const runningSlides = runningSlideAnchors(document.blocks, run);
  const body = renderBlocks(document.blocks, {
    shareId: id,
    imageAddress: (imageRef) => {
      const image = (document.images ?? []).find((each) => String(each.imageRef) === imageRef);
      return image === undefined ? undefined : `/s/${id}/images/${image.sha256}`;
    },
    ...run,
    runFrameId: runFrameParameter ?? undefined,
    figures: new Map(
      (document.document?.figures ?? []).map((figure) => [
        String(figure.blockId),
        { label: figure.label, caption: figure.caption },
      ]),
    ),
    frameAddress: (blockId, mode, frameId, step) =>
      `${ctx.usercontentOrigin}/f/${id}/${encodeURIComponent(blockId)}?t=${mintFrameToken(
        key,
        id,
        share.revision,
        blockId,
        mode,
        now,
      )}${frameId === undefined ? "" : `&f=${encodeURIComponent(frameId)}`}${
        step === undefined
          ? ""
          : `&slide=${encodeURIComponent(step.slideId)}&step=${String(step.step)}`
      }`,
  });
  return page(
    ctx,
    {
      title: document.title,
      description: document.summary ?? "An artifact shared with Octant.",
      path: `/s/${id}`,
      body: `<article><h1>${e(document.title)}</h1>${renderDocumentHead(
        document.document,
      )}<p class="meta">Published ${e(document.publishedAt.slice(0, 10))}</p>${renderContents(
        document.document,
        document.blocks,
        (anchor) => inPageHref(id, runningSlides, anchor),
      )}${body}${renderNotes(document.document)}</article>`,
      footer: reportForm(id),
      stylesheets: [
        ...(document.look === undefined ? [] : [`/s/${id}/look.css`]),
        ...(shareSlideFitStylesheet(document.blocks) === undefined ? [] : [`/s/${id}/slides.css`]),
      ],
    },
    200,
  );
}

async function readForm(request: Request): Promise<URLSearchParams | undefined> {
  const body = await readLimitedBody(request, FORM_BODY_MAX_BYTES);
  return body.status === "read" ? new URLSearchParams(body.text) : undefined;
}

const GONE_MESSAGE = "This link was revoked or has expired.";

async function viewShare(
  request: Request,
  url: URL,
  ctx: ServiceContext,
  id: string,
  client: string,
): Promise<Response> {
  if (!ctx.limiter.allow("view", client)) {
    return notice(ctx, 429, "Too many requests", "Try again in a minute.");
  }
  const lookup = ctx.store.lookup(id);
  if (lookup.status === "missing") {
    return notice(ctx, 404, "Not found", "There is no artifact at this address.");
  }
  if (lookup.status === "gone") {
    return notice(
      ctx,
      410,
      "Gone",
      lookup.tombstone.reason === "taken-down" ? "This artifact was removed." : GONE_MESSAGE,
    );
  }
  const { share } = lookup;
  if (request.method === "POST") {
    if (share.passwordHash === null) return redirect(ctx, `/s/${id}`);
    if (!ctx.limiter.allow("password", client, id)) {
      return notice(ctx, 429, "Too many attempts", "Wait a minute before trying again.");
    }
    const form = await readForm(request);
    const password = form?.get("password") ?? "";
    const correct =
      password !== "" &&
      (await Bun.password.verify(password, share.passwordHash).catch(() => false));
    if (!correct) return lockedPage(ctx, id, true, 401);
    const grant = mintViewGrant(ctx.store.frameKey(), id, share.revision, ctx.store.now());
    return redirect(ctx, `/s/${id}`, {
      "set-cookie": `${COOKIE_NAME}=${grant}; HttpOnly; SameSite=Strict; Path=/s/${id}; Max-Age=3600${
        isHttps(ctx.publicOrigin) ? "; Secure" : ""
      }`,
    });
  }
  if (share.passwordHash !== null && !hasViewGrant(ctx, request, id, share)) {
    return lockedPage(ctx, id, false, 401);
  }
  ctx.store.recordView(id, share.viewCount);
  return renderShare(
    ctx,
    id,
    share,
    url.searchParams.get("run"),
    url.searchParams.get("frame"),
    url.searchParams.get("slide"),
  );
}

/**
 * One image a live share carries, served once at its own address so a page
 * that shows it many times stays small. It answers only as the page does: a
 * live share, its password grant when it has a password, and an image the
 * share's document carries by that digest, and it counts against the
 * reader's image limit.
 */
function viewImage(
  request: Request,
  ctx: ServiceContext,
  id: string,
  sha256: string,
  client: string,
): Response {
  const headers = viewerHeaders(ctx, "text/plain; charset=utf-8");
  const missing = () => new Response("Not found", { status: 404, headers });
  if (!ctx.limiter.allow("image", client)) {
    return new Response("Too many requests", { status: 429, headers });
  }
  const answer = ctx.store.withImages(id, (share) => {
    if (share.passwordHash !== null && !hasViewGrant(ctx, request, id, share)) return undefined;
    const image = share.images.find((each) => each.sha256 === sha256);
    if (image === undefined) return undefined;
    return carriedImageResponse(request, image, {
      ...headers,
      "cross-origin-resource-policy": "same-origin",
    });
  });
  return answer ?? missing();
}

/**
 * A stylesheet of the share's own: its look, or its design slides' sizes. It
 * answers only as the page does: a live share that has one, and its password
 * grant when it has one.
 */
function viewStylesheet(
  request: Request,
  ctx: ServiceContext,
  id: string,
  sheet: "look" | "slides",
  client: string,
): Response {
  const headers = viewerHeaders(ctx, "text/plain; charset=utf-8");
  if (!ctx.limiter.allow("image", client)) {
    return new Response("Too many requests", { status: 429, headers });
  }
  const lookup = ctx.store.lookup(id);
  if (
    lookup.status !== "active" ||
    (lookup.share.passwordHash !== null && !hasViewGrant(ctx, request, id, lookup.share))
  ) {
    return new Response("Not found", { status: 404, headers });
  }
  const { document } = lookup.share;
  const css =
    sheet === "look"
      ? document.look === undefined
        ? undefined
        : shareLookStylesheet(document.look)
      : shareSlideFitStylesheet(document.blocks);
  if (css === undefined) return new Response("Not found", { status: 404, headers });
  return new Response(css, { headers: viewerHeaders(ctx, "text/css; charset=utf-8") });
}

function redirect(ctx: ServiceContext, path: string, extra?: Record<string, string>): Response {
  // Never place anything but the link's own path in Location.
  return new Response(null, {
    status: 303,
    headers: { ...viewerHeaders(ctx, "text/plain; charset=utf-8"), location: path, ...extra },
  });
}

async function reportViaForm(
  request: Request,
  ctx: ServiceContext,
  id: string,
  client: string,
): Promise<Response> {
  if (!ctx.limiter.allow("report", client)) {
    return notice(ctx, 429, "Too many reports", "Try again in a minute.");
  }
  const lookup = ctx.store.lookup(id);
  if (lookup.status !== "active") {
    return notice(ctx, lookup.status === "gone" ? 410 : 404, "Not available", GONE_MESSAGE);
  }
  const form = await readForm(request);
  try {
    const detail = form?.get("detail") ?? undefined;
    const report = decodeCanvasPublicShareReport({
      schemaVersion: CANVAS_PUBLIC_SHARE_WIRE_VERSION,
      kind: "canvas-public-share-report",
      reason: form?.get("reason"),
      ...(detail === undefined || detail === "" ? {} : { detail }),
    });
    ctx.store.addReport({ shareId: id, reason: report.reason, detail: report.detail });
  } catch {
    return notice(ctx, 400, "Report not sent", "Choose a reason and keep the details short.");
  }
  return notice(ctx, 200, "Thank you", "Your report was received.", {
    href: `/s/${id}`,
    label: "Back to the artifact",
  });
}

/** The public origin's pages. Returns undefined for a path that is not one of them. */
export function handleViewer(
  request: Request,
  url: URL,
  ctx: ServiceContext,
  client: string,
): Response | Promise<Response> | undefined {
  if (url.pathname === "/static/viewer.css") {
    if (request.method !== "GET") return undefined;
    return new Response(VIEWER_CSS, { headers: viewerHeaders(ctx, "text/css; charset=utf-8") });
  }
  if (url.pathname.startsWith(VIEWER_FACE_PREFIX)) {
    if (request.method !== "GET") return undefined;
    const headers = viewerHeaders(ctx, "text/plain; charset=utf-8");
    return faceResponse(url.pathname.slice(VIEWER_FACE_PREFIX.length), {
      ...headers,
      "cross-origin-resource-policy": "same-origin",
    }).then((face) => face ?? new Response("Not found", { status: 404, headers }));
  }
  const sheet = /^\/s\/([^/]+)\/(look|slides)\.css$/.exec(url.pathname);
  if (sheet !== null) {
    return request.method === "GET"
      ? viewStylesheet(
          request,
          ctx,
          sheet[1] ?? "",
          sheet[2] === "look" ? "look" : "slides",
          client,
        )
      : undefined;
  }
  const image = /^\/s\/([^/]+)\/images\/([0-9a-f]{64})$/.exec(url.pathname);
  if (image !== null) {
    return request.method === "GET"
      ? viewImage(request, ctx, image[1] ?? "", image[2] ?? "", client)
      : undefined;
  }
  const match = /^\/s\/([^/]+)(\/report)?$/.exec(url.pathname);
  if (match === null) return undefined;
  const id = match[1] ?? "";
  if (!isShareId(id)) return notice(ctx, 404, "Not found", "There is no artifact at this address.");
  if (match[2] !== undefined) {
    return request.method === "POST" ? reportViaForm(request, ctx, id, client) : undefined;
  }
  if (request.method !== "GET" && request.method !== "POST") return undefined;
  return viewShare(request, url, ctx, id, client);
}
