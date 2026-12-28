import { describe, expect, it } from "vitest";
import { sidebarRowMode, threadDragSurface } from "./threadDragSurface";

const row = {
  rowId: "row-1",
  threadId: "00000000-0000-4000-8000-000000000001",
  title: "Thread title",
};

describe("sidebarRowMode", () => {
  const folderlessThreadIds = new Set(["thread.text"]);

  it("drags a Work row as a Work thread while a Chat thread is the active one, and the reverse", () => {
    expect(sidebarRowMode("chat", "thread.folder", folderlessThreadIds)).toBe("work");
    expect(sidebarRowMode("work", "thread.text", folderlessThreadIds)).toBe("chat");
    expect(sidebarRowMode("chat", "thread.text", folderlessThreadIds)).toBe("chat");
    expect(sidebarRowMode("work", "thread.folder", folderlessThreadIds)).toBe("work");
  });

  it("drags every Code row as a Code thread", () => {
    expect(sidebarRowMode("code", "thread.text", folderlessThreadIds)).toBe("code");
  });
});

describe("threadDragSurface", () => {
  it("mints a chat thread surface with the row title", () => {
    expect(threadDragSurface("chat", row)).toMatchObject({
      kind: "thread",
      mode: "chat",
      title: "Thread title",
    });
  });

  it("mints a code overview surface with the row title", () => {
    expect(threadDragSurface("code", row)).toMatchObject({
      kind: "thread",
      mode: "code",
      title: "Thread title",
    });
  });

  it("mints a work thread surface with the row title", () => {
    expect(threadDragSurface("work", row)).toMatchObject({
      kind: "thread",
      mode: "work",
      title: "Thread title",
    });
  });
});
