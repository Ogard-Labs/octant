import { randomUUID } from "node:crypto";
import type {
  ArtifactRoute,
  ArtifactRoutingView,
  ArtifactRoutingCommand,
  ArtifactTarget,
} from "@octant/contracts/artifact-rules";
import {
  artifactPath,
  artifactRouteKey,
  effectiveArtifactFormat,
  matchArtifactRoute,
  validArtifactLayout,
} from "@octant/domain/artifact-route-policy";
import { LocalStorageError, statLocal, writeLocal } from "../storage/local/localStorage";
import { StorageOnlineFailure } from "../storage/providers";
import type { ArtifactStoragePort } from "./artifactStoragePort";
import type { ArtifactSource, ArtifactContents } from "./artifactDeliveryRender";
import {
  artifactDigest,
  ArtifactDeliveryJournal,
  type ApprovedRule,
  type DeliveryOutcome,
} from "./artifactDeliveryJournal";

export class DeliveryRefusal extends Error {}
interface Options {
  readonly journal: ArtifactDeliveryJournal;
  readonly storage: ArtifactStoragePort;
  readonly projects: () => ArtifactRoutingView["projects"];
  readonly artifacts: () => ReadonlyArray<ArtifactSource>;
}
interface ReviewedTarget {
  readonly previous: string | undefined;
  readonly path: string;
  readonly createOnly: boolean;
}
interface Review {
  readonly windowId: string;
  readonly expires: number;
  readonly approved: ApprovedRule;
  readonly version: number;
  readonly file?: {
    readonly source: ArtifactSource;
    readonly targets: ReadonlyMap<ArtifactTarget, ReviewedTarget>;
  };
}
function calendarDay(createdAt: string): string {
  const time = new Date(createdAt);
  return [time.getFullYear(), time.getMonth() + 1, time.getDate()]
    .map((value) => String(value).padStart(2, "0"))
    .join("-");
}
type Sample = Pick<
  ArtifactSource,
  "id" | "sequence" | "title" | "createdAt" | "projectId" | "kind" | "originalExtension"
>;
function extension(source: Sample, target: ArtifactTarget): string | undefined {
  const format = effectiveArtifactFormat(target.format, source.kind);
  if (format === "original") return source.originalExtension;
  return format === "markdown" ? "md" : format === "bundle" ? "octant.json" : format;
}

/** Delivery has no delete operation and cannot add authority to a thread. */
export class ArtifactDeliveryService {
  readonly #options: Options;
  readonly #journal: ArtifactDeliveryJournal;
  readonly #reviews = new Map<string, Review>();
  readonly #active = new Map<string, Promise<void>>();
  constructor(options: Options) {
    this.#options = options;
    this.#journal = options.journal;
  }

  async ready(): Promise<void> {
    await this.#options.storage.ready?.();
  }

  view(): ArtifactRoutingView {
    return {
      version: this.#journal.version,
      rules: this.#journal.rules.map((r) => r.rule),
      destinations: this.#options.storage.listArtifactDestinations(),
      projects: this.#options.projects(),
      artifacts: this.#options.artifacts().map((source) => {
        const approved = this.#matching(source);
        return {
          id: source.id,
          name: source.title,
          kind: source.kind,
          projectId: source.projectId,
          unsaved: !!approved?.rule.enabled && this.#remaining(approved, source).length > 0,
        };
      }),
      receipts: this.#journal.receipts(),
    };
  }

  async execute(
    command: ArtifactRoutingCommand,
    windowId: string,
    admitted: () => boolean = () => true,
  ): Promise<ArtifactRoutingView> {
    if (!admitted()) throw new DeliveryRefusal("Storage access ended.");
    const { version } = command;
    this.#checkVersion(version);
    const rules = [...this.#journal.rules];
    if (command.kind === "pause" || command.kind === "remove") {
      const current = rules[command.index];
      if (!current) throw new DeliveryRefusal("Review the updated storage rules first.");
      if (command.kind === "remove") rules.splice(command.index, 1);
      else rules[command.index] = { ...current, rule: { ...current.rule, enabled: false } };
      this.#journal.save(version, rules);
      return this.view();
    }
    if (command.kind === "confirm") {
      const review = this.#reviews.get(command.id);
      this.#reviews.delete(command.id);
      if (
        !review ||
        review.windowId !== windowId ||
        review.expires <= Date.now() ||
        review.version !== version
      )
        throw new DeliveryRefusal("Review this destination again before saving.");
      if (review.file) {
        const { source: file, targets } = review.file;
        if (
          !file.authorized() ||
          !this.#options.artifacts().some((a) => a.id === file.id && a.version === file.version)
        )
          throw new DeliveryRefusal("The selected artifact changed. Review its latest version.");
        await this.#send(
          { ...file, authorized: () => admitted() && file.authorized() },
          review.approved,
          targets,
        );
      } else {
        const approved = review.approved;
        const current = await this.#approve(approved.rule, admitted);
        if (JSON.stringify(current.bindings) !== JSON.stringify(approved.bindings))
          throw new DeliveryRefusal("A folder or its audience changed. Review it again.");
        const index = rules.findIndex(
          (r) => artifactRouteKey(r.rule) === artifactRouteKey(approved.rule),
        );
        if (index >= 0) rules[index] = approved;
        else rules.push(approved);
        if (rules.length > 64) throw new DeliveryRefusal("Remove a rule before adding another.");
        if (!admitted() || review.expires <= Date.now())
          throw new DeliveryRefusal("Review this destination again before saving.");
        this.#journal.save(version, rules);
      }
      return this.view();
    }
    let approved: ApprovedRule;
    let file: ArtifactSource | undefined;
    if (command.kind === "review") {
      approved = await this.#approve(command.rule, admitted);
    } else if (command.kind === "review-file") {
      file = this.#options.artifacts().find((a) => a.id === command.artifactId);
      const selected = rules[command.index];
      if (
        !selected ||
        !file ||
        !file.authorized() ||
        !selected.rule.enabled ||
        this.#matching(file) !== selected ||
        !this.#remaining(selected, file).length
      )
        throw new DeliveryRefusal("Select an eligible artifact for this manual rule.");
      approved = selected;
    } else throw new DeliveryRefusal("Unsupported action.");
    if (!admitted()) throw new DeliveryRefusal("Storage access ended.");
    this.#checkVersion(version);
    const { rule } = approved;
    const example = file ?? this.#options.artifacts().find((a) => a.id === rule.artifactId);
    const kind = rule.kind ?? "document";
    const sample: Sample = example ?? {
      id: "example",
      kind,
      title: "Report",
      sequence: 1,
      projectId: rule.projectId ?? null,
      createdAt: new Date().toISOString(),
      ...(kind === "video"
        ? { originalExtension: "mp4" }
        : kind === "image"
          ? { originalExtension: "png" }
          : {}),
    };
    const warnings = new Set<string>();
    const paths: string[] = [];
    const targets = new Map<ArtifactTarget, ReviewedTarget>();
    if (rule.enabled) {
      for (const target of file ? this.#remaining(approved, file) : rule.targets) {
        const dest = this.#destination(target);
        const path = this.#location(sample, target);
        if (file) {
          if (!path)
            throw new DeliveryRefusal("This format cannot represent the selected artifact.");
          const binding = approved.bindings[rule.targets.indexOf(target)];
          if (!binding) throw new DeliveryRefusal("Review this destination again before saving.");
          const key = this.#deliveryKey(file, target, binding);
          const previous = this.#journal.latest(key);
          const verified = this.#journal.verified(key);
          const createOnly =
            target.cadence === "latest" &&
            ((previous?.outcome?.status === "conflict" && !previous.intent.numbered) ||
              (!!verified && verified.intent.location !== artifactDigest(path)));
          if (createOnly)
            warnings.add(
              "The file or its name changed. Octant can start a new copy only if the reviewed name is free. Move any existing file aside first.",
            );
          targets.set(target, { previous: previous?.intent.operation, path, createOnly });
        }
        paths.push(dest.name + " / " + (path ?? "Choose a supported format"));
        warnings.add(
          dest.online
            ? "Recipients with inherited access may see each upload. Delivery pauses if access changes."
            : "Anyone with folder access may see these files. Your sync client handles uploads separately.",
        );
        if (target.format === "auto")
          warnings.add(
            "Documents use DOCX, workbooks XLSX and editable presentations PPTX. Static graphics use PDF, plans and code use Markdown. Generated media keeps its original format. Unsupported or ambiguous content stays in Octant.",
          );
        if (target.format === "bundle")
          warnings.add(
            "Octant bundles include the definition and provenance, including Project, host and author identifiers.",
          );
        if (["csv", "xlsx", "pptx"].includes(target.format))
          warnings.add(
            "Only the selected format’s workbook or presentation is saved. CSV requires one sheet.",
          );
        if (["html", "markdown"].includes(target.format))
          warnings.add("Reading copies omit interactive controls and embedded media.");
        if (target.cadence === "latest")
          warnings.add(
            "Each verified update replaces the previous copy. External changes pause updates.",
          );
      }
    } else warnings.add("This prevents less specific rules from saving the matching artifacts.");
    if (!file)
      warnings.add(
        rule.keepMirror
          ? "Existing file mirroring will continue."
          : "Existing file mirroring is turned off for matching new versions.",
      );
    const id = randomUUID();
    for (const [key, item] of this.#reviews)
      if (item.expires <= Date.now() || item.windowId === windowId) this.#reviews.delete(key);
    if (this.#reviews.size >= 8)
      throw new DeliveryRefusal("There are too many open storage reviews.");
    this.#reviews.set(id, {
      windowId,
      approved,
      expires: Date.now() + 120000,
      version,
      ...(file ? { file: { source: file, targets } } : {}),
    });
    return { ...this.view(), review: { id, paths, warnings: [...warnings] } };
  }

  #checkVersion(version: number): void {
    if (version !== this.#journal.version)
      throw new DeliveryRefusal("Settings changed in another window. Reload and review again.");
  }
  #destination(target: ArtifactTarget) {
    const dest = this.#options.storage
      .listArtifactDestinations()
      .find((d) => d.id === target.id && d.generation === target.generation);
    if (!dest) throw new DeliveryRefusal("Reconnect this destination and review it again.");
    return dest;
  }
  async #binding(target: ArtifactTarget) {
    const dest = this.#destination(target);
    const storage = this.#options.storage;
    if (dest.online) {
      if (target.layout || target.cadence === "latest")
        throw new DeliveryRefusal(
          "Use versioned files in the selected online folder or choose a sync folder for grouping and replacement.",
        );
      const audience = await storage.artifactAudience?.(target.id, target.generation);
      if (!audience || !storage.createArtifact)
        throw new DeliveryRefusal("Access could not be verified. Choose a sync folder instead.");
      return { online: true as const, audience, binding: artifactDigest(audience) };
    }
    const root = await storage.resolveArtifactRoot(target.id, target.generation);
    if (!root) throw new DeliveryRefusal("The destination folder is unavailable.");
    return { online: false as const, root, binding: artifactDigest(root.identity) };
  }
  async #approve(rule: ArtifactRoute, admitted: () => boolean): Promise<ApprovedRule> {
    const bindings: string[] = [];
    if (rule.targets.some((target) => !validArtifactLayout(target.layout)))
      throw new DeliveryRefusal("Choose a relative folder without reserved names or traversal.");
    if (rule.enabled) {
      if (rule.projectId && !this.#options.projects().some((p) => p.id === rule.projectId))
        throw new DeliveryRefusal("Choose an active Project.");
      if (
        rule.artifactId &&
        !this.#options
          .artifacts()
          .some((a) => a.id === rule.artifactId && (a.projectId !== null || rule.includeUnfiled))
      )
        throw new DeliveryRefusal(
          "Choose an eligible artifact. Include threads without a Project if it has none.",
        );
      for (const target of rule.targets) {
        const { binding } = await this.#binding(target);
        if (!admitted()) throw new DeliveryRefusal("Storage access ended.");
        if (bindings.includes(binding))
          throw new DeliveryRefusal("Choose a separate destination for each copy.");
        bindings.push(binding);
      }
    }
    return { rule, bindings };
  }
  #matching(source: ArtifactSource) {
    const matched = matchArtifactRoute(
      this.#journal.rules.map((r) => r.rule),
      source,
    );
    return this.#journal.rules.find((r) => r.rule === matched);
  }
  #date(source: Sample): string {
    return this.#journal.date(source.id) ?? calendarDay(source.createdAt);
  }
  #location(source: Sample, target: ArtifactTarget) {
    const project =
      source.projectId === null
        ? undefined
        : this.#options.projects().find((p) => p.id === source.projectId)?.name;
    const ext = extension(source, target);
    if (!ext) return undefined;
    return artifactPath({
      kind: source.kind,
      layout: target.layout,
      title: source.title,
      extension: ext,
      date: this.#date(source),
      ...(project ? { project } : {}),
      suffix: "oct-" + artifactDigest(source.id).slice(0, 14),
      ...(target.cadence === "latest" ? {} : { sequence: source.sequence }),
    });
  }

  /** Start only for a newly committed, locally authored version. Replay never calls this. */
  committed(source: ArtifactSource): {
    readonly keepMirror: boolean;
    readonly finished: Promise<void>;
  } {
    const approved = this.#matching(source);
    if (!approved || !source.authorized()) return { keepMirror: true, finished: Promise.resolve() };
    return {
      keepMirror: approved.rule.keepMirror,
      finished: approved.rule.enabled ? this.#send(source, approved) : Promise.resolve(),
    };
  }
  #deliveryKey(source: ArtifactSource, target: ArtifactTarget, binding: string): string {
    const format = effectiveArtifactFormat(target.format, source.kind);
    return artifactDigest(JSON.stringify([source.id, binding, target.layout, format]));
  }

  // An old item, including a commit interrupted before scheduling, is available for
  // explicit review. Looking at this list never dispatches or replays an upload.
  #remaining(approved: ApprovedRule, source: ArtifactSource): ReadonlyArray<ArtifactTarget> {
    return approved.rule.targets.filter((target, index) => {
      const binding = approved.bindings[index];
      if (!binding) return false;
      return this.#journal.canDeliver(this.#deliveryKey(source, target, binding), source, true);
    });
  }

  async #send(
    source: ArtifactSource,
    approved: ApprovedRule,
    reviewed?: ReadonlyMap<ArtifactTarget, ReviewedTarget>,
  ): Promise<void> {
    const version = this.#journal.version;
    await Promise.all(
      approved.rule.targets.map(async (target, index) => {
        const review = reviewed?.get(target);
        if (reviewed ? !review : target.cadence === "manual") return;
        const binding = approved.bindings[index];
        if (!binding) return;
        const key = this.#deliveryKey(source, target, binding);
        const pending = this.#active.get(key) ?? Promise.resolve();
        const next = pending
          .catch(() => undefined)
          .then(() => this.#deliver(source, version, target, binding, key, review));
        this.#active.set(key, next);
        try {
          await next;
        } finally {
          if (this.#active.get(key) === next) this.#active.delete(key);
        }
      }),
    );
  }
  async #deliver(
    source: ArtifactSource,
    ruleVersion: number,
    target: ArtifactTarget,
    binding: string,
    key: string,
    review?: ReviewedTarget,
  ) {
    const destinationCurrent = () =>
      this.#options.storage
        .listArtifactDestinations()
        .some((d) => d.id === target.id && d.generation === target.generation);
    const allowed = () =>
      this.#journal.version === ruleVersion && source.authorized() && destinationCurrent();
    if (
      review &&
      (review.previous !== this.#journal.latest(key)?.intent.operation ||
        review.path !== this.#location(source, target))
    )
      throw new DeliveryRefusal("This destination changed. Review it again before saving.");
    if (!this.#journal.canDeliver(key, source, !!review)) return;
    const operation = randomUUID();
    const verified = target.cadence === "latest" ? this.#journal.verified(key) : undefined;
    let expected: string | undefined;
    const format = effectiveArtifactFormat(target.format, source.kind);
    let bytes: ArtifactContents | undefined;
    let claimed = false;
    let attemptingClaim = false;
    let dispatched = false;
    let path: string | undefined;
    let status: DeliveryOutcome["status"] = "unavailable";
    let revision: string | undefined;
    const claim = () =>
      this.#journal.claim(
        {
          operation,
          source: source.id,
          version: source.version,
          sequence: source.sequence,
          ruleVersion,
          destination: target.id,
          target: key,
          part: format ?? "unavailable",
          date: this.#date(source),
          location: artifactDigest(path ?? ""),
          numbered: target.cadence !== "latest",
          payload:
            bytes && !(bytes instanceof Uint8Array) ? bytes.sha256 : artifactDigest(bytes ?? ""),
          ...(expected ? { expected } : {}),
        },
        !!review,
      );
    try {
      await this.ready();
      if (!allowed()) return;
      path = review?.path ?? this.#location(source, target);
      if (!format || !path) {
        status = "unsupported";
        return;
      }
      const selected = await this.#binding(target);
      if (selected.binding !== binding || !allowed()) {
        status = "paused";
        return;
      }
      if (verified && !review?.createOnly) {
        expected = verified.outcome?.revision;
        if (!expected || verified.intent.location !== artifactDigest(path)) {
          status = "conflict";
          return;
        }
      }
      bytes = await source.render(format, selected.online);
      if (
        !bytes ||
        (selected.online && (!(bytes instanceof Uint8Array) || bytes.length > 8 * 1024 * 1024))
      ) {
        status = "unsupported";
        return;
      }
      if (!allowed()) {
        status = "paused";
        return;
      }
      attemptingClaim = true;
      claimed = claim();
      if (!claimed) return;
      if (selected.online) {
        const storage = this.#options.storage;
        if (!(bytes instanceof Uint8Array) || !storage.createArtifact || !allowed()) return;
        if (
          (await storage.artifactAudience?.(target.id, target.generation)) !== selected.audience ||
          !allowed()
        ) {
          status = "paused";
          return;
        }
        dispatched = true;
        const saved = await storage.createArtifact(
          target.id,
          target.generation,
          path,
          bytes,
          allowed,
          selected.audience,
        );
        status = "unconfirmed";
        if (
          !destinationCurrent() ||
          (await storage.artifactAudience?.(target.id, target.generation)) !== selected.audience ||
          !destinationCurrent()
        )
          return;
        revision = artifactDigest(JSON.stringify([saved.ref, saved.revision]));
        status = "saved-online";
      } else {
        const current = expected ? await statLocal(selected.root, path, allowed) : undefined;
        if (expected && current?.revision !== expected) {
          status = "conflict";
          return;
        }
        if (!allowed()) {
          status = "paused";
          return;
        }
        const saved = await writeLocal(selected.root, path, bytes, current, allowed, {
          onDispatch: () => {
            dispatched = true;
          },
          mayVerify: destinationCurrent,
        });
        revision = saved.revision;
        status = "saved-local";
      }
    } catch (error) {
      if (attemptingClaim && !claimed) throw error;
      if (status === "unconfirmed") return;
      if (error instanceof StorageOnlineFailure) {
        status =
          error.reason === "conflict" || error.reason === "unconfirmed"
            ? error.reason
            : "unavailable";
      } else if (claimed && error instanceof LocalStorageError && error.code === "conflict") {
        status = "conflict";
      } else if (error instanceof LocalStorageError && error.code === "denied") {
        // The final permission check can refuse publication after dispatch.
        // Once installed, writeLocal reports verification failures as unconfirmed.
        status = "unavailable";
      } else status = dispatched ? "unconfirmed" : "unavailable";
    } finally {
      if (bytes && !(bytes instanceof Uint8Array)) await bytes.body.cancel().catch(() => undefined);
      if (!attemptingClaim && ruleVersion === this.#journal.version) claimed = claim();
      if (claimed) this.#journal.finish({ operation, status, ...(revision ? { revision } : {}) });
    }
  }
}
