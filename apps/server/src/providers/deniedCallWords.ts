import type { ProviderRuntimeEvent } from "@octant/contracts";
import { deniedCallSentence } from "@octant/domain/turn-outcome-words";
import type { ProviderDriver } from "@octant/provider-sdk/driver";
import { Effect, Stream } from "effect";

interface SessionDenials {
  /** The call each open approval request gates, by request id. */
  readonly asked: Map<string, string>;
  /** What the row of each denied call says, by tool call id. */
  readonly denied: Map<string, string>;
}

/**
 * Says of a call whose approval was denied that it was denied. A runtime
 * reports such a call as one that failed, because its tool returned an error,
 * though it never ran. Every answer, the person's and a reviewer's, reaches
 * the runtime through the connection, so the request, its answer and the
 * failure that follows are matched here once for every provider. A runtime
 * that does not say which call an approval gates keeps its own words.
 */
export function withDeniedCallWords(driver: ProviderDriver): ProviderDriver {
  return {
    ...driver,
    acquire: (input) =>
      driver.acquire(input).pipe(
        Effect.map((connection) => {
          const sessions = new Map<string, SessionDenials>();
          const observe = (event: ProviderRuntimeEvent): ProviderRuntimeEvent => {
            const key = String(event.sessionId);
            switch (event.kind) {
              case "approval-request": {
                // A level change is answered for the turn, not for a call.
                if (event.toolCallId === undefined || event.levelChange !== undefined) return event;
                const session = sessions.get(key) ?? { asked: new Map(), denied: new Map() };
                sessions.set(key, session);
                session.asked.set(event.requestId, event.toolCallId);
                return event;
              }
              case "tool-failure": {
                const message = sessions.get(key)?.denied.get(event.toolCallId);
                return message === undefined ? event : { ...event, message };
              }
              case "completed":
              case "failed":
              case "interrupted":
              case "waiting":
                sessions.delete(key);
                return event;
              default:
                return event;
            }
          };
          return {
            ...connection,
            subscribe: connection.subscribe.pipe(
              Effect.map((events) => Stream.map(events, observe)),
            ),
            answerApproval: (answer) =>
              Effect.suspend(() => {
                const session = sessions.get(String(answer.sessionId));
                const toolCallId = session?.asked.get(answer.requestId);
                if (answer.approved || session === undefined || toolCallId === undefined)
                  return connection.answerApproval(answer);
                // Noted first: the runtime can report the call before its
                // answer returns. An answer it refused denied nothing.
                session.denied.set(toolCallId, deniedCallSentence(answer.reason));
                return connection
                  .answerApproval(answer)
                  .pipe(
                    Effect.tapError(() => Effect.sync(() => session.denied.delete(toolCallId))),
                  );
              }),
          };
        }),
      ),
  };
}
