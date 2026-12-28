import { Schema } from "effect";

export const OctantMode = Schema.Literals(["chat", "work", "code"]);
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
  chat: "thread.text",
  work: "thread.folder",
  code: "thread.checkout",
} as const satisfies Readonly<Record<OctantMode, string>>;
export const ThreadStream = Schema.Literals([
  THREAD_STREAM_BY_MODE.chat,
  THREAD_STREAM_BY_MODE.work,
  THREAD_STREAM_BY_MODE.code,
]);
export type ThreadStream = typeof ThreadStream.Type;
export const isThreadStream = Schema.is(ThreadStream);
