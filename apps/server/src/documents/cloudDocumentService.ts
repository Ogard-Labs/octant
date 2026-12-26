import { AsyncLocalStorage } from "node:async_hooks";
import { randomUUID } from "node:crypto";
import type {
  CloudDocumentContext,
  CloudDocumentEdit,
  CloudDocumentRequest,
  CloudDocumentRoots,
} from "@octant/contracts/cloud-documents";
import type { Journal } from "../persistence/journal";
import { bindingKey, refused, scopeKey } from "./cloudDocumentAuthority";
import type { CloudDocumentBroker, CloudDocumentGrant } from "./cloudDocumentBroker";
import { createCloudDocumentConnections } from "./cloudDocumentConnections";
import {
  connection,
  createCloudDocumentGrants,
  rootAccess,
  type Selection,
} from "./cloudDocumentGrants";
import { createCloudDocumentJournal } from "./cloudDocumentJournal";
import { createCloudDocumentOperations } from "./cloudDocumentOperations";
import type {
  CloudDocumentAccess,
  CloudDocumentScope,
  CloudDocumentContent,
  CloudDocumentAdapter,
} from "./cloudDocumentTypes";
import { createGoogleDocumentAdapter } from "./googleDocumentAdapter";
import { createGraphDocumentAdapter } from "./graphDocumentAdapter";

type Scope = CloudDocumentScope & { readonly plan: boolean };
interface Options {
  readonly journal: Journal;
  readonly broker: CloudDocumentBroker | undefined;
  readonly resolve: (windowId: string, context: CloudDocumentContext) => Scope | undefined;
  readonly fetch?: typeof globalThis.fetch;
}
interface RequestAccess {
  readonly owner: string;
  readonly scope: Scope;
  readonly live: () => boolean;
  readonly grants: readonly Selection[];
  readonly signal: AbortSignal;
}
interface Handle {
  readonly owner: string;
  readonly grant: CloudDocumentGrant;
  readonly access: CloudDocumentAccess;
  readonly root: boolean;
}

function sameGrant(a: CloudDocumentGrant, b: CloudDocumentGrant) {
  return (
    a.connectionId === b.connectionId &&
    a.generation === b.generation &&
    a.account === b.account &&
    a.route === b.route &&
    a.service === b.service &&
    a.tenant === b.tenant &&
    a.clientId === b.clientId &&
    a.picker === b.picker &&
    a.permission === b.permission &&
    a.offline === b.offline &&
    JSON.stringify(a.scopes) === JSON.stringify(b.scopes) &&
    JSON.stringify(a.candidates) === JSON.stringify(b.candidates)
  );
}
function edit(input: CloudDocumentEdit) {
  return input.kind === "bytes"
    ? { kind: "bytes" as const, bytes: Buffer.from(input.base64, "base64") }
    : input;
}
function content(input: CloudDocumentContent) {
  return input.kind === "bytes"
    ? { kind: "bytes" as const, base64: Buffer.from(input.bytes).toString("base64") }
    : input;
}

export function createCloudDocumentService(options: Options) {
  const { journal, resolve } = options;
  if (!options.broker) return { request: async () => refused };
  const broker = options.broker;
  const bindings = createCloudDocumentConnections(journal);
  const handles = new Map<string, Handle>();
  const references = new Map<string, string>();
  function handleKey({ owner, access, grant, root }: Handle) {
    // A OneDrive root gets its drive and folder IDs on first use.
    return JSON.stringify([
      owner,
      root,
      grant.connectionId,
      grant.generation,
      root && grant.service === "onedrive" ? "drive-root" : bindingKey(access),
    ]);
  }
  function forget(ref: string) {
    const handle = handles.get(ref);
    if (handle) references.delete(handleKey(handle));
    handles.delete(ref);
  }
  const requests = new AsyncLocalStorage<RequestAccess>();
  const pending = new Map<string, AbortController>();
  function retire(id: string) {
    for (const [ref, handle] of handles) if (handle.grant.connectionId === id) forget(ref);
    pending.get(id)?.abort();
    pending.delete(id);
  }
  const grants = createCloudDocumentGrants(broker, bindings, retire);
  function liveGrant(access: CloudDocumentAccess) {
    const request = requests.getStore();
    if (!request?.live() || request.signal.aborted) return;
    const selection = request.grants.find(
      ({ grant }) =>
        grant.connectionId === access.connectionId && grant.generation === access.generation,
    );
    if (
      !selection ||
      !bindings
        .list(request.scope)
        .some((b) => b.connectionId === access.connectionId && b.generation === access.generation)
    )
      return;
    return selection.grant;
  }
  function handleFor(ref: string) {
    const handle = handles.get(ref);
    if (!handle || handle.owner !== requests.getStore()?.owner) return;
    const grant = liveGrant(handle.access);
    if (grant && sameGrant(handle.grant, grant)) return handle;
  }
  function remember(handle: Handle) {
    const key = handleKey(handle);
    const existing = references.get(key);
    if (existing) {
      const saved = handles.get(existing);
      if (saved && sameGrant(saved.grant, handle.grant)) return existing;
      forget(existing);
    }
    if (handles.size >= 8192) {
      const previous = handles.keys().next();
      if (!previous.done) forget(previous.value);
    }
    const id = randomUUID();
    references.set(key, id);
    handles.set(id, handle);
    return id;
  }
  const io = {
    ...(options.fetch && { fetch: options.fetch }),
    async access(access: CloudDocumentAccess, signal: AbortSignal) {
      const initial = liveGrant(access);
      if (!initial || signal.aborted) return;
      const bearer = await broker.access(initial.connectionId, initial.generation);
      if (!bearer || signal.aborted || !liveGrant(access) || !sameGrant(initial, bearer)) return;
      return bearer.accessToken;
    },
    unauthorized(access: CloudDocumentAccess) {
      const request = requests.getStore();
      if (request && liveGrant(access))
        void grants.disconnect(request.scope, access.connectionId).catch(() => {});
    },
  };
  const google = createGoogleDocumentAdapter({
    ...io,
    selection: (access) => liveGrant(access)?.candidates,
  });
  const graph = createGraphDocumentAdapter(io);
  const adapter = (a: CloudDocumentAccess): CloudDocumentAdapter =>
    a.source.route === "microsoft" ? graph : google;
  function lifetime(access: CloudDocumentAccess, signal: AbortSignal) {
    let controller = pending.get(access.connectionId);
    if (!controller) {
      controller = new AbortController();
      pending.set(access.connectionId, controller);
    }
    return AbortSignal.any([signal, controller.signal, requests.getStore()?.signal ?? signal]);
  }
  const operations = createCloudDocumentOperations({
    journal: createCloudDocumentJournal(journal),
    authorize(scope, ref, action) {
      const handle = handleFor(ref);
      if (!handle || scopeKey(scope) !== scopeKey(requests.getStore()?.scope ?? scope)) return;
      if (handle.access.source.item === "new" && action !== "create") return;
      return handle.access;
    },
    owner: () => requests.getStore()?.owner,
    *copyRefs() {
      const owner = requests.getStore()?.owner;
      for (const [ref, handle] of handles) {
        if (handle.owner === owner) yield [ref, handle.access] as const;
      }
    },
    issueRef(_scope, parentRef, child) {
      const parent = handleFor(parentRef);
      if (!parent) return;
      const { source, condition, exclusiveCreate, canWrite } = child;
      const writable = parent.grant.permission === "read-write" && canWrite && !parent.access.plan;
      const access: CloudDocumentAccess = {
        ...parent.access,
        source,
        condition: writable ? condition : "none",
        permission: writable ? "read-write" : "read-only",
        exclusiveCreate: writable && exclusiveCreate,
      };
      return remember({ ...parent, access, root: false });
    },
    adapter: {
      read: (a, anchor, signal, authorized) =>
        adapter(a).read(a, anchor, lifetime(a, signal), authorized),
      write: (mutation, signal) =>
        adapter(mutation.target).write(mutation, lifetime(mutation.target, signal)),
      browse: async (a, q, c, s) => adapter(a).browse?.(a, q, c, lifetime(a, s)),
      openLink: async (a, link, s) => adapter(a).openLink?.(a, link, lifetime(a, s)),
    },
  });
  function locations(request: RequestAccess): CloudDocumentRoots {
    const roots: CloudDocumentRoots["roots"][number][] = [];
    const destinations: CloudDocumentRoots["destinations"][number][] = [];
    for (const current of request.grants) {
      const { grant, binding } = current;
      const { service, route, permission, account, picker } = grant;
      if (service !== "drive" && service !== "outlook" && service !== "onedrive") continue;
      if (request.scope.plan && permission !== "read-only") continue;
      const access = rootAccess(current, request.scope.plan);
      const make = (value: CloudDocumentAccess) =>
        remember({ owner: request.owner, access: value, grant, root: true });
      const opaqueRef = make(access);
      const label =
        service === "drive"
          ? picker
            ? "Selected files"
            : "My Drive"
          : service === "outlook"
            ? "Outlook"
            : binding.libraryId
              ? binding.libraryId.length > 240
                ? binding.libraryId
                : "SharePoint · " + binding.libraryId
              : "OneDrive";
      roots.push({
        opaqueRef,
        account,
        label,
        route: route === "microsoft" ? "Microsoft" : "Personal",
        access: permission,
        service: service === "outlook" ? "mail" : "files",
        canOpenLink: service === "onedrive",
      });
      if (permission === "read-write" && service !== "outlook") {
        const destination = picker
          ? make({ ...access, source: { ...access.source, item: "new" }, exclusiveCreate: true })
          : opaqueRef;
        const pendingCreationId =
          service === "drive" && operations.pendingCreation(request.scope, destination);
        destinations.push({
          opaqueRef: destination,
          ...(pendingCreationId && { pendingCreationId }),
          account,
          label: picker ? "My Drive (selected files)" : label,
          formats: service === "drive" ? ["docs", "sheets", "slides"] : ["docx", "xlsx", "pptx"],
        });
      }
    }
    return { roots, destinations };
  }
  // A restored location is an opaque choice. Enumerating the pane must never start provider I/O.
  async function prepare(ref: string, signal: AbortSignal, sourceLive?: () => boolean) {
    const handle = handleFor(ref);
    if (!handle) return false;
    if (
      !handle.root ||
      handle.access.source.service !== "onedrive" ||
      handle.access.source.item !== "root"
    )
      return true;
    const authorized = () => handleFor(ref) === handle && (sourceLive?.() ?? true);
    const [root] = await graph.roots(handle.access, lifetime(handle.access, signal), authorized);
    if (!root || !authorized()) return false;
    handles.set(ref, { ...handle, access: root });
    return true;
  }
  async function verify(selection: Selection, signal: AbortSignal, live: () => boolean) {
    const { grant } = selection;
    if (grant.route === "personal" && !grant.picker) return grant.service === "drive";
    const setup = {
      ...(options.fetch && { fetch: options.fetch }),
      async access() {
        if (signal.aborted || !live()) return;
        const bearer = await broker.access(grant.connectionId, grant.generation);
        if (bearer && sameGrant(grant, bearer) && live() && !signal.aborted)
          return bearer.accessToken;
      },
    };
    const access = rootAccess(selection, false);
    if (grant.route === "microsoft")
      return (await createGraphDocumentAdapter(setup).roots(access, signal)).length === 1;
    const ids = grant.candidates;
    return Boolean(
      ids?.length &&
      (await createGoogleDocumentAdapter(setup).verifySelection(access, ids, signal))?.length ===
        ids.length,
    );
  }

  return {
    async request(
      windowId: string,
      { context, command }: CloudDocumentRequest,
      signal: AbortSignal,
    ): Promise<unknown> {
      const scope = resolve(windowId, context);
      if (!scope || scope.actor !== "person" || signal.aborted) return refused;
      const key = scopeKey(scope);
      const live = () => {
        const now = resolve(windowId, context);
        return (
          !signal.aborted && now !== undefined && scopeKey(now) === key && now.plan === scope.plan
        );
      };
      switch (command.kind) {
        case "connect": {
          if (scope.plan) return refused;
          const { kind: _, ...input } = command;
          return grants.start(windowId, scope, input, live);
        }
        case "status":
        case "cancel":
          if (scope.plan && command.kind !== "cancel") return refused;
          return grants.check(
            windowId,
            scope,
            command.attemptId,
            command.kind === "cancel",
            live,
            (selection, attemptSignal, active) =>
              verify(selection, AbortSignal.any([signal, attemptSignal]), active),
          );
        case "disconnect":
          return {
            disconnected: !scope.plan && (await grants.disconnect(scope, command.connectionId)),
          };
      }
      const available = await grants.list(scope);
      if (!available || !live()) return refused;
      if (command.kind === "list") return scope.plan ? refused : available.map(connection);
      const request = {
        scope,
        live,
        signal,
        grants: available,
        owner: JSON.stringify([windowId, key, scope.plan]),
      };
      return requests.run(request, async () => {
        if (command.kind === "roots") return locations(request);
        if (command.kind === "save-copy") {
          // A destination may need its first Graph request before saveCopy
          // takes over. That request already depends on the source grant.
          const source = handleFor(command.opaqueRef);
          if (
            !source ||
            source.root ||
            !(await prepare(
              command.destinationRef,
              signal,
              () => handleFor(command.opaqueRef) === source,
            ))
          )
            return refused;
        } else {
          if ("opaqueRef" in command && !(await prepare(command.opaqueRef, signal))) return refused;
          if ("destinationRef" in command && !(await prepare(command.destinationRef, signal)))
            return refused;
        }
        switch (command.kind) {
          case "browse":
            return operations.browse(scope, {
              opaqueRef: command.opaqueRef,
              ...(command.query !== undefined && { query: command.query }),
              ...(command.cursor !== undefined && { cursor: command.cursor }),
            });
          case "open-link":
            return operations.openLink(scope, command);
          case "open": {
            const result = await operations.open(scope, {
              opaqueRef: command.opaqueRef,
              ...(command.anchor !== undefined && { anchor: command.anchor }),
              ...(command.checkCopyId !== undefined && { checkCopyId: command.checkCopyId }),
            });
            const handle = handleFor(command.opaqueRef);
            if (result.outcome !== "opened" || !handle) return refused;
            // A Drive copy must use the source grant, even when another
            // registration shows the same account and destination name.
            const googleCopy = result.canCopy && handle.grant.service === "drive";
            const copyDestinationRef = googleCopy
              ? locations(request).destinations.find(({ opaqueRef }) => {
                  const destination = handleFor(opaqueRef);
                  return destination && sameGrant(destination.grant, handle.grant);
                })?.opaqueRef
              : undefined;
            return {
              ...result,
              ...(googleCopy && (copyDestinationRef ? { copyDestinationRef } : { canCopy: false })),
              content: content(result.content),
              ...(result.draft && { draft: { ...result.draft, edit: content(result.draft.edit) } }),
            };
          }
          case "save":
            return operations.save(scope, { ...command, edit: edit(command.edit) });
          case "save-copy":
            return operations.saveCopy(scope, { ...command, edit: edit(command.edit) });
          case "create":
            return operations.create(scope, { ...command, edit: edit(command.edit) });
          case "reconcile":
            return operations.reconcile(scope, command);
        }
      });
    },
  };
}
