import type {
  CloudDocumentConnect,
  CloudDocumentConnection,
} from "@octant/contracts/cloud-documents";
import type { CloudDocumentBroker, CloudDocumentGrant } from "./cloudDocumentBroker";
import type { ConnectionBinding, createCloudDocumentConnections } from "./cloudDocumentConnections";
import type { CloudDocumentAccess, CloudDocumentScope } from "./cloudDocumentTypes";
import { consumerTenant } from "./graphDocumentTransport";
import { refused, scopeKey } from "./cloudDocumentAuthority";

export interface Selection {
  readonly grant: CloudDocumentGrant;
  readonly binding: ConnectionBinding;
}

export function connection({ grant, binding }: Selection): CloudDocumentConnection {
  const { connectionId, account, service, route, permission, offline, picker, tenant } = grant;
  return {
    connectionId,
    account,
    service,
    route,
    permission,
    offline,
    picker,
    ...(tenant && { tenant }),
    ...(binding.libraryId && { libraryId: binding.libraryId }),
  };
}

export function rootAccess({ grant, binding }: Selection, plan: boolean): CloudDocumentAccess {
  const { route, account, service, permission, tenant, connectionId, generation } = grant;
  return {
    connectionId,
    generation,
    registration: JSON.stringify([
      grant.clientId,
      grant.picker,
      grant.offline,
      [...grant.scopes].sort(),
    ]),
    permission,
    plan,
    condition: "none",
    exclusiveCreate: !plan && !grant.picker && permission === "read-write" && service !== "outlook",
    source: {
      route,
      account,
      service,
      kind: "folder",
      item: grant.picker ? "selected" : "root",
      ...(tenant && { tenant }),
      ...(binding.libraryId && { drive: binding.libraryId }),
      ...(service === "outlook" && {
        mailbox: tenant === consumerTenant ? "Outlook.com" : "Exchange Online",
      }),
    },
  };
}

function matches(input: CloudDocumentConnect, grant: CloudDocumentGrant) {
  const tenant = input.tenant === "consumers" ? consumerTenant : input.tenant?.toLowerCase();
  return (
    grant.route === input.route &&
    grant.clientId === input.clientId &&
    grant.service === input.service &&
    grant.tenant === tenant &&
    grant.permission === input.permission &&
    grant.offline === input.offline &&
    grant.picker === input.picker &&
    (input.picker ? Boolean(grant.candidates?.length) : !grant.candidates?.length)
  );
}

interface Attempt {
  readonly owner: string;
  readonly input: CloudDocumentConnect;
  readonly expires: number;
  readonly controller: AbortController;
  readonly previous: CloudDocumentGrant | undefined;
  checking: boolean;
}

export function createCloudDocumentGrants(
  broker: CloudDocumentBroker,
  bindings: ReturnType<typeof createCloudDocumentConnections>,
  retire: (id: string) => void,
) {
  const attempts = new Map<string, Attempt>();
  async function cleanup(scope: CloudDocumentScope, id: string) {
    if (!bindings.pending(scope).includes(id)) return true;
    if (!(await broker.disconnect(id))) return false;
    bindings.forget(scope, id);
    return true;
  }
  async function existing(scope: CloudDocumentScope, input: CloudDocumentConnect) {
    if (!input.replaces) return;
    const selected = bindings.list(scope).find((b) => b.connectionId === input.replaces);
    if (!selected) return;
    return (await broker.list())?.find(
      (g) =>
        g.connectionId === selected.connectionId &&
        g.generation === selected.generation &&
        g.service === input.service &&
        g.route === input.route,
    );
  }
  function revoke(scope: CloudDocumentScope, id: string) {
    if (!bindings.remove(scope, id)) return false;
    retire(id);
    return true;
  }
  return {
    async list(scope: CloudDocumentScope) {
      for (const id of bindings.pending(scope)) await cleanup(scope, id);
      const initial = bindings.list(scope);
      if (!initial.length) return [];
      const grants = await broker.list();
      if (!grants) return;
      const current = bindings.list(scope);
      return initial.flatMap((binding) => {
        const grant = grants.find(
          (g) => g.connectionId === binding.connectionId && g.generation === binding.generation,
        );
        if (!grant && bindings.expire(scope, binding.connectionId)) retire(binding.connectionId);
        return grant && current.some((c) => c.connectionId === binding.connectionId)
          ? [{ grant, binding }]
          : [];
      });
    },
    async start(
      windowId: string,
      scope: CloudDocumentScope,
      input: CloudDocumentConnect,
      live: () => boolean,
    ) {
      const { replaces, libraryId, ...configuration } = input;
      if (libraryId !== undefined && input.service !== "onedrive") return refused;
      const previous = await existing(scope, input);
      if (!live() || (replaces !== undefined && !previous)) return refused;
      const owner = JSON.stringify([windowId, scopeKey(scope)]);
      for (const [id, attempt] of attempts)
        if (attempt.expires <= Date.now()) {
          attempt.controller.abort();
          attempts.delete(id);
        }
      const authorization = await broker.start({ ...configuration, windowId });
      if (!authorization) return refused;
      if (!live()) {
        await broker.cancel(authorization.attemptId);
        return refused;
      }
      attempts.set(authorization.attemptId, {
        owner,
        input,
        previous,
        controller: new AbortController(),
        expires: Date.now() + 300000,
        checking: false,
      });
      return authorization;
    },
    async check(
      windowId: string,
      scope: CloudDocumentScope,
      id: string,
      cancel: boolean,
      live: () => boolean,
      verify: (selection: Selection, signal: AbortSignal, valid: () => boolean) => Promise<boolean>,
    ) {
      const attempt = attempts.get(id);
      const fail = { status: "refused" } as const;
      if (!attempt || attempt.owner !== JSON.stringify([windowId, scopeKey(scope)])) return fail;
      if (cancel || attempt.expires <= Date.now()) {
        attempts.delete(id);
        attempt.controller.abort();
        await broker.cancel(id);
        return { status: "cancelled" } as const;
      }
      if (attempt.checking) return { status: "pending" } as const;
      attempt.checking = true;
      const valid = () => live() && attempts.get(id) === attempt && attempt.expires > Date.now();
      const answer = await broker.status(id);
      if (answer.status === "pending" && valid()) {
        attempt.checking = false;
        return { status: "pending" } as const;
      }
      if (answer.status !== "connected") {
        attempts.delete(id);
        if (answer.status === "refused" && "cleanupId" in answer) {
          bindings.discard(scope, answer.cleanupId);
          await cleanup(scope, answer.cleanupId);
        }
        return answer.status === "cancelled" ? { status: "cancelled" } : fail;
      }
      const { grant } = answer;
      const { libraryId, replaces } = attempt.input;
      const binding = {
        connectionId: grant.connectionId,
        generation: grant.generation,
        ...(libraryId && { libraryId }),
      };
      let installed = false;
      try {
        if (
          !valid() ||
          !matches(attempt.input, grant) ||
          !(await verify({ grant, binding }, attempt.controller.signal, valid)) ||
          !valid()
        )
          return fail;
        if (attempt.previous) {
          const previous = await existing(scope, attempt.input);
          if (
            !valid() ||
            !previous ||
            previous.generation !== attempt.previous.generation ||
            previous.account !== attempt.previous.account ||
            previous.clientId !== attempt.previous.clientId
          )
            return fail;
        }
        installed = bindings.replace(scope, binding, replaces);
        if (!installed) return fail;
        attempts.delete(id);
        if (replaces) {
          retire(replaces);
          await cleanup(scope, replaces);
        }
        return { status: "connected" } as const;
      } finally {
        attempts.delete(id);
        if (!installed) {
          bindings.discard(scope, grant.connectionId);
          await cleanup(scope, grant.connectionId);
        }
      }
    },
    async disconnect(scope: CloudDocumentScope, id: string) {
      return (
        (revoke(scope, id) || bindings.pending(scope).includes(id)) && (await cleanup(scope, id))
      );
    },
  };
}
