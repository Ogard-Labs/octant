import { expect, it } from "vitest";
import { sealedFile } from "./sealedFile";

it("reads in one place what was written under the same name elsewhere in the browser", () => {
  sealedFile("page-thread-0.v1.sealed", "cache").write("sealed words");

  expect(sealedFile("page-thread-0.v1.sealed", "cache").read()).toBe("sealed words");
  expect(sealedFile("page-thread-0.v1.sealed").read()).toBeNull();
  expect(sealedFile("page-thread-1.v1.sealed", "cache").read()).toBeNull();

  sealedFile("page-thread-0.v1.sealed", "cache").remove();
  expect(sealedFile("page-thread-0.v1.sealed", "cache").read()).toBeNull();
});
