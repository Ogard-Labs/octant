import type { ReadAloudMode } from "@octant/domain";
import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import type { ReadAloudSnapshot, ReadAloudSpeakRequest } from "./readAloudController";
import {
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
  readonly silenceForTakeover: () => void;
  readonly setSpeed: (speed: number) => void;
  readonly setMode: (mode: ReadAloudMode) => void;
  readonly returnToOrigin: () => void;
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
 */
class LazyReadAloudController implements ReadAloudControllerHandle {
  readonly #listeners = new Set<() => void>();
  #inner: ReadAloudControllerHandle | undefined;
  #innerUnsubscribe: (() => void) | undefined;
  #loading: Promise<ReadAloudControllerHandle> | undefined;
  #unsubscribePrefs: (() => void) | undefined;
  #generation = 0;
  #disposed = false;
  #idleSnapshot: ReadAloudSnapshot;

  constructor() {
    const prefs = readReadAloudPreferences();
    this.#idleSnapshot = idleSnapshot(prefs.speed, prefs.mode);
    if (typeof window !== "undefined") {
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
  }

  subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    return () => {
      this.#listeners.delete(listener);
    };
  };

  snapshot = (): ReadAloudSnapshot => this.#inner?.snapshot() ?? this.#idleSnapshot;

  async speak(request: ReadAloudSpeakRequest): Promise<void> {
    if (this.#disposed) return;
    const gen = ++this.#generation;
    const controller = await this.#ensureInner();
    if (this.#disposed || gen !== this.#generation) return;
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

  silenceForTakeover(): void {
    this.#generation += 1;
    this.#inner?.silenceForTakeover();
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
    this.#disposed = true;
    this.#generation += 1;
    this.#unsubscribePrefs?.();
    this.#unsubscribePrefs = undefined;
    this.#innerUnsubscribe?.();
    this.#innerUnsubscribe = undefined;
    this.#inner?.dispose();
    this.#inner = undefined;
    this.#listeners.clear();
  }

  async #ensureInner(): Promise<ReadAloudControllerHandle> {
    if (this.#inner !== undefined) return this.#inner;
    if (this.#loading === undefined) {
      this.#loading = import("./readAloudController").then(({ ReadAloudController }) => {
        const instance = new ReadAloudController();
        if (this.#disposed) {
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
  useEffect(() => () => controller.dispose(), [controller]);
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
