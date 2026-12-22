import { readFileSync } from "node:fs";
import { join } from "node:path";
import { PRIVATE_HEADERS } from "./answers.ts";
import type { SignIn } from "./signIn.ts";

const CONTENT_POLICY = [
  "default-src 'none'",
  "script-src 'self'",
  "style-src 'self'",
  "connect-src 'self'",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-ancestors 'none'",
].join("; ");

const asset = (name: string) => readFileSync(join(import.meta.dirname, "page", name), "utf8");
const ASSETS: ReadonlyMap<string, { readonly type: string; readonly text: string }> = new Map([
  ["/", { type: "text/html; charset=utf-8", text: asset("index.html") }],
  ["/page.css", { type: "text/css; charset=utf-8", text: asset("page.css") }],
  ["/page.js", { type: "text/javascript; charset=utf-8", text: asset("page.js") }],
  ["/request.js", { type: "text/javascript; charset=utf-8", text: asset("request.js") }],
]);

function page(text: string, type: string, status = 200): Response {
  return new Response(text, {
    status,
    headers: {
      ...PRIVATE_HEADERS,
      "content-security-policy": CONTENT_POLICY,
      "content-type": type,
    },
  });
}

/** A page of fixed sentences. The code is this service's own digits, so nothing here needs escaping. */
function message(title: string, body: string, status = 200): Response {
  return page(
    `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title} · Octant Connect</title><link rel="stylesheet" href="/page.css"></head><body><main><h1>${title}</h1>${body}</main></body></html>`,
    "text/html; charset=utf-8",
    status,
  );
}

const REFUSED = {
  "provider-refused": () =>
    message(
      "That account cannot sign in here",
      "<p>Go back to Octant and try again. Whoever runs this Octant Connect decides which email addresses may sign in, and the provider has to state yours as verified.</p>",
      403,
    ),
  "provider-not-linked": () =>
    message(
      "This address already has an account here",
      "<p>Sign in with an email code first. Then link this provider under Settings, Octant Connect, in an app that is signed in.</p>",
      403,
    ),
} as const;

const ended = () =>
  message(
    "This sign-in ended",
    "<p>Go back to Octant and start again. A sign-in waits for ten minutes.</p>",
    410,
  );

/**
 * What a browser opens: the account page, and the trip to a sign-in provider
 * and back. The trip is held to one browser by a cookie that lasts as long as
 * the sign-in waits.
 */
export async function handlePages(
  request: Request,
  url: URL,
  signIn: SignIn,
  address: string,
): Promise<Response | undefined> {
  if (request.method !== "GET") return undefined;
  const held = ASSETS.get(url.pathname);
  if (held !== undefined) return page(held.text, held.type);

  const secure = address.startsWith("https:");
  const cookieName = secure ? "__Host-octant-connect-trip" : "octant-connect-trip";
  if (url.pathname === "/sign-in/provider") {
    let trip;
    try {
      trip = await signIn.leaveForProvider(url.searchParams.get("request") ?? "");
    } catch {
      return message(
        "The provider did not answer",
        "<p>Try again in a moment. If it keeps failing, whoever runs this Octant Connect can check its sign-in provider.</p>",
        502,
      );
    }
    if (trip === undefined) return ended();
    return new Response(null, {
      status: 302,
      headers: {
        ...PRIVATE_HEADERS,
        location: trip.url,
        "set-cookie": `${cookieName}=${trip.cookie}; Path=/; HttpOnly; SameSite=Lax; Max-Age=600${secure ? "; Secure" : ""}`,
      },
    });
  }
  if (url.pathname === "/sign-in/provider/return") {
    const cookie = request.headers
      .get("cookie")
      ?.split(";")
      .map((pair) => pair.trim().split("="))
      .find(([name]) => name === cookieName)?.[1];
    const back = await signIn.returnFromProvider({
      state: url.searchParams.get("state"),
      code: url.searchParams.get("code"),
      cookie,
    });
    const response =
      back.status === "refused"
        ? REFUSED[back.kind]()
        : message(
            "Type this code in Octant",
            `<p class="code">${back.code.slice(0, 4)} ${back.code.slice(4)}</p><p>It works once, in the app where you started. If someone sent you here, close this page and give the code to nobody.</p>`,
          );
    response.headers.append(
      "set-cookie",
      `${cookieName}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${secure ? "; Secure" : ""}`,
    );
    return response;
  }
  return undefined;
}
