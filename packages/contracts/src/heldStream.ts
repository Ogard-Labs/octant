/**
 * Named in the Accept header of a live read, beside any other type, by a
 * reader that takes what happens as it happens over one answer the host keeps
 * open. The answer stays newline-delimited JSON, opens with a blank line and
 * carries another whenever nothing was said for a while. A host that does not
 * know the name answers as it always did, and a reader that does not name it
 * gets that answer from every host.
 */
export const HELD_STREAM_MEDIA_TYPE = "application/vnd.octant.held-stream+x-ndjson";
