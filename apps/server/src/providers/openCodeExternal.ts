import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import { OpenCodeServerUrl, type ProviderFailure } from "@octant/contracts/providers";
import { Effect, Schema } from "effect";
import { readBoundedResponseBody } from "../extensions/boundedResponseBody";
import { openCodeServesOwnConfiguration, type OpenCodeProcessPort } from "./openCodeProcess";

/** A user-selected server is never a host process. Only session permissions apply. */
export function makeExternalOpenCodeProcess(
  serverUrl: string,
  password: () => Promise<string>,
): OpenCodeProcessPort {
  const refused = (category: ProviderFailure["category"], message: string): ProviderFailure => ({
    category,
    message,
  });
  return {
    start: (input) =>
      Effect.gen(function* () {
        if (!Schema.is(OpenCodeServerUrl)(serverUrl))
          return yield* Effect.fail(
            refused("invalid-configuration", "Invalid external OpenCode address."),
          );
        if (
          input.purpose !== "probe" &&
          (input.strict !== false ||
            (input.mode !== THREAD_ROUTE.checkout && input.mode !== THREAD_ROUTE.folder) ||
            input.executionPolicy === "plan" ||
            input.executionPolicy === undefined ||
            input.fullAccessSandbox === true ||
            input.projectConfig !== true ||
            (input.loopbackPorts?.length ?? 0) > 0)
        ) {
          return yield* Effect.fail(
            refused(
              "unauthorized",
              "External OpenCode requires a trusted folder and native setup outside Strict, Plan and the local sandbox.",
            ),
          );
        }
        const url = new URL(serverUrl);
        const info = (authorization?: string) =>
          Effect.tryPromise({
            try: () =>
              fetch(new URL("api/info", url).toString(), {
                redirect: "error",
                signal: AbortSignal.timeout(5000),
                ...(authorization === undefined ? {} : { headers: { authorization } }),
              }),
            catch: () =>
              refused("unavailable", "OpenCode server did not answer at its configured address."),
          });
        const unauthenticated = yield* info();
        yield* Effect.promise(async () => {
          await unauthenticated.body?.cancel().catch(() => undefined);
        });
        if (unauthenticated.status !== 401)
          return yield* Effect.fail(
            refused("unauthenticated", "Use an OpenCode server that requires a password."),
          );
        const secret = yield* Effect.tryPromise({
          try: password,
          catch: () => refused("unauthenticated", "Add this account’s OpenCode server password."),
        });
        if (!secret)
          return yield* Effect.fail(
            refused("unauthenticated", "Add this account’s OpenCode server password."),
          );
        const authorization = "Basic " + Buffer.from("opencode:" + secret).toString("base64");
        const response = yield* info(authorization);
        if (!response.ok)
          return yield* Effect.fail(
            refused(
              response.status === 401 ? "unauthenticated" : "unavailable",
              "The OpenCode server refused the connection. Check the server and password.",
            ),
          );
        const raw = yield* Effect.tryPromise({
          try: async () => {
            const body: unknown = JSON.parse(
              new TextDecoder().decode(
                await readBoundedResponseBody(
                  response,
                  65536,
                  "OpenCode server information was too large.",
                ),
              ),
            );
            return typeof body === "object" &&
              body !== null &&
              "version" in body &&
              typeof body.version === "string"
              ? body.version
              : "";
          },
          catch: () => refused("incompatible", "OpenCode did not return its server version."),
        });
        const version = "opencode v" + raw.replace(/^v/u, "");
        if (!/^opencode v2\.\d+\.\d+$/u.test(version) || !openCodeServesOwnConfiguration(version))
          return yield* Effect.fail(
            refused(
              "incompatible",
              "External OpenCode requires 2.4.1 or later in the 2.x series for session permissions.",
            ),
          );
        // Never adopt a process id supplied by a server, even on loopback.
        return { url, authorization, version, pid: 0, ownConfiguration: true as const };
      }),
  };
}
