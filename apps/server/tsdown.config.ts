import { defineConfig } from "tsdown";
import { diagnosticBuildDefine } from "../../scripts/diagnosticBuildSource.ts";

export const SERVER_INTERNAL_RUNTIME_PATTERN = /^@octant(?:\/|$)/;
export const MEDIATION_STANDALONE_RUNTIME_PATTERN = /./;

const runtime = {
  format: "esm" as const,
  platform: "node" as const,
  target: "es2024" as const,
};

export default defineConfig([
  {
    ...runtime,
    define: diagnosticBuildDefine,
    deps: {
      neverBundle: ["bun:sqlite", "@1password/sdk"],
      alwaysBundle: [
        SERVER_INTERNAL_RUNTIME_PATTERN,
        // The packaged app ships a fixed allowlist of external dependencies, and
        // this one is not in it: leaving it external made the server fail to start
        // outside a repository checkout.
        /^@modelcontextprotocol\//,
        // KaTeX typesets exported math; it is bundled for the same reason.
        /^katex(?:\/|$)/,
        // MCP input schemas are compiled on demand. Keep Ajv in a lazy bundled
        // chunk so packaged runtimes do not need a separately shipped module.
        /^ajv(?:\/|$)/,
        // Effect's Schema graph resolves hundreds of external modules at
        // startup (Arbitrary pulls in fast-check); bundling makes the cached
        // start measurably faster and drops effect from the staged payload.
        /^effect(?:\/|$)/,
        // Pure-JS hybrid X-Wing (X25519 + ML-KEM-768) sealing used by hub and
        // spoke webhooks; bundle it and its @noble/* dependencies so packaged
        // desktop and headless builds do not need extra external packages.
        /^@noble\//,
        // Sucrase turns a running design's JSX into script. Bundle it so the
        // packaged app needs no extra external package; its one dynamic
        // import keeps it in a chunk that loads only for a design with JSX.
        /^sucrase(?:\/|$)/,
      ],
      onlyBundle: false,
    },
    entry: {
      // The packaged entry enables the compile cache, then loads the host.
      main: "src/bootstrap.ts",
      server: "src/main.ts",
      dbMaintenance: "src/maintenanceCli.ts",
      // Started as a worker thread beside the host, from the same folder as
      // the chunk that holds `storeWorker.ts`.
      storeWorker: "src/persistence/storeWorkerThread.ts",
    },
    // Ship Octant's bundled variable WOFF2 faces beside the built server so
    // standalone HTML/PNG/PDF exports embed Fraunces, Plus Jakarta Sans, and
    // Geist offline without requiring `@fontsource-variable/*` in runtime node_modules.
    copy: [
      {
        from: "../../node_modules/@fontsource-variable/fraunces/files/fraunces-latin-wght-normal.woff2",
        to: "dist/canvas-fonts",
      },
      {
        from: "../../node_modules/@fontsource-variable/fraunces/files/fraunces-latin-wght-italic.woff2",
        to: "dist/canvas-fonts",
      },
      {
        from: "../../node_modules/@fontsource-variable/plus-jakarta-sans/files/plus-jakarta-sans-latin-wght-normal.woff2",
        to: "dist/canvas-fonts",
      },
      {
        from: "../../node_modules/@fontsource-variable/plus-jakarta-sans/files/plus-jakarta-sans-latin-wght-italic.woff2",
        to: "dist/canvas-fonts",
      },
      {
        from: "../../node_modules/@fontsource-variable/geist/files/geist-latin-wght-normal.woff2",
        to: "dist/canvas-fonts",
      },
      {
        from: "../../node_modules/@fontsource-variable/geist-mono/files/geist-mono-latin-wght-normal.woff2",
        to: "dist/canvas-fonts",
      },
      // The offline library kit's files and the licences each carries, read
      // beside the server and matched to their pins (`CANVAS_LIBRARY_KIT`)
      // before a running page names them. A test holds this list to the pins.
      { from: "../../node_modules/three/build/three.core.js", to: "dist/canvas-kit" },
      { from: "../../node_modules/three/build/three.module.js", to: "dist/canvas-kit" },
      { from: "../../node_modules/three/LICENSE", to: "dist/canvas-kit/licenses/three" },
      { from: "../../node_modules/d3/dist/d3.min.js", to: "dist/canvas-kit" },
      { from: "../../node_modules/d3/LICENSE", to: "dist/canvas-kit/licenses/d3" },
      {
        from: "../../node_modules/delaunator/LICENSE",
        to: "dist/canvas-kit/licenses/d3/delaunator",
      },
      {
        from: "../../node_modules/robust-predicates/LICENSE",
        to: "dist/canvas-kit/licenses/d3/robust-predicates",
      },
      { from: "../../node_modules/animejs/dist/bundles/anime.umd.min.js", to: "dist/canvas-kit" },
      { from: "../../node_modules/animejs/LICENSE.md", to: "dist/canvas-kit/licenses/animejs" },
      { from: "../../node_modules/react/cjs/react.production.js", to: "dist/canvas-kit" },
      { from: "../../node_modules/scheduler/cjs/scheduler.production.js", to: "dist/canvas-kit" },
      { from: "../../node_modules/react-dom/cjs/react-dom.production.js", to: "dist/canvas-kit" },
      {
        from: "../../node_modules/react-dom/cjs/react-dom-client.production.js",
        to: "dist/canvas-kit",
      },
      { from: "../../node_modules/react/LICENSE", to: "dist/canvas-kit/licenses/react" },
      { from: "../../node_modules/react-dom/LICENSE", to: "dist/canvas-kit/licenses/react-dom" },
      { from: "../../node_modules/scheduler/LICENSE", to: "dist/canvas-kit/licenses/scheduler" },
      { from: "../../node_modules/reveal.js/dist/reveal.js", to: "dist/canvas-kit" },
      { from: "../../node_modules/reveal.js/dist/reveal.css", to: "dist/canvas-kit" },
      { from: "../../node_modules/reveal.js/LICENSE", to: "dist/canvas-kit/licenses/reveal.js" },
    ],
  },
  // These entry points are copied by content hash into private host storage.
  // Build each as its own complete file: neither node_modules nor a shared
  // chunk remains beside it after relocation.
  {
    ...runtime,
    clean: false,
    deps: { alwaysBundle: [MEDIATION_STANDALONE_RUNTIME_PATTERN], onlyBundle: false },
    entry: { linuxMediationWorker: "src/process/linuxMediationWorker.ts" },
  },
  {
    ...runtime,
    clean: false,
    deps: { alwaysBundle: [MEDIATION_STANDALONE_RUNTIME_PATTERN], onlyBundle: false },
    entry: { linuxMediationSupervisor: "src/process/linuxMediationSupervisor.ts" },
  },
  // The workflow worker is copied alone into each activation's scratch
  // folder and run from there, so it is one complete file as well.
  {
    ...runtime,
    clean: false,
    deps: { alwaysBundle: [MEDIATION_STANDALONE_RUNTIME_PATTERN], onlyBundle: false },
    entry: {
      scriptedWorkflowWorker: "src/scriptedWorkflows/worker/scriptedWorkflowWorkerMain.ts",
    },
  },
  // Isolated read-only helper for managed 1Password Service Account reads.
  // Built as its own file so spawning it never loads server chunks; only
  // `@1password/sdk` stays external (staged with its WASM module).
  {
    ...runtime,
    clean: false,
    deps: {
      alwaysBundle: [SERVER_INTERNAL_RUNTIME_PATTERN],
      neverBundle: ["@1password/sdk"],
      onlyBundle: false,
    },
    entry: {
      managedOnePasswordHelper: "src/managedOnePasswordHelper.ts",
    },
  },
]);
