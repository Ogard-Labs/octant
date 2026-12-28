import { randomUUID } from "node:crypto";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { decodeEventActor, decodeWindowId, decodeProjectActions } from "@octant/contracts";
import { MAX_SERVER_PROJECTS } from "@octant/contracts/server-projects";
import type { ShieldServer } from "@octant/contracts/shield-servers";
import { Journal } from "../persistence/journal";
import { applyMigrations, MIGRATIONS } from "../persistence/migrations";
import { createPhase1RuntimeRegistries } from "../persistence/runtimeRegistry";
import { openSqlite } from "../persistence/sqlitePort";
import { bindPrincipalRouteContext } from "../principalRouteContext";
import { OCTANT_LOCAL_ACTOR_ID } from "../shellService";
import { WindowAuthorityStore } from "../windowAuthorityStore";
import { ServerConnection, type ServerCall } from "./serverConnection";
import { createServerProjectRouteHandler } from "./serverProjectRoutes";
import { ServerProjectStore } from "./serverProjectStore";
import {
  canRunThrowawaySshd,
  startThrowawaySshd,
  type ThrowawaySshd,
} from "./throwawaySshd.test-support";

const directories: string[] = [];

afterEach(() => {
  for (const directory of directories.splice(0))
    rmSync(directory, { recursive: true, force: true });
});

function scratch(): string {
  const directory = realpathSync(mkdtempSync(join(tmpdir(), "octant-server-projects-")));
  directories.push(directory);
  return directory;
}

function openJournal(directory: string) {
  const connection = openSqlite(join(directory, "events.sqlite3"));
  applyMigrations(connection, MIGRATIONS, () => "2026-11-01T12:00:00.000Z");
  const runtime = createPhase1RuntimeRegistries();
  return new Journal({
    connection,
    registry: runtime.events,
    projections: runtime.projections,
    clock: () => new Date().toISOString(),
  });
}

const web: ShieldServer = {
  serverId: "5e7e1111-0000-4000-8000-000000000001" as ShieldServer["serverId"],
  alias: "web1",
  user: "deploy",
  profile: "operate",
  deployCommands: [],
};

/** A server that answers the folder check with `folder`, or the call `answer` gives. */
function answering(answer: () => ServerCall) {
  const calls: Array<{ alias: string; args: ReadonlyArray<string> }> = [];
  return {
    calls,
    connection: {
      run: async (server: { alias: string }, input: { args?: ReadonlyArray<string> }) => {
        calls.push({ alias: server.alias, args: input.args ?? [] });
        return answer();
      },
    },
  };
}

const resolvedTo = (folder: string): ServerCall => ({
  status: "ran",
  exitCode: 0,
  output: Buffer.from(`${folder}\n`),
  truncated: false,
  errorOutput: "",
});

function storeOn(
  journal: Journal,
  connection: ConstructorParameters<typeof ServerProjectStore>[0]["connection"],
  servers: () => ReadonlyArray<ShieldServer> = () => [web],
  options: { readonly supportsKeptKey?: boolean } = {},
) {
  const store = new ServerProjectStore({
    journal,
    personActor: { kind: "local-user", actorId: OCTANT_LOCAL_ACTOR_ID },
    uuid: randomUUID,
    clock: () => "2026-11-01T12:00:00.000Z",
    servers,
    connection,
    ...(options.supportsKeptKey === undefined ? {} : { supportsKeptKey: options.supportsKeptKey }),
  });
  store.load();
  return store;
}

describe("server Project catalog", () => {
  it("keeps Work action presentation off until a local person changes it and replays that choice", async () => {
    const journal = openJournal(scratch());
    const store = storeOn(journal, answering(() => resolvedTo("/srv/work")).connection);
    const bound = await store.bind({
      name: "Notes",
      serverId: String(web.serverId),
      folder: "/srv/work",
      mode: "work",
      principal: "local-window",
    });
    if (bound.kind !== "changed" || bound.project === undefined)
      throw Error("Expected fixture Project");
    const projectId = String(bound.project.id);
    expect(store.project(projectId)?.developerTools).toBeUndefined();
    expect(
      store.setDeveloperTools({ projectId, enabled: true, principal: "remote-device" }),
    ).toMatchObject({ kind: "refused", reason: "needs-person" });
    expect(
      store.setDeveloperTools({ projectId, enabled: true, principal: "local-window" }),
    ).toMatchObject({
      kind: "changed",
      project: { developerTools: { enabled: true, changedBy: { kind: "local-user" } } },
    });
    expect(
      store.setActions({
        projectId,
        actions: decodeProjectActions([
          {
            id: "11111111-1111-4111-8111-111111111111",
            name: "Check",
            command: "echo check",
            directory: ".",
          },
        ]),
        expectedVersion: 0,
        principal: "local-window",
      }),
    ).toMatchObject({ kind: "changed" });
    const replayed = storeOn(journal, answering(() => resolvedTo("/srv/work")).connection);
    replayed.load();
    expect(replayed.project(projectId)).toMatchObject({
      mode: "work",
      actionsVersion: 1,
      actions: [{ command: "echo check" }],
      developerTools: { enabled: true },
    });
    const windowId = decodeWindowId("00000000-0000-4000-8000-000000000470");
    const capability = "BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBA";
    const windows = new WindowAuthorityStore();
    windows.register({ windowId, capability, now: 0 });
    const route = createServerProjectRouteHandler({
      store,
      windowAuthorityStore: windows,
      now: () => 1,
    });
    const body = JSON.stringify({
      kind: "set-server-work-developer-tools",
      projectId,
      enabled: false,
    });
    const remote = new Request("http://127.0.0.1/api/server-projects", { method: "POST", body });
    bindPrincipalRouteContext(remote, {
      principal: {
        kind: "remote-device",
        deviceId: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee",
      } as never,
      scopeId: decodeWindowId("00000000-0000-4000-8000-000000000999"),
    });
    expect(await (await route(remote))?.json()).toMatchObject({ reason: "needs-person" });
    expect(
      await (
        await route(
          new Request("http://127.0.0.1/api/server-projects", {
            method: "POST",
            body,
            headers: { "x-octant-window-capability": capability },
          }),
        )
      )?.json(),
    ).toMatchObject({
      kind: "server-projects-updated",
      view: { projects: [{ developerTools: { enabled: false } }] },
    });
  });
  it("saves only a local person's current server action list and replays it without creating a local Project", async () => {
    const directory = scratch();
    const server = answering(() => resolvedTo("/srv/app"));
    const store = storeOn(openJournal(directory), server.connection);
    await store.bind({
      name: "App",
      serverId: String(web.serverId),
      folder: "/srv/app",
      principal: "local-window",
    });
    const projectId = String(store.projects()[0]?.id);
    const actions = decodeProjectActions([
      { id: randomUUID(), name: "Build", command: "make build", directory: "." },
    ]);
    expect(
      store.setActions({ projectId, actions, expectedVersion: 0, principal: "remote-device" }),
    ).toMatchObject({ kind: "refused", reason: "needs-person" });
    expect(
      store.setActions({ projectId, actions, expectedVersion: 0, principal: "local-window" }),
    ).toMatchObject({ kind: "changed", project: { actions, actionsVersion: 1 } });
    expect(
      store.setActions({ projectId, actions: [], expectedVersion: 0, principal: "local-window" }),
    ).toMatchObject({ kind: "refused", reason: "actions-changed" });
    const replayed = storeOn(openJournal(directory), server.connection);
    expect(replayed.codeProject(projectId)).toMatchObject({
      folder: "/srv/app",
      actions,
      actionsVersion: 1,
    });
  });
  it("journals the folder's real path on the server and rebuilds the catalog after a restart", async () => {
    const directory = scratch();
    const server = answering(() => resolvedTo("/srv/app"));
    const store = storeOn(openJournal(directory), server.connection);
    const bound = await store.bind({
      name: "  App  ",
      serverId: String(web.serverId),
      folder: "/home/deploy/app-link",
      principal: "local-window",
    });
    expect(bound).toMatchObject({ kind: "changed", project: { name: "App", folder: "/srv/app" } });
    expect(server.calls).toEqual([{ alias: "web1", args: ["/home/deploy/app-link"] }]);

    const projectId = String(store.projects()[0]?.id);
    expect(store.rename({ projectId, name: "Site", principal: "local-window" }).kind).toBe(
      "changed",
    );
    const reloaded = storeOn(openJournal(directory), server.connection);
    expect(reloaded.projects()).toEqual([
      expect.objectContaining({ name: "Site", folder: "/srv/app", serverId: web.serverId }),
    ]);
    expect(reloaded.addressOf(projectId)).toEqual({
      kind: "address",
      server: { alias: "web1", user: "deploy" },
      folder: "/srv/app",
    });

    expect(reloaded.wasRemoved(projectId)).toBe(false);
    expect(reloaded.remove({ projectId, principal: "local-window" }).kind).toBe("changed");
    const afterRemoval = storeOn(openJournal(directory), server.connection);
    expect(afterRemoval.projects()).toEqual([]);
    // A routine still naming the Project can say it was removed.
    expect(afterRemoval.wasRemoved(projectId)).toBe(true);
  });

  it("records closed at the next start a port forward a stopped run left open, with the ports alone", () => {
    const directory = scratch();
    const server = answering(() => resolvedTo("/srv/app"));
    const journal = openJournal(directory);
    const store = storeOn(journal, server.connection);
    const ports = { projectId: "project-1", remotePort: 5432, localPort: 5432 };
    expect(store.recordForward({ event: "opened", ...ports })).toBe(true);
    expect(store.recordForward({ event: "closed", ...ports, reason: "stopped" })).toBe(true);
    expect(store.recordForward({ event: "opened", ...ports, localPort: 54321 })).toBe(true);

    const restarted = storeOn(openJournal(directory), server.connection);
    restarted.closeForwardsLeftOpen();
    // Already closed, so a second start records nothing more.
    storeOn(openJournal(directory), server.connection).closeForwardsLeftOpen();
    const forwards = openJournal(directory)
      .replayAggregateType({ aggregateType: "server-projects", afterSequence: 0, limit: 10 })
      .map((envelope) => ({ eventName: envelope.eventName, payload: envelope.payload }));
    expect(forwards).toEqual([
      { eventName: "server-projects.port-forward-opened@1", payload: ports },
      {
        eventName: "server-projects.port-forward-closed@1",
        payload: { ...ports, reason: "stopped" },
      },
      {
        eventName: "server-projects.port-forward-opened@1",
        payload: { ...ports, localPort: 54321 },
      },
      {
        eventName: "server-projects.port-forward-closed@1",
        payload: { ...ports, localPort: 54321, reason: "host-stopped" },
      },
    ]);
  });

  it("keeps a folder Project apart from Code ones, and a checkout Project's record as it was", async () => {
    const directory = scratch();
    const server = answering(() => resolvedTo("/srv/notes"));
    const journal = openJournal(directory);
    const store = storeOn(journal, server.connection);
    const code = await store.bind({
      name: "Site",
      serverId: String(web.serverId),
      folder: "/srv/notes",
      principal: "local-window",
    });
    const work = await store.bind({
      name: "Notes",
      serverId: String(web.serverId),
      folder: "/srv/notes",
      mode: "work",
      principal: "local-window",
    });
    const codeId = String(code.kind === "changed" ? code.project?.id : "");
    const workId = String(work.kind === "changed" ? work.project?.id : "");
    const bound = journal
      .replayAggregateType({ aggregateType: "server-projects", afterSequence: 0, limit: 10 })
      .map((envelope) => envelope.payload as { project: Record<string, unknown> });
    // An older build reads a checkout Project's record exactly as before.
    expect(Object.keys(bound[0]?.project ?? {})).not.toContain("mode");
    expect(bound[1]?.project).toMatchObject({ mode: "work" });

    const reloaded = storeOn(openJournal(directory), server.connection);
    expect(reloaded.codeProject(codeId)?.name).toBe("Site");
    expect(reloaded.workProject(codeId)).toBeUndefined();
    expect(reloaded.workProject(workId)?.name).toBe("Notes");
    expect(reloaded.codeProject(workId)).toBeUndefined();
  });

  it("binds nothing when the server cannot be reached or the folder is not there", async () => {
    const journal = openJournal(scratch());
    const unreachable = storeOn(
      journal,
      answering(() => ({ status: "unreachable", message: "Connection refused" })).connection,
    );
    expect(
      await unreachable.bind({
        name: "App",
        serverId: String(web.serverId),
        folder: "/srv/app",
        principal: "local-window",
      }),
    ).toMatchObject({ kind: "refused", reason: "server-unreachable" });
    const missing = storeOn(
      journal,
      answering(() => ({
        status: "ran",
        exitCode: 2,
        output: Buffer.alloc(0),
        truncated: false,
        errorOutput: "",
      })).connection,
    );
    expect(
      await missing.bind({
        name: "App",
        serverId: String(web.serverId),
        folder: "/srv/missing",
        principal: "local-window",
      }),
    ).toMatchObject({ kind: "refused", reason: "folder-not-found" });
    expect(missing.projects()).toEqual([]);
    const whole = storeOn(journal, answering(() => resolvedTo("/")).connection);
    expect(
      await whole.bind({
        name: "Everything",
        serverId: String(web.serverId),
        folder: "/srv/..",
        principal: "local-window",
      }),
    ).toMatchObject({ kind: "refused", reason: "folder-not-found" });
  });

  it("refuses a server that is not registered, and a caller that is not a local window", async () => {
    const server = answering(() => resolvedTo("/srv/app"));
    const store = storeOn(openJournal(scratch()), server.connection);
    expect(
      await store.bind({
        name: "App",
        serverId: "5e7e1111-0000-4000-8000-0000000000ff",
        folder: "/srv/app",
        principal: "local-window",
      }),
    ).toMatchObject({ kind: "refused", reason: "server-not-registered" });
    expect(
      await store.bind({
        name: "App",
        serverId: String(web.serverId),
        folder: "/srv/app",
        principal: "remote-device",
      }),
    ).toMatchObject({ kind: "refused", reason: "needs-person" });
    expect(server.calls).toEqual([]);
  });

  it("holds the catalog to its limit when binds overlap, and binds nothing for a server removed meanwhile", async () => {
    const waiting: Array<() => void> = [];
    let servers: ReadonlyArray<ShieldServer> = [web];
    const store = storeOn(
      openJournal(scratch()),
      {
        run: () =>
          new Promise<ServerCall>((resolve) => waiting.push(() => resolve(resolvedTo("/srv/app")))),
      },
      () => servers,
    );
    const bind = (name: string) =>
      store.bind({
        name,
        serverId: String(web.serverId),
        folder: "/srv/app",
        principal: "local-window",
      });
    for (let index = 0; index < MAX_SERVER_PROJECTS - 1; index += 1) {
      const pending = bind(`App ${String(index)}`);
      waiting.shift()?.();
      await pending;
    }
    const first = bind("Last");
    const second = bind("One too many");
    for (const answer of waiting.splice(0)) answer();
    expect((await Promise.all([first, second])).map((change) => change.kind)).toEqual([
      "changed",
      "refused",
    ]);
    expect(store.projects()).toHaveLength(MAX_SERVER_PROJECTS);

    store.remove({ projectId: String(store.projects()[0]?.id), principal: "local-window" });
    const late = bind("Late");
    servers = [];
    waiting.shift()?.();
    expect(await late).toMatchObject({ kind: "refused", reason: "server-not-registered" });
  });

  it("keeps a Project whose server was removed from the registry, with no address", async () => {
    let servers: ReadonlyArray<ShieldServer> = [web];
    const store = storeOn(
      openJournal(scratch()),
      answering(() => resolvedTo("/srv/app")).connection,
      () => servers,
    );
    await store.bind({
      name: "App",
      serverId: String(web.serverId),
      folder: "/srv/app",
      principal: "local-window",
    });
    servers = [];
    const projectId = String(store.projects()[0]?.id);
    expect(store.addressOf(projectId)).toEqual({
      kind: "refused",
      reason: "server-not-registered",
    });
  });

  it("binds nothing when the server is pointed at another host during the folder check", async () => {
    let servers: ReadonlyArray<ShieldServer> = [web];
    const store = storeOn(
      openJournal(scratch()),
      answering(() => {
        servers = [{ ...web, alias: "staging" }];
        return resolvedTo("/srv/app");
      }).connection,
      () => servers,
    );
    expect(
      await store.bind({
        name: "App",
        serverId: String(web.serverId),
        folder: "/srv/app",
        principal: "local-window",
      }),
    ).toMatchObject({ kind: "refused", reason: "server-not-registered" });
    expect(store.projects()).toEqual([]);
  });

  it("changes the catalog only for a local window's request", async () => {
    const store = storeOn(
      openJournal(scratch()),
      answering(() => resolvedTo("/srv/app")).connection,
    );
    const windowId = decodeWindowId("00000000-0000-4000-8000-000000000470");
    const capability = "BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBA";
    const windows = new WindowAuthorityStore();
    windows.register({ windowId, capability, now: 0 });
    const handler = createServerProjectRouteHandler({
      windowAuthorityStore: windows,
      store,
      now: () => 1,
    });
    const url = "http://127.0.0.1/api/server-projects";
    const body = JSON.stringify({
      kind: "bind-server-project",
      name: "App",
      serverId: web.serverId,
      folder: "/srv/app",
    });
    expect((await handler(new Request(url)))?.status).toBe(401);

    const remote = new Request(url, { method: "POST", body });
    bindPrincipalRouteContext(remote, {
      principal: {
        kind: "remote-device",
        deviceId: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee",
        credentialGeneration: 1,
        admittedBy: "hub-roster",
      } as never,
      scopeId: decodeWindowId("00000000-0000-4000-8000-000000000999"),
    });
    const refused = await handler(remote);
    expect(refused?.status).toBe(403);
    expect(await refused?.json()).toMatchObject({ reason: "needs-person" });

    const local = await handler(
      new Request(url, {
        method: "POST",
        body,
        headers: { "x-octant-window-capability": capability },
      }),
    );
    expect(local?.status).toBe(200);
    expect(await local?.json()).toMatchObject({
      kind: "server-projects-updated",
      view: { projects: [{ name: "App", folder: "/srv/app" }] },
    });
    const projectId = store.projects()[0]?.id;
    const actionBody = JSON.stringify({
      kind: "set-server-project-actions",
      projectId,
      expectedVersion: 0,
      actions: [
        {
          id: "11111111-1111-4111-8111-111111111111",
          name: "Test",
          command: "npm test",
          directory: ".",
        },
      ],
    });
    const actionRemote = new Request(url, { method: "POST", body: actionBody });
    bindPrincipalRouteContext(actionRemote, {
      principal: {
        kind: "remote-device",
        deviceId: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee",
      } as never,
      scopeId: decodeWindowId("00000000-0000-4000-8000-000000000999"),
    });
    expect(await (await handler(actionRemote))?.json()).toMatchObject({
      reason: "needs-person",
    });
    const save = () =>
      handler(
        new Request(url, {
          method: "POST",
          body: actionBody,
          headers: { "x-octant-window-capability": capability },
        }),
      );
    expect(await (await save())?.json()).toMatchObject({
      kind: "server-projects-updated",
      view: { projects: [{ actionsVersion: 1, actions: [{ command: "npm test" }] }] },
    });
    expect(await (await save())?.json()).toMatchObject({ reason: "actions-changed" });
    expect(
      (
        await handler(
          new Request(url, {
            method: "POST",
            body: JSON.stringify({
              kind: "set-server-project-actions",
              projectId,
              expectedVersion: 1,
              actions: [],
              executable: "untrusted",
            }),
            headers: { "x-octant-window-capability": capability },
          }),
        )
      )?.status,
    ).toBe(400);
  });

  it("lets a person-paired device bind, rename, update actions, toggle developer tools and remove with v2 records, mixed v1/v2 replay, and SSH key confirmation refusal", async () => {
    const directory = scratch();
    const journal = openJournal(directory);
    let sshResponse: ServerCall = resolvedTo("/srv/paired");
    const store = storeOn(journal, answering(() => sshResponse).connection);
    const localBound = await store.bind({
      name: "LocalBound",
      serverId: String(web.serverId),
      folder: "/srv/paired",
      principal: "local-window",
    });
    expect(localBound.kind).toBe("changed");

    const deviceId = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";
    const deviceActor = decodeEventActor({
      kind: "remote-device",
      actorId: deviceId,
      deviceId,
    });
    const devicePrincipal = {
      kind: "person-paired-device" as const,
      deviceId,
      credentialGeneration: 4,
      actor: deviceActor,
    };

    const pairedBound = await store.bind({
      name: "PairedWork",
      serverId: String(web.serverId),
      folder: "/srv/paired",
      mode: "work",
      principal: devicePrincipal,
    });
    expect(pairedBound.kind).toBe("changed");
    if (pairedBound.kind !== "changed" || pairedBound.project === undefined)
      throw Error("Expected bound server Project");
    const pairedId = String(pairedBound.project.id);

    expect(
      store.rename({ projectId: pairedId, name: "PairedWorkRenamed", principal: devicePrincipal })
        .kind,
    ).toBe("changed");
    expect(
      store.setActions({
        projectId: pairedId,
        expectedVersion: 0,
        actions: decodeProjectActions([
          {
            id: "11111111-1111-4111-8111-111111111111",
            name: "Deploy",
            command: "make deploy",
            directory: ".",
          },
        ]),
        principal: devicePrincipal,
      }).kind,
    ).toBe("changed");
    expect(
      store.setDeveloperTools({
        projectId: pairedId,
        enabled: true,
        principal: devicePrincipal,
      }).kind,
    ).toBe("changed");

    // Replaying a journal containing both v1 (local-window) and v2 (person-paired-device) events settles cleanly.
    const replayed = storeOn(
      openJournal(directory),
      answering(() => resolvedTo("/srv/paired")).connection,
    );
    expect(replayed.projects()).toHaveLength(2);
    expect(replayed.projects().find((entry) => String(entry.id) === pairedId)).toMatchObject({
      name: "PairedWorkRenamed",
      mode: "work",
      actionsVersion: 1,
      developerTools: { enabled: true, changedBy: deviceActor },
    });

    // SSH agent key confirmation refusal writes nothing and names the host computer.
    sshResponse = {
      status: "unreachable",
      message: "Permission denied (publickey).",
      errorOutput: "sign_and_send_pubkey: signing failed for ED25519-SK: agent refused operation",
    };
    const keyRefused = await store.bind({
      name: "NeedsKey",
      serverId: String(web.serverId),
      folder: "/srv/paired",
      principal: devicePrincipal,
    });
    expect(keyRefused).toEqual({
      kind: "refused",
      reason: "server-unreachable",
      message: "This server's key needs a confirmation at this computer.",
    });

    expect(store.remove({ projectId: pairedId, principal: devicePrincipal }).kind).toBe("changed");
    const recorded = journal.replay({ afterSequence: 0 as never, limit: 100 });
    const v2Events = recorded.filter((event) => event.eventName.endsWith("@2"));
    expect(v2Events.map((event) => event.eventName)).toEqual([
      "server-projects.bound@2",
      "server-projects.renamed@2",
      "server-projects.actions-replaced@2",
      "server-projects.work-developer-tools-changed@2",
      "server-projects.removed@2",
    ]);
    for (const event of v2Events) {
      expect(event.actor).toEqual(deviceActor);
      expect((event.payload as { principal?: unknown }).principal).toEqual({
        kind: "person-paired-device",
        credentialGeneration: 4,
      });
    }

    // Route admits host-person paired device and refuses hub-introduced device with 403.
    const windows = new WindowAuthorityStore();
    const handler = createServerProjectRouteHandler({
      store,
      windowAuthorityStore: windows,
      now: () => 1,
    });
    const hubRequest = new Request("http://127.0.0.1/api/server-projects", {
      method: "POST",
      body: JSON.stringify({ kind: "rename-server-project", projectId: pairedId, name: "Nope" }),
    });
    bindPrincipalRouteContext(hubRequest, {
      principal: {
        kind: "remote-device",
        deviceId,
        credentialGeneration: 4,
        admittedBy: "hub-roster",
      } as never,
      scopeId: decodeWindowId("00000000-0000-4000-8000-000000000999"),
    });
    const hubResponse = await handler(hubRequest);
    expect(hubResponse?.status).toBe(403);
    expect(await hubResponse?.json()).toMatchObject({ reason: "needs-person" });
  });

  it("refuses binding a server that signs in with an Octant-kept key without attempting SSH", async () => {
    const journal = openJournal(scratch());
    const keptKeyServer: ShieldServer = { ...web, signIn: "octant-key" };
    const remote = answering(() => resolvedTo("/srv/app"));
    const store = storeOn(journal, remote.connection, () => [keptKeyServer]);

    const result = await store.bind({
      name: "App",
      serverId: String(keptKeyServer.serverId),
      folder: "/srv/app",
      principal: "local-window",
    });
    expect(result).toMatchObject({
      kind: "refused",
      reason: "kept-key-unsupported",
    });
    expect(result.kind === "refused" ? result.message : undefined).toContain("SSH agent");
    expect(remote.calls).toEqual([]);
    expect(store.projects()).toEqual([]);

    // Also verify the HTTP route returns 409 with the clear refusal reason and message.
    const windows = new WindowAuthorityStore();
    const windowId = decodeWindowId("00000000-0000-4000-8000-000000000998");
    const handler = createServerProjectRouteHandler({
      store,
      windowAuthorityStore: windows,
      now: () => 1,
    });
    const request = new Request("http://127.0.0.1/api/server-projects", {
      method: "POST",
      body: JSON.stringify({
        kind: "bind-server-project",
        name: "App",
        serverId: String(keptKeyServer.serverId),
        folder: "/srv/app",
      }),
    });
    bindPrincipalRouteContext(request, {
      principal: { kind: "local-window", windowId, capabilityGeneration: 1 },
      scopeId: windowId,
    });
    const response = await handler(request);
    expect(response?.status).toBe(409);
    expect(await response?.json()).toMatchObject({
      kind: "server-projects-refused",
      reason: "kept-key-unsupported",
      message: expect.stringContaining("SSH agent"),
    });
    expect(remote.calls).toEqual([]);

    // If a server switches to octant-key while the SSH probe is in flight, bind refuses before journaling.
    let currentServer: ShieldServer = { ...web, signIn: "ssh-agent" };
    const switchingStore = storeOn(
      journal,
      {
        run: async () => {
          currentServer = { ...web, signIn: "octant-key" };
          return resolvedTo("/srv/app");
        },
      },
      () => [currentServer],
    );
    const raceResult = await switchingStore.bind({
      name: "Race App",
      serverId: String(web.serverId),
      folder: "/srv/app",
      principal: "local-window",
    });
    expect(raceResult).toMatchObject({
      kind: "refused",
      reason: "kept-key-unsupported",
    });
    expect(switchingStore.projects()).toEqual([]);
  });

  it("binds a server that signs in with an Octant-kept key when kept-key signing is enabled, and refuses if sign-in changes mid-check", async () => {
    const journal = openJournal(scratch());
    const keptKeyServer: ShieldServer = { ...web, signIn: "octant-key" };
    const remote = answering(() => resolvedTo("/home/user"));
    const store = storeOn(journal, remote.connection, () => [keptKeyServer], {
      supportsKeptKey: true,
    });

    const bound = await store.bind({
      name: "Cloud Box",
      serverId: String(keptKeyServer.serverId),
      folder: "/home/user",
      principal: "local-window",
    });
    expect(bound).toMatchObject({
      kind: "changed",
      project: { name: "Cloud Box", serverId: keptKeyServer.serverId, folder: "/home/user" },
    });
    expect(remote.calls).toEqual([{ alias: keptKeyServer.alias, args: ["/home/user"] }]);

    let currentServer: ShieldServer = { ...web, signIn: "ssh-agent" };
    const switchingStore = storeOn(
      openJournal(scratch()),
      {
        run: async () => {
          currentServer = { ...web, signIn: "octant-key" };
          return resolvedTo("/home/user");
        },
      },
      () => [currentServer],
      { supportsKeptKey: true },
    );
    expect(
      await switchingStore.bind({
        name: "Switched Box",
        serverId: String(web.serverId),
        folder: "/home/user",
        principal: "local-window",
      }),
    ).toMatchObject({
      kind: "refused",
      reason: "server-unreachable",
    });
    expect(switchingStore.projects()).toEqual([]);
  });
});

describe.skipIf(!canRunThrowawaySshd)("binding a folder on a throwaway server", () => {
  let sshd: ThrowawaySshd;

  beforeAll(async () => {
    sshd = await startThrowawaySshd();
  }, 30_000);

  afterAll(() => sshd?.stop());

  it("stores the folder's real path as the server resolves it", async () => {
    const folder = join(sshd.root, "app");
    mkdirSync(folder);
    symlinkSync(folder, join(sshd.root, "app-link"));
    const store = storeOn(
      openJournal(scratch()),
      new ServerConnection({ agentSocket: () => sshd.agentSocket, configFile: sshd.configFile }),
      () => [{ ...web, alias: sshd.alias, user: sshd.user }],
    );
    expect(
      await store.bind({
        name: "App",
        serverId: String(web.serverId),
        folder: join(sshd.root, "app-link"),
        principal: "local-window",
      }),
    ).toMatchObject({ kind: "changed", project: { folder } });
    expect(
      await store.bind({
        name: "Gone",
        serverId: String(web.serverId),
        folder: join(sshd.root, "missing"),
        principal: "local-window",
      }),
    ).toMatchObject({ kind: "refused", reason: "folder-not-found" });
  });
});
