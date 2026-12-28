import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import { expect, it } from "vitest";
import {
  TEXT_COMPOSER_SCOPE,
  TEXT_WELCOME_KEY,
  overviewDraftScope,
  welcomeDraftScope,
} from "./threadDraftScopes";

it("reuses saved draft keys without sharing drafts between panes or Project bindings", () => {
  expect(TEXT_COMPOSER_SCOPE).toBe("chat-composer");
  expect(TEXT_WELCOME_KEY).toBe("chat-welcome");
  expect(welcomeDraftScope("a")).toBe("chat-welcome:a");
  expect(welcomeDraftScope("b")).toBe("chat-welcome:b");
  expect(overviewDraftScope(THREAD_ROUTE.text, "a")).toBe("chat-overview:a");
  expect(overviewDraftScope(THREAD_ROUTE.folder, "a")).toBe("work-overview:a");
});
