import { MOBILE_COPY } from "../copy";

export interface InboxEmptyState {
  readonly title: string;
  readonly body: string;
}

/**
 * With no computer on the phone there is nothing to count or compose against, so
 * the ways to bring one stand there instead. Undefined until the saved hosts have been
 * read, so a returning person never sees the first-run card flash.
 */
export function inboxEmptyState(input: {
  readonly hosts: ReadonlyArray<unknown>;
  readonly hostsLoaded: boolean;
}): InboxEmptyState | undefined {
  if (!input.hostsLoaded || input.hosts.length > 0) return undefined;
  return { title: MOBILE_COPY.homeNoComputerTitle, body: MOBILE_COPY.homeNoComputerBody };
}
