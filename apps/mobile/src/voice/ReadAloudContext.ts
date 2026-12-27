import { createContext } from "react";

/**
 * What a reply's action row needs to offer Read aloud. The context is provided
 * only while the host reports read-aloud ready for this device, or while a
 * reply is being read, so a reply offers nothing anywhere else.
 */
export interface ReadAloudContextValue {
  /** The message being read, or fetched for reading, if any. */
  readonly activeKey?: string;
  readonly state: "loading" | "speaking" | "paused" | undefined;
  readonly speak: (messageKey: string, text: string) => void;
  readonly pause: () => void;
  readonly resume: () => void;
  readonly stop: () => void;
}

export const ReadAloudContext = createContext<ReadAloudContextValue | undefined>(undefined);
