import { createContext } from "react";

/**
 * The folder and checkout threads whose sidebar row says Failed, by thread id.
 * The Board's cards say only that a thread stopped, which a Stop the person
 * asked for does too, so the Inbox reads which of them failed here.
 */
export const FailedThreadsContext = createContext<ReadonlySet<string>>(new Set());
