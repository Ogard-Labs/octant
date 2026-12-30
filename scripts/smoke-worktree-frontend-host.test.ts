import { randomBytes, randomUUID } from "node:crypto";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Effect } from "effect";
import { expect, it, vi } from "vitest";
import { readTurn, smokeEnvironment, startProvider, waitFor } from "./smoke-worktree-frontend";
import { checkPreview, createSecondProject, seedTurn } from "./smoke-worktree-frontend-page";

const token = () => randomBytes(32).toString("base64url");
const host = "http://127.0.0.1:13774";
const authority = "/api/desktop/window-authorities";
const shell = "/api/shell/bootstrap";

// The server's ordinary test listener runs in process. Only the synthetic
// Ollama endpoint binds a socket, on a free loopback port. Every phase has
// fresh window proofs and its own origin, as in a real renderer rotation.
it.skipIf(process.platform === "win32")(
  "keeps one streaming Ollama turn through preview, bundled UI, switch, reload and restore",
  async () => {
    const home = await mkdtemp(join(tmpdir(), "octant-worktree-test-"));
    const env = smokeEnvironment(home);
    const dataDirectory = env.OCTANT_DATA_DIR;
    try {
      await mkdir(env.TMPDIR, { mode: 0o700 });
      await mkdir(dataDirectory, { mode: 0o700 });
      for (const [name, value] of Object.entries(env)) vi.stubEnv(name, value);
      const { startOctantServer } = await import("../apps/server/src/server");
      const { makePersistenceLive } =
        await import("../apps/server/src/persistence/persistenceService");
      const provider = await startProvider();
      const stopTimer = setTimeout(() => void provider.close(), 25_000);
      try {
        const windowId = randomUUID();
        const secret = token();
        await Effect.runPromise(
          Effect.scoped(
            Effect.gen(function* () {
              let route: ((request: Request) => Response | Promise<Response>) | undefined;
              yield* startOctantServer({
                hostname: "127.0.0.1",
                port: 13774,
                serviceMode: "desktop",
                desktopBridgeSecret: secret,
                nightlyWorktreePreview: true,
                allowedRendererHttpOrigin: null,
                serve: (options) => {
                  route = options.fetch;
                  return { url: new URL(host), stop: () => undefined };
                },
              });
              if (!route) throw Error("Missing host listener.");
              const send = route;
              yield* Effect.promise(async () => {
                let generation = 0;
                async function rotate(preview: boolean) {
                  const origin = preview
                    ? "octant-worktree://" + randomBytes(24).toString("hex")
                    : undefined;
                  const capability = token();
                  const rendererIdentity = token();
                  const first = generation === 0;
                  const command = first
                    ? { windowId, capability, rendererIdentity }
                    : {
                        windowId,
                        expectedGeneration: generation - 1,
                        newCapability: capability,
                        newRendererIdentity: rendererIdentity,
                        newExpectedOrigin: origin ?? null,
                        previewProfile: preview,
                      };
                  const response = await send(
                    new Request(host + authority, {
                      method: first ? "POST" : "PUT",
                      headers: { "x-octant-desktop-secret": secret },
                      body: JSON.stringify(command),
                    }),
                  );
                  expect(response.status).toBe(204);
                  generation++;
                  const request = async (path: string, body?: unknown) => {
                    const post = body !== undefined || (path === shell && first);
                    if (origin && post) {
                      const options = await send(
                        new Request(host + path, {
                          method: "OPTIONS",
                          headers: {
                            origin,
                            "access-control-request-method": "POST",
                            "access-control-request-headers": "content-type",
                          },
                        }),
                      );
                      expect(options.status).toBe(204);
                      expect(options.headers.get("access-control-allow-origin")).toBe(origin);
                    }
                    const result = await send(
                      new Request(host + path, {
                        method: post ? "POST" : "GET",
                        headers: {
                          ...(origin ? { origin } : {}),
                          ...(body === undefined ? {} : { "content-type": "application/json" }),
                          "x-octant-window-capability": capability,
                          "x-octant-renderer-identity": rendererIdentity,
                        },
                        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
                        signal: AbortSignal.timeout(10_000),
                      }),
                    );
                    if (origin)
                      expect(result.headers.get("access-control-allow-origin")).toBe(origin);
                    return result;
                  };
                  expect((await request(shell)).status).toBe(200);
                  return request;
                }
                await rotate(false);
                await seedTurn(await rotate(true), provider.url);
                const turn = await waitFor(
                  "fixture turn",
                  () => readTurn(dataDirectory, "streaming"),
                  8_000,
                );
                expect(turn.windowId).toBe(windowId);
                const bundled = await rotate(false);
                expect((await bundled("/api/chat/threads/" + turn.threadId)).status).toBe(200);
                await checkPreview(await rotate(true), turn, "streaming");
                await checkPreview(await rotate(true), turn, "streaming");
                const restored = await rotate(false);
                await readTurn(dataDirectory, "streaming", turn);
                provider.finish();
                await waitFor(
                  "fixture completion",
                  () => readTurn(dataDirectory, "completed", turn),
                  8_000,
                );
                await checkPreview(restored, turn, "completed");
                const secondary = await rotate(true);
                const workspace = await checkPreview(secondary, turn, "completed");
                expect(await createSecondProject(secondary, workspace)).toBeTruthy();
              });
            }),
          ).pipe(Effect.provide(makePersistenceLive({ dataDirectory }))),
        );
      } finally {
        clearTimeout(stopTimer);
        await provider.close();
      }
    } finally {
      vi.unstubAllEnvs();
      await rm(home, { recursive: true, force: true });
    }
  },
  60_000,
);
