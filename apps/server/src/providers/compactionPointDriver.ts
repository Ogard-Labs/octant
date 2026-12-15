import type { ProviderModelId } from "@octant/contracts";
import type { ProviderCompactionPoint, ProviderDriver } from "@octant/provider-sdk/driver";
import { Effect, Stream } from "effect";

/**
 * Hands every session a driver opens the compaction point the person set in
 * Settings, read when the session starts or resumes, so a change applies from
 * the next one. A session the host sends one request (a summary, a draft) is
 * left alone: it never fills a window. A session that already names a point
 * keeps it. Whether the runtime honours the point is its driver's
 * `compactionPoint` capability; this only says what the person asked for.
 */
export function withCompactionPoint(
  driver: ProviderDriver,
  point: (modelId: ProviderModelId) => ProviderCompactionPoint | undefined,
  /**
   * Told the window a session's runtime reported with its usage, for a model
   * whose catalogue names none; the next session's point can use it.
   */
  rememberWindow?: (modelId: ProviderModelId, contextWindow: number) => void,
): ProviderDriver {
  const pointFor = (modelId: ProviderModelId | undefined) => {
    if (modelId === undefined) return {};
    const chosen = point(modelId);
    return chosen === undefined ? {} : { compactionPoint: chosen };
  };
  return {
    ...driver,
    acquire: (input) =>
      driver.acquire(input).pipe(
        Effect.map((connection) => {
          const modelOf = new Map<string, ProviderModelId>();
          return {
            ...connection,
            subscribe:
              rememberWindow === undefined
                ? connection.subscribe
                : connection.subscribe.pipe(
                    Effect.map((events) =>
                      events.pipe(
                        Stream.tap((event) =>
                          Effect.sync(() => {
                            if (event.kind !== "usage" || event.contextWindow === undefined) return;
                            const modelId = modelOf.get(String(event.sessionId));
                            if (modelId !== undefined) rememberWindow(modelId, event.contextWindow);
                          }),
                        ),
                      ),
                    ),
                  ),
            start: (start) => {
              modelOf.set(String(start.sessionId), start.modelId);
              return connection.start(
                start.singleUse === true || start.compactionPoint !== undefined
                  ? start
                  : { ...start, ...pointFor(start.modelId) },
              );
            },
            resume: (resume) => {
              if (resume.modelId !== undefined)
                modelOf.set(String(resume.sessionId), resume.modelId);
              return connection.resume(
                resume.compactionPoint !== undefined
                  ? resume
                  : { ...resume, ...pointFor(resume.modelId) },
              );
            },
          };
        }),
      ),
  };
}

/**
 * Hands every session a driver opens the person's Background compaction
 * switch, read when the session starts or resumes, so a change applies from
 * the next one. A one-request session is left alone, as for the compaction
 * point, and one that already states the switch keeps it. Whether the runtime
 * acts on it is its driver's `backgroundCompaction` capability.
 */
export function withBackgroundCompaction(
  driver: ProviderDriver,
  switchedOn: () => boolean,
): ProviderDriver {
  return {
    ...driver,
    acquire: (input) =>
      driver.acquire(input).pipe(
        Effect.map((connection) => ({
          ...connection,
          start: (start) =>
            connection.start(
              start.singleUse === true || start.backgroundCompaction !== undefined
                ? start
                : { ...start, backgroundCompaction: switchedOn() },
            ),
          resume: (resume) =>
            connection.resume(
              resume.backgroundCompaction !== undefined
                ? resume
                : { ...resume, backgroundCompaction: switchedOn() },
            ),
        })),
      ),
  };
}

/** The point a share of a model's window names, or none for a window nobody reported. */
export function compactionPointFor(
  sharePercent: number | null,
  contextWindow: number | undefined,
): ProviderCompactionPoint | undefined {
  if (sharePercent === null || contextWindow === undefined || contextWindow <= 0) return undefined;
  return { tokens: Math.floor((contextWindow * sharePercent) / 100), contextWindow };
}
