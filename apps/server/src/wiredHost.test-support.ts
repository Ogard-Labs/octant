import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Effect } from "effect";
import { vi } from "vitest";
import type { Project, ProviderInstance, ThreadWithCheckout } from "@octant/contracts";
import { defaultShellSettings } from "@octant/domain/shell-policy";
import { makePersistenceLive, Persistence } from "./persistence/persistenceService";
import type { wired as Wired } from "./recordedWiring.test-support";
import { startOctantServer } from "./server";

/**
 * The real host on an empty data directory, with these threads and Projects on
 * record, so a test can ask what it wired. The test file mocks the modules it
 * records, `wireFoundations` among them.
 */
export function wiredHost(wired: typeof Wired) {
  let stop: () => void = () => undefined;
  let running: Promise<unknown> = Promise.resolve();
  const directory = mkdtempSync(join(tmpdir(), "octant-wired-host-"));
  const start = async (records: {
    readonly threads: ReadonlyArray<ThreadWithCheckout>;
    readonly projects: ReadonlyArray<Project>;
    readonly readProvider?: (id: string) => ProviderInstance | undefined;
  }) => {
    const ended = new Promise<void>((resolve) => (stop = resolve));
    await new Promise<void>((ready, failed) => {
      running = Effect.runPromise(
        Effect.scoped(
          Effect.gen(function* () {
            yield* startOctantServer({
              hostname: "127.0.0.1",
              port: 0,
              serve: () => ({ url: new URL("http://127.0.0.1:13773"), stop: () => undefined }),
            });
            const persistence = yield* Persistence;
            const readThread = (id: unknown) =>
              records.threads.find((thread) => String(thread.id) === id);
            vi.spyOn(persistence, "readThread").mockImplementation(readThread);
            vi.spyOn(persistence, "readThreadWithCheckout").mockImplementation(readThread);
            vi.spyOn(persistence, "readCheckoutCoordinatorThreads").mockReturnValue([
              ...records.threads,
            ]);
            vi.spyOn(persistence, "readProject").mockImplementation((id) =>
              records.projects.find((project) => project.id === id),
            );
            vi.spyOn(persistence, "readProviderInstance").mockImplementation((id) =>
              records.readProvider?.(String(id)),
            );
            vi.spyOn(persistence, "readShellSettings").mockReturnValue({
              settings: {
                ...defaultShellSettings(),
                nextMessageSuggestions: { enabled: true, modes: ["code"], native: true },
              },
              aggregateVersion: 1,
            } as never);
            vi.spyOn(
              wired.results.get("wireFoundations").providerRuntimeRegistry,
              "observedState",
            ).mockReturnValue({ readiness: "ready", models: [], capabilities: {} } as never);
            ready();
            yield* Effect.promise(() => ended);
          }),
        ).pipe(Effect.provide(makePersistenceLive({ dataDirectory: directory }))),
      );
      running.catch(failed);
    });
  };
  const end = async () => {
    stop();
    await running;
    vi.restoreAllMocks();
    rmSync(directory, { recursive: true, force: true });
  };
  return { start, end };
}
