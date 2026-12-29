import {
  ARTIFACT_MIRROR_AGGREGATE_TYPE,
  ARTIFACT_MIRROR_EVENT_NAMES,
  decodeArtifactMirrorCommand,
  decodeArtifactMirrorReceipt,
  decodeArtifactMirrorResult,
  decodeArtifactMirrorSettings,
  decodeArtifactMirrorView,
  type ArtifactMirrorCommitOutcome,
  type ArtifactMirrorDestination,
  type ArtifactMirrorProjectStatus,
  type ArtifactMirrorReceipt,
  type ArtifactMirrorRefusal,
  type ArtifactMirrorResult,
  type ArtifactMirrorSettings,
  type ArtifactMirrorView,
} from "@octant/contracts/artifact-mirror";
import type {
  CanvasId,
  CanvasVersion,
  EventActor,
  ProjectId,
  UtcTimestamp,
} from "@octant/contracts";
import {
  artifactBundlePaths,
  decideArtifactReimport,
  decideMirrorWrite,
  isSameArtifactDestination,
  mirrorCommitMessage,
  mirrorRefusalText,
  reimportRefusalText,
  resolveArtifactDestination,
} from "@octant/domain";
import { basename, dirname, join, resolve } from "node:path";
import { buildArtifactBundle, readArtifactBundle } from "./artifactBundle";

/**
 * Writing artifacts out, and taking an edited one back in.
 *
 * The journal is what an artifact is; this service keeps a copy of it on disk
 * for the tools that cannot read a journal. Everything it writes is derived,
 * and the single path back — re-import — appends a version rather than
 * replacing one, which is why nothing here can express "overwrite".
 */

export interface ArtifactMirrorFilePort {
  /**
   * Write one file, creating parent directories. Absolute path. Every folder
   * created and the file written must be inside `root`, the canonical root
   * the path was composed from; anything else is refused.
   */
  readonly write: (absolutePath: string, contents: string, root: string) => Promise<void>;
  /**
   * Read one file back, or report that it cannot be read. A file that does
   * not resolve inside `root`, the canonical root it was written under, is
   * refused.
   */
  readonly read: (absolutePath: string, root: string) => Promise<string | undefined>;
  /**
   * Remove a file the mirror previously wrote and no longer produces, from
   * inside `root`, the canonical root it was written under.
   */
  readonly remove: (absolutePath: string, root: string) => Promise<void>;
  /** Canonicalize a root, or report that it cannot be reached. */
  readonly resolveRoot: (absolutePath: string) => Promise<string | undefined>;
  /**
   * Create a folder destination that does not exist yet, refusing when a
   * folder above it is no longer at its own real path. Optional: a port
   * without it leaves a missing folder unavailable, as before.
   */
  readonly ensureRoot?: (absolutePath: string) => Promise<void>;
}

export interface ArtifactMirrorProjectPort {
  readonly read: (
    projectId: string,
  ) => { readonly name: string; readonly checkoutRoot?: string } | undefined;
}

export interface ArtifactMirrorServiceDependencies {
  readonly files: ArtifactMirrorFilePort;
  /** The artifact as the journal has it right now, for the staleness check. */
  readonly currentVersion: (canvasId: CanvasId) => CanvasVersion | undefined;
  readonly projects: ArtifactMirrorProjectPort;
  /** Whether reaching outside a bound root is approved right now. */
  readonly outsideRootApproved: (destination: ArtifactMirrorDestination) => boolean;
  /** Whether the thread that owns this artifact is read-only. */
  readonly planMode: (version: CanvasVersion) => boolean;
  /** Whether somebody else has written in this artifact through a share. */
  readonly writtenByOthers?: (canvasId: CanvasId) => boolean;
  /** Appends a version, through the same path any other revision takes. */
  readonly appendVersionFromBundle: (input: {
    readonly canvasId: CanvasId;
    readonly definition: unknown;
    readonly actor?: EventActor;
  }) =>
    | { readonly kind: "accepted"; readonly versionId: string }
    | { readonly kind: "denied"; readonly message: string };
  /**
   * Commit the files just written into a repository destination.
   *
   * Optional: a host without it reports auto-commit unavailable rather than
   * being unusable, and writing the working tree is unaffected either way.
   */
  readonly commitMirroredFiles?: (input: {
    readonly checkoutRoot: string;
    readonly paths: ReadonlyArray<string>;
    readonly message: string;
  }) => Promise<ArtifactMirrorCommitOutcome>;
  readonly journal: {
    readonly append: (input: {
      readonly aggregateType: string;
      readonly aggregateId: string;
      readonly eventName: string;
      readonly payload: unknown;
      readonly expectedVersion?: number;
      readonly actor?: EventActor;
    }) => void;
    /** One page of an aggregate's frames, oldest first; how settings survive a restart. */
    readonly replay: (input: {
      readonly aggregateId: string;
      readonly afterVersion: number;
      readonly limit: number;
    }) => ReadonlyArray<{
      readonly aggregateVersion: number;
      readonly eventName: string;
      readonly payload: unknown;
    }>;
    /**
     * One page of every artifact's receipt frames, in journal order, after
     * `afterSequence`; how each Project's latest outcome survives a restart.
     */
    readonly replayReceipts: (input: {
      readonly afterSequence: number;
      readonly limit: number;
    }) => ReadonlyArray<{ readonly sequence: number; readonly payload: unknown }>;
  };
  readonly clock: () => UtcTimestamp;
  /**
   * Told when a receipt could not be journaled. The files were already written
   * and the version already committed, so neither is unwound; this is how "no
   * receipt exists" is distinguishable from "nothing happened". It carries the
   * failure's name only, never the destination or the payload.
   */
  readonly receiptNotJournaled?: (failure: {
    readonly reason: "receipt-not-journaled";
    readonly canvasId: string;
    readonly versionId: string;
    readonly error: string;
  }) => void;
  /**
   * Where files go before anyone has chosen: `<default folder>/Artifacts`.
   * Read per use so a change to the default folder moves the next write.
   * Once a person sets any mirror setting, their fallback is the fallback
   * and this is no longer consulted. Absent means `internal-only`.
   */
  readonly defaultFallback?: () => ArtifactMirrorDestination;
}

/**
 * The one aggregate every settings change is journaled under. The journal
 * requires a UUID here, so the type name cannot stand in for it.
 */
const ARTIFACT_MIRROR_SETTINGS_AGGREGATE_ID = "0a1f0000-0000-4000-8000-000000000475";

const SETTINGS_REPLAY_BATCH_SIZE = 1_000;
const RECEIPT_REPLAY_BATCH_SIZE = 1_000;

const INITIAL_SETTINGS = {
  kind: "artifact-mirror-settings" as const,
  fallback: { kind: "internal-only" as const },
  overrides: [],
  autoCommit: false,
  version: 0,
};

export class ArtifactMirrorService {
  readonly #dependencies: ArtifactMirrorServiceDependencies;
  #settings: ArtifactMirrorSettings;
  /**
   * What was last written for each artifact: the root it went under and the
   * paths relative to it. Both halves are kept because the receipt names
   * relative paths while cleanup and re-import have to open real ones.
   */
  readonly #lastWrite = new Map<
    string,
    { readonly root: string; readonly paths: ReadonlyArray<string> }
  >();
  /**
   * The newest journaled receipt that judged each Project's destination.
   *
   * A refusal was recorded only in the journal, so a folder that stopped
   * resolving to its stored real path stopped mirroring with nothing on
   * screen. Kept here, rebuilt from the journal at startup, so the settings
   * read can say which Projects are not being written and why.
   */
  readonly #latestByProject = new Map<string, ArtifactMirrorReceipt>();

  constructor(dependencies: ArtifactMirrorServiceDependencies) {
    this.#dependencies = dependencies;
    this.#settings = decodeArtifactMirrorSettings({
      ...INITIAL_SETTINGS,
      updatedAt: dependencies.clock(),
    });
    this.#replaySettings();
    this.#replayReceipts();
  }

  #replayReceipts(): void {
    let afterSequence = 0;
    for (;;) {
      const batch = this.#dependencies.journal.replayReceipts({
        afterSequence,
        limit: RECEIPT_REPLAY_BATCH_SIZE,
      });
      for (const frame of batch) {
        afterSequence = frame.sequence;
        const payload = frame.payload;
        if (typeof payload !== "object" || payload === null || !("receipt" in payload)) continue;
        try {
          this.#recordProjectOutcome(decodeArtifactMirrorReceipt(payload.receipt));
        } catch {
          // A receipt that no longer decodes says nothing about the Project now.
        }
      }
      if (batch.length < RECEIPT_REPLAY_BATCH_SIZE) break;
    }
  }

  /**
   * Keep a receipt as its Project's latest outcome when it judged the
   * destination. A Plan-mode refusal is about the thread, not the folder, and
   * a refusal journaled before reasons were recorded may have been one, so
   * neither replaces what the destination last did.
   */
  #recordProjectOutcome(receipt: ArtifactMirrorReceipt): void {
    if (receipt.projectId === null) return;
    if (receipt.outcome === "refused" && receipt.reason === undefined) return;
    if (receipt.reason === "plan-mode-is-read-only" || receipt.reason === "written-by-others") {
      return;
    }
    this.#latestByProject.set(String(receipt.projectId), receipt);
  }

  /**
   * Rebuild the settings from the journal, oldest frame to newest.
   *
   * Without this a restarted host started at version 0: the person's
   * destination was forgotten and their next change was refused as a
   * concurrency conflict. The next change names the journal's head version,
   * so the settings always carry it. When the newest frame no longer decodes,
   * the last one that does is kept at the head version rather than a choice
   * nobody made; the journal stays authoritative.
   */
  #replaySettings(): void {
    let afterVersion = 0;
    let latest: ArtifactMirrorSettings | undefined;
    for (;;) {
      const batch = this.#dependencies.journal.replay({
        aggregateId: ARTIFACT_MIRROR_SETTINGS_AGGREGATE_ID,
        afterVersion,
        limit: SETTINGS_REPLAY_BATCH_SIZE,
      });
      for (const frame of batch) {
        afterVersion = frame.aggregateVersion;
        if (frame.eventName !== ARTIFACT_MIRROR_EVENT_NAMES.settingChanged) continue;
        const payload = frame.payload;
        if (typeof payload !== "object" || payload === null || !("settings" in payload)) continue;
        try {
          latest = decodeArtifactMirrorSettings(payload.settings);
        } catch {
          // Kept from the last frame that decodes, below.
        }
      }
      if (batch.length < SETTINGS_REPLAY_BATCH_SIZE) break;
    }
    if (afterVersion === 0) return;
    this.#settings =
      latest !== undefined && latest.version === afterVersion
        ? latest
        : decodeArtifactMirrorSettings({
            ...(latest ?? { ...INITIAL_SETTINGS, updatedAt: this.#dependencies.clock() }),
            version: afterVersion,
          });
  }

  /**
   * The settings in effect. Until someone chooses, the fallback is the host
   * default rather than the journal's empty record, so what the Settings page
   * shows is where the files actually go.
   */
  settings(): ArtifactMirrorSettings {
    const defaultFallback = this.#dependencies.defaultFallback;
    if (this.#settings.version !== 0 || defaultFallback === undefined) return this.#settings;
    return { ...this.#settings, fallback: defaultFallback() };
  }

  /**
   * The settings in effect and each Project's latest outcome for the
   * destination it uses now. An outcome recorded for another destination is
   * left out, so choosing a folder again clears a refusal at once rather than
   * after the next revision; so is a Project that no longer exists.
   */
  view(): ArtifactMirrorView {
    const settings = this.settings();
    const projects: ArtifactMirrorProjectStatus[] = [];
    for (const [projectId, receipt] of this.#latestByProject) {
      const project = this.#dependencies.projects.read(projectId);
      if (project === undefined || receipt.projectId === null) continue;
      const override = settings.overrides.find(
        (candidate) => String(candidate.projectId) === projectId,
      );
      const destination = override?.destination ?? settings.fallback;
      if (!isSameArtifactDestination(destination, receipt.destination)) continue;
      projects.push({
        projectId: receipt.projectId,
        projectName: project.name,
        source: override === undefined ? "host" : "project",
        destination,
        outcome: receipt.outcome,
        ...(receipt.reason === undefined ? {} : { reason: receipt.reason }),
        ...(receipt.detail === undefined ? {} : { detail: receipt.detail }),
        observedAt: receipt.observedAt,
      });
    }
    return decodeArtifactMirrorView({ settings, projects });
  }

  async execute(commandInput: unknown, actor?: EventActor): Promise<ArtifactMirrorResult> {
    const command = decodeArtifactMirrorCommand(commandInput);
    if (command.kind === "reimport-artifact-from-file") return this.#reimport(command, actor);

    // Measured before anything else so the version check and the journal
    // append below run with no await between them.
    const destination =
      "destination" in command ? await this.#chosenDestination(command.destination) : undefined;
    if (command.expectedVersion !== this.#settings.version) {
      return this.#refused("stale-version", "The mirror settings changed since you read them.");
    }
    // The effective fallback, so a first override does not quietly journal
    // the empty record's `internal-only` in place of the host default.
    const fallback =
      command.kind === "set-artifact-mirror-fallback" && destination !== undefined
        ? destination
        : this.settings().fallback;
    const overrides = this.#nextOverrides(command, destination);
    const requestedAutoCommit =
      command.kind === "set-artifact-mirror-auto-commit"
        ? command.autoCommit
        : this.#settings.autoCommit;
    // Committing needs somewhere to commit. Asking for it without a repository
    // is refused rather than stored, and taking the last repository away turns
    // it off with the destination rather than leaving a setting that does
    // nothing and surprises someone the next time a repository appears.
    const commitsSomewhere =
      fallback.kind === "project-repository" ||
      overrides.some((override) => override.destination.kind === "project-repository");
    if (
      command.kind === "set-artifact-mirror-auto-commit" &&
      command.autoCommit &&
      !commitsSomewhere
    ) {
      return this.#refused(
        "commit-needs-repository",
        "Auto-commit needs a Project that mirrors into its repository.",
      );
    }
    const next = decodeArtifactMirrorSettings({
      kind: "artifact-mirror-settings",
      fallback,
      overrides,
      autoCommit: requestedAutoCommit && commitsSomewhere,
      version: this.#settings.version + 1,
      updatedAt: this.#dependencies.clock(),
    });
    this.#dependencies.journal.append({
      aggregateType: ARTIFACT_MIRROR_AGGREGATE_TYPE,
      aggregateId: ARTIFACT_MIRROR_SETTINGS_AGGREGATE_ID,
      eventName: ARTIFACT_MIRROR_EVENT_NAMES.settingChanged,
      expectedVersion: this.#settings.version,
      payload: { settings: next },
      ...(actor === undefined ? {} : { actor }),
    });
    this.#settings = next;
    return decodeArtifactMirrorResult({ kind: "mirror-settings", settings: next });
  }

  /**
   * Materialize one committed revision.
   *
   * Never throws to its caller: a revision already happened, and a file that
   * could not be written is reported as a receipt rather than by unwinding a
   * version. Every outcome — including doing nothing — is journaled, so "why is
   * there no file" is answerable.
   */
  async materialize(version: CanvasVersion): Promise<ArtifactMirrorReceipt> {
    const provenance = version.definition.provenance;
    // The mirror files artifacts by Project: its destination is chosen per
    // Project and its folder is named after one. A Canvas owned by a Chat
    // thread outside every Project has neither, so it is not mirrored, and
    // the receipt says so rather than filing it under a Project it lacks.
    if (provenance.projectId === null) {
      return this.#receipt(
        version,
        this.settings().fallback,
        [],
        "skipped",
        "This artifact belongs to a text conversation outside a Project, so it is not mirrored.",
      );
    }
    const projectId = String(provenance.projectId);
    const destination = resolveArtifactDestination(this.settings(), projectId);
    const project = this.#dependencies.projects.read(projectId);

    // Folder creation is itself a write. Check permission independently of
    // availability, then recheck after each asynchronous lookup.
    const decide = (destinationRootResolved: boolean) =>
      decideMirrorWrite({
        destination,
        destinationRootResolved,
        projectBindsRepository: project?.checkoutRoot !== undefined,
        outsideRootApproved: this.#dependencies.outsideRootApproved(destination),
        planMode: this.#dependencies.planMode(version),
        ...(this.#dependencies.writtenByOthers === undefined
          ? {}
          : { writtenByOthers: this.#dependencies.writtenByOthers(version.canvasId) }),
      });
    const decision = decide(true);
    if (decision.decision === "skip") {
      return this.#receipt(
        version,
        destination,
        [],
        "skipped",
        "Mirroring is off for this Project.",
      );
    }
    if (decision.decision === "refuse") {
      return this.#refusedReceipt(version, destination, decision.reason);
    }

    const root = await this.#resolveDestinationRoot(
      destination,
      project?.checkoutRoot,
      () => decide(true).decision === "write",
    );
    const current = decide(root !== undefined);
    if (current.decision === "refuse") {
      return this.#refusedReceipt(version, destination, current.reason);
    }
    const paths = artifactBundlePaths(
      {
        canvasId: String(version.canvasId),
        title: version.definition.title,
        mode: provenance.mode,
        projectName: project?.name ?? "project",
      },
      destination,
    );
    if (paths === undefined || root === undefined) {
      return this.#refusedReceipt(version, destination, "destination-unavailable");
    }

    const files = buildArtifactBundle(version);
    const written: string[] = [];
    try {
      await this.#dependencies.files.write(`${root}/${paths.bundle}`, files.bundle, root);
      written.push(paths.bundle);
      for (const sidecar of paths.sidecars) {
        await this.#dependencies.files.write(
          `${root}/${sidecar.path}`,
          sidecar.format === "md" ? files.markdown : files.svg,
          root,
        );
        written.push(sidecar.path);
      }
    } catch {
      return this.#receipt(
        version,
        destination,
        [],
        "failed",
        "The mirrored files could not be written.",
      );
    }

    // A renamed artifact writes under a new name; the old one is removed rather
    // than left behind as a second, stale copy of the same document.
    const previous = this.#lastWrite.get(String(version.canvasId));
    for (const stale of previous?.paths ?? []) {
      if (previous?.root === root && written.includes(stale)) continue;
      const staleRoot = previous?.root ?? root;
      await this.#dependencies.files
        .remove(`${staleRoot}/${stale}`, staleRoot)
        .catch(() => undefined);
    }
    this.#lastWrite.set(String(version.canvasId), { root, paths: written });

    const commit = await this.#commit(destination, root, written, version.definition.title);
    return this.#receipt(version, destination, written, "written", undefined, commit);
  }

  /**
   * Commit what was just written, when the person asked for that.
   *
   * Only a repository destination can be committed, and only with the setting
   * on: writing the working tree and committing it are separate acts, and the
   * default leaves the second one to the person. A commit that cannot be made
   * is reported, never retried into something the user did not ask for, and
   * nothing here can push.
   */
  async #commit(
    destination: ArtifactMirrorDestination,
    root: string,
    paths: ReadonlyArray<string>,
    title: string,
  ): Promise<ArtifactMirrorCommitOutcome> {
    if (!this.#settings.autoCommit || destination.kind !== "project-repository") {
      return { status: "not-requested" };
    }
    const commit = this.#dependencies.commitMirroredFiles;
    if (commit === undefined) return { status: "refused", reason: "commit-unavailable" };
    try {
      return await commit({ checkoutRoot: root, paths, message: mirrorCommitMessage(title) });
    } catch {
      return { status: "refused", reason: "commit-unavailable" };
    }
  }

  async #reimport(
    command: {
      readonly canvasId: CanvasId;
      readonly expectedVersionId: string;
    },
    actor?: EventActor,
  ): Promise<ArtifactMirrorResult> {
    const current = this.#dependencies.currentVersion(command.canvasId);
    if (current === undefined) {
      return this.#refused("file-missing", reimportRefusalText("file-missing"));
    }
    const known = this.#lastWrite.get(String(command.canvasId));
    const relativeBundle = known?.paths[0];
    if (known === undefined || relativeBundle === undefined) {
      return this.#refused("file-missing", reimportRefusalText("file-missing"));
    }
    const bundlePath = `${known.root}/${relativeBundle}`;
    const text = await this.#dependencies.files.read(bundlePath, known.root).catch(() => undefined);
    const parsed = text === undefined ? undefined : readArtifactBundle(text);
    const decision = decideArtifactReimport({
      canvasId: String(command.canvasId),
      // The journal's answer, not the caller's, is what makes this a real
      // staleness check rather than a comparison of a value with itself.
      currentVersionId: String(current.versionId),
      expectedVersionId: String(command.expectedVersionId),
      file:
        text === undefined
          ? { status: "missing" }
          : parsed === undefined
            ? { status: "read", bundleForCanvasId: undefined, changed: false }
            : {
                status: "read",
                bundleForCanvasId: parsed.header.canvasId,
                // What the file says now against what the artifact says now.
                // Comparing version ids would call an edited file unchanged
                // whenever the editor left the header alone, which is exactly
                // what a person editing the blocks does.
                changed: JSON.stringify(parsed.definition) !== JSON.stringify(current.definition),
              },
    });
    if (decision.decision === "refuse") {
      return this.#refused(decision.reason, reimportRefusalText(decision.reason));
    }
    const appended = this.#dependencies.appendVersionFromBundle({
      canvasId: command.canvasId,
      definition: parsed?.definition,
      ...(actor === undefined ? {} : { actor }),
    });
    if (appended.kind === "denied") {
      return this.#refused("file-not-a-bundle", appended.message);
    }
    this.#dependencies.journal.append({
      aggregateType: ARTIFACT_MIRROR_AGGREGATE_TYPE,
      aggregateId: String(command.canvasId),
      eventName: ARTIFACT_MIRROR_EVENT_NAMES.reimported,
      payload: { canvasId: command.canvasId, versionId: appended.versionId, path: bundlePath },
      ...(actor === undefined ? {} : { actor }),
    });
    return decodeArtifactMirrorResult({
      kind: "artifact-reimported",
      canvasId: command.canvasId,
      versionId: appended.versionId,
    });
  }

  async #resolveDestinationRoot(
    destination: ArtifactMirrorDestination,
    checkoutRoot: string | undefined,
    canCreate: () => boolean,
  ): Promise<string | undefined> {
    if (destination.kind === "internal-only") return undefined;
    if (destination.kind === "global-folder") {
      // The folder is stored by its real path, as the export folder is, and
      // must still resolve to exactly that path. Resolving it afresh and
      // writing wherever it led meant a folder inside a checkout, swapped for
      // a link to a host folder, received every write the mirror then
      // confined to it. A folder that has gone is created on demand, since
      // the person (or the host default) named it; the port refuses to create
      // it under a folder that is no longer at its own real path.
      const files = this.#dependencies.files;
      const stored = destination.canonicalRoot;
      let resolved = await files.resolveRoot(stored);
      if (resolved === undefined && canCreate()) {
        await files.ensureRoot?.(stored).catch(() => undefined);
        resolved = await files.resolveRoot(stored);
      }
      return resolved === stored ? stored : undefined;
    }
    return checkoutRoot === undefined
      ? undefined
      : this.#dependencies.files.resolveRoot(checkoutRoot);
  }

  /**
   * A chosen folder destination, by its real path.
   *
   * Every later use requires the folder to resolve to the stored path, so the
   * person may name it through a link or with a trailing separator and still
   * have it work. A folder that does not exist yet keeps the real path of its
   * nearest existing ancestor followed by the names still to be created.
   */
  async #chosenDestination(
    destination: ArtifactMirrorDestination,
  ): Promise<ArtifactMirrorDestination> {
    if (destination.kind !== "global-folder") return destination;
    const chosen = resolve(destination.canonicalRoot);
    const missing: string[] = [];
    let candidate = chosen;
    for (;;) {
      const real = await this.#dependencies.files.resolveRoot(candidate).catch(() => undefined);
      if (real !== undefined) return { ...destination, canonicalRoot: join(real, ...missing) };
      const parent = dirname(candidate);
      if (parent === candidate) return { ...destination, canonicalRoot: chosen };
      missing.unshift(basename(candidate));
      candidate = parent;
    }
  }

  #nextOverrides(
    command: { readonly kind: string; readonly projectId?: ProjectId },
    destination: ArtifactMirrorDestination | undefined,
  ): ArtifactMirrorSettings["overrides"] {
    const others = this.#settings.overrides.filter(
      (override) => String(override.projectId) !== String(command.projectId ?? ""),
    );
    if (
      command.kind === "set-artifact-mirror-override" &&
      command.projectId !== undefined &&
      destination !== undefined
    ) {
      return [...others, { projectId: command.projectId, destination }];
    }
    if (command.kind === "clear-artifact-mirror-override") return others;
    return this.#settings.overrides;
  }

  #refusedReceipt(
    version: CanvasVersion,
    destination: ArtifactMirrorDestination,
    reason: ArtifactMirrorRefusal,
  ): ArtifactMirrorReceipt {
    return this.#receipt(
      version,
      destination,
      [],
      "refused",
      mirrorRefusalText(reason),
      undefined,
      reason,
    );
  }

  #receipt(
    version: CanvasVersion,
    destination: ArtifactMirrorDestination,
    paths: ReadonlyArray<string>,
    outcome: ArtifactMirrorReceipt["outcome"],
    detail?: string,
    commit: ArtifactMirrorCommitOutcome = { status: "not-requested" },
    reason?: ArtifactMirrorRefusal,
  ): ArtifactMirrorReceipt {
    const receipt = decodeArtifactMirrorReceipt({
      canvasId: version.canvasId,
      versionId: version.versionId,
      projectId: version.definition.provenance.projectId,
      destination,
      paths,
      outcome,
      ...(reason === undefined ? {} : { reason }),
      commit,
      ...(detail === undefined ? {} : { detail }),
      observedAt: this.#dependencies.clock(),
    });
    try {
      this.#dependencies.journal.append({
        aggregateType: ARTIFACT_MIRROR_AGGREGATE_TYPE,
        aggregateId: String(version.canvasId),
        eventName: ARTIFACT_MIRROR_EVENT_NAMES.written,
        payload: { receipt },
      });
      this.#recordProjectOutcome(receipt);
    } catch (error) {
      this.#dependencies.receiptNotJournaled?.({
        reason: "receipt-not-journaled",
        canvasId: String(version.canvasId),
        versionId: String(version.versionId),
        error: errorName(error),
      });
    }
    return receipt;
  }

  #refused(
    reason: Extract<ArtifactMirrorResult, { readonly kind: "mirror-refused" }>["reason"],
    message: string,
  ): ArtifactMirrorResult {
    return decodeArtifactMirrorResult({ kind: "mirror-refused", reason, message });
  }
}

function errorName(error: unknown): string {
  if (typeof error === "object" && error !== null && "_tag" in error) return String(error._tag);
  return error instanceof Error ? error.name : "unknown";
}
