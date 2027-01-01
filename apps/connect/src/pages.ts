import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { ConnectTerms, ConnectWayBack } from "@octant/contracts/octant-connect";
import { PRIVATE_HEADERS } from "./answers.ts";
import { type BackTo, backTo, loopbackOrigin } from "./passkeys.ts";
import type { ProviderReturn, SignIn } from "./signIn.ts";
import type { ConnectStore } from "./store.ts";

const contentPolicy = (formAction: string) =>
  [
    "default-src 'none'",
    "script-src 'self'",
    "style-src 'self'",
    "connect-src 'self'",
    "base-uri 'none'",
    `form-action ${formAction}`,
    "frame-ancestors 'none'",
  ].join("; ");

const HTML = "text/html; charset=utf-8";
const SCRIPT = "text/javascript; charset=utf-8";
const asset = (name: string) => readFileSync(join(import.meta.dirname, "page", name), "utf8");
/** The two pages somebody can sign in on. What signing in accepts goes where this stands. */
const PASSKEY_PAGE = asset("passkey.html");
const OWN_PAGE = asset("index.html");
const TERMS_PLACE = "<!-- terms -->";
const ASSETS: ReadonlyMap<string, { readonly type: string; readonly text: string }> = new Map([
  ["/page.css", { type: "text/css; charset=utf-8", text: asset("page.css") }],
  ["/page.js", { type: SCRIPT, text: asset("page.js") }],
  ["/request.js", { type: SCRIPT, text: asset("request.js") }],
  ["/credentials.js", { type: SCRIPT, text: asset("credentials.js") }],
  ["/passkey.js", { type: SCRIPT, text: asset("passkey.js") }],
  ["/back.js", { type: SCRIPT, text: asset("back.js") }],
]);

interface PageOptions {
  readonly status?: number;
  /** The one app its form may be sent to; to nowhere without it. */
  readonly back?: ConnectWayBack;
}

function page(text: string, type: string, { back, status = 200 }: PageOptions = {}): Response {
  const formAction = back?.kind === "loopback" ? loopbackOrigin(back.port) : "'none'";
  return new Response(text, {
    status,
    headers: {
      ...PRIVATE_HEADERS,
      "content-security-policy": contentPolicy(formAction),
      "content-type": type,
    },
  });
}

/**
 * A page of fixed sentences. Beside them it holds only a request id and a code,
 * both this service's own, and the link that carries them back.
 */
function message(title: string, body: string, options: PageOptions = {}): Response {
  return page(
    `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title} · Octant Connect</title><link rel="stylesheet" href="/page.css"></head><body><main><h1>${title}</h1>${body}</main></body></html>`,
    HTML,
    options,
  );
}

/** Written into a page here and by no script, so that nobody signs in on one without it. */
function termsLine(terms: ConnectTerms | undefined, address: string): string {
  if (terms === undefined) return "";
  const link = (href: string, words: string) =>
    `<a href="${Bun.escapeHTML(href)}" target="_blank" rel="noreferrer">${words}</a>`;
  return `<p class="terms">By signing in you accept the ${link(terms.terms, "terms")} of ${Bun.escapeHTML(new URL(address).host)}. Its ${link(terms.privacy, "privacy notice")} says what it keeps about you.</p>`;
}

/** Said before the browser leaves for a provider, where nothing of this service can be read. */
const beforeProvider = (requestId: string, line: string) =>
  message(
    "Sign in to Octant",
    `${line}<a class="button" href="/sign-in/provider?request=${encodeURIComponent(requestId)}&amp;go=1">Continue</a><p>If you did not just press this in Octant, close this page.</p>`,
  );

/** What `back.js` submits or follows by itself, and the person can press when it could not. */
function backButton(to: BackTo, adds = false): string {
  const words = adds ? "Go back to Octant to finish" : "Go back to Octant";
  if (to.kind === "app") {
    // The link holds the code, and somebody could be asked to copy it.
    return `<a id="back" class="button" href="${Bun.escapeHTML(to.url)}">${words}</a><p>If someone sent you here, close this page and send its link to nobody.</p>`;
  }
  return `<form id="back" method="post" action="${to.action}"><input type="hidden" name="request" value="${to.requestId}"><input type="hidden" name="code" value="${to.code}"><button type="submit">${words}</button></form>`;
}

const REFUSED = {
  "provider-refused": () =>
    message(
      "That account cannot sign in here",
      "<p>Go back to Octant and try again. Whoever runs this Octant Connect decides which email addresses may sign in, and the provider has to state yours as verified.</p>",
      { status: 403 },
    ),
  "provider-not-linked": () =>
    message(
      "This address already has an account here",
      "<p>Sign in with an email code first. Then link this provider under Settings › Computers &amp; devices on a computer that is signed in.</p>",
      { status: 403 },
    ),
} as const;

const ended = () =>
  message(
    "This sign-in ended",
    "<p>Go back to Octant and start again. A sign-in waits for ten minutes.</p>",
    { status: 410 },
  );

function providerDone(returned: ProviderReturn): Response {
  switch (returned.status) {
    case "refused":
      return REFUSED[returned.kind]();
    case "code":
      return message(
        "Type this code in Octant",
        `<p class="code">${returned.code.slice(0, 4)} ${returned.code.slice(4)}</p><p>It works once, in the app where you started. If someone sent you here, close this page and give the code to nobody.</p>`,
      );
    case "back":
      // Nothing is linked before the app that asked comes back for it.
      return message(
        returned.adds ? "Almost done" : "You are signed in",
        `${backButton(backTo(returned.to), returned.adds)}<script type="module" src="/back.js"></script>`,
        { back: returned.to.back },
      );
  }
}

/**
 * What a browser opens: the account page, the page that asks for a passkey, and
 * the trip to a sign-in provider and back. That trip is held to one browser by
 * a cookie that lasts as long as the sign-in waits.
 */
export async function handlePages(
  request: Request,
  url: URL,
  {
    address,
    signIn,
    store,
  }: { readonly address: string; readonly signIn: SignIn; readonly store: ConnectStore },
): Promise<Response | undefined> {
  if (request.method !== "GET") return undefined;
  const held = ASSETS.get(url.pathname);
  if (held !== undefined) return page(held.text, held.type);
  const requestId = url.searchParams.get("request") ?? "";
  /** Nothing for somebody who adds a way to sign in, since they signed in before that. */
  const line = () =>
    signIn.opened(requestId) === "adds" ? "" : termsLine(store.terms.current(), address);
  const withTerms = (text: string) => text.replace(TERMS_PLACE, line);
  if (url.pathname === "/") return page(withTerms(OWN_PAGE), HTML);

  if (url.pathname === "/sign-in/passkey") {
    const back = signIn.passkeyTrip(requestId);
    return back === undefined ? ended() : page(withTerms(PASSKEY_PAGE), HTML, { back });
  }

  const secure = address.startsWith("https:");
  const cookieName = secure ? "__Host-octant-connect-trip" : "octant-connect-trip";
  if (url.pathname === "/sign-in/provider") {
    if (signIn.opened(requestId) !== undefined && url.searchParams.get("go") !== "1") {
      const said = line();
      if (said !== "") return beforeProvider(requestId, said);
    }
    let trip;
    try {
      trip = await signIn.leaveForProvider(requestId);
    } catch {
      return message(
        "The provider did not answer",
        "<p>Try again in a moment. If it keeps failing, whoever runs this Octant Connect can check its sign-in provider.</p>",
        { status: 502 },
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
    const response = providerDone(back);
    response.headers.append(
      "set-cookie",
      `${cookieName}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${secure ? "; Secure" : ""}`,
    );
    return response;
  }
  return undefined;
}
