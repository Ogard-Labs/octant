import type { ArchiveReader } from "../shell/ArchiveView";

type ArchiveRead<T> = (page: {
  readonly before?: string;
  readonly limit: number;
}) => Promise<{ readonly threads: ReadonlyArray<T>; readonly nextCursor?: string | undefined }>;

/**
 * A client's archive read as a reader, or nothing for a client that has none:
 * the read is optional so a host that predates it lists no archived Code or
 * Work threads in the Archive page and search instead of failing them.
 */
export function archiveReaderOf<T>(client: {
  readonly archivedThreads?: ArchiveRead<T> | undefined;
}): ArchiveReader<T> | undefined {
  const read = client.archivedThreads;
  return read === undefined ? undefined : { archivedThreads: (page) => read.call(client, page) };
}
