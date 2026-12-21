import { randomBytes, randomUUID } from "node:crypto";
import { Effect } from "effect";
import { expect } from "vitest";
import type { Journal } from "./persistence/journal";
import { makePersistenceLive, Persistence } from "./persistence/persistenceService";
import { startOctantServer, type ServeOptions } from "./server";

const origin = "http://127.0.0.1:13773";
export type LocalTestWindow = Awaited<ReturnType<typeof openWindow>>;

async function openWindow(dispatch: ServeOptions["fetch"], desktopBridgeSecret: string) {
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
  async function json(
    path: string,
    method: "GET" | "POST" = "GET",
    body?: unknown,
    expectedStatus?: number,
  ) {
    const response = await dispatch(
      new Request(origin + path, {
        method,
        headers: {
          "content-type": "application/json",
          "x-octant-window-capability": capability,
          "x-octant-renderer-identity": rendererIdentity,
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      }),
    );
    const result: unknown = await response.json();
    expect(
      expectedStatus === undefined ? response.ok : response.status === expectedStatus,
      `${path} returned ${JSON.stringify(result)}`,
    ).toBe(true);
    return result;
  }
  return { windowId, json };
}

// Each scope owns a new server and SQLite connection. Only the data directory survives.
export function withLocalWindow<T>(
  dataDirectory: string,
  run: (window: LocalTestWindow, journal: Journal) => Promise<T>,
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
          serve: ({ fetch }) => {
            dispatch = fetch;
            return { url: new URL(origin), stop() {} };
          },
        });
        return yield* Effect.promise(async () => {
          if (!dispatch) throw new Error("The host did not register its routes.");
          return run(await openWindow(dispatch, desktopBridgeSecret), journal);
        });
      }),
    ).pipe(Effect.provide(makePersistenceLive({ dataDirectory }))),
  );
}
