import type { ForgeHost, ForgeHostPort } from "@octant/plugin-api/forge";

const MAX_REDIRECTS = 3;

function refused(reason: string): TypeError {
  return new TypeError(`Forge request refused: ${reason}`);
}

/**
 * The host port for one adapter call. Its `fetch` reaches only HTTPS on the
 * request's forge host: another scheme, host or port, or a URL with user
 * information, is refused before anything is sent. Redirects are handled
 * here, at most three and only on the same origin, so a forge (or anything
 * answering for it) can never steer a call to another origin. The port is
 * refused once the call settles or the plugin stops being effective.
 */
export function createForgeHostPort(options: {
  readonly host: ForgeHost;
  readonly effective: () => boolean;
  readonly fetch: (input: Request) => Promise<Response>;
  readonly signIn?: string;
}): { readonly port: ForgeHostPort; readonly settle: () => void } {
  let settled = false;
  const origin = `https://${String(options.host)}`;
  const admit = (url: URL): void => {
    if (settled) throw refused("the call has settled");
    if (!options.effective()) throw refused("the forge plugin is not effective");
    if (url.origin !== origin || url.username !== "" || url.password !== "") {
      throw refused("only the request's forge host is reachable");
    }
  };
  const send = async (input: Request): Promise<Response> => {
    let request = input;
    for (let redirects = 0; ; redirects += 1) {
      admit(new URL(request.url));
      const replay = request.clone();
      const response = await options.fetch(new Request(request, { redirect: "manual" }));
      const location = response.headers.get("location");
      if (response.status < 300 || response.status >= 400 || location === null) return response;
      if (redirects === MAX_REDIRECTS) throw refused("too many redirects");
      const next = new URL(location, request.url);
      if (next.origin !== origin) throw refused("a redirect left the forge host");
      // 307 and 308 repeat the request; the others continue as a GET.
      request =
        response.status === 307 || response.status === 308
          ? new Request(next, replay)
          : new Request(next, { method: "GET", headers: replay.headers, signal: replay.signal });
    }
  };
  return {
    port: {
      host: options.host,
      fetch: send,
      ...(options.signIn === undefined ? {} : { signIn: options.signIn }),
    },
    settle: () => {
      settled = true;
    },
  };
}
