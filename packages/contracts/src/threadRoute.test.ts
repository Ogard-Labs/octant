import { Schema } from "effect";
import { describe, expect, it } from "vitest";
import {
  DEFAULT_PRODUCT_SURFACE_SETTINGS,
  ProductSurfaceSettings,
  THREAD_STREAM_BY_ROUTE,
  ThreadRoute,
  FolderBoundRoute,
  isThreadRoute,
  ThreadStream,
  decodeThreadStream,
} from "./threadRoute";

describe("thread routing", () => {
  it("accepts only the published routes and keeps text threads out of folder operations", () => {
    expect(ThreadRoute.literals).toEqual(["chat", "work", "code"]);
    expect(FolderBoundRoute.literals).toEqual(["work", "code"]);
    for (const route of ThreadRoute.literals) expect(isThreadRoute(route)).toBe(true);
    for (const invalid of ["", "thread.text", "thread.folder", "checkout", null, 0, {}]) {
      expect(isThreadRoute(invalid)).toBe(false);
    }
  });

  it("gives each route a distinct journal stream and rejects routes as storage keys", () => {
    const streams = ThreadRoute.literals.map((route) => THREAD_STREAM_BY_ROUTE[route]);
    expect(streams).toEqual(["thread.text", "thread.folder", "thread.checkout"]);
    expect(ThreadStream.literals).toEqual(streams);
    for (const route of ThreadRoute.literals) {
      expect(() => decodeThreadStream(route)).toThrow();
      expect(decodeThreadStream(THREAD_STREAM_BY_ROUTE[route])).toBe(THREAD_STREAM_BY_ROUTE[route]);
    }
  });
});

describe("ProductSurfaceSettings", () => {
  it("decodes text and folder visibility with general threads always available", () => {
    expect(
      Schema.decodeUnknownSync(ProductSurfaceSettings, { onExcessProperty: "error" })({
        textThreadsEnabled: false,
        folderThreadsEnabled: true,
      }),
    ).toEqual({
      textThreadsEnabled: false,
      folderThreadsEnabled: true,
    });
    expect(DEFAULT_PRODUCT_SURFACE_SETTINGS).toEqual({
      textThreadsEnabled: true,
      folderThreadsEnabled: true,
    });
  });

  it("rejects attempts to hide general threads", () => {
    expect(() =>
      Schema.decodeUnknownSync(ProductSurfaceSettings, { onExcessProperty: "error" })({
        textThreadsEnabled: true,
        folderThreadsEnabled: true,
        codeEnabled: false,
      }),
    ).toThrow();
  });
});
