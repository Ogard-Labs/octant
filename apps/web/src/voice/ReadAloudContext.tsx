import type { ReadAloudMode } from "@octant/domain";
import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import type { ReadAloudSnapshot, ReadAloudSpeakRequest } from "./readAloudController";
import {
  broadcastReadAloudForegroundClaim,
  createReadAloudWindowId,
  readReadAloudPreferences,
  subscribeReadAloudPreferences,
  writeReadAloudPreferences,
} from "./readAloudPreferences";

export interface ReadAloudOrigin {
  readonly label: string;
  readonly onReturn?: (() => void) | undefined;
}

export interface ReadAloudControllerHandle {
  readonly subscribe: (listener: () => void) => () => void;
  readonly snapshot: () => ReadAloudSnapshot;
  readonly speak: (request: ReadAloudSpeakRequest) => Promise<void>;
  readonly pause: () => void;
  readonly resume: () => void;
  readonly stop: () => void;
  readonly clearError: (sourceId?: string) => void;
  readonly silenceForTakeover: () => void;
  readonly setSpeed: (speed: number) => void;
  readonly setMode: (mode: ReadAloudMode) => void;
  readonly returnToOrigin: () => void;
  readonly attach: () => void;
  readonly detach: () => void;
  readonly dispose: () => void;
}

function idleSnapshot(speed: number, mode: ReadAloudMode): ReadAloudSnapshot {
  return {
    phase: "idle",
    sourceId: undefined,
    originLabel: undefined,
    canReturn: false,
    engine: undefined,
    mode,
    canSwitchMode: false,
    speed,
    segmentIndex: 0,
    segmentCount: 0,
    notice: undefined,
    error: undefined,
    errorSourceId: undefined,
  };
}

/**
 * Defers loading the playback controller, sentence splitter, brief formatter,
 * and system voice catalog until the person actually starts reading aloud.
 * Supports `attach` / `detach` so React StrictMode effect replays in
 * development never leave the shared controller permanently disposed.
 */
class LazyReadAloudController implements ReadAloudControllerHandle {
  readonly #windowId = createReadAloudWindowId();
  readonly #listeners = new Set<() => void>();
  #inner:
    | {
        readonly subscribe: (listener: () => void) => () => void;
        readonly snapshot: () => ReadAloudSnapshot;
        readonly speak: (request: ReadAloudSpeakRequest) => Promise<void>;
        readonly pause: () => void;
        readonly resume: () => void;
        readonly stop: () => void;
        readonly clearError: (sourceId?: string) => void;
        readonly silenceForTakeover: () => void;
        readonly setSpeed: (speed: number) => void;
        readonly setMode: (mode: ReadAloudMode) => void;
        readonly returnToOrigin: () => void;
        readonly dispose: () => void;
      }
    | undefined;
  #innerUnsubscribe: (() => void) | undefined;
  #loading:
    | Promise<{
        readonly subscribe: (listener: () => void) => () => void;
        readonly snapshot: () => ReadAloudSnapshot;
        readonly speak: (request: ReadAloudSpeakRequest) => Promise<void>;
        readonly pause: () => void;
        readonly resume: () => void;
        readonly stop: () => void;
        readonly clearError: (sourceId?: string) => void;
        readonly silenceForTakeover: () => void;
        readonly setSpeed: (speed: number) => void;
        readonly setMode: (mode: ReadAloudMode) => void;
        readonly returnToOrigin: () => void;
        readonly dispose: () => void;
      }>
    | undefined;
  #unsubscribePrefs: (() => void) | undefined;
  #generation = 0;
  #active = true;
  #idleSnapshot: ReadAloudSnapshot;

  constructor() {
    const prefs = readReadAloudPreferences();
    this.#idleSnapshot = idleSnapshot(prefs.speed, prefs.mode);
  }

  subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    return () => {
      this.#listeners.delete(listener);
    };
  };

  snapshot = (): ReadAloudSnapshot => this.#inner?.snapshot() ?? this.#idleSnapshot;

  attach(): void {
    this.#active = true;
    const prefs = readReadAloudPreferences();
    if (
      this.#inner === undefined &&
      (prefs.speed !== this.#idleSnapshot.speed || prefs.mode !== this.#idleSnapshot.mode)
    ) {
      this.#idleSnapshot = idleSnapshot(prefs.speed, prefs.mode);
      this.#notify();
    }
    this.#subscribePrefs();
  }

  detach(): void {
    this.#active = false;
    this.#generation += 1;
    this.#unsubscribePrefs?.();
    this.#unsubscribePrefs = undefined;
    this.#innerUnsubscribe?.();
    this.#innerUnsubscribe = undefined;
    this.#inner?.dispose();
    this.#inner = undefined;
    this.#loading = undefined;
  }

  async speak(request: ReadAloudSpeakRequest): Promise<void> {
    if (!this.#active) return;
    const gen = ++this.#generation;
    const controller = await this.#ensureInner();
    if (!this.#active || gen !== this.#generation) return;
    await controller.speak(request);
  }

  pause(): void {
    this.#inner?.pause();
  }

  resume(): void {
    this.#inner?.resume();
  }

  stop(): void {
    this.#generation += 1;
    this.#inner?.stop();
  }

  clearError(sourceId?: string): void {
    this.#inner?.clearError(sourceId);
  }

  silenceForTakeover(): void {
    this.#generation += 1;
    if (this.#inner !== undefined) {
      this.#inner.silenceForTakeover();
      return;
    }
    broadcastReadAloudForegroundClaim(this.#windowId);
  }

  setSpeed(speed: number): void {
    if (this.#inner !== undefined) {
      this.#inner.setSpeed(speed);
      return;
    }
    writeReadAloudPreferences({ speed });
  }

  setMode(mode: ReadAloudMode): void {
    if (this.#inner !== undefined) {
      this.#inner.setMode(mode);
      return;
    }
    writeReadAloudPreferences({ mode });
  }

  returnToOrigin(): void {
    this.#inner?.returnToOrigin();
  }

  dispose(): void {
    this.detach();
    this.#listeners.clear();
  }

  #subscribePrefs(): void {
    if (
      typeof window === "undefined" ||
      this.#inner !== undefined ||
      this.#unsubscribePrefs !== undefined
    ) {
      return;
    }
    this.#unsubscribePrefs = subscribeReadAloudPreferences(() => {
      if (this.#inner !== undefined) return;
      const next = readReadAloudPreferences();
      if (next.speed === this.#idleSnapshot.speed && next.mode === this.#idleSnapshot.mode) {
        return;
      }
      this.#idleSnapshot = idleSnapshot(next.speed, next.mode);
      this.#notify();
    });
  }

  async #ensureInner() {
    if (this.#inner !== undefined) return this.#inner;
    if (this.#loading === undefined) {
      const loadingPromise = import("./readAloudController").then(({ ReadAloudController }) => {
        const instance = new ReadAloudController(this.#windowId);
        if (!this.#active || this.#loading !== loadingPromise) {
          instance.dispose();
          return instance;
        }
        this.#inner = instance;
        this.#unsubscribePrefs?.();
        this.#unsubscribePrefs = undefined;
        this.#innerUnsubscribe = instance.subscribe(() => this.#notify());
        this.#notify();
        return instance;
      });
      this.#loading = loadingPromise;
    }
    return this.#loading;
  }

  #notify(): void {
    for (const listener of this.#listeners) listener();
  }
}

export function createReadAloudHandle(): ReadAloudControllerHandle {
  return new LazyReadAloudController();
}

const ReadAloudContext = createContext<ReadAloudControllerHandle | undefined>(undefined);
const ReadAloudOriginContext = createContext<ReadAloudOrigin | undefined>(undefined);

/**
 * Provides one foreground read-aloud owner for every transcript turn,
 * Navigator panel, settings voice sample, and composer dictation button inside
 * its subtree.
 */
export function ReadAloudProvider(props: { readonly children: ReactNode }) {
  const [controller] = useState<ReadAloudControllerHandle>(() => createReadAloudHandle());
  useEffect(() => {
    controller.attach();
    return () => controller.detach();
  }, [controller]);
  return <ReadAloudContext.Provider value={controller}>{props.children}</ReadAloudContext.Provider>;
}

/** Names the conversation or panel whose turns are rendered in this subtree. */
export function ReadAloudOriginProvider(props: {
  readonly origin: ReadAloudOrigin;
  readonly children: ReactNode;
}) {
  return (
    <ReadAloudOriginContext.Provider value={props.origin}>
      {props.children}
    </ReadAloudOriginContext.Provider>
  );
}

export function useReadAloudController(): ReadAloudControllerHandle | undefined {
  return useContext(ReadAloudContext);
}

export function useReadAloudOrigin(): ReadAloudOrigin | undefined {
  return useContext(ReadAloudOriginContext);
}
