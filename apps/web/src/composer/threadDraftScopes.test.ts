import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import { expect, it } from "vitest";
import {
  TEXT_COMPOSER_SCOPE,
  TEXT_WELCOME_KEY,
  overviewDraftScope,
  welcomeDraftScope,
} from "./threadDraftScopes";

it("keeps a distinct draft scope for each pane and Project binding", () => {
  expect(TEXT_COMPOSER_SCOPE).toBe("thread.text:composer");
  expect(TEXT_WELCOME_KEY).toBe("thread.text:welcome");
  expect(welcomeDraftScope("a")).toBe("thread.text:welcome:a");
  expect(welcomeDraftScope("b")).toBe("thread.text:welcome:b");
  expect(overviewDraftScope(THREAD_ROUTE.text, "a")).toBe("thread.text:overview:a");
  expect(overviewDraftScope(THREAD_ROUTE.folder, "a")).toBe("thread.folder:overview:a");
});
