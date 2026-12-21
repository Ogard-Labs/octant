import { expect, it } from "vitest";
import { dependencyCloneFolders, envFilesToClone } from "./worktreeDependencyClonePolicy";

it("picks ignored dependency folders at any depth and only the cache inside .next", () => {
  expect(
    dependencyCloneFolders([
      "node_modules/",
      "apps/web/node_modules/",
      "ios/Pods/",
      ".turbo/",
      ".next/",
      "apps/web/.next/cache/",
      "apps/web/.next/",
      "apps/web/.next/server/",
      "cache/",
      ".venv/",
      "venv/",
      "dist/",
      "build/",
      "out/",
      "target/",
      "link/node_modules",
      ".env",
      "../node_modules/",
      "/Pods/",
      ".git/.turbo/",
      "bad\\path/node_modules/",
    ]),
  ).toEqual([
    "node_modules",
    "apps/web/node_modules",
    "ios/Pods",
    ".turbo",
    ".next/cache",
    "apps/web/.next/cache",
  ]);
});

it("picks ignored .env and .env.* files at any depth, excluding keys, certificates and credentials", () => {
  expect(
    envFilesToClone([
      ".env",
      "apps/web/.env.local",
      ".env.test.example",
      ".env.",
      ".environment",
      "env",
      "apps/.env.keys",
      ".env.KEYS",
      ".env.private.key",
      ".env.pem",
      ".env.crt",
      ".env.credentials.json",
      "credentials",
      "file.p12",
      ".git/.env",
      "../.env",
      "folder/.env/",
    ]),
  ).toEqual([".env", "apps/web/.env.local", ".env.test.example"]);
});
