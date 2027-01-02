import {
  decodeThemeCommand,
  LATER_BACKGROUNDS_MEDIA_TYPE,
  type ThemeCommand,
  type ThemeFailure,
  type ThemeSettings,
} from "@octant/contracts";
import { earlierBackground, keepingLater } from "@octant/domain/theme-policy";
import { authenticateRouteWindowId } from "../principalRouteContext";
import { isAllowedRendererOrigin, isLoopbackHostname } from "../shellRoutes";
import { WindowAuthorityError, type WindowAuthorityStore } from "../windowAuthorityStore";
import { ThemeServiceError, type ThemeServiceApi } from "./themeService";

const METHODS = "GET, POST, OPTIONS";
const HEADERS = "content-type, x-octant-window-capability";

export function createThemeRouteHandler(dependencies: {
  readonly service: ThemeServiceApi;
  readonly windowAuthorityStore: WindowAuthorityStore;
  readonly now?: () => number;
}) {
  const now = dependencies.now ?? Date.now;
  return async (request: Request): Promise<Response | undefined> => {
    const url = new URL(request.url);
    if (url.pathname !== "/api/theme/bootstrap" && url.pathname !== "/api/theme/commands") {
      return undefined;
    }
    const origin = request.headers.get("origin");
    if (!isLoopbackHostname(url.hostname))
      return failure("unsupported", "Theme API requests must use loopback.", 400, origin);
    if (origin !== null && !isAllowedRendererOrigin(origin))
      return failure("unsupported", "Renderer origin is not allowed.", 400, null);
    if (request.method === "OPTIONS")
      return new Response(null, { status: 204, headers: corsHeaders(origin) });
    try {
      authenticateRouteWindowId({
        request,
        store: dependencies.windowAuthorityStore,
        now: now(),
      });
    } catch (error) {
      const category =
        error instanceof WindowAuthorityError && error.category === "invalid"
          ? "invalid"
          : "unauthorized";
      return failure(
        category,
        "Theme request is unauthorized.",
        category === "invalid" ? 400 : 401,
        origin,
      );
    }
    // An Octant that does not ask for the later backgrounds refuses a theme that names one.
    const readsLater = request.headers.get("accept") === LATER_BACKGROUNDS_MEDIA_TYPE;
    const readable = <Answer extends { readonly settings: ThemeSettings }>(answer: Answer) =>
      readsLater ? answer : withEarlierBackground(answer);
    try {
      if (url.pathname === "/api/theme/bootstrap") {
        if (request.method !== "GET")
          return failure(
            "unsupported",
            "HTTP method is not supported for this route.",
            400,
            origin,
          );
        return json(readable(dependencies.service.bootstrap()), 200, origin);
      }
      if (request.method !== "POST")
        return failure("unsupported", "HTTP method is not supported for this route.", 400, origin);
      let body: unknown;
      try {
        body = await request.json();
      } catch {
        return failure("invalid", "Theme command body must be valid JSON.", 400, origin);
      }
      let command: ThemeCommand;
      try {
        command = decodeThemeCommand(body);
      } catch {
        return failure("invalid", "Theme command is invalid.", 400, origin);
      }
      if (!readsLater) {
        const saved = dependencies.service.bootstrap().settings.appBackground;
        const appBackground = keepingLater(command.settings.appBackground, saved);
        command = { ...command, settings: { ...command.settings, appBackground } };
      }
      return json(readable(dependencies.service.execute(command)), 200, origin);
    } catch (error) {
      if (error instanceof ThemeServiceError) {
        const status =
          error.failure.category === "conflict"
            ? 409
            : error.failure.category === "unavailable" ||
                error.failure.category === "recovery-required"
              ? 503
              : 400;
        return failure(
          error.failure.category,
          error.failure.message,
          status,
          origin,
          error.failure,
        );
      }
      return failure("unavailable", "Octant theme service is unavailable.", 503, origin);
    }
  };
}

function withEarlierBackground<Answer extends { readonly settings: ThemeSettings }>(
  answer: Answer,
): Answer {
  const appBackground = earlierBackground(answer.settings.appBackground);
  return { ...answer, settings: { ...answer.settings, appBackground } };
}

function failure(
  category: string,
  message: string,
  status: number,
  origin: string | null,
  body?: ThemeFailure,
): Response {
  return Response.json(body ?? { category, message }, { status, headers: corsHeaders(origin) });
}

function json(body: unknown, status: number, origin: string | null): Response {
  return Response.json(body, { status, headers: corsHeaders(origin) });
}

function corsHeaders(origin: string | null): Headers {
  const headers = new Headers({
    "access-control-allow-methods": METHODS,
    "access-control-allow-headers": HEADERS,
    vary: "Origin",
  });
  if (origin !== null && isAllowedRendererOrigin(origin))
    headers.set("access-control-allow-origin", origin);
  return headers;
}
