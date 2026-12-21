import { randomBytes, randomUUID } from "node:crypto";
import { Effect } from "effect";
import { expect } from "vitest";
import type { Journal } from "./persistence/journal";
import { makePersistenceLive, Persistence } from "./persistence/persistenceService";
import { startOctantServer, type ServeOptions } from "./server";

const origin = "http://127.0.0.1:13773";
export type LocalTestWindow = Awaited<ReturnType<typeof openTestWindow>>;

export async function openTestWindow(dispatch: ServeOptions["fetch"], desktopBridgeSecret: string) {
  const windowId = randomUUID();
  const capability = randomBytes(32).toString("base64url");
  const rendererIdentity = randomBytes(32).toString("base64url");
  const registered = await dispatch(
    new Request(`${origin}/api/desktop/window-authorities`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-octant-desktop-secret": desktopBridgeSecret,
      },
      body: JSON.stringify({ windowId, capability, rendererIdentity }),
    }),
  );
  expect(registered.status).toBe(204);
  const request = (path: string, init?: RequestInit) => {
    const input = new Request(origin + path, init);
    input.headers.set("x-octant-window-capability", capability);
    input.headers.set("x-octant-renderer-identity", rendererIdentity);
    return dispatch(input);
  };
  async function json(
    path: string,
    method: "GET" | "POST" = "GET",
    body?: unknown,
    expectedStatus?: number,
  ) {
    const response = await request(path, {
      method,
      headers: { "content-type": "application/json" },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const result: unknown = await response.json();
    expect(
      expectedStatus === undefined ? response.ok : response.status === expectedStatus,
      `${path} returned ${JSON.stringify(result)}`,
    ).toBe(true);
    return result;
  }
  const admin = (path: string, body: object) =>
    request("/api/desktop/remote/" + path, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-octant-desktop-secret": desktopBridgeSecret,
      },
      body: JSON.stringify(body),
    });
  return { windowId, json, admin, request };
}

// Each scope owns a new server and SQLite connection. Only the data directory survives.
export function withLocalWindow<T>(
  dataDirectory: string,
  run: (window: LocalTestWindow, journal: Journal) => Promise<T>,
  codeFileHelperPath?: string,
) {
  return Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const { journal } = yield* Persistence;
        const desktopBridgeSecret = randomBytes(32).toString("base64url");
        let dispatch: ServeOptions["fetch"] | undefined;
        yield* startOctantServer({
          hostname: "127.0.0.1",
          port: 0,
          desktopBridgeSecret,
          ...(codeFileHelperPath === undefined ? {} : { codeFileHelperPath }),
          serve: ({ fetch }) => {
            dispatch = fetch;
            return { url: new URL(origin), stop() {} };
          },
        });
        return yield* Effect.promise(async () => {
          if (!dispatch) throw new Error("The host did not register its routes.");
          return run(await openTestWindow(dispatch, desktopBridgeSecret), journal);
        });
      }),
    ).pipe(Effect.provide(makePersistenceLive({ dataDirectory }))),
  );
}
