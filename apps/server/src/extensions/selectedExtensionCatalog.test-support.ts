import { randomUUID } from "node:crypto";
import { chmod, mkdir, mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Schema } from "effect";
import { decodeWindowId, type WorkThread } from "@octant/contracts";
import type { ExtensionSelection } from "@octant/contracts/extensions";
import { ExtensionProviderFamily, ExtensionSource } from "@octant/contracts/extensions";
import { LOCAL_HOST_ID } from "@octant/contracts/host";
import { resolveDraftExtensionReference } from "@octant/plugin-host";
import { AGENT_PLUGINS_PLUGIN_SCHEMA } from "@octant/plugin-host/agent-plugins";
import { Journal } from "../persistence/journal";
import { applyMigrations, MIGRATIONS } from "../persistence/migrations";
import { createPhase1RuntimeRegistries } from "../persistence/runtimeRegistry";
import { openSqlite, type SqliteConnection } from "../persistence/sqlitePort";
import { normalizeAgentPluginPackage } from "./agentPluginIngestion";
import {
  ExtensionActivationService,
  createLocalExtensionActivationPolicy,
} from "./extensionActivationService";
import { buildCatalogs, createStoredExtensionMaterialLoader } from "./extensionChatResolver";
import { ExtensionLifecycleService, NOOP_EXTENSION_SUPERVISOR } from "./extensionLifecycleService";
import { ExtensionPackageStore } from "./extensionPackageStore";
import { inspectExtensionPackage } from "./packageInspector";
import { loadPluginDirectory } from "./pluginDirectoryLoader";
import { createSelectedExtensionResolver } from "./selectedExtensions";

const NOW = "2026-11-07T12:00:00.000Z";

/**
 * A real extension catalog for tests: one installed plugin with a skill, kept by
 * the real lifecycle service over a real journal and package store, and the
 * real selected-extension resolver over it. A test changes trust, enablement or
 * installation through the lifecycle service, as the person would.
 */
export interface WorkExtensionCatalog {
  /** The resolver the host builds, reading this catalog. */
  readonly resolve: ReturnType<typeof createSelectedExtensionResolver>;
  /** The skill's draft selection, made against the thread's catalog. */
  readonly selection: ExtensionSelection;
  readonly windowId: ReturnType<typeof decodeWindowId>;
  readonly distrust: () => Promise<void>;
  readonly disable: () => Promise<void>;
  readonly uninstall: () => Promise<void>;
  /** Installs and trusts a second, unrelated plugin, which moves the catalog on. */
  readonly installAnother: () => Promise<void>;
  readonly close: () => Promise<void>;
}

/** A local plugin package holding one skill, inspected as installing it would. */
async function inspectSkillPlugin(root: string, name: string, skill: string) {
  const packageRoot = join(root, name);
  await mkdir(join(packageRoot, "skills", skill), { recursive: true });
  await writeFile(
    join(packageRoot, "plugin.json"),
    JSON.stringify({
      $schema: AGENT_PLUGINS_PLUGIN_SCHEMA,
      name,
      version: "1.0.0",
      license: "MIT",
    }),
  );
  await writeFile(
    join(packageRoot, "skills", skill, "SKILL.md"),
    `---\nname: ${skill}\ndescription: Review a change.\n---\nUse the synthetic checklist.`,
  );
  const loaded = await loadPluginDirectory(packageRoot);
  return inspectExtensionPackage(
    normalizeAgentPluginPackage({
      source: Schema.decodeUnknownSync(ExtensionSource)({
        kind: "local-folder",
        sourceRef: `test-work-extension-${name}`,
      }),
      format: "directory",
      archiveBytes: loaded.archiveBytes,
      entries: loaded.entries.map((entry) => {
        if (entry.kind === "other") throw new Error("Unexpected fixture file.");
        return { ...entry, kind: entry.kind };
      }),
      appVersion: "0.1.0",
      platform: process.platform,
    }),
  );
}

async function removeOwned(root: string): Promise<void> {
  await chmod(root, 0o700);
  for (const entry of await readdir(root, { withFileTypes: true })) {
    if (entry.isDirectory()) await removeOwned(join(root, entry.name));
    else await chmod(join(root, entry.name), 0o600);
  }
  await rm(root, { recursive: true, force: true });
}

export async function createWorkExtensionCatalog(
  thread: WorkThread,
): Promise<WorkExtensionCatalog> {
  const root = await mkdtemp(join(tmpdir(), "octant-work-extension-"));
  let connection: SqliteConnection | undefined;
  try {
    const inspection = await inspectSkillPlugin(root, "review-tools", "review");
    connection = openSqlite(join(root, "journal.sqlite3"));
    applyMigrations(connection, MIGRATIONS, () => NOW);
    const registries = createPhase1RuntimeRegistries();
    const journal = new Journal({
      connection,
      registry: registries.events,
      projections: registries.projections,
      clock: () => NOW,
    });
    const store = new ExtensionPackageStore({ dataDirectory: root, uuid: randomUUID });
    await store.initialize();
    const lifecycle = new ExtensionLifecycleService({
      connection,
      journal,
      store,
      supervisor: NOOP_EXTENSION_SUPERVISOR,
      uuid: randomUUID,
      clock: () => NOW,
    });
    await lifecycle.install(inspection);
    const activation = new ExtensionActivationService({
      policy: createLocalExtensionActivationPolicy({
        project: () => ({ allowed: true, revision: 1 }),
        thread: () => ({ allowed: true, revision: 1 }),
      }),
      catalogStatus: () => "available",
      compatibility: () => true,
    });
    const providerFamily = Schema.decodeUnknownSync(ExtensionProviderFamily)("openai-compatible");
    const reviewToolsId = lifecycle.snapshot().packages[0]?.extensionId;
    const installed = () => {
      const pkg = lifecycle
        .snapshot()
        .packages.find((candidate) => String(candidate.extensionId) === String(reviewToolsId));
      if (pkg === undefined) throw new Error("Expected installed package.");
      return pkg;
    };
    await lifecycle.setSourceTrust({
      extensionId: installed().extensionId,
      expectedStateVersion: installed().stateVersion,
      trusted: true,
    });
    await lifecycle.setPluginDesired({
      extensionId: installed().extensionId,
      expectedStateVersion: installed().stateVersion,
      desired: true,
    });
    for (const component of installed().components) {
      await lifecycle.setComponentDesired({
        extensionId: installed().extensionId,
        expectedStateVersion: installed().stateVersion,
        componentId: component.component.id,
        desired: true,
      });
    }
    const scope = {
      hostId: LOCAL_HOST_ID,
      mode: "work" as const,
      projectId: thread.projectId,
      threadId: String(thread.id),
      providerFamily,
    };
    const effective = activation.resolve(lifecycle.snapshot(), { scope });
    const catalog = buildCatalogs(lifecycle.snapshot(), effective, {
      mode: "work",
      threadId: String(thread.id),
      projectId: String(thread.projectId),
      threadVersion: 1,
      providerInstanceId: thread.providerInstanceId,
      modelId: thread.modelId,
    }).addressing;
    const selected = resolveDraftExtensionReference("@review-tools", catalog, "test");
    if (selected.kind !== "selected") {
      throw new Error(`Expected a selectable plugin: ${JSON.stringify(selected)}`);
    }
    const resolve = createSelectedExtensionResolver({
      snapshot: async () => lifecycle.snapshot(),
      resolveEffectiveState: (snapshot, query) => activation.resolve(snapshot, query),
      currentEffectiveState: (query) => activation.resolve(lifecycle.snapshot(), query),
      currentSnapshot: () => lifecycle.snapshot(),
      providerFamily: () => providerFamily,
      materialLoader: createStoredExtensionMaterialLoader(store),
    });
    const open = connection;
    return {
      resolve,
      selection: selected.selection,
      windowId: decodeWindowId(randomUUID()),
      distrust: async () => {
        await lifecycle.setSourceTrust({
          extensionId: installed().extensionId,
          expectedStateVersion: installed().stateVersion,
          trusted: false,
        });
      },
      disable: async () => {
        await lifecycle.setPluginDesired({
          extensionId: installed().extensionId,
          expectedStateVersion: installed().stateVersion,
          desired: false,
        });
      },
      uninstall: async () => {
        await lifecycle.uninstall(installed().extensionId);
      },
      installAnother: async () => {
        await lifecycle.install(await inspectSkillPlugin(root, "other-tools", "other"));
        const other = lifecycle
          .snapshot()
          .packages.find((pkg) => String(pkg.extensionId) !== String(reviewToolsId));
        if (other === undefined) throw new Error("Expected the second package.");
        await lifecycle.setSourceTrust({
          extensionId: other.extensionId,
          expectedStateVersion: other.stateVersion,
          trusted: true,
        });
      },
      close: async () => {
        open.close();
        await removeOwned(root);
      },
    };
  } catch (error) {
    connection?.close();
    await removeOwned(root);
    throw error;
  }
}
