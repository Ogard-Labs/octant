import {
  ExtensionClientFailure,
  type ExtensionClient,
} from "@octant/client-runtime/extension-client";
import type { McpServerConnection } from "@octant/contracts/extension-rpc";
import type { ExtensionSelection } from "@octant/contracts/extensions";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { McpServerSignInControl } from "../extensions/McpServerSignInControl";
import { samePollingData } from "../polling/samePollingData";
import { THREAD_ACTIVITY_RECOVERY_MS } from "../polling/ThreadActivityRevisions";
import { useVisibleRefresh } from "../polling/useVisibleRefresh";
import type { ComposerNoticeItem } from "../composer/ComposerNotice";
import type { McpSignInNoticeProps } from "./McpSignInNotice";
import "../styles/provider-settings.css";

/** How long "Signed in" stays, so a sign-in is seen to finish rather than inferred. */
const SIGNED_IN_NOTICE_MS = 6_000;

// A dismissal outlives a thread switch, which remounts this, and ends
// with the window or when the thread no longer waits on that sign-in.
const dismissed = new Set<string>();

const serverKey = (server: McpServerConnection) =>
  `${String(server.extensionId)}/${String(server.componentId)}`;

const serverLabel = (server: McpServerConnection) =>
  server.serverName === server.packageName
    ? server.serverName
    : `${server.packageName} · ${server.serverName}`;

export function McpSignInNotices(
  props: McpSignInNoticeProps & { readonly client: ExtensionClient; readonly threadId: string },
) {
  const { client, mode, threadId, turnActive } = props;
  const [servers, setServers] = useState<ReadonlyArray<McpServerConnection>>([]);
  const [signedIn, setSignedIn] = useState<string>();
  const [changes, setChanges] = useState(0);

  // Held as one string so a new array each render does not read again.
  const refused = props.receipts.filter((receipt) => receipt.selection === undefined);
  const selections = new Map<string, ExtensionSelection>();
  for (const selection of [
    ...props.receipts.flatMap((receipt) =>
      receipt.selection === undefined ? [] : [receipt.selection],
    ),
    ...props.selections,
    // A message already running is this turn, not the next one.
    ...(props.queued ?? []).flatMap((item) =>
      item.status === "accepted" ? [] : (item.payload?.extensionSelections ?? []),
    ),
  ])
    selections.set(JSON.stringify(selection), selection);
  const carried = JSON.stringify({
    selections: [...selections.values()].slice(0, 32),
    references: [...new Set(refused.map((receipt) => receipt.reference.slice(0, 256)))].slice(
      0,
      32,
    ),
  });
  // A name the composer refused while the server could not connect stays
  // refused in the draft; it is resolved again once the thread stops waiting
  // on that server's sign-in, wherever it finished. The host says which names
  // are each server's, so another server's names stay as they are.
  const latest = useRef({ refused, onResolveReference: props.onResolveReference });
  latest.current = { refused, onResolveReference: props.onResolveReference };
  const listed = useRef<ReadonlyMap<string, ReadonlyArray<string>>>(new Map());
  useEffect(() => {
    const now = new Map(servers.map((server) => [serverKey(server), server.references ?? []]));
    const names = new Set(
      [...listed.current].flatMap(([key, references]) => (now.has(key) ? [] : references)),
    );
    listed.current = now;
    for (const { reference } of latest.current.refused)
      if (names.has(reference.slice(0, 256))) void latest.current.onResolveReference(reference);
  }, [servers]);
  const refresh = useCallback(
    async (signal: AbortSignal) => {
      if (client.mcpServersAwaitingSignIn === undefined) return;
      const draft = JSON.parse(carried) as {
        readonly selections: ReadonlyArray<ExtensionSelection>;
        readonly references: ReadonlyArray<string>;
      };
      try {
        const listed = await client.mcpServersAwaitingSignIn({ mode, threadId, ...draft }, signal);
        if (signal.aborted) return;
        const waiting = new Set(listed.servers.map((server) => `${threadId}/${serverKey(server)}`));
        for (const key of dismissed)
          if (key.startsWith(`${threadId}/`) && !waiting.has(key)) dismissed.delete(key);
        setServers((current) =>
          samePollingData(current, listed.servers) ? current : listed.servers,
        );
      } catch (error) {
        // A host out of reach says nothing about the sign-in, and clearing
        // here would take a half-pasted address with it. A refusal does.
        if (
          !signal.aborted &&
          error instanceof ExtensionClientFailure &&
          error.category === "unauthorized"
        )
          setServers([]);
      }
    },
    [client, mode, threadId, carried],
  );
  // Read again when a turn starts or ends, and after a step of a sign-in.
  useVisibleRefresh(refresh, changes * 2 + (turnActive ? 1 : 0), THREAD_ACTIVITY_RECOVERY_MS);

  useEffect(() => {
    if (signedIn === undefined) return;
    const timer = window.setTimeout(() => setSignedIn(undefined), SIGNED_IN_NOTICE_MS);
    return () => window.clearTimeout(timer);
  }, [signedIn]);

  const notices = useMemo(() => {
    const waiting = servers
      .filter((server) => !dismissed.has(`${threadId}/${serverKey(server)}`))
      .map((server): ComposerNoticeItem => {
        const label = serverLabel(server);
        return {
          key: `mcp-sign-in:${serverKey(server)}`,
          tone: "warning",
          role: "status",
          label: `${label} needs sign-in`,
          title: `${label} needs sign-in`,
          text: "Once it is signed in, you can use it from the next message.",
          moreLabel: "Sign in",
          more: (
            <McpServerSignInControl
              client={client}
              componentId={String(server.componentId)}
              disabled={false}
              extensionId={String(server.extensionId)}
              knownToNeedSignIn
              onChanged={(view) => {
                if (view.kind === "signed-in") {
                  setSignedIn(label);
                  setServers((current) =>
                    current.filter((other) => serverKey(other) !== serverKey(server)),
                  );
                }
                setChanges((count) => count + 1);
              }}
            />
          ),
          onDismiss: () => {
            dismissed.add(`${threadId}/${serverKey(server)}`);
            // Only to say the rest without it; a dismissal asks the host nothing.
            setServers((current) => [...current]);
          },
        };
      });
    if (signedIn === undefined) return waiting;
    const done: ComposerNoticeItem = {
      key: "mcp-signed-in",
      tone: "neutral",
      transient: true,
      text: `Signed in to ${signedIn}. You can use it from the next message.`,
    };
    return [...waiting, done];
  }, [client, servers, signedIn, threadId]);

  const { onNotices } = props;
  useEffect(() => {
    onNotices(notices);
    return () => onNotices([]);
  }, [notices, onNotices]);
  return null;
}
