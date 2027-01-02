import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { gzipSync } from "node:zlib";
import { build } from "vite";

/**
 * The initial renderer budget lives in `scripts/initial-renderer-budget.json`.
 * `--check` fails when a change grows the main entry, the initial CSS or the
 * initial gzip graph past it, or brings a module kept off the first load
 * ({@link KEPT_OFF_FIRST_LOAD}) into it. The sizes are exact bytes with no margin for
 * measurement noise: the
 * same source measured identically on an Apple M5 Max and a Linux runner with
 * Bun 1.4.4. The budget is a fixed ceiling: a change that shrinks the graph
 * leaves it as it is, and only a maintainer raises or lowers it.
 */
export const BUDGET_PATH = "scripts/initial-renderer-budget.json";

export interface InitialRendererSizes {
  readonly mainEntryBytes: number;
  readonly cssBytes: number;
  readonly gzipBytes: number;
}

export interface BudgetOverrun {
  readonly measure: keyof InitialRendererSizes;
  readonly measured: number;
  readonly budget: number;
}

/**
 * Modules the window never loads at start-up, as paths from the repository
 * root; each loads with the views that use it. The Canvas contract holds every
 * block and definition schema, so a start-up path that reached it would make
 * every new Canvas field cost first-load bytes (maintainer decision,
 * 2026-12-20). Browser grants and thread receipts use only the routine id,
 * name limit and schedule in `automationSchedule.ts`. Rolldown keeps a module
 * whole, so one start-up use of a schema from a full contract brings every
 * schema a lazy view uses from it.
 */
export const KEPT_OFF_FIRST_LOAD: ReadonlyArray<string> = [
  "packages/contracts/src/canvas.ts",
  "packages/contracts/src/automation.ts",
  // The thread list needs observation IDs. Only the detail view needs the controls.
  "apps/web/src/agents/ObservedChildActivity.tsx",
  // Home's outline needs the page's columns. Only the page has words for a background to keep
  // clear of, and it brings the long mask that does so.
  "apps/web/src/home/homeGround.ts",
  // First run and the provider controller need what `providerDetection.ts` holds. Only the views
  // that describe a provider need its words.
  "apps/web/src/providers/providerSettingsPresentation.ts",
];

/** The kept-off modules among the ids of modules that render code in the first load. */
export function keptOffModulesInFirstLoad(
  moduleIds: Iterable<string>,
  keptOff: ReadonlyArray<string> = KEPT_OFF_FIRST_LOAD,
): ReadonlyArray<string> {
  const ids = [...moduleIds].map((id) => id.replaceAll("\\", "/"));
  return keptOff.filter((path) => ids.some((id) => id === path || id.endsWith(`/${path}`)));
}

const MEASURES: ReadonlyArray<keyof InitialRendererSizes> = [
  "mainEntryBytes",
  "cssBytes",
  "gzipBytes",
];

export function compareWithBudget(
  measured: InitialRendererSizes,
  budget: InitialRendererSizes,
): ReadonlyArray<BudgetOverrun> {
  return MEASURES.filter((measure) => measured[measure] > budget[measure]).map((measure) => ({
    measure,
    measured: measured[measure],
    budget: budget[measure],
  }));
}

/** A missing or malformed measure would silently drop that limit from the check. */
export function readBudget(
  value: unknown,
):
  | { readonly status: "read"; readonly budget: InitialRendererSizes }
  | { readonly status: "refused"; readonly message: string } {
  const record = typeof value === "object" && value !== null ? value : {};
  const sizes: Partial<Record<keyof InitialRendererSizes, number>> = {};
  for (const measure of MEASURES) {
    const size: unknown = Reflect.get(record, measure);
    if (typeof size !== "number" || !Number.isInteger(size) || size < 0) {
      return { status: "refused", message: `${BUDGET_PATH} has no whole-byte ${measure}.` };
    }
    sizes[measure] = size;
  }
  return {
    status: "read",
    budget: {
      mainEntryBytes: sizes.mainEntryBytes ?? 0,
      cssBytes: sizes.cssBytes ?? 0,
      gzipBytes: sizes.gzipBytes ?? 0,
    },
  };
}

// Count the static graph Vite loads for index.html. Dynamic imports, the
// separately built Canvas preview, and non-code assets are not initial code.
async function measure(root: string) {
  let report:
    | (InitialRendererSizes & {
        readonly javascriptBytes: number;
        readonly chunks: number;
        readonly sourcesByRenderedBytes: ReadonlyArray<readonly [string, number]>;
        readonly initialModuleIds: ReadonlyArray<string>;
      })
    | undefined;
  await build({
    root,
    logLevel: "silent",
    build: { write: false },
    plugins: [
      {
        name: "octant-initial-renderer-measurement",
        generateBundle(_, bundle) {
          const entry = Object.values(bundle).find(
            (output) =>
              output.type === "chunk" &&
              output.isEntry &&
              output.facadeModuleId === resolve(root, "index.html"),
          );
          if (entry === undefined || entry.type !== "chunk") {
            throw new Error("Vite did not emit an index.html entry.");
          }
          const visited = new Set<string>();
          const cssFiles = new Set<string>();
          const initialSources = new Map<string, number>();
          const initialModuleIds = new Set<string>();
          let javascriptBytes = 0;
          let gzipBytes = 0;
          const visit = (file: string) => {
            if (visited.has(file)) return;
            const chunk = bundle[file];
            if (chunk?.type !== "chunk") throw new Error(`Missing initial chunk ${file}.`);
            visited.add(file);
            javascriptBytes += Buffer.byteLength(chunk.code);
            gzipBytes += gzipSync(chunk.code).byteLength;
            for (const css of chunk.viteMetadata?.importedCss ?? []) cssFiles.add(css);
            for (const dependency of chunk.imports) visit(dependency);
            for (const [id, module] of Object.entries(chunk.modules)) {
              if (module.renderedLength === 0) continue;
              initialModuleIds.add(id);
              const source = id.match(/\/apps\/web\/src\/([^/]+)/)?.[1];
              const workspace = id.match(/\/packages\/([^/]+)\/src\//)?.[1];
              const dependency = id.match(/\/node_modules\/((?:@[^/]+\/)?[^/]+)(?:\/|$)/)?.[1];
              const group =
                source ?? (workspace === undefined ? dependency : `workspace/${workspace}`);
              if (group !== undefined) {
                initialSources.set(group, (initialSources.get(group) ?? 0) + module.renderedLength);
              }
            }
          };
          visit(entry.fileName);
          let cssBytes = 0;
          for (const file of cssFiles) {
            const asset = bundle[file];
            if (asset?.type !== "asset") throw new Error(`Missing initial stylesheet ${file}.`);
            cssBytes += Buffer.byteLength(asset.source);
            gzipBytes += gzipSync(asset.source).byteLength;
          }
          if (cssBytes === 0) throw new Error("The renderer entry did not report a stylesheet.");
          report = {
            mainEntryBytes: Buffer.byteLength(entry.code),
            javascriptBytes,
            cssBytes,
            gzipBytes,
            chunks: visited.size,
            sourcesByRenderedBytes: [...initialSources].sort(([, a], [, b]) => b - a),
            initialModuleIds: [...initialModuleIds],
          };
        },
      },
    ],
  });
  if (report === undefined) throw new Error("Vite finished without reporting the renderer graph.");
  return report;
}

async function main() {
  const repository = resolve(import.meta.dirname, "..");
  const { initialModuleIds, ...report } = await measure(resolve(repository, "apps/web"));
  const keptOffInFirstLoad = keptOffModulesInFirstLoad(initialModuleIds);
  if (!process.argv.includes("--check")) {
    console.log(JSON.stringify({ ...report, keptOffInFirstLoad }, null, 2));
    return;
  }
  for (const path of keptOffInFirstLoad) {
    console.error(
      `${path} is in the first load, but it loads with the views that use it. Reach it from start-up code by type only, or through a module that loads lazily.`,
    );
  }
  if (keptOffInFirstLoad.length > 0) process.exitCode = 1;
  const read = readBudget(JSON.parse(await readFile(resolve(repository, BUDGET_PATH), "utf8")));
  if (read.status === "refused") {
    console.error(read.message);
    process.exitCode = 1;
    return;
  }
  const { budget } = read;
  const overruns = compareWithBudget(report, budget);
  for (const measure of MEASURES) {
    console.log(`${measure}: ${String(report[measure])} B (budget ${String(budget[measure])} B)`);
  }
  if (overruns.length === 0) return;
  for (const overrun of overruns) {
    console.error(
      `${overrun.measure} grew to ${String(overrun.measured)} B, ${String(overrun.measured - overrun.budget)} B over its budget in ${BUDGET_PATH}. Load the new code or styles with the view that uses them; raising a budget needs a maintainer decision.`,
    );
  }
  process.exitCode = 1;
}

if (import.meta.main) await main();
