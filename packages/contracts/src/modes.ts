import { Schema } from "effect";
import { THREAD_ROUTE } from "./threadProtocol";

export const OctantMode = Schema.Literals([
  THREAD_ROUTE.text,
  THREAD_ROUTE.folder,
  THREAD_ROUTE.checkout,
]);
export type OctantMode = typeof OctantMode.Type;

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
export const THREAD_STREAM_BY_MODE = {
  [THREAD_ROUTE.text]: "thread.text",
  [THREAD_ROUTE.folder]: "thread.folder",
  [THREAD_ROUTE.checkout]: "thread.checkout",
} as const satisfies Readonly<Record<OctantMode, string>>;
export const ThreadStream = Schema.Literals([
  THREAD_STREAM_BY_MODE.chat,
  THREAD_STREAM_BY_MODE.work,
  THREAD_STREAM_BY_MODE.code,
]);
export type ThreadStream = typeof ThreadStream.Type;
export const isThreadStream = Schema.is(ThreadStream);
