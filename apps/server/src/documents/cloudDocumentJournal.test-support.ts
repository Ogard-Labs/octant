import { Effect } from "effect";
import { Persistence, makePersistenceLive } from "../persistence/persistenceService";
import { createCloudDocumentJournal } from "./cloudDocumentJournal";
import type { CloudDocumentJournal } from "./cloudDocumentTypes";

export async function withJournal(
  directory: string,
  run: (journal: CloudDocumentJournal, records: () => string) => void | Promise<void>,
) {
  return Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const { journal, connection } = yield* Persistence;
        const records = () =>
          JSON.stringify(
            connection
              .prepare(
                "SELECT * FROM event_journal WHERE aggregate_type = 'cloud-document-operation'",
              )
              .all(),
          );
        yield* Effect.promise(async () => run(createCloudDocumentJournal(journal), records));
      }).pipe(
        Effect.provide(
          makePersistenceLive({ dataDirectory: directory, clock: () => new Date().toISOString() }),
        ),
      ),
    ),
  );
}
