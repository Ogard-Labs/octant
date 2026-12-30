import { randomBytes } from "node:crypto";
import type { WorktreeMenu } from "./applicationMenu";
import { WORKTREE_SCHEME } from "./worktreeFrontendPolicy";
import type { WorktreeBuild, WorktreeSnapshot } from "./worktreeSnapshot";

export interface WorktreeTarget {
  readonly origin: string;
  readonly build: WorktreeBuild;
  readonly snapshot: WorktreeSnapshot;
}

type Transition = "select" | "reload" | "restore";

/** replace commits the host rotation and retires only the previous renderer.
 * Navigation starts separately, after the recovery deadline has been armed. */
interface WorktreePort<W> {
  readonly canChange: (window: W) => boolean;
  readonly choose: (window: W) => Promise<WorktreeBuild | undefined>;
  readonly prepare: (window: W, reason: Transition) => Promise<boolean>;
  readonly interrupted: (window: W) => boolean;
  readonly held: (window: W) => boolean;
  readonly release: (window: W) => void;
  readonly confirm: (window: W, reason: Transition, build: WorktreeBuild) => Promise<boolean>;
  readonly emergency: (window: W) => Promise<boolean>;
  readonly replace: (window: W, target: WorktreeTarget | undefined) => Promise<W>;
  readonly navigate: (window: W, target: WorktreeTarget | undefined) => Promise<void>;
  readonly notify: (window: W) => void;
  readonly failed: (window: W) => void;
}

/**
 * One instance per logical window. Every callback carries the *physical*
 * window that created it. An old timer, watcher, close or readiness reply
 * cannot act on a newer page, including another preview of the same build.
 */
export class WorktreePreview<W> {
  readonly #port: WorktreePort<W>;
  #window: W;
  #target: WorktreeTarget | undefined;
  #pending: WorktreeSnapshot | undefined;
  #stop: (() => void) | undefined;
  #timer: ReturnType<typeof setTimeout> | undefined;
  #epoch = 0;
  #busy = false;
  #rotating = false;
  #closed = false;
  #recovering = false;
  #recoverPending = false;
  #asking = false;

  constructor(window: W, port: WorktreePort<W>) {
    this.#window = window;
    this.#port = port;
  }

  get busy(): boolean {
    return this.#busy || this.#rotating;
  }
  get previewing(): boolean {
    return this.#target !== undefined;
  }

  menu(window: W): WorktreeMenu | undefined {
    if (this.#closed || this.#window !== window) return undefined;
    if (!this.#target) return { kind: "bundled", select: () => void this.select(window) };
    return {
      kind: "preview",
      name: this.#target.build.name,
      newBuild: this.#pending !== undefined,
      reload: () => void this.reload(window),
      restore: () => void this.restore(window),
    };
  }

  ready(window: W): void {
    if (window !== this.#window) return;
    clearTimeout(this.#timer);
    this.#timer = undefined;
  }

  closed(window: W): void {
    if (window !== this.#window || this.#closed) return;
    this.#closed = true;
    this.#recoverPending = false;
    this.#epoch++;
    this.ready(window);
    this.#stop?.();
    this.#stop = undefined;
    void this.#target?.build.close().catch(() => undefined);
    this.#target = undefined;
    this.#pending = undefined;
  }

  select(window: W): Promise<void> {
    return this.#change(window, "select");
  }
  reload(window: W): Promise<void> {
    return this.#change(window, "reload");
  }

  async restore(window: W): Promise<void> {
    if (this.#closed || this.#window !== window || !this.#target || this.#rotating || this.#asking)
      return;
    const interrupted = this.#port.interrupted(window);
    if (!this.#busy && !interrupted) {
      if (!this.#live(window)) return this.#port.failed(window);
      return this.#change(window, "restore");
    }
    // The user chose Restore again during a renderer question that might
    // never end. A second native question is the only way to override it.
    this.#asking = true;
    try {
      if (
        !(await this.#port.emergency(window).catch(() => false)) ||
        this.#closed ||
        this.#window !== window ||
        this.#rotating
      )
        return;
      if (interrupted && this.#port.interrupted(window)) this.#port.release(window);
      await this.recover(window);
    } finally {
      this.#asking = false;
    }
  }

  #live(window: W): boolean {
    return !this.#closed && window === this.#window && this.#port.canChange(window);
  }

  async #change(window: W, reason: Transition): Promise<void> {
    if (this.busy || !this.#live(window) || (reason === "select") === this.previewing) return;
    const epoch = ++this.#epoch;
    this.#busy = true;
    const active = () => epoch === this.#epoch && this.#live(window);
    let chosen: WorktreeBuild | undefined;
    let held = false;
    try {
      if (reason === "select") chosen = await this.#port.choose(window);
      const build = chosen ?? this.#target?.build;
      if (!active() || !build) return;
      const snapshot = reason === "restore" ? undefined : (this.#pending ?? (await build.load()));
      if (!active()) return;
      held = await this.#port.prepare(window, reason);
      if (!held || !active() || !(await this.#port.confirm(window, reason, build)) || !active())
        return;
      if (snapshot && !(await build.isCurrent())) {
        if (this.previewing) await this.recover(window);
        else if (active()) this.#port.failed(window);
        return;
      }
      if (!active() || !this.#port.held(window)) return;
      await this.#switch(
        window,
        snapshot && {
          origin: WORKTREE_SCHEME + "://" + randomBytes(24).toString("hex"),
          build,
          snapshot,
        },
      );
    } catch {
      if (active()) this.#port.failed(window);
    } finally {
      if (epoch === this.#epoch) {
        this.#busy = false;
        if (held && this.#window === window) this.#port.release(window);
      }
      this.resume();
      if (chosen && chosen !== this.#target?.build) await chosen.close().catch(() => undefined);
    }
  }

  /** Resume after a cancelled quit or after the owned host has re-registered this window. */
  resume(): void {
    if (this.#recoverPending && !this.#rotating && this.#live(this.#window)) {
      void this.recover(this.#window);
    }
  }

  /** Failures have exactly one destination. The bundled page never enters
   * this recovery path, even if loading that page also fails. */
  async recover(window: W): Promise<void> {
    if (this.#closed || this.#window !== window || !this.#target || this.#recovering) return;
    if (this.#rotating || !this.#live(window)) {
      this.#recoverPending = true;
      return;
    }
    this.#recoverPending = false;
    this.#recovering = true;
    this.#epoch++;
    this.#busy = true;
    this.ready(window);
    try {
      await this.#switch(window, undefined);
    } catch {
      if (!this.#closed && window === this.#window) {
        this.#port.release(window);
        if (this.#live(window)) this.#port.failed(window);
        else this.#recoverPending = true;
      }
    } finally {
      this.#busy = false;
      this.#recovering = false;
    }
  }

  async #switch(previous: W, target: WorktreeTarget | undefined): Promise<void> {
    this.#rotating = true;
    let next: W;
    try {
      next = await this.#port.replace(previous, target);
    } finally {
      this.#rotating = false;
    }
    this.ready(previous);
    this.#stop?.();
    this.#stop = undefined;
    const old = this.#target;
    if (old && old.build !== target?.build) void old.build.close().catch(() => undefined);
    this.#recoverPending = false;
    this.#window = next;
    this.#target = target;
    if (!target || !old || this.#pending?.generation === target.snapshot.generation)
      this.#pending = undefined;
    if (!this.#live(next)) {
      this.closed(next);
      return;
    }
    const failed = () => {
      if (target) void this.recover(next);
      else if (this.#live(next)) this.#port.failed(next);
    };
    try {
      if (target) {
        this.#timer = setTimeout(failed, 10_000);
        this.#stop = target.build.watch((snapshot) => {
          if (this.#window !== next || this.#closed) return;
          this.#pending = snapshot.generation === target.snapshot.generation ? undefined : snapshot;
          this.#port.notify(next);
        }, failed);
      }
      this.#port.notify(next);
      void this.#port.navigate(next, target).catch(failed);
    } catch {
      failed();
    }
  }
}
