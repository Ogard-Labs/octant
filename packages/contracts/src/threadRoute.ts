import { Schema } from "effect";
import { THREAD_ROUTE, THREAD_ROUTES } from "./threadProtocol";
import { STRICT_DECODE_OPTIONS } from "./schemaPrimitives";

/** Resource and wire routing for one thread. The route does not confer access. */
export const ThreadRoute = Schema.Literals(THREAD_ROUTES);
export type ThreadRoute = typeof ThreadRoute.Type;
export const isThreadRoute = Schema.is(ThreadRoute);

/** Routes that require a folder binding. Callers still verify each grant. */
export const FolderBoundRoute = Schema.Literals([THREAD_ROUTE.folder, THREAD_ROUTE.checkout]);
export type FolderBoundRoute = typeof FolderBoundRoute.Type;

export const ProductSurfaceSettings = Schema.Struct({
  textThreadsEnabled: Schema.Boolean,
  folderThreadsEnabled: Schema.Boolean,
});
export type ProductSurfaceSettings = typeof ProductSurfaceSettings.Type;

export const DEFAULT_PRODUCT_SURFACE_SETTINGS: ProductSurfaceSettings = {
  textThreadsEnabled: true,
  folderThreadsEnabled: true,
};

/** The journal key keeps the resource scope of a thread, including when a
 * historical ID occurs under more than one binding. It grants no access. */
export const THREAD_STREAM_BY_ROUTE = {
  [THREAD_ROUTE.text]: "thread.text",
  [THREAD_ROUTE.folder]: "thread.folder",
  [THREAD_ROUTE.checkout]: "thread.checkout",
} as const satisfies Readonly<Record<ThreadRoute, string>>;
export const ThreadStream = Schema.Literals([
  THREAD_STREAM_BY_ROUTE[THREAD_ROUTE.text],
  THREAD_STREAM_BY_ROUTE[THREAD_ROUTE.folder],
  THREAD_STREAM_BY_ROUTE[THREAD_ROUTE.checkout],
]);
export type ThreadStream = typeof ThreadStream.Type;
export const isThreadStream = Schema.is(ThreadStream);

export const decodeThreadStream = Schema.decodeUnknownSync(ThreadStream, STRICT_DECODE_OPTIONS);
