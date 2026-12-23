import type { ConnectHostAsking } from "@octant/contracts/octant-connect";
import { useContext } from "react";
import { WindowNoticeContext } from "../shell/windowNotice";
import { connectSignedOutWords } from "./connectWindowWords";
import type { ConnectHost } from "./useConnectHost";

/**
 * The answers that sign a device or this computer out, or let this computer
 * in. What came of one is said as a notice wherever the question stood, since
 * its row is gone with the answer. Each resolves to why it was not done, for
 * the place that asked.
 */
export interface ConnectAnswers {
  /** Not mine: the request ends, and the sign-in with it. */
  readonly decline: (asking: ConnectHostAsking) => Promise<string | undefined>;
  /** Whether the person typed this computer's code on another one. */
  readonly confirm: (code: string, typed: boolean) => Promise<string | undefined>;
}

export function useConnectAnswers({ run }: ConnectHost): ConnectAnswers {
  const say = useContext(WindowNoticeContext);
  return {
    decline: async ({ joinId, name }) => {
      const { refused } = await run({ kind: "decline", joinId });
      if (refused === undefined) {
        say?.({
          title: `The new ${name} is signed out`,
          detail: "If you never signed it in, someone else did. Check who can open your mail.",
          tone: "warning",
        });
      }
      return refused;
    },
    confirm: async (code, typed) => {
      const outcome = await run({ kind: "confirm", code, matches: typed });
      if (typed) {
        if (outcome.refused === undefined) {
          say?.({
            title: "This computer is accepted",
            detail: "Your computers now connect to each other by themselves.",
            tone: "success",
          });
        }
        return outcome.refused;
      }
      // Its key is gone here even when Octant Connect or the list could not be told.
      const signedOut = outcome.status !== undefined && outcome.status.signedIn === undefined;
      if (outcome.refused !== undefined && !signedOut) return outcome.refused;
      const left = connectSignedOutWords(outcome);
      say?.({
        title: "This computer is signed out",
        detail: `${left === undefined ? "" : `${left} `}Someone else may have answered for you. Check who can open your mail, then sign in again.`,
        tone: "warning",
      });
      return undefined;
    },
  };
}
