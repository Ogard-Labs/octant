import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  buildPackageExportMap,
  collectReferencedPaths,
  collectFiles,
  extractExportedNames,
  extractRuntimeSpecifiers,
  extractSpecifiers,
  findBarrelOnlyModules,
  findStaleIslandExemptions,
  findWiringCycleDebt,
  findTypeOnlyReferencedModules,
  findUncalledEndpoints,
  findUnreachableModules,
  findUnregisteredRouteModules,
  hasRuntimeExport,
  KNOWN_ISLANDS,
  KNOWN_UNCALLED_ENDPOINTS,
  KNOWN_UNREGISTERED_ROUTES,
  type ScannedFile,
} from "./check-module-wiring";

const serverPath = "apps/server/src/server.ts";

function server(content: string): ScannedFile {
  return { path: serverPath, content };
}

describe("findUnregisteredRouteModules", () => {
  it("rejects a route module the server never imports", () => {
    const violations = findUnregisteredRouteModules([
      server(`import { createFolderlessThreadRouteHandler } from "./folderlessThreadRoutes";`),
      { path: "apps/server/src/folderlessThreadRoutes.ts", content: "export const a = 1;" },
      { path: "apps/server/src/goal/goalRoutes.ts", content: "export const b = 1;" },
    ]);

    expect(violations.map(({ path }) => path)).toEqual(["apps/server/src/goal/goalRoutes.ts"]);
  });

  it("accepts a route module registered through a nested relative specifier", () => {
    const violations = findUnregisteredRouteModules([
      server(`import { createGoalRouteHandler } from "./goal/goalRoutes";`),
      { path: "apps/server/src/goal/goalRoutes.ts", content: "export const b = 1;" },
    ]);

    expect(violations).toEqual([]);
  });

  it("ignores route test files", () => {
    const violations = findUnregisteredRouteModules([
      server(""),
      { path: "apps/server/src/goal/goalRoutes.test.ts", content: "" },
    ]);

    expect(violations).toEqual([]);
  });

  it("accepts a route module registered through a wiring module the root composes", () => {
    const violations = findUnregisteredRouteModules([
      server(`import { wireWorkspace } from "./wiring/workspace";`),
      {
        path: "apps/server/src/wiring/workspace.ts",
        content: `import { createGoalRouteHandler } from "../goal/goalRoutes";`,
      },
      { path: "apps/server/src/goal/goalRoutes.ts", content: "export const b = 1;" },
      { path: "apps/server/src/folderlessThreadRoutes.ts", content: "export const a = 1;" },
    ]);

    expect(violations.map(({ path }) => path)).toEqual([
      "apps/server/src/folderlessThreadRoutes.ts",
    ]);
  });

  it("does not follow imports from modules outside the wiring folder", () => {
    const violations = findUnregisteredRouteModules([
      server(`import { helper } from "./goal/goalService";`),
      {
        path: "apps/server/src/goal/goalService.ts",
        content: `import { createGoalRouteHandler } from "./goalRoutes";`,
      },
      { path: "apps/server/src/goal/goalRoutes.ts", content: "export const b = 1;" },
    ]);

    expect(violations.map(({ path }) => path)).toEqual(["apps/server/src/goal/goalRoutes.ts"]);
  });
});

describe("bundled process entry points", () => {
  it("recognizes a declared isolated preload without exempting undeclared preloads", () => {
    const files = [
      {
        path: "apps/desktop/tsdown.config.ts",
        content: 'export default [{ entry: ["src/approvalPreload.ts"], format: ["cjs"] }];',
      },
      { path: "apps/desktop/src/approvalPreload.ts", content: 'console.log("loaded");' },
      { path: "apps/desktop/src/unusedPreload.ts", content: 'console.log("unused");' },
    ];
    expect(collectReferencedPaths(files).has("apps/desktop/src/approvalPreload.ts")).toBe(true);
    expect(findUnreachableModules(files).map((item) => item.path)).toEqual([
      "apps/desktop/src/unusedPreload.ts",
    ]);
  });

  it("recognizes named server workers declared in a tsdown entry object", () => {
    const files = [
      {
        path: "apps/server/tsdown.config.ts",
        content:
          'export default { entry: { main: "src/main.ts", policyWorker: "src/process/policyWorker.ts" } };',
      },
      { path: "apps/server/src/main.ts", content: 'console.log("server");' },
      {
        path: "apps/server/src/process/policyWorker.ts",
        content: 'console.log("worker");',
      },
      {
        path: "apps/server/src/process/unusedWorker.ts",
        content: 'console.log("unused");',
      },
    ];
    expect(collectReferencedPaths(files).has("apps/server/src/process/policyWorker.ts")).toBe(true);
    expect(findUnreachableModules(files).map((item) => item.path)).toEqual([
      "apps/server/src/process/unusedWorker.ts",
    ]);
  });
});

describe("extractSpecifiers", () => {
  it("captures side-effect imports alongside named, dynamic, and require forms", () => {
    const specifiers = extractSpecifiers(
      [
        `import "./workImageAdapter";`,
        `import { a } from "./named";`,
        `const b = await import("./dynamic");`,
        `const c = require("./legacy");`,
      ].join("\n"),
    );

    expect(specifiers).toEqual(["./workImageAdapter", "./named", "./dynamic", "./legacy"]);
  });
});

describe("extractRuntimeSpecifiers", () => {
  it.each([
    ['import type { A } from "./m";', false],
    ['import type A from "./m";', false],
    ['import type * as ns from "./m";', false],
    ['import { type A } from "./m";', false],
    ['import { type A, type B } from "./m";', false],
    ['import {\n  type A,\n  type B,\n} from "./m";', false],
    ['export type { A } from "./m";', false],
    ['export type * from "./m";', false],
    ['import { type A, B } from "./m";', true],
    ['import {\n  type A,\n  B,\n} from "./m";', true],
    ['import A, { type B } from "./m";', true],
    ['import { A } from "./m";', true],
    ['import * as ns from "./m";', true],
    ['import "./m";', true],
    ['const m = await import("./m");', true],
    ['const m = require("./m");', true],
    ['export { A } from "./m";', true],
    ['export * from "./m";', true],
    // `type` is a contextual keyword: this imports a value that happens to be
    // named `type`, so erasing the statement would drop a runtime edge.
    ['import { type } from "./m";', true],
  ])("classifies %j as a runtime edge: %s", (source, isRuntime) => {
    expect(extractRuntimeSpecifiers(source as string)).toEqual(isRuntime ? ["./m"] : []);
  });

  it("keeps a module imported both ways in the runtime set", () => {
    expect(
      extractRuntimeSpecifiers(
        [`import type { A } from "./m";`, `import { b } from "./m";`].join("\n"),
      ),
    ).toEqual(["./m"]);
  });

  it("leaves every specifier extractSpecifiers sees when nothing is erased", () => {
    const source = [`import { a } from "./one";`, `import "./two";`].join("\n");

    expect(extractRuntimeSpecifiers(source)).toEqual(extractSpecifiers(source));
  });
});

describe("buildPackageExportMap", () => {
  it("maps a kebab-case exports subpath to the file it serves", () => {
    const map = buildPackageExportMap([
      {
        path: "packages/client-runtime/package.json",
        content: JSON.stringify({
          name: "@octant/client-runtime",
          exports: { "./preview-client": "./src/previewClient.ts" },
        }),
      },
    ]);

    expect(map.get("@octant/client-runtime/preview-client")).toBe(
      "packages/client-runtime/src/previewClient.ts",
    );
  });
});

describe("collectReferencedPaths", () => {
  it("resolves a kebab-case package specifier to its source file", () => {
    const referenced = collectReferencedPaths([
      {
        path: "packages/client-runtime/package.json",
        content: JSON.stringify({
          name: "@octant/client-runtime",
          exports: { "./preview-client": "./src/previewClient.ts" },
        }),
      },
      { path: "packages/client-runtime/src/previewClient.ts", content: "export const a = 1;" },
      {
        path: "apps/web/src/preview/usePreviewController.ts",
        content: `import { createPreviewClient } from "@octant/client-runtime/preview-client";`,
      },
    ]);

    expect(referenced.has("packages/client-runtime/src/previewClient.ts")).toBe(true);
  });

  it("counts an HTML script entry point as a reference", () => {
    const referenced = collectReferencedPaths([
      {
        path: "apps/web/canvas-browser-evidence.html",
        content: `<script type="module" src="/src/canvas/browserHarness.tsx"></script>`,
      },
      { path: "apps/web/src/canvas/browserHarness.tsx", content: "export const a = 1;" },
    ]);

    expect(referenced.has("apps/web/src/canvas/browserHarness.tsx")).toBe(true);
  });

  // Rule B's question is unchanged by Rule E: a type-only import is still an
  // edge, so the two rules report a module once each rather than both at once.
  it("still counts a type-only import as a reference", () => {
    const referenced = collectReferencedPaths([
      { path: "apps/web/src/goal/goalContract.ts", content: "export interface Goal {}" },
      {
        path: "apps/web/src/goal/GoalCard.tsx",
        content: `import type { Goal } from "./goalContract";`,
      },
    ]);

    expect(referenced.has("apps/web/src/goal/goalContract.ts")).toBe(true);
  });

  it("does not let a test import make a module reachable", () => {
    const referenced = collectReferencedPaths([
      { path: "apps/web/src/goal/GoalCard.tsx", content: "export const a = 1;" },
      {
        path: "apps/web/src/goal/GoalCard.test.tsx",
        content: `import { GoalCard } from "./GoalCard";`,
      },
    ]);

    expect(referenced.has("apps/web/src/goal/GoalCard.tsx")).toBe(false);
  });

  it("does not let shared test scaffolding make a module reachable", () => {
    const referenced = collectReferencedPaths([
      { path: "apps/server/src/egress/proxy.ts", content: "export const a = 1;" },
      { path: "apps/server/src/egress/rules.ts", content: "export const a = 1;" },
      { path: "apps/server/src/egress/faked.ts", content: "export const a = 1;" },
      { path: "apps/server/src/egress/probe.ts", content: "export const a = 1;" },
      {
        path: "apps/server/src/egress/proxy.test-support.ts",
        content: `import { a } from "./proxy";`,
      },
      { path: "apps/server/src/egress/fakeHost.ts", content: `import { a } from "./faked";` },
      { path: "apps/server/src/egress/rules.smoke.ts", content: `import { a } from "./rules";` },
      { path: "apps/server/src/egress/main.ts", content: `import { a } from "./probe";` },
    ]);

    expect(referenced.has("apps/server/src/egress/proxy.ts")).toBe(false);
    expect(referenced.has("apps/server/src/egress/faked.ts")).toBe(false);
    expect(referenced.has("apps/server/src/egress/rules.ts")).toBe(false);
    // A process entry point is exempt as a candidate, but it is still real reach.
    expect(referenced.has("apps/server/src/egress/probe.ts")).toBe(true);
  });
});

describe("findUnreachableModules", () => {
  // A synthetic path keeps this case independent of KNOWN_ISLANDS, which would
  // otherwise suppress the violation as soon as the real module is exempted.
  it("reports a module that only its own test imports", () => {
    const violations = findUnreachableModules([
      { path: "apps/web/src/example/ExampleWidget.tsx", content: "export const a = 1;" },
      {
        path: "apps/web/src/example/ExampleWidget.test.tsx",
        content: `import { ExampleWidget } from "./ExampleWidget";`,
      },
    ]);

    expect(violations.map(({ path }) => path)).toEqual(["apps/web/src/example/ExampleWidget.tsx"]);
  });

  it("reports a module that only a shared test-support file imports", () => {
    const violations = findUnreachableModules([
      { path: "apps/server/src/egress/proxy.ts", content: "export const a = 1;" },
      {
        path: "apps/server/src/egress/proxy.test-support.ts",
        content: `import { a } from "./proxy";`,
      },
      {
        path: "apps/server/src/egress/proxy.test.ts",
        content: `import { a } from "./proxy.test-support";`,
      },
    ]);

    expect(violations.map(({ path }) => path)).toEqual(["apps/server/src/egress/proxy.ts"]);
  });

  it("reports a module that only a known island imports", () => {
    const files = [
      { path: "apps/server/src/egress/proxy.ts", content: `import { a } from "./wire";` },
      { path: "apps/server/src/egress/wire.ts", content: "export const a = 1;" },
    ];
    const islands = new Map([["apps/server/src/egress/proxy.ts", "not started yet"]]);

    // Listing the importer as an island exposes what only it depends on; the
    // dependency is reported until it is listed too.
    expect(findUnreachableModules(files, islands).map(({ path }) => path)).toEqual([
      "apps/server/src/egress/wire.ts",
    ]);
    expect(
      findUnreachableModules(
        files,
        new Map([...islands, ["apps/server/src/egress/wire.ts", "only the proxy imports it"]]),
      ),
    ).toEqual([]);
  });

  it("suppresses a module listed in KNOWN_ISLANDS", () => {
    const [exemptPath] = [...KNOWN_ISLANDS.keys()];
    const violations = findUnreachableModules([
      { path: exemptPath as string, content: "export const a = 1;" },
    ]);

    expect(violations).toEqual([]);
  });

  it("treats a side-effect import from product code as real reachability", () => {
    const violations = findUnreachableModules([
      {
        path: "apps/server/src/folder/workMutationService.ts",
        content: `import "./workFormatAdapters";`,
      },
      {
        path: "apps/server/src/folder/workFormatAdapters.ts",
        content: `import "./workImageAdapter";`,
      },
      { path: "apps/server/src/folder/workImageAdapter.ts", content: "export const a = 1;" },
    ]);

    expect(violations.map(({ path }) => path)).not.toContain(
      "apps/server/src/folder/workImageAdapter.ts",
    );
  });

  it("exempts test scaffolding and platform variants by shape", () => {
    const violations = findUnreachableModules([
      { path: "apps/server/src/preview/previewTestFixtures.ts", content: "export const a = 1;" },
      { path: "apps/web/src/context/contextFixtures.ts", content: "export const a = 1;" },
      { path: "apps/server/src/process/fakeSandboxConfinement.ts", content: "export const a = 1;" },
      {
        path: "apps/mobile/src/navigation/useMobileHardwareBack.web.ts",
        content: "export const a = 1;",
      },
      { path: "apps/desktop/src/preload.ts", content: "export const a = 1;" },
    ]);

    expect(violations).toEqual([]);
  });
});

describe("collectFiles", () => {
  it("ignores agent worktree fixtures while still finding a real island", async () => {
    const root = await mkdtemp(resolve(tmpdir(), "octant-wiring-"));
    try {
      const fixturePath = resolve(
        root,
        ".agent-worktrees",
        "fixture",
        "packages",
        "domain",
        "src",
        "fixtureIsland.ts",
      );
      const realPath = resolve(root, "packages", "domain", "src", "realIsland.ts");
      await mkdir(resolve(fixturePath, ".."), { recursive: true });
      await mkdir(resolve(realPath, ".."), { recursive: true });
      await writeFile(fixturePath, "export const fixture = true;", "utf8");
      await writeFile(realPath, "export const real = true;", "utf8");

      const files = await collectFiles(root);

      expect(files.map(({ path }) => path)).not.toContain(
        ".agent-worktrees/fixture/packages/domain/src/fixtureIsland.ts",
      );
      expect(findUnreachableModules(files).map(({ path }) => path)).toContain(
        "packages/domain/src/realIsland.ts",
      );
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});

describe("findBarrelOnlyModules", () => {
  const barrel = {
    path: "packages/domain/src/index.ts",
    content: `export * from "./sharePolicy";\nexport * from "./usedPolicy";`,
  };

  it("reports a module the barrel re-exports that nothing uses", () => {
    const violations = findBarrelOnlyModules([
      barrel,
      {
        path: "packages/domain/src/sharePolicy.ts",
        content: "export function admitShare() {}",
      },
    ]);

    expect(violations.map(({ path }) => path)).toEqual(["packages/domain/src/sharePolicy.ts"]);
  });

  it("accepts a module whose export an app actually uses", () => {
    const violations = findBarrelOnlyModules([
      barrel,
      { path: "packages/domain/src/usedPolicy.ts", content: "export function admitThing() {}" },
      {
        path: "apps/server/src/thingService.ts",
        content: `import { admitThing } from "@octant/domain";\nadmitThing();`,
      },
    ]);

    expect(violations).toEqual([]);
  });

  it("accepts a module an app loads only when needed", () => {
    const violations = findBarrelOnlyModules([
      barrel,
      { path: "packages/domain/src/usedPolicy.ts", content: "export function admitThing() {}" },
      {
        path: "apps/web/src/thing.ts",
        content: `const { admitThing } =\n  await import("@octant/domain/used-policy");\nadmitThing();`,
      },
    ]);

    expect(violations).toEqual([]);
  });

  it("does not let a test alone keep a barrel-only module alive", () => {
    const violations = findBarrelOnlyModules([
      barrel,
      { path: "packages/domain/src/sharePolicy.ts", content: "export function admitShare() {}" },
      {
        path: "packages/domain/src/sharePolicy.test.ts",
        content: `import { admitShare } from "./sharePolicy";\nadmitShare();`,
      },
    ]);

    expect(violations.map(({ path }) => path)).toEqual(["packages/domain/src/sharePolicy.ts"]);
  });

  it("does not let a shared test-support file keep a barrel-only module alive", () => {
    const violations = findBarrelOnlyModules([
      barrel,
      { path: "packages/domain/src/sharePolicy.ts", content: "export function admitShare() {}" },
      {
        path: "apps/server/src/share.test-support.ts",
        content: `import { admitShare } from "@octant/domain";\nadmitShare();`,
      },
    ]);

    expect(violations.map(({ path }) => path)).toEqual(["packages/domain/src/sharePolicy.ts"]);
  });

  it("does not let an island keep a barrel-only module alive", () => {
    const files = [
      barrel,
      { path: "packages/domain/src/sharePolicy.ts", content: "export function admitShare() {}" },
      {
        path: "apps/server/src/shareProxy.ts",
        content: `import { admitShare } from "@octant/domain";\nadmitShare();`,
      },
    ];
    const proxyIsland = new Map([["apps/server/src/shareProxy.ts", "not started yet"]]);

    expect(findBarrelOnlyModules(files, new Map())).toEqual([]);
    expect(findBarrelOnlyModules(files, proxyIsland).map(({ path }) => path)).toEqual([
      "packages/domain/src/sharePolicy.ts",
    ]);
  });

  it("does not let a coincidental bare word keep a barrel-only module alive", () => {
    const violations = findBarrelOnlyModules([
      barrel,
      { path: "packages/domain/src/sharePolicy.ts", content: "export const hostId = 1;" },
      {
        path: "apps/server/src/hostService.ts",
        content: `const facts = { hostId: "local" };\nexport function read() { return facts.hostId; }`,
      },
    ]);

    expect(violations.map(({ path }) => path)).toEqual(["packages/domain/src/sharePolicy.ts"]);
  });

  it("counts a type-only named import and an aliased import as use", () => {
    const violations = findBarrelOnlyModules([
      barrel,
      {
        path: "packages/domain/src/usedPolicy.ts",
        content: "export interface Decision {}\nexport function decide() {}",
      },
      {
        path: "apps/web/src/decide.ts",
        content: `import { type Decision, decide as admit } from "@octant/domain";\nexport const d: Decision = admit();`,
      },
    ]);

    expect(violations).toEqual([]);
  });

  it("ignores a module that exports no names, which is Rule B's question", () => {
    const violations = findBarrelOnlyModules([
      barrel,
      { path: "packages/domain/src/sideEffect.ts", content: `import "./registerAdapters";` },
    ]);

    expect(violations).toEqual([]);
  });

  it("suppresses a module listed in KNOWN_ISLANDS", () => {
    const exempt = [...KNOWN_ISLANDS.keys()].find((path) =>
      path.startsWith("packages/domain/src/"),
    ) as string;
    const violations = findBarrelOnlyModules([
      barrel,
      { path: exempt, content: "export function neverUsedAnywhere() {}" },
    ]);

    expect(violations).toEqual([]);
  });
});

describe("extractExportedNames", () => {
  it("names every exported declaration form", () => {
    expect(
      extractExportedNames(
        [
          "export function admit() {}",
          "export const LIMIT = 1;",
          "export class Store {}",
          "export interface Facts {}",
          "export type Scope = string;",
          "export declare const ambient: number;",
        ].join("\n"),
      ),
    ).toEqual(["admit", "LIMIT", "Store", "Facts", "Scope", "ambient"]);
  });
});

describe("hasRuntimeExport", () => {
  it.each([
    ["export function admit() {}", true],
    ["export async function admit() {}", true],
    ["export const LIMIT = 1;", true],
    ["export class Store {}", true],
    ["export abstract class Base {}", true],
    ["export enum Mode {\n  A,\n}", true],
    ["export default function Panel() {}", true],
    ['export * from "./m";', true],
    ["export { admit };", true],
    ["export { type A, admit };", true],
    // No exports at all: the module exists for its side effects, which only run
    // if something actually loads it.
    ['import "./registerAdapters";', true],
    ["export interface Facts {\n  readonly a: string;\n}", false],
    ["export type Scope = string;", false],
    ['export type { A } from "./m";', false],
    ["export { type A };", false],
    // Ambient: `declare` emits nothing, so it is not a runtime contribution.
    ["export declare const ambient: number;", false],
  ])("reads %j as exporting a runtime value: %s", (source, isRuntime) => {
    expect(hasRuntimeExport(source as string)).toBe(isRuntime);
  });
});

describe("findTypeOnlyReferencedModules", () => {
  const dialog = {
    path: "apps/web/src/example/ExampleDialog.tsx",
    content: 'export type Choice = "a" | "b";\nexport function ExampleDialog() {}',
  };
  const host = (content: string): ScannedFile => ({
    path: "apps/web/src/example/ExampleHost.tsx",
    content,
  });

  it("reports a runtime-exporting module whose only import is type-only", () => {
    const violations = findTypeOnlyReferencedModules([
      dialog,
      host(`import { type Choice } from "./ExampleDialog";`),
    ]);

    expect(violations.map(({ path }) => path)).toEqual([dialog.path]);
  });

  it("accepts a mixed import, which keeps the value binding at runtime", () => {
    const violations = findTypeOnlyReferencedModules([
      dialog,
      host(`import { type Choice, ExampleDialog } from "./ExampleDialog";`),
    ]);

    expect(violations).toEqual([]);
  });

  it("accepts a type-only import of a module that exports only types", () => {
    const violations = findTypeOnlyReferencedModules([
      { path: "apps/web/src/example/exampleContract.ts", content: "export interface Choice {}" },
      host(`import type { Choice } from "./exampleContract";`),
    ]);

    expect(violations).toEqual([]);
  });

  it("does not let a type-only re-export confer reachability", () => {
    const violations = findTypeOnlyReferencedModules([
      dialog,
      host(`export type { Choice } from "./ExampleDialog";`),
    ]);

    expect(violations.map(({ path }) => path)).toEqual([dialog.path]);
  });

  it("accepts a module a second non-test module imports for its value", () => {
    const violations = findTypeOnlyReferencedModules([
      dialog,
      host(`import type { Choice } from "./ExampleDialog";`),
      {
        path: "apps/web/src/example/ExampleRoute.tsx",
        content: `import { ExampleDialog } from "./ExampleDialog";`,
      },
    ]);

    expect(violations).toEqual([]);
  });

  it("leaves a module with no reference at all to Rule B", () => {
    const violations = findTypeOnlyReferencedModules([dialog]);

    expect(violations).toEqual([]);
  });

  it("suppresses a module listed in KNOWN_ISLANDS", () => {
    const [exemptPath] = [...KNOWN_ISLANDS.keys()];
    const violations = findTypeOnlyReferencedModules([
      { path: exemptPath as string, content: "export function widget() {}" },
      host(`import type { Widget } from "../../../../${exemptPath as string}";`),
    ]);

    expect(violations).toEqual([]);
  });
});

describe("findUncalledEndpoints", () => {
  it("reports an endpoint the server answers but nothing calls", () => {
    const violations = findUncalledEndpoints([
      {
        path: "apps/server/src/exampleRoutes.ts",
        content: `if (url.pathname === "/api/example/orphan") return handle();`,
      },
    ]);

    expect(violations.map(({ path }) => path)).toEqual(["/api/example/orphan"]);
  });

  it("accepts an endpoint a client constructs", () => {
    const violations = findUncalledEndpoints([
      {
        path: "apps/server/src/exampleRoutes.ts",
        content: `if (url.pathname === "/api/example/used") return handle();`,
      },
      {
        path: "packages/client-runtime/src/exampleClient.ts",
        content: `new URL("/api/example/used", options.baseUrl)`,
      },
    ]);

    expect(violations).toEqual([]);
  });

  it("treats a routing prefix as a guard rather than an endpoint", () => {
    const violations = findUncalledEndpoints([
      {
        path: "apps/server/src/exampleRoutes.ts",
        content: `if (!url.pathname.startsWith("/api/example/")) return undefined;`,
      },
    ]);

    expect(violations).toEqual([]);
  });

  it("counts a caller that constructs a longer path under the endpoint", () => {
    const violations = findUncalledEndpoints([
      {
        path: "apps/server/src/exampleRoutes.ts",
        content: `if (url.pathname === "/api/example") return handle();`,
      },
      {
        path: "apps/web/src/example/useExample.ts",
        content: `fetch("/api/example/detail")`,
      },
    ]);

    expect(violations).toEqual([]);
  });

  it("ignores test files on both sides", () => {
    const violations = findUncalledEndpoints([
      {
        path: "apps/server/src/exampleRoutes.test.ts",
        content: `await fetch("/api/example/test-only");`,
      },
    ]);

    expect(violations).toEqual([]);
  });

  it("does not treat a fixture server's routes in shared test support as served endpoints", () => {
    const violations = findUncalledEndpoints([
      {
        path: "apps/server/src/example/exampleHost.test-support.ts",
        content: `if (request.url === "/api/version") return json({ version: "0.1.0" });`,
      },
    ]);

    expect(violations).toEqual([]);
  });

  it("does not treat path strings in an unreachable island as served endpoints", () => {
    const island = [...KNOWN_ISLANDS.keys()].find((path) => path.startsWith("apps/server/src/"));
    if (island === undefined) {
      throw new Error("expected at least one server-tree island for this assertion");
    }
    const violations = findUncalledEndpoints([
      {
        path: island,
        content: `authenticatedFetch({ path: "/api/example/island-only" });`,
      },
    ]);

    expect(violations).toEqual([]);
  });
});

describe("wiring exemptions", () => {
  it("keeps known unregistered routes empty", () => {
    expect([...KNOWN_UNREGISTERED_ROUTES.keys()]).toEqual([]);
  });

  it("states why each uncalled endpoint is served and when to remove it", () => {
    for (const reason of KNOWN_UNCALLED_ENDPOINTS.values()) {
      expect(reason).toMatch(/Remove (once|when) /);
    }
  });

  it("states why each remaining island exists and when to remove it", () => {
    expect(KNOWN_ISLANDS.size).toBeGreaterThan(0);
    for (const reason of KNOWN_ISLANDS.values()) {
      expect(reason).toMatch(/Remove (once|when) /);
    }
  });

  it("does not exempt proven-live Canvas access logging or moved automation fallbacks", () => {
    expect(KNOWN_ISLANDS.has("packages/domain/src/canvasShareAccessLogPolicy.ts")).toBe(false);
    expect(KNOWN_ISLANDS.has("apps/server/src/automation/automationDispatchPort.ts")).toBe(false);
    expect(KNOWN_ISLANDS.has("apps/server/src/automation/automationModeDispatchPorts.ts")).toBe(
      false,
    );
    expect(KNOWN_ISLANDS.has("packages/domain/src/trackerReferencePolicy.ts")).toBe(false);
  });
});

describe("production launch wiring", () => {
  const repoRoot = resolve(fileURLToPath(new URL("..", import.meta.url)));

  it("injects the service policy store on every real desktop, server, and CLI launch path", async () => {
    const files = [
      "apps/desktop/src/main.ts",
      "apps/server/src/main.ts",
      "packages/cli/src/cli.ts",
      "packages/cli/src/web.ts",
      "packages/cli/src/hostLauncher.ts",
      "packages/cli/src/serverLifecycle.ts",
    ] as const;
    for (const relativePath of files) {
      const content = await readFile(resolve(repoRoot, relativePath), "utf8");
      expect(content).toMatch(/ServicePolicyStore/);
    }
  });
});

describe("findStaleIslandExemptions", () => {
  const barrel = {
    path: "packages/contracts/src/index.ts",
    content: `export * from "./routing";`,
  };

  it("reports an exemption whose module product code now imports by name", () => {
    const violations = findStaleIslandExemptions(
      [
        barrel,
        { path: "packages/contracts/src/routing.ts", content: "export const Route = 1;" },
        {
          path: "apps/server/src/router.ts",
          content: `import { Route } from "@octant/contracts";\nexport const r = Route;`,
        },
      ],
      new Map([["packages/contracts/src/routing.ts", "ahead of the server routing engine"]]),
    );

    expect(violations.map(({ path }) => path)).toEqual(["packages/contracts/src/routing.ts"]);
    expect(violations[0]?.reason).toMatch(/now reaches/);
  });

  it("keeps an exemption whose module is still reached only by tests", () => {
    const violations = findStaleIslandExemptions(
      [
        barrel,
        { path: "packages/contracts/src/routing.ts", content: "export const Route = 1;" },
        {
          path: "packages/contracts/src/routing.test.ts",
          content: `import { Route } from "./routing";\nRoute;`,
        },
      ],
      new Map([["packages/contracts/src/routing.ts", "schema-first, nothing routes yet"]]),
    );

    expect(violations).toEqual([]);
  });

  it("keeps the exemptions of an island and of the module only it imports", () => {
    const violations = findStaleIslandExemptions(
      [
        barrel,
        { path: "packages/contracts/src/routing.ts", content: "export const Route = 1;" },
        {
          path: "apps/server/src/routerProxy.ts",
          content: `import { Route } from "@octant/contracts";\nexport const r = Route;`,
        },
      ],
      new Map([
        ["apps/server/src/routerProxy.ts", "not started yet"],
        ["packages/contracts/src/routing.ts", "only the proxy imports it"],
      ]),
    );

    expect(violations).toEqual([]);
  });

  it("reports an exemption for a module that was deleted", () => {
    const violations = findStaleIslandExemptions(
      [barrel],
      new Map([["packages/contracts/src/gone.ts", "removed"]]),
    );

    expect(violations.map(({ reason }) => reason)).toEqual([
      expect.stringMatching(/no longer exists/),
    ]);
  });
});

describe("findWiringCycleDebt", () => {
  const lateBindings = (cells: ReadonlyArray<string>): ScannedFile => ({
    path: "apps/server/src/wiring/lateBindings.ts",
    content: `import type { A } from "./a";\nexport interface LateBindings {\n${cells
      .map((cell) => `  readonly ${cell}: { current: A | undefined };`)
      .join("\n")}\n}\n`,
  });
  const wiring = (getters: ReadonlyArray<string>): ScannedFile => ({
    path: "apps/server/src/wiring/folderlessThreads.ts",
    content: `export type FolderlessThreadDependencies = {\n${getters
      .map(
        (getter) =>
          `  /** Wired by wireFolderThreads; read only after startup. */\n  readonly ${getter}: () => A;`,
      )
      .join("\n")}\n};\n`,
  });

  it("accepts the counts the ceiling names", () => {
    const violations = findWiringCycleDebt(
      [server(""), lateBindings(["one", "two"]), wiring(["folderTurnService"])],
      { lateCells: 2, forwardGetters: 1 },
    );

    expect(violations).toEqual([]);
  });

  it("rejects a new late cell or forward getter above the ceiling", () => {
    const violations = findWiringCycleDebt(
      [server(""), lateBindings(["one", "two"]), wiring(["a", "b"])],
      { lateCells: 1, forwardGetters: 1 },
    );

    expect(violations.map(({ reason }) => reason)).toEqual([
      expect.stringMatching(/2 late cells exceed the ceiling of 1/),
      expect.stringMatching(/2 forward getters exceed the ceiling of 1/),
    ]);
  });

  it("asks for the ceiling to be lowered once a reference is gone", () => {
    const violations = findWiringCycleDebt([server(""), lateBindings(["one"]), wiring([])], {
      lateCells: 2,
      forwardGetters: 0,
    });

    expect(violations.map(({ reason }) => reason)).toEqual([
      expect.stringMatching(/1 late cells remain but the ceiling is 2/),
    ]);
  });

  it("ignores a function-valued field that is not a forward getter", () => {
    const violations = findWiringCycleDebt(
      [
        server(""),
        lateBindings([]),
        {
          path: "apps/server/src/wiring/checkoutThreads.ts",
          content: "export interface Clock {\n  readonly clock: () => string;\n}\n",
        },
      ],
      { lateCells: 0, forwardGetters: 0 },
    );

    expect(violations).toEqual([]);
  });
});
