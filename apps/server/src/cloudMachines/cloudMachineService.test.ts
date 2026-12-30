import { randomUUID } from "node:crypto";
import { createServer as createHttpServer } from "node:http";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  CLOUD_MACHINES_AGGREGATE,
  CLOUD_MACHINES_EVENT_NAMES,
  CLOUD_MACHINES_EVENT_NAMES_V2,
  CloudMachinesView,
  MAX_SETTLED_CLOUD_MACHINES_SHOWN,
} from "@octant/contracts/cloud-machines";
import type { DeviceId, RemoteSessionId, StableHostId } from "@octant/contracts/remote-access";
import { ServerProject } from "@octant/contracts/server-projects";
import { Schema } from "effect";
import {
  CredentialStoreFailure,
  startCredentialBroker,
  type CredentialStore,
} from "@octant/host-runtime";
import {
  cloudMachineHostDeclared,
  type CloudMachineHttpsPort,
  type CloudMachineTarget,
} from "@octant/plugin-host/ports/cloud-machine-target";
import { offeredCloudMachineTargets } from "@octant/plugin-host/cloud-machine-targets";
import { decodeEventActor, decodeProjectId, decodeWindowId } from "@octant/contracts";
import { createRemoteDevicePrincipal } from "../clientPrincipal";
import { TerminalService } from "../checkout/terminalService";
import { Journal } from "../persistence/journal";
import { bindPrincipalRouteContext } from "../principalRouteContext";
import {
  BOAT_CLOUD_MACHINE_DISPLAY_NAME,
  BOAT_CLOUD_MACHINE_HOSTS,
  BOAT_CLOUD_MACHINE_TARGET_ID,
  createBoatCloudMachineTarget,
} from "../plugins/boatCloudMachine/boatCloudMachineTarget";
import { RemoteSetupChecks } from "../serverProjects/remoteSetupChecks";
import { ServerConnection } from "../serverProjects/serverConnection";
import { ServerPreviewTunnels } from "../serverProjects/serverPreviewTunnel";
import { createServerProjectRouteHandler } from "../serverProjects/serverProjectRoutes";
import { serverTerminalLogin } from "../serverProjects/serverTerminal";
import {
  canRunThrowawaySshd,
  startThrowawaySshd,
} from "../serverProjects/throwawaySshd.test-support";
import { WindowAuthorityStore } from "../windowAuthorityStore";
import { createCloudMachineRouteHandler } from "./cloudMachineRoutes";
import { applyMigrations, MIGRATIONS } from "../persistence/migrations";
import { createPhase1RuntimeRegistries } from "../persistence/runtimeRegistry";
import { openSqlite } from "../persistence/sqlitePort";
import { ServerProjectStore } from "../serverProjects/serverProjectStore";
import { OCTANT_LOCAL_ACTOR_ID } from "../shellService";
import {
  keptKeyServerConnection,
  openKeptKeyAgentForServer,
} from "../shield/keptKeyServerConnection";
import { ShieldServerStore } from "../shield/shieldServerStore";
import { makeServerSshKeysBrokerClient } from "../shield/sshKeyBrokerClient";
import { CLOUD_MACHINE_SUSPENDED_MESSAGE, CloudMachineService } from "./cloudMachineService";
import { fakeCloudMachineTarget } from "./fakeCloudMachineTarget.test-support";

const directories: string[] = [];

afterEach(() => {
  for (const directory of directories.splice(0))
    rmSync(directory, { recursive: true, force: true });
});

function openJournal() {
  const directory = realpathSync(mkdtempSync(join(tmpdir(), "octant-cloud-machines-")));
  directories.push(directory);
  const connection = openSqlite(join(directory, "events.sqlite3"));
  applyMigrations(connection, MIGRATIONS, () => "2026-11-14T12:00:00.000Z");
  const runtime = createPhase1RuntimeRegistries();
  return new Journal({
    connection,
    registry: runtime.events,
    projections: runtime.projections,
    clock: () => new Date().toISOString(),
  });
}

const CREDENTIAL_REFERENCE = "0b7e5c1a-4c1e-4f3a-9d2b-7a6c5e4d3c2b";
const person = { kind: "local-user" as const, actorId: OCTANT_LOCAL_ACTOR_ID };

/** A host whose server registry, server Project catalog and machine lifecycle share one journal. */
function host(
  journal: Journal,
  target: CloudMachineTarget,
  facts = { installed: true, trusted: true, enabled: true },
  now = () => Date.parse("2026-11-14T12:00:00.000Z"),
) {
  const clock = () => "2026-11-14T12:00:00.000Z";
  const servers = new ShieldServerStore({
    journal,
    personActor: person,
    hostActor: { kind: "system", actorId: OCTANT_LOCAL_ACTOR_ID },
    uuid: randomUUID,
    clock,
  });
  servers.load();
  const folderChecks: Array<string> = [];
  // The host keys pinned for the server at the moment its folder is checked.
  const pinsAtFolderCheck: Array<ReadonlyArray<string> | undefined> = [];
  const projects = new ServerProjectStore({
    journal,
    personActor: person,
    uuid: randomUUID,
    clock,
    servers: () => servers.servers(),
    // The machine answers the folder check with the folder it was asked for.
    connection: {
      run: async (server, input) => {
        folderChecks.push(server.alias);
        pinsAtFolderCheck.push(machines.pinnedHostKeys(server));
        return {
          status: "ran",
          exitCode: 0,
          output: Buffer.from(`${input.args?.[0] ?? ""}\n`),
          truncated: false,
          errorOutput: "",
        };
      },
    },
  });
  projects.load();
  const handles: Array<{ reference: string; targetId: string; act: string }> = [];
  const provisioningEnabled = vi.fn(() => true);
  const machines = new CloudMachineService({
    journal,
    provisioningEnabled,
    personActor: person,
    uuid: randomUUID,
    clock,
    now,
    targets: () =>
      offeredCloudMachineTargets([
        { targetId: "example.machines/fake", displayName: "Fake cloud", facts, target },
      ]),
    credentialHandle: async (input) => {
      handles.push(input);
      return input.reference === CREDENTIAL_REFERENCE
        ? { handleId: `handle-${handles.length}` }
        : undefined;
    },
    servers,
    projects,
  });
  machines.load();
  return {
    machines,
    projects,
    servers,
    handles,
    folderChecks,
    pinsAtFolderCheck,
    provisioningEnabled,
  };
}

const createInput = {
  targetId: "example.machines/fake",
  name: "Build box",
  recipe: {
    image: "ubuntu-24.04",
    size: "small",
    region: "eu-1",
    setupScript: "apt-get -y update",
  },
  credentialReference: CREDENTIAL_REFERENCE,
  folder: "/home/octant/work",
} as const;

function journaledEventNames(journal: Journal): ReadonlyArray<string> {
  return journal
    .replayAggregateType({ aggregateType: CLOUD_MACHINES_AGGREGATE, afterSequence: 0, limit: 100 })
    .map((envelope) => String(envelope.eventName));
}

describe("machines in the person's cloud account", () => {
  it("refuses creation before asking the broker and rechecks if provisioning was turned off while it answered", async () => {
    const journal = openJournal();
    const fake = fakeCloudMachineTarget();
    const { machines, handles, provisioningEnabled } = host(journal, fake.target);
    const request = { ...createInput, principal: "local-window" } as const;
    const disabled = { kind: "refused", reason: "provisioning-disabled" };

    provisioningEnabled.mockReturnValue(false);
    expect(await machines.create(request)).toEqual(disabled);
    expect(handles).toHaveLength(0);
    provisioningEnabled.mockReturnValue(true);
    const pending = machines.create(request);
    expect(handles).toHaveLength(1);
    provisioningEnabled.mockReturnValue(false);
    expect(await pending).toEqual(disabled);
    expect(fake.calls).toEqual([]);
    expect(journaledEventNames(journal)).toEqual([]);
  });

  it("creates a machine through an offered target, registers it as a server Project, and journals each step", async () => {
    const journal = openJournal();
    const fake = fakeCloudMachineTarget();
    const { machines, projects, servers, handles, folderChecks } = host(journal, fake.target);

    const created = await machines.create({ ...createInput, principal: "local-window" });

    if (created.kind !== "changed" || created.machine === undefined)
      throw Error(`Expected a created machine, got ${JSON.stringify(created)}`);
    const machine = created.machine;
    expect(machine.lifecycle).toBe("created");
    expect(machine.state).toBe("running");
    const project = projects
      .projects()
      .find((entry) => String(entry.id) === String(machine.projectId));
    expect(project).toMatchObject({ name: "Build box", folder: "/home/octant/work" });
    expect(servers.servers()).toEqual([
      expect.objectContaining({ alias: "m-1.machines.test", user: "octant", profile: "read-only" }),
    ]);
    expect(folderChecks).toEqual(["m-1.machines.test"]);
    expect(machines.machineForProject(String(machine.projectId))).toMatchObject({
      machineId: machine.id,
      state: "running",
    });

    // The target saw a broker handle for this act, never the reference, and
    // the journal names the reference, never a handle.
    expect(handles).toEqual([
      { reference: CREDENTIAL_REFERENCE, targetId: "example.machines/fake", act: "create" },
    ]);
    expect(fake.calls).toEqual([{ act: "create", credential: { handleId: "handle-1" } }]);
    expect(journaledEventNames(journal)).toEqual([
      CLOUD_MACHINES_EVENT_NAMES.creationRequested,
      CLOUD_MACHINES_EVENT_NAMES.created,
      CLOUD_MACHINES_EVENT_NAMES.projectBound,
    ]);
    expect(
      JSON.stringify(
        journal.replayAggregateType({
          aggregateType: CLOUD_MACHINES_AGGREGATE,
          afterSequence: 0,
          limit: 100,
        }),
      ),
    ).not.toContain("handle-1");

    // A restarted host rebuilds the same machine from the journal.
    const restarted = host(journal, fake.target);
    expect(restarted.machines.view().machines).toEqual([machine]);
  });

  it("refuses an agent, a routine and a restricted device, and asks the provider for nothing", async () => {
    const journal = openJournal();
    const fake = fakeCloudMachineTarget();
    const { machines, handles } = host(journal, fake.target);

    for (const principal of ["agent", "routine", "remote-device"] as const) {
      expect(await machines.create({ ...createInput, principal })).toMatchObject({
        kind: "refused",
        reason: "needs-person",
      });
    }

    const created = await machines.create({ ...createInput, principal: "local-window" });
    if (created.kind !== "changed" || created.machine === undefined)
      throw Error("Expected fixture");
    const machineId = String(created.machine.id);
    for (const principal of ["agent", "routine", "remote-device"] as const) {
      expect(await machines.suspend({ machineId, principal })).toMatchObject({
        reason: "needs-person",
      });
      expect(await machines.resume({ machineId, principal })).toMatchObject({
        reason: "needs-person",
      });
      expect(machines.requestDestroy({ machineId, principal })).toMatchObject({
        reason: "needs-person",
      });
    }
    expect(fake.calls.map((call) => call.act)).toEqual(["create"]);
    expect(handles).toHaveLength(1);
  });

  it("lets a person-paired device create, operate and destroy a machine with v2 records and session-bound confirmation", async () => {
    const journal = openJournal();
    const fake = fakeCloudMachineTarget();
    const { machines, projects, provisioningEnabled } = host(journal, fake.target);
    const deviceId = "71000000-0000-4000-8000-0000000000de";
    const deviceActor = decodeEventActor({
      kind: "remote-device",
      actorId: deviceId,
      deviceId,
    });
    const deviceSessionA = {
      kind: "person-paired-device" as const,
      deviceId,
      sessionId: "sess-a",
      credentialGeneration: 3,
      actor: deviceActor,
    };
    const deviceSessionB = {
      ...deviceSessionA,
      sessionId: "sess-b",
    };

    const created = await machines.create({ ...createInput, principal: deviceSessionA });
    expect(created.kind).toBe("changed");
    if (created.kind !== "changed" || created.machine === undefined)
      throw Error("Expected machine");
    const machineId = String(created.machine.id);
    expect(projects.projects()).toHaveLength(1);

    provisioningEnabled.mockReturnValue(false);
    expect(await machines.create({ ...createInput, principal: deviceSessionA })).toMatchObject({
      kind: "refused",
      reason: "provisioning-disabled",
    });
    expect((await machines.suspend({ machineId, principal: deviceSessionA })).kind).toBe("changed");
    expect((await machines.resume({ machineId, principal: deviceSessionA })).kind).toBe("changed");

    // Confirmation issued to session A is refused from session B and from a local window.
    const askOther = machines.requestDestroy({ machineId, principal: deviceSessionA });
    if (askOther.kind !== "confirm") throw Error("Expected confirmation");
    expect(
      await machines.destroy({
        machineId,
        confirmation: askOther.confirmation,
        principal: deviceSessionB,
      }),
    ).toMatchObject({ kind: "refused", reason: "confirmation-required" });

    const askLocal = machines.requestDestroy({ machineId, principal: deviceSessionA });
    if (askLocal.kind !== "confirm") throw Error("Expected confirmation");
    expect(
      await machines.destroy({
        machineId,
        confirmation: askLocal.confirmation,
        principal: "local-window",
      }),
    ).toMatchObject({ kind: "refused", reason: "confirmation-required" });

    // Confirmation issued to session A succeeds from session A.
    const ask = machines.requestDestroy({ machineId, principal: deviceSessionA });
    if (ask.kind !== "confirm") throw Error("Expected confirmation");
    const destroyed = await machines.destroy({
      machineId,
      confirmation: ask.confirmation,
      principal: deviceSessionA,
    });
    expect(destroyed.kind).toBe("changed");

    const machineEvents = journal.replayAggregateType({
      aggregateType: "cloud-machines",
      afterSequence: 0,
      limit: 50,
    });
    expect(machineEvents.map((event) => event.eventName)).toEqual([
      "cloud-machines.creation-requested@2",
      "cloud-machines.created@1",
      "cloud-machines.project-bound@2",
      "cloud-machines.state-changed@2",
      "cloud-machines.state-changed@2",
      "cloud-machines.destroyed@2",
    ]);
    for (const event of machineEvents) {
      expect(event.actor).toEqual(deviceActor);
    }
    expect(machineEvents[0]?.payload).toMatchObject({
      principal: { kind: "person-paired-device", credentialGeneration: 3 },
    });

    const projectEvents = journal.replayAggregateType({
      aggregateType: "server-projects",
      afterSequence: 0,
      limit: 50,
    });
    expect(projectEvents.map((event) => event.eventName)).toEqual(["server-projects.bound@2"]);
    expect(projectEvents[0]?.actor).toEqual(deviceActor);
    expect(projectEvents[0]?.payload).toMatchObject({
      principal: { kind: "person-paired-device", credentialGeneration: 3 },
    });

    // Replay rebuilds from v2 records without calling the provider.
    const restarted = host(journal, fake.target);
    expect(restarted.machines.view().machines[0]).toMatchObject({
      id: created.machine.id,
      lifecycle: "destroyed",
    });
  });

  it("destroys a machine only with the person's one confirmation for that machine", async () => {
    const journal = openJournal();
    const fake = fakeCloudMachineTarget();
    const { machines } = host(journal, fake.target);
    const first = await machines.create({ ...createInput, principal: "local-window" });
    const second = await machines.create({
      ...createInput,
      name: "Other box",
      principal: "local-window",
    });
    if (first.kind !== "changed" || first.machine === undefined) throw Error("Expected fixture");
    if (second.kind !== "changed" || second.machine === undefined) throw Error("Expected fixture");
    const machineId = String(first.machine.id);

    expect(
      await machines.destroy({ machineId, confirmation: "guessed", principal: "local-window" }),
    ).toMatchObject({ kind: "refused", reason: "confirmation-required" });

    // A confirmation for one machine never destroys another.
    const otherAsk = machines.requestDestroy({
      machineId: String(second.machine.id),
      principal: "local-window",
    });
    if (otherAsk.kind !== "confirm") throw Error("Expected a confirmation");
    expect(
      await machines.destroy({
        machineId,
        confirmation: otherAsk.confirmation,
        principal: "local-window",
      }),
    ).toMatchObject({ kind: "refused", reason: "confirmation-required" });
    expect(fake.calls.some((call) => call.act === "destroy")).toBe(false);

    const ask = machines.requestDestroy({ machineId, principal: "local-window" });
    if (ask.kind !== "confirm") throw Error("Expected a confirmation");
    expect(ask).toMatchObject({ name: "Build box", expiresAt: "2026-11-14T12:05:00.000Z" });
    const destroyed = await machines.destroy({
      machineId,
      confirmation: ask.confirmation,
      principal: "local-window",
    });
    expect(destroyed).toMatchObject({
      kind: "changed",
      machine: { lifecycle: "destroyed", state: "destroyed" },
    });
    expect(fake.machines.get("m-1")).toBe("destroyed");

    // The confirmation is spent.
    expect(
      await machines.destroy({
        machineId,
        confirmation: ask.confirmation,
        principal: "local-window",
      }),
    ).toMatchObject({ kind: "refused" });
    expect(fake.calls.filter((call) => call.act === "destroy")).toHaveLength(1);
    expect(journaledEventNames(journal)).toContain(CLOUD_MACHINES_EVENT_NAMES.destroyed);
  });

  it("offers no target from a disabled plugin and creates nothing", async () => {
    const journal = openJournal();
    const fake = fakeCloudMachineTarget();
    const { machines, handles } = host(journal, fake.target, {
      installed: true,
      trusted: true,
      enabled: false,
    });

    expect(machines.view().targets).toEqual([]);
    expect(await machines.create({ ...createInput, principal: "local-window" })).toMatchObject({
      kind: "refused",
      reason: "target-not-offered",
    });
    expect(fake.calls).toEqual([]);
    expect(handles).toEqual([]);
    expect(journaledEventNames(journal)).toEqual([]);
  });

  it("pins the host key the provider reported before the folder check, and keeps it when a later answer reports another", async () => {
    const journal = openJournal();
    const reported = "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIFakeHostKeyReportedByTheProvider0001";
    const fake = fakeCloudMachineTarget({
      hostKeys: [reported],
      hostKeysAfterCreate: [
        "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIAnotherKeyAfterCreation000000002",
      ],
    });
    const { machines, pinsAtFolderCheck } = host(journal, fake.target);
    const address = { alias: "m-1.machines.test", user: "octant" };

    const created = await machines.create({ ...createInput, principal: "local-window" });
    if (created.kind !== "changed" || created.machine === undefined)
      throw Error("Expected fixture");
    expect(pinsAtFolderCheck).toEqual([[reported]]);
    expect(machines.pinnedHostKeys(address)).toEqual([reported]);

    await machines.refresh({ machineId: String(created.machine.id), principal: "local-window" });
    expect(machines.pinnedHostKeys(address)).toEqual([reported]);
    expect(host(journal, fake.target).machines.pinnedHostKeys(address)).toEqual([reported]);
    expect(machines.pinnedHostKeys({ alias: "m-1.machines.test", user: "root" })).toBeUndefined();
  });

  it("refuses a provider's host key that carries anything but a key, and records the creation as uncertain", async () => {
    const journal = openJournal();
    const fake = fakeCloudMachineTarget({
      hostKeys: ["ssh-ed25519 AAAAC3Nza\n* ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIAttacker"],
    });
    const { machines, projects } = host(journal, fake.target);

    expect(await machines.create({ ...createInput, principal: "local-window" })).toMatchObject({
      kind: "refused",
      reason: "provider-failed",
    });
    expect(machines.view().machines).toEqual([
      expect.objectContaining({ lifecycle: "creation-uncertain" }),
    ]);
    expect(projects.projects()).toEqual([]);
  });

  it("pins nothing for a destroyed machine, so a reused address is not held to its key", async () => {
    const journal = openJournal();
    const fake = fakeCloudMachineTarget({
      hostKeys: ["ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIFakeHostKeyReportedByTheProvider0001"],
    });
    const { machines } = host(journal, fake.target);
    const created = await machines.create({ ...createInput, principal: "local-window" });
    if (created.kind !== "changed" || created.machine === undefined)
      throw Error("Expected fixture");
    const machineId = String(created.machine.id);
    const confirm = machines.requestDestroy({ machineId, principal: "local-window" });
    if (confirm.kind !== "confirm") throw Error("Expected a confirmation");
    await machines.destroy({
      machineId,
      confirmation: confirm.confirmation,
      principal: "local-window",
    });

    expect(machines.pinnedHostKeys({ alias: "m-1.machines.test", user: "octant" })).toBeUndefined();
  });

  it("keeps the provider's own hourly cost with its source and when it was read, and invents none", async () => {
    const journal = openJournal();
    const priced = fakeCloudMachineTarget({
      costPerHour: { amount: "0.0179", currency: "USD", source: "Provider price list for small" },
    });
    const created = await host(journal, priced.target).machines.create({
      ...createInput,
      principal: "local-window",
    });
    expect(created).toMatchObject({
      machine: {
        costPerHour: {
          amount: "0.0179",
          currency: "USD",
          source: "Provider price list for small",
          observedAt: "2026-11-14T12:00:00.000Z",
        },
      },
    });

    const unpriced = await host(openJournal(), fakeCloudMachineTarget().target).machines.create({
      ...createInput,
      principal: "local-window",
    });
    if (unpriced.kind !== "changed" || unpriced.machine === undefined)
      throw Error("Expected fixture");
    expect(unpriced.machine.costPerHour).toBeUndefined();
  });

  it("refuses every call to a suspended machine's server by name until the person resumes it", async () => {
    const journal = openJournal();
    const fake = fakeCloudMachineTarget();
    const { machines } = host(journal, fake.target);
    const address = { alias: "m-1.machines.test", user: "octant" };
    const created = await machines.create({ ...createInput, principal: "local-window" });
    if (created.kind !== "changed" || created.machine === undefined)
      throw Error("Expected fixture");
    const machineId = String(created.machine.id);
    const projectId = String(created.machine.projectId);

    expect(await machines.resume({ machineId, principal: "local-window" })).toMatchObject({
      reason: "machine-not-suspended",
    });
    expect(machines.suspendedRefusal(address)).toBeUndefined();
    await machines.suspend({ machineId, principal: "local-window" });
    expect(machines.machineForProject(projectId)).toMatchObject({ state: "suspended" });
    expect(machines.suspendedRefusal(address)).toBe(CLOUD_MACHINE_SUSPENDED_MESSAGE);
    expect(CLOUD_MACHINE_SUSPENDED_MESSAGE).toContain("This machine is suspended; resume it first");
    const restarted = host(journal, fake.target).machines;
    expect(restarted.machineForProject(projectId)).toMatchObject({ state: "suspended" });
    expect(restarted.suspendedRefusal(address)).toBe(CLOUD_MACHINE_SUSPENDED_MESSAGE);
    await machines.resume({ machineId, principal: "local-window" });
    expect(machines.machineForProject(projectId)).toMatchObject({ state: "running" });
    expect(machines.suspendedRefusal(address)).toBeUndefined();
  });

  it("keeps a creation whose answer never arrived on record as uncertain, binding nothing", async () => {
    const journal = openJournal();
    const fake = fakeCloudMachineTarget({ create: "throws" });
    const { machines, projects } = host(journal, fake.target);

    expect(await machines.create({ ...createInput, principal: "local-window" })).toMatchObject({
      kind: "refused",
      reason: "provider-failed",
    });
    expect(machines.view().machines).toEqual([
      expect.objectContaining({ lifecycle: "creation-uncertain", name: "Build box" }),
    ]);
    expect(projects.projects()).toEqual([]);
    expect(journaledEventNames(journal)).toEqual([
      CLOUD_MACHINES_EVENT_NAMES.creationRequested,
      CLOUD_MACHINES_EVENT_NAMES.creationEnded,
    ]);
  });

  it("finds a machine whose creation answer was lost, and binds it with the pinned host key", async () => {
    const journal = openJournal();
    const hostKeys = ["ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIFakeHostKey"];
    const fake = fakeCloudMachineTarget({ create: "loses-answer", hostKeys });
    const { machines, projects, pinsAtFolderCheck } = host(journal, fake.target);

    expect(await machines.create({ ...createInput, principal: "local-window" })).toMatchObject({
      kind: "changed",
      machine: { lifecycle: "created", providerMachineId: "m-1", state: "running" },
    });
    expect(projects.projects()).toHaveLength(1);
    expect(pinsAtFolderCheck).toEqual([hostKeys]);
    expect(fake.machines.size).toBe(1);
    expect(host(journal, fake.target).machines.view()).toEqual(machines.view());
  });

  it("lets the person destroy a machine that exists but cannot be connected to", async () => {
    const journal = openJournal();
    const fake = fakeCloudMachineTarget({
      create: "loses-answer",
      find: () => "not-connectable",
    });
    const { machines, projects } = host(journal, fake.target);
    await machines.create({ ...createInput, principal: "local-window" });
    const [machine] = machines.view().machines;
    expect(machine).toMatchObject({ lifecycle: "created", providerMachineId: "m-1" });
    expect(machine?.endpoint).toBeUndefined();
    expect(projects.projects()).toEqual([]);

    const machineId = String(machine?.id);
    expect(await machines.bindProject({ machineId, principal: "local-window" })).toMatchObject({
      kind: "refused",
      reason: "provider-failed",
    });
    const asked = machines.requestDestroy({ machineId, principal: "local-window" });
    if (asked.kind !== "confirm") throw new Error("a confirmation was expected");
    await machines.destroy({
      machineId,
      confirmation: asked.confirmation,
      principal: "local-window",
    });
    expect(fake.machines.get("m-1")).toBe("destroyed");
    expect(machines.view().machines).toEqual([
      expect.objectContaining({ lifecycle: "destroyed", providerMachineId: "m-1" }),
    ]);
  });

  it("finishes the connection when the person binds a found machine that has become ready", async () => {
    const journal = openJournal();
    let answer: "not-connectable" | "ready" = "not-connectable";
    const fake = fakeCloudMachineTarget({ create: "loses-answer", find: () => answer });
    const { machines, projects } = host(journal, fake.target);
    await machines.create({ ...createInput, principal: "local-window" });
    const machineId = String(machines.view().machines[0]?.id);
    answer = "ready";
    expect(await machines.bindProject({ machineId, principal: "local-window" })).toMatchObject({
      kind: "changed",
    });
    expect(projects.projects()).toHaveLength(1);
  });

  it("looks again for an uncertain creation after a restart, and only for a person", async () => {
    const journal = openJournal();
    let answer: "throws" | "ready" = "throws";
    const fake = fakeCloudMachineTarget({ create: "loses-answer", find: () => answer });
    await host(journal, fake.target).machines.create({
      ...createInput,
      principal: "local-window",
    });
    const { machines, projects } = host(journal, fake.target);
    const machineId = String(machines.view().machines[0]?.id);
    expect(machines.view().machines).toEqual([
      expect.objectContaining({ lifecycle: "creation-uncertain" }),
    ]);

    const asked = fake.calls.length;
    for (const principal of ["agent", "routine", "remote-device"] as const) {
      expect(await machines.refresh({ machineId, principal })).toMatchObject({
        kind: "refused",
        reason: "needs-person",
      });
    }
    expect(fake.calls).toHaveLength(asked);
    answer = "ready";
    await machines.refresh({ machineId, principal: "local-window" });
    const [found] = machines.view().machines;
    expect(found).toMatchObject({ lifecycle: "created", providerMachineId: "m-1" });
    expect(found?.detail).toBeUndefined();
    expect(projects.projects()).toHaveLength(1);
    expect(fake.machines.size).toBe(1);
  });

  it("treats a creation the host stopped in the middle of as uncertain, not still creating", async () => {
    const journal = openJournal();
    const fake = fakeCloudMachineTarget();
    const stopped = host(journal, {
      ...fake.target,
      create: (input) => {
        void fake.target.create(input);
        return new Promise(() => {});
      },
    });
    void stopped.machines.create({ ...createInput, principal: "local-window" });
    await vi.waitFor(() => expect(fake.machines.size).toBe(1));

    const { machines } = host(journal, fake.target);
    const [machine] = machines.view().machines;
    expect(machine).toMatchObject({ lifecycle: "creation-uncertain" });
    await machines.refresh({ machineId: String(machine?.id), principal: "local-window" });
    expect(machines.view().machines[0]).toMatchObject({
      lifecycle: "created",
      providerMachineId: "m-1",
    });
  });

  it("believes a provider that lists no machine only once a late creation could have shown up", async () => {
    const journal = openJournal();
    let time = Date.parse("2026-11-14T12:00:00.000Z");
    const fake = fakeCloudMachineTarget({ create: "throws" });
    const { machines } = host(journal, fake.target, undefined, () => time);
    await machines.create({ ...createInput, principal: "local-window" });
    const machineId = String(machines.view().machines[0]?.id);

    time += 60_000;
    expect(await machines.refresh({ machineId, principal: "local-window" })).toMatchObject({
      kind: "refused",
      reason: "provider-failed",
    });
    expect(machines.view().machines[0]).toMatchObject({ lifecycle: "creation-uncertain" });
    time += 10 * 60_000;
    expect(await machines.refresh({ machineId, principal: "local-window" })).toMatchObject({
      kind: "changed",
    });
    expect(machines.view().machines[0]).toMatchObject({ lifecycle: "creation-refused" });
  });

  it("names the switch to turn on when a window asks for a machine while it is off", async () => {
    const journal = openJournal();
    const fake = fakeCloudMachineTarget();
    const { machines, provisioningEnabled } = host(journal, fake.target);
    provisioningEnabled.mockReturnValue(false);
    const capability = "DDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDA";
    const windows = new WindowAuthorityStore();
    windows.register({
      windowId: decodeWindowId("00000000-0000-4000-8000-000000000939"),
      capability,
      now: 0,
    });
    const route = createCloudMachineRouteHandler({
      service: machines,
      windowAuthorityStore: windows,
      now: () => 1,
    });

    const refused = await route(
      new Request("http://127.0.0.1/api/cloud-machines", {
        method: "POST",
        body: JSON.stringify({ kind: "create-cloud-machine", ...createInput }),
        headers: { "x-octant-window-capability": capability },
      }),
    );

    expect(refused?.status).toBe(409);
    expect(await refused?.json()).toEqual({
      kind: "cloud-machines-refused",
      reason: "provisioning-disabled",
      message: "Turn on Create cloud machines in Settings › Experimental first.",
    });
    expect(fake.calls).toEqual([]);
  });

  it("takes the principal from the request, so only a local window creates, and the server Project shows the machine", async () => {
    const journal = openJournal();
    const fake = fakeCloudMachineTarget();
    const { machines, projects } = host(journal, fake.target);
    const windowId = decodeWindowId("00000000-0000-4000-8000-000000000935");
    const capability = "BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBA";
    const windows = new WindowAuthorityStore();
    windows.register({ windowId, capability, now: 0 });
    const route = createCloudMachineRouteHandler({
      service: machines,
      windowAuthorityStore: windows,
      now: () => 1,
    });
    const body = JSON.stringify({ kind: "create-cloud-machine", ...createInput });

    expect(
      (await route(new Request("http://127.0.0.1/api/cloud-machines", { method: "POST", body })))
        ?.status,
    ).toBe(401);
    const remote = new Request("http://127.0.0.1/api/cloud-machines", { method: "POST", body });
    bindPrincipalRouteContext(remote, {
      principal: {
        kind: "remote-device",
        deviceId: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee",
      } as never,
      scopeId: windowId,
    });
    // A device session that is not the host's own person is refused before the service.
    expect((await route(remote))?.status).toBe(403);
    expect(fake.calls).toEqual([]);

    const local = await route(
      new Request("http://127.0.0.1/api/cloud-machines", {
        method: "POST",
        body,
        headers: { "x-octant-window-capability": capability },
      }),
    );
    expect(await local?.json()).toMatchObject({
      kind: "cloud-machines-updated",
      view: {
        targets: [{ targetId: "example.machines/fake", displayName: "Fake cloud" }],
        machines: [{ lifecycle: "created", state: "running" }],
      },
    });

    const catalog = createServerProjectRouteHandler({
      store: projects,
      windowAuthorityStore: windows,
      cloudMachineOf: (projectId) => machines.machineForProject(projectId),
      now: () => 1,
    });
    const listed = await catalog(
      new Request("http://127.0.0.1/api/server-projects", {
        headers: { "x-octant-window-capability": capability },
      }),
    );
    expect(await listed?.json()).toMatchObject({
      view: {
        projects: [
          {
            name: "Build box",
            cloudMachine: { targetId: "example.machines/fake", state: "running" },
          },
        ],
      },
    });
  });

  it("asks the provider again for a machine it left in between states, and lets the next act through", async () => {
    const journal = openJournal();
    const fake = fakeCloudMachineTarget({ transitional: true });
    const { machines } = host(journal, fake.target);
    const created = await machines.create({ ...createInput, principal: "local-window" });
    if (created.kind !== "changed" || created.machine === undefined)
      throw Error("Expected fixture");
    const machineId = String(created.machine.id);

    expect(await machines.suspend({ machineId, principal: "local-window" })).toMatchObject({
      kind: "changed",
      machine: { state: "suspending" },
    });
    // The provider has since finished; the next act reads that before it is gated.
    expect(await machines.resume({ machineId, principal: "local-window" })).toMatchObject({
      kind: "changed",
      machine: { state: "resuming" },
    });
    expect(fake.calls.map((call) => call.act)).toEqual(["create", "suspend", "describe", "resume"]);

    // A person's refresh journals what the provider reports, so a restart keeps it.
    expect(await machines.refresh({ machineId, principal: "local-window" })).toMatchObject({
      kind: "changed",
      machine: { state: "running" },
    });
    expect(host(journal, fake.target).machines.view().machines).toEqual([
      expect.objectContaining({ state: "running", lifecycle: "created" }),
    ]);
    expect(await machines.refresh({ machineId, principal: "agent" })).toMatchObject({
      reason: "needs-person",
    });
  });

  it("keeps a machine whose destroy is still in progress live until the provider reports it gone", async () => {
    const journal = openJournal();
    const fake = fakeCloudMachineTarget({ transitional: true });
    const { machines } = host(journal, fake.target);
    const created = await machines.create({ ...createInput, principal: "local-window" });
    if (created.kind !== "changed" || created.machine === undefined)
      throw Error("Expected fixture");
    const machineId = String(created.machine.id);
    const ask = machines.requestDestroy({ machineId, principal: "local-window" });
    if (ask.kind !== "confirm") throw Error("Expected a confirmation");

    expect(
      await machines.destroy({
        machineId,
        confirmation: ask.confirmation,
        principal: "local-window",
      }),
    ).toMatchObject({ kind: "changed", machine: { lifecycle: "created", state: "destroying" } });
    expect(journaledEventNames(journal)).not.toContain(CLOUD_MACHINES_EVENT_NAMES.destroyed);

    expect(await machines.refresh({ machineId, principal: "local-window" })).toMatchObject({
      kind: "changed",
      machine: { lifecycle: "destroyed", state: "destroyed" },
    });
    expect(journaledEventNames(journal)).toContain(CLOUD_MACHINES_EVENT_NAMES.destroyed);
  });

  it("keeps the view within its schema however many creations were refused", async () => {
    const journal = openJournal();
    const fake = fakeCloudMachineTarget({ create: "refused" });
    const { machines } = host(journal, fake.target);
    for (let attempt = 0; attempt < 40; attempt += 1) {
      await machines.create({ ...createInput, name: `Box ${attempt}`, principal: "local-window" });
    }

    const view = machines.view();
    expect(() => Schema.decodeUnknownSync(CloudMachinesView)(view)).not.toThrow();
    expect(view.machines).toHaveLength(MAX_SETTLED_CLOUD_MACHINES_SHOWN);
    // The most recent settled machines are the ones shown.
    expect(view.machines.at(-1)).toMatchObject({ name: "Box 39", lifecycle: "creation-refused" });
  });

  it("stores a cloud credential only for a person, mints a per-machine octant-key on create, passes it on resume, and releases handles", async () => {
    const journal = openJournal();
    const storedSecrets = new Map<string, string>();
    const mintedKeys = new Map<string, string>();
    const deletedKeys: Array<string> = [];
    const releasedHandles: Array<string> = [];
    const seenKeys: Array<{ readonly act: string; readonly sshPublicKey: string | undefined }> = [];
    let keySeq = 0;

    const target: CloudMachineTarget = {
      kind: "cloud-machine-target",
      find: async () => ({ status: "missing" }),
      create: async (input) => {
        seenKeys.push({ act: "create", sshPublicKey: input.sshPublicKey });
        return {
          status: "created",
          machine: {
            providerMachineId: "vm-keyed-1",
            state: "running",
            endpoint: { host: "keyed.machines.test", user: "user" },
          },
        };
      },
      describe: async () => ({
        status: "accepted",
        machine: { providerMachineId: "vm-keyed-1", state: "running" },
      }),
      suspend: async () => ({
        status: "accepted",
        machine: { providerMachineId: "vm-keyed-1", state: "suspended" },
      }),
      resume: async (input) => {
        seenKeys.push({ act: "resume", sshPublicKey: input.sshPublicKey });
        return {
          status: "accepted",
          machine: { providerMachineId: "vm-keyed-1", state: "running" },
        };
      },
      destroy: async () => ({ status: "missing" }),
    };

    const servers = new ShieldServerStore({
      journal,
      personActor: person,
      hostActor: { kind: "system", actorId: OCTANT_LOCAL_ACTOR_ID },
      uuid: randomUUID,
      clock: () => "2026-11-14T12:00:00.000Z",
    });
    servers.load();
    const projects = new ServerProjectStore({
      journal,
      personActor: person,
      uuid: randomUUID,
      clock: () => "2026-11-14T12:00:00.000Z",
      servers: () => servers.servers(),
      connection: {
        run: async (_server, input) => ({
          status: "ran",
          exitCode: 0,
          output: Buffer.from(`${input.args?.[0] ?? ""}\n`),
          truncated: false,
          errorOutput: "",
        }),
      },
    });
    projects.load();
    let provisioningEnabled = false;
    const machines = new CloudMachineService({
      journal,
      provisioningEnabled: () => provisioningEnabled,
      personActor: person,
      uuid: randomUUID,
      clock: () => "2026-11-14T12:00:00.000Z",
      now: () => Date.parse("2026-11-14T12:00:00.000Z"),
      targets: () =>
        offeredCloudMachineTargets([
          {
            targetId: "example.machines/keyed",
            displayName: "Keyed cloud",
            facts: { installed: true, trusted: true, enabled: true },
            target,
          },
        ]),
      credentialHandle: async ({ reference }) =>
        storedSecrets.has(reference) ? { handleId: `h-${++keySeq}` } : undefined,
      releaseCredentialHandle: (handle) => releasedHandles.push(handle.handleId),
      storeCredential: async (secret) => {
        const ref = randomUUID();
        storedSecrets.set(ref, secret);
        return ref;
      },
      sshKeys: {
        ensure: async (serverId) => {
          const line = `ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIKeyFor${serverId.slice(0, 8)}`;
          mintedKeys.set(serverId, line);
          return line;
        },
        publicKey: async (serverId) => mintedKeys.get(serverId),
        delete: async (serverId) => {
          deletedKeys.push(serverId);
          return mintedKeys.delete(serverId);
        },
      },
      servers,
      projects,
    });
    machines.load();

    expect(
      await machines.storeCredential({ credential: "secret-api-key", principal: "agent" }),
    ).toMatchObject({ kind: "refused", reason: "needs-person" });
    expect(
      await machines.storeCredential({ credential: "secret-api-key", principal: "local-window" }),
    ).toMatchObject({ kind: "refused", reason: "provisioning-disabled" });
    expect(storedSecrets.size).toBe(0);

    provisioningEnabled = true;
    const stored = await machines.storeCredential({
      credential: "secret-api-key",
      principal: "local-window",
    });
    if (stored.kind !== "credential-stored") throw Error("Expected stored credential reference");
    expect(JSON.stringify(stored)).not.toContain("secret-api-key");

    const created = await machines.create({
      targetId: "example.machines/keyed",
      name: "Keyed box",
      recipe: { image: "ubuntu-24.04", size: "default", region: "auto" },
      credentialReference: String(stored.credentialReference),
      folder: "/home/user",
      principal: "local-window",
    });
    if (created.kind !== "changed" || created.machine === undefined)
      throw Error("Expected created machine");
    const machineId = String(created.machine.id);
    const expectedKey = `ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIKeyFor${machineId.slice(0, 8)}`;

    expect(seenKeys).toEqual([{ act: "create", sshPublicKey: expectedKey }]);
    expect(servers.servers()).toEqual([
      expect.objectContaining({
        serverId: created.machine.id,
        alias: "keyed.machines.test",
        user: "user",
        signIn: "octant-key",
      }),
    ]);

    await machines.suspend({ machineId, principal: "local-window" });
    await machines.resume({ machineId, principal: "local-window" });
    expect(seenKeys).toEqual([
      { act: "create", sshPublicKey: expectedKey },
      { act: "resume", sshPublicKey: expectedKey },
    ]);

    const ask = machines.requestDestroy({ machineId, principal: "local-window" });
    if (ask.kind !== "confirm") throw Error("Expected confirmation");
    await machines.destroy({
      machineId,
      confirmation: ask.confirmation,
      principal: "local-window",
    });
    expect(deletedKeys).toEqual([machineId]);
    expect(releasedHandles).toEqual(["h-1", "h-2", "h-3", "h-4"]);
  });

  it("auto-binds a newly created Boat.dev octant-key cloud machine as a Server Project through keptKeyServerConnection", async () => {
    const journal = openJournal();
    const mintedKeys = new Map<string, string>();
    const authorizedPublicKeys: string[] = [];
    const seenIdentityAgents: Array<string | undefined> = [];
    const agentOpenDuringRun: boolean[] = [];

    const boatHttps: CloudMachineHttpsPort = {
      request: async (req) => {
        const path = new URL(req.url).pathname.replace(/^\/api\/v1/, "");
        const body =
          typeof req.body === "string" && req.body.length > 0
            ? (JSON.parse(req.body) as Record<string, unknown>)
            : undefined;
        const json = (status: number, payload: unknown) => ({
          status: "answered" as const,
          httpStatus: status,
          headers: { "content-type": "application/json" },
          body: new TextEncoder().encode(JSON.stringify(payload)),
        });
        if (req.method === "POST" && path === "/sandboxes") {
          return json(202, {
            ok: true,
            sandbox: { id: "bx_boatbind1", name: "Boat dev box", state: "ready" },
          });
        }
        if (req.method === "POST" && path === "/sandboxes/bx_boatbind1/sshkey") {
          if (typeof body?.key === "string") authorizedPublicKeys.push(body.key);
          return json(200, {
            ok: true,
            success: true,
            machineIp: "203.0.113.55",
            sshUser: "user",
            hostKey: "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIBoatHostKeyPin1234567890 root@boat",
          });
        }
        return json(404, { ok: false });
      },
    };
    const boatTarget = createBoatCloudMachineTarget({
      https: boatHttps,
    });

    const servers = new ShieldServerStore({
      journal,
      personActor: person,
      hostActor: { kind: "system", actorId: OCTANT_LOCAL_ACTOR_ID },
      uuid: randomUUID,
      clock: () => "2026-11-14T12:00:00.000Z",
    });
    servers.load();

    const sshKeys = {
      ensure: async (serverId: string) => {
        const line = "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIA==";
        mintedKeys.set(serverId, line);
        return line;
      },
      publicKey: async (serverId: string) => mintedKeys.get(serverId),
      signLogin: async () => undefined,
      delete: async (serverId: string) => mintedKeys.delete(serverId),
    };

    const connection = keptKeyServerConnection({
      connection: {
        run: async (_server, input) => {
          seenIdentityAgents.push(input.identityAgent);
          agentOpenDuringRun.push(
            input.identityAgent !== undefined && existsSync(input.identityAgent),
          );
          return {
            status: "ran",
            exitCode: 0,
            output: Buffer.from(`${input.args?.[0] ?? ""}\n`),
            truncated: false,
            errorOutput: "",
          };
        },
      },
      servers: () => servers.servers(),
      keys: sshKeys,
    });

    const projects = new ServerProjectStore({
      journal,
      personActor: person,
      uuid: randomUUID,
      clock: () => "2026-11-14T12:00:00.000Z",
      servers: () => servers.servers(),
      connection,
      supportsKeptKey: true,
    });
    projects.load();

    const machines = new CloudMachineService({
      journal,
      provisioningEnabled: () => true,
      personActor: person,
      uuid: randomUUID,
      clock: () => "2026-11-14T12:00:00.000Z",
      now: () => Date.parse("2026-11-14T12:00:00.000Z"),
      targets: () =>
        offeredCloudMachineTargets([
          {
            targetId: BOAT_CLOUD_MACHINE_TARGET_ID,
            displayName: "Boat.dev",
            facts: { installed: true, trusted: true, enabled: true },
            target: boatTarget,
          },
        ]),
      credentialHandle: async () => ({ handleId: "boat-handle-1" }),
      sshKeys,
      servers,
      projects,
    });
    machines.load();

    const created = await machines.create({
      targetId: BOAT_CLOUD_MACHINE_TARGET_ID,
      name: "Boat dev box",
      recipe: { image: "ubuntu-24.04", size: "default", region: "auto" },
      credentialReference: randomUUID(),
      folder: "/home/user",
      principal: "local-window",
    });

    expect(created.kind).toBe("changed");
    if (created.kind !== "changed" || created.machine === undefined) {
      throw new Error("Expected Boat.dev cloud machine to be created");
    }
    // Auto-binding succeeded cleanly with no `kept-key-unsupported` error message.
    expect(created.message).toBeUndefined();
    expect(created.machine.projectId).toBeDefined();
    expect(created.machine.serverId).toBe(created.machine.id);
    expect(authorizedPublicKeys).toEqual(["ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIA=="]);
    expect(servers.servers()).toEqual([
      expect.objectContaining({
        serverId: created.machine.id,
        alias: "203.0.113.55",
        user: "user",
        signIn: "octant-key",
      }),
    ]);
    expect(projects.projects()).toEqual([
      expect.objectContaining({
        id: created.machine.projectId,
        name: "Boat dev box",
        serverId: created.machine.id,
        folder: "/home/user",
      }),
    ]);
    expect(seenIdentityAgents).toHaveLength(1);
    expect(seenIdentityAgents[0]).toContain("/octant-ssh-key-");
    expect(agentOpenDuringRun).toEqual([true]);
    expect(existsSync(seenIdentityAgents[0] ?? "")).toBe(false);

    // Setup check also passes for the Boat.dev octant-key server without a personal SSH agent.
    const setupChecks = new RemoteSetupChecks({
      servers: () => servers.servers(),
      agentAvailable: () => false,
      connection,
      supportsKeptKey: true,
    });
    expect(
      await setupChecks.check({
        serverId: created.machine.id,
        runtime: "octant-harness",
        folder: "/home/user",
      }),
    ).toEqual({
      status: "connected",
      reason: "ready",
      folder: "/home/user",
    });
  });

  it.skipIf(!canRunThrowawaySshd)(
    "binds, checks, streams, and opens a terminal on a Boat.dev octant-key machine over real SSH with no personal SSH agent",
    async () => {
      const memoryStore = (): CredentialStore => {
        const entries = new Map<string, string>();
        return {
          set: async (id, value) => void entries.set(id, value),
          has: async (id) => entries.has(id),
          resolve: async (id) => {
            const value = entries.get(id);
            if (value === undefined) throw new CredentialStoreFailure("missing");
            return value;
          },
          delete: async (id) => void entries.delete(id),
        };
      };

      const sshd = await startThrowawaySshd();
      const broker = await startCredentialBroker(
        memoryStore(),
        undefined,
        undefined,
        memoryStore(),
        memoryStore(),
        memoryStore(),
        memoryStore(),
        memoryStore(),
        memoryStore(),
        undefined,
        memoryStore(),
      );
      const workspace = join(sshd.root, "boat-workspace");
      mkdirSync(workspace);
      const hostKey = readFileSync(join(sshd.root, "hostkey.pub"), "utf8")
        .split(" ")
        .slice(0, 2)
        .join(" ");

      try {
        const journal = openJournal();
        const sshKeys = makeServerSshKeysBrokerClient({ url: broker.url, token: broker.token });
        const servers = new ShieldServerStore({
          journal,
          personActor: person,
          hostActor: { kind: "system", actorId: OCTANT_LOCAL_ACTOR_ID },
          uuid: randomUUID,
          clock: () => "2026-11-14T12:00:00.000Z",
        });
        servers.load();

        let pinHostKeys:
          | ((server: {
              readonly alias: string;
              readonly user: string;
            }) => ReadonlyArray<string> | undefined)
          | undefined;
        // No personal SSH agent socket is provided: every SSH operation must sign
        // exclusively through Octant's broker-kept Ed25519 key and pinned host key.
        const rawConnection = new ServerConnection({
          agentSocket: () => undefined,
          configFile: sshd.configFile,
          pinnedHostKeys: (server) => pinHostKeys?.(server),
        });
        const connection = keptKeyServerConnection({
          connection: rawConnection,
          servers: () => servers.servers(),
          keys: sshKeys,
        });
        const projects = new ServerProjectStore({
          journal,
          personActor: person,
          uuid: randomUUID,
          clock: () => "2026-11-14T12:00:00.000Z",
          servers: () => servers.servers(),
          connection,
          supportsKeptKey: true,
        });
        projects.load();

        const boatHttps: CloudMachineHttpsPort = {
          request: async (req) => {
            const path = new URL(req.url).pathname.replace(/^\/api\/v1/, "");
            const body =
              typeof req.body === "string" && req.body.length > 0
                ? (JSON.parse(req.body) as Record<string, unknown>)
                : undefined;
            const json = (status: number, payload: unknown) => ({
              status: "answered" as const,
              httpStatus: status,
              headers: { "content-type": "application/json" },
              body: new TextEncoder().encode(JSON.stringify(payload)),
            });
            if (req.method === "POST" && path === "/sandboxes") {
              return json(202, {
                ok: true,
                sandbox: { id: "bx_realssh1", name: "Boat live SSH", state: "ready" },
              });
            }
            if (req.method === "POST" && path === "/sandboxes/bx_realssh1/sshkey") {
              // Replace authorized_keys so only the broker-minted octant-key can log in.
              writeFileSync(join(sshd.root, "authorized_keys"), `${String(body?.key)}\n`, {
                mode: 0o600,
              });
              return json(200, {
                ok: true,
                success: true,
                // Use the stranger alias whose known_hosts is empty, proving the API host key pin works too.
                machineIp: sshd.unknownHostAlias,
                sshUser: sshd.user,
                hostKey,
              });
            }
            return json(404, { ok: false });
          },
        };
        const boatTarget = createBoatCloudMachineTarget({
          https: boatHttps,
        });
        const machines = new CloudMachineService({
          journal,
          provisioningEnabled: () => true,
          personActor: person,
          uuid: randomUUID,
          clock: () => "2026-11-14T12:00:00.000Z",
          now: () => Date.parse("2026-11-14T12:00:00.000Z"),
          targets: () =>
            offeredCloudMachineTargets([
              {
                targetId: BOAT_CLOUD_MACHINE_TARGET_ID,
                displayName: "Boat.dev",
                facts: { installed: true, trusted: true, enabled: true },
                target: boatTarget,
              },
            ]),
          credentialHandle: async () => ({ handleId: "boat-live-handle" }),
          sshKeys,
          servers,
          projects,
        });
        machines.load();
        pinHostKeys = (server) => machines.pinnedHostKeys(server);

        const created = await machines.create({
          targetId: BOAT_CLOUD_MACHINE_TARGET_ID,
          name: "Boat live SSH",
          recipe: { image: "ubuntu-24.04", size: "default", region: "auto" },
          credentialReference: randomUUID(),
          folder: workspace,
          principal: "local-window",
        });
        expect(created.kind).toBe("changed");
        if (created.kind !== "changed" || created.machine === undefined) {
          throw new Error("Expected Boat.dev cloud machine to be created");
        }
        expect(created.message).toBeUndefined();
        expect(created.machine.projectId).toBeDefined();
        expect(projects.projects()).toEqual([
          expect.objectContaining({
            id: created.machine.projectId,
            folder: workspace,
          }),
        ]);

        // Read-only setup probe works over octant-key without a personal SSH agent.
        const setupChecks = new RemoteSetupChecks({
          servers: () => servers.servers(),
          agentAvailable: () => false,
          connection,
          supportsKeptKey: true,
        });
        expect(
          await setupChecks.check({
            serverId: created.machine.id,
            runtime: "octant-harness",
            folder: workspace,
          }),
        ).toEqual({
          status: "connected",
          reason: "ready",
          folder: workspace,
        });

        // Long-running SSH stream (used by Codex / Claude Code on the server) works over octant-key.
        const address = { alias: sshd.unknownHostAlias, user: sshd.user };
        const stream = connection.openStream(address, {
          script: 'printf "stream-ok\\n"; exec cat',
        });
        if (stream.status !== "open") throw new Error(stream.message);
        const chunks: Buffer[] = [];
        stream.stdout.on("data", (chunk: Buffer) => chunks.push(chunk));
        stream.stdin.write("ping\n");
        stream.stop();
        expect(await stream.exited).toEqual({ exitCode: 0 });
        expect(Buffer.concat(chunks).toString("utf8")).toBe("stream-ok\nping\n");

        // Interactive server terminal opens via scoped kept-key IdentityAgent.
        const login = serverTerminalLogin(connection, address, workspace);
        if ("kind" in login) throw new Error(login.message);
        const terminals = new TerminalService({
          port: { start: vi.fn() } as never,
          inheritedEnvironment: {},
          credentials: { resolve: async () => "never" },
        });
        await terminals.launch({
          terminalId: "boat-octant-key-term",
          shell: "/bin/sh",
          cwd: workspace,
          stateScope: "server",
          columns: 100,
          rows: 30,
          credentialReferences: [],
          server: login,
        });
        terminals.write("boat-octant-key-term", "pwd -P; echo boat-key-ok\n");
        await vi.waitFor(
          () =>
            expect(terminals.attach("boat-octant-key-term").transcript.chunks.join("")).toContain(
              "boat-key-ok",
            ),
          { timeout: 15_000 },
        );
        await terminals.terminate("boat-octant-key-term");

        // Dev-server preview forwards HTTP over `ssh -W` using the scoped octant-key agent.
        const remoteApp = createHttpServer((_req, res) => res.end("boat-preview-ok"));
        await new Promise<void>((resolve) => remoteApp.listen(0, "127.0.0.1", resolve));
        const appAddress = remoteApp.address();
        if (appAddress === null || typeof appAddress === "string") {
          throw new Error("Expected remote app port");
        }
        const tunnels = new ServerPreviewTunnels({
          now: () => Date.now(),
          address: () => ({ server: address, identity: "boat-preview" }),
          ownerCurrent: () => true,
          agentSocket: () => undefined,
          configFile: sshd.configFile,
          pinnedKnownHosts: (server) => connection.pinnedKnownHostsFile(server),
          openKeptKeyAgent: (server) =>
            openKeptKeyAgentForServer({
              server,
              servers: () => servers.servers(),
              keys: sshKeys,
            }),
          record: () => true,
        });
        try {
          const opened = await tunnels.start(
            String(created.machine.projectId),
            "local-window",
            appAddress.port,
            0,
          );
          if (opened.kind !== "tunnel") {
            throw new Error(`Expected preview tunnel, got ${opened.reason}`);
          }
          expect(await (await fetch(opened.view.endpoint)).text()).toBe("boat-preview-ok");
        } finally {
          await tunnels.close();
          remoteApp.closeAllConnections();
          await new Promise<void>((resolve) => remoteApp.close(() => resolve()));
        }
      } finally {
        await broker.close();
        sshd.stop();
      }
    },
    30_000,
  );

  it("wakes a suspended machine when the person opens its Project, deduplicates concurrent wakes, and refuses non-person principals", async () => {
    const journal = openJournal();
    let resumeStarted!: () => void;
    const resumeReached = new Promise<void>((resolve) => {
      resumeStarted = resolve;
    });
    let releaseResume: (() => void) | undefined;
    let resumeCalls = 0;
    const base = fakeCloudMachineTarget();
    const target: CloudMachineTarget = {
      ...base.target,
      resume: async (input) => {
        resumeCalls += 1;
        resumeStarted();
        await new Promise<void>((resolve) => {
          releaseResume = resolve;
        });
        return base.target.resume(input);
      },
    };
    const { machines, provisioningEnabled } = host(journal, target);
    const created = await machines.create({ ...createInput, principal: "local-window" });
    if (created.kind !== "changed" || created.machine?.projectId === undefined) {
      throw Error("Expected bound machine");
    }
    provisioningEnabled.mockReturnValue(false);
    const machineId = String(created.machine.id);
    const projectId = String(created.machine.projectId);

    // Already running: waking is an idempotent no-op without calling the provider.
    expect(await machines.wakeForProject({ projectId, principal: "local-window" })).toMatchObject({
      kind: "changed",
      machine: { state: "running" },
    });
    expect(resumeCalls).toBe(0);

    await machines.suspend({ machineId, principal: "local-window" });

    // Non-person principals are refused before the target is asked.
    for (const principal of ["agent", "routine", "remote-device"] as const) {
      expect(await machines.wakeForProject({ projectId, principal })).toEqual({
        kind: "refused",
        reason: "needs-person",
      });
    }
    expect(resumeCalls).toBe(0);

    // Two panes opening the same suspended Project share one provider resume call.
    const first = machines.wakeForProject({ projectId, principal: "local-window" });
    await resumeReached;
    const second = machines.wakeForProject({
      projectId,
      principal: {
        kind: "person-paired-device",
        deviceId: "dddddddd-dddd-4ddd-8ddd-dddddddddddd",
        sessionId: "ssssssss-ssss-4sss-8sss-ssssssssssss",
        credentialGeneration: 1,
        actor: person,
      },
    });
    // An agent still cannot join an in-flight person wake.
    expect(await machines.wakeForProject({ projectId, principal: "agent" })).toEqual({
      kind: "refused",
      reason: "needs-person",
    });
    releaseResume?.();
    const [firstResult, secondResult] = await Promise.all([first, second]);
    expect(resumeCalls).toBe(1);
    expect(firstResult).toMatchObject({ kind: "changed", machine: { state: "running" } });
    expect(secondResult).toMatchObject({ kind: "changed", machine: { state: "running" } });
    expect(
      machines.suspendedRefusal({ alias: "build.machines.test", user: "build" }),
    ).toBeUndefined();

    // Unbound or unknown Project is refused honestly.
    expect(
      await machines.wakeForProject({
        projectId: "99999999-9999-4999-8999-999999999999",
        principal: "local-window",
      }),
    ).toEqual({ kind: "refused", reason: "machine-not-found" });

    // Opening the Project while an explicit Settings resume is already in flight joins it instead of failing machine-busy.
    await machines.suspend({ machineId, principal: "local-window" });
    let settingsResumeStarted = () => {};
    const settingsResumeReached = new Promise<void>((resolve) => {
      settingsResumeStarted = resolve;
    });
    resumeStarted = settingsResumeStarted;
    const settingsResume = machines.resume({ machineId, principal: "local-window" });
    await settingsResumeReached;
    const wakeDuringSettingsResume = machines.wakeForProject({
      projectId,
      principal: "local-window",
    });
    releaseResume?.();
    const [settingsResult, joinedWakeResult] = await Promise.all([
      settingsResume,
      wakeDuringSettingsResume,
    ]);
    expect(resumeCalls).toBe(2);
    expect(settingsResult).toMatchObject({ kind: "changed", machine: { state: "running" } });
    expect(joinedWakeResult).toMatchObject({ kind: "changed", machine: { state: "running" } });
  });

  it("wakes a suspended Project through /api/cloud-machines for a local window and host-person-paired device, and refuses restricted or read-only devices", async () => {
    const journal = openJournal();
    const fake = fakeCloudMachineTarget();
    const { machines } = host(journal, fake.target);
    const created = await machines.create({ ...createInput, principal: "local-window" });
    if (created.kind !== "changed" || created.machine?.projectId === undefined) {
      throw Error("Expected bound machine");
    }
    const machineId = String(created.machine.id);
    await machines.suspend({ machineId, principal: "local-window" });
    const windowId = decodeWindowId("00000000-0000-4000-8000-000000000936");
    const capability = "CCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCA";
    const windows = new WindowAuthorityStore();
    windows.register({ windowId, capability, now: 0 });
    const route = createCloudMachineRouteHandler({
      service: machines,
      windowAuthorityStore: windows,
      now: () => 1,
    });
    const body = JSON.stringify({
      kind: "wake-cloud-machine-for-project",
      projectId: created.machine.projectId,
    });
    const hostId = "00000000-0000-4000-8000-000000000937" as StableHostId;
    const sessionId = "00000000-0000-4000-8000-000000000938" as RemoteSessionId;

    // An unproved guest device is refused 403 without touching the target.
    const guest = new Request("http://127.0.0.1/api/cloud-machines", { method: "POST", body });
    bindPrincipalRouteContext(guest, {
      principal: createRemoteDevicePrincipal({
        hostId,
        deviceId: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee" as DeviceId,
        credentialGeneration: 1,
        origin: "https://guest.example",
        protocolVersion: 1,
        capabilityDigest: "a".repeat(64),
        sessionId,
      }),
      scopeId: windowId,
    });
    expect((await route(guest))?.status).toBe(403);

    // A read-only paired device is also refused 403.
    const readOnlyDevice = new Request("http://127.0.0.1/api/cloud-machines", {
      method: "POST",
      body,
    });
    bindPrincipalRouteContext(readOnlyDevice, {
      principal: createRemoteDevicePrincipal({
        hostId,
        deviceId: "dddddddd-dddd-4ddd-8ddd-dddddddddddd" as DeviceId,
        credentialGeneration: 1,
        origin: "https://tablet.example",
        protocolVersion: 1,
        capabilityDigest: "b".repeat(64),
        sessionId,
        admittedBy: "host-person",
        accessLevel: "read-only",
      }),
      scopeId: windowId,
    });
    expect((await route(readOnlyDevice))?.status).toBe(403);
    expect(machines.machineForProject(String(created.machine.projectId))?.state).toBe("suspended");

    // A host-person-paired device wakes the machine and journals itself as the v2 actor.
    const pairedDeviceId = "cccccccc-cccc-4ccc-8ccc-cccccccccccc" as DeviceId;
    const paired = new Request("http://127.0.0.1/api/cloud-machines", { method: "POST", body });
    bindPrincipalRouteContext(paired, {
      principal: createRemoteDevicePrincipal({
        hostId,
        deviceId: pairedDeviceId,
        credentialGeneration: 2,
        origin: "https://phone.example",
        protocolVersion: 1,
        capabilityDigest: "c".repeat(64),
        sessionId,
        admittedBy: "host-person",
      }),
      scopeId: windowId,
    });
    const pairedResponse = await route(paired);
    expect(pairedResponse?.status).toBe(200);
    expect(await pairedResponse?.json()).toMatchObject({
      kind: "cloud-machines-updated",
      view: { machines: [{ state: "running" }] },
    });
    const replayed = journal.replayAggregateType({
      aggregateType: CLOUD_MACHINES_AGGREGATE,
      afterSequence: 0,
      limit: 50,
    });
    expect(replayed.at(-1)).toMatchObject({
      eventName: CLOUD_MACHINES_EVENT_NAMES_V2.stateChanged,
      actor: { kind: "remote-device", actorId: pairedDeviceId },
      payload: {
        act: "resume",
        state: "running",
        principal: { kind: "person-paired-device", credentialGeneration: 2 },
      },
    });

    // A local window can also wake a suspended machine over the route.
    await machines.suspend({ machineId, principal: "local-window" });
    const local = await route(
      new Request("http://127.0.0.1/api/cloud-machines", {
        method: "POST",
        body,
        headers: { "x-octant-window-capability": capability },
      }),
    );
    expect(local?.status).toBe(200);
    expect(await local?.json()).toMatchObject({
      kind: "cloud-machines-updated",
      view: { machines: [{ state: "running" }] },
    });
  });

  it("wakes a suspended Boat.dev machine through suspended -> resuming -> running, re-authorizes octant-key, preserves the pinned host key, and releases every credential handle", async () => {
    const journal = openJournal();
    const hostKey = "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIBoatWakePinnedHostKey";
    let sandboxState: "ready" | "archiving" | "archived" | "provisioning" = "ready";
    let sshReady = true;
    const sshKeyPosts: Array<string> = [];
    const resumePosts: Array<string> = [];
    const issuedHandles: Array<{ readonly id: string; readonly act: string }> = [];
    const releasedHandles: Array<string> = [];
    const mintedKeys = new Map<string, string>();
    let clock = 0;

    const https: CloudMachineHttpsPort = {
      request: async (req) => {
        if (!cloudMachineHostDeclared(req.url, BOAT_CLOUD_MACHINE_HOSTS)) {
          return { status: "refused", reason: "host-not-declared" };
        }
        const path = new URL(req.url).pathname.replace(/^\/api\/v1/, "");
        const parsed =
          typeof req.body === "string" && req.body.length > 0 ? JSON.parse(req.body) : undefined;
        const reply = (httpStatus: number, body: unknown) => ({
          status: "answered" as const,
          httpStatus,
          headers: { "content-type": "application/json" },
          body: new TextEncoder().encode(JSON.stringify(body)),
        });
        if (req.method === "POST" && path === "/sandboxes") {
          sandboxState = "ready";
          return reply(200, { ok: true, sandbox: { id: "bx_wake_01", state: "ready" } });
        }
        if (req.method === "GET" && path === "/sandboxes/bx_wake_01") {
          return reply(200, { ok: true, sandbox: { id: "bx_wake_01", state: sandboxState } });
        }
        if (req.method === "POST" && path === "/sandboxes/bx_wake_01/stop") {
          sandboxState = "archived";
          return reply(200, { ok: true, sandbox: { id: "bx_wake_01", state: "archived" } });
        }
        if (req.method === "POST" && path === "/sandboxes/bx_wake_01/resume") {
          resumePosts.push(path);
          sandboxState = "provisioning";
          return reply(202, {
            ok: true,
            status: "resuming",
            sandbox: { id: "bx_wake_01", state: "provisioning" },
          });
        }
        if (req.method === "POST" && path === "/sandboxes/bx_wake_01/sshkey") {
          const key = (parsed as { readonly key?: string } | undefined)?.key ?? "";
          sshKeyPosts.push(key);
          if (!sshReady) {
            return reply(409, { ok: false, code: "sandbox_securing", message: "Still securing." });
          }
          return reply(200, {
            ok: true,
            machineIp: "203.0.113.55",
            sshUser: "user",
            hostKey: `${hostKey} root@boat`,
          });
        }
        return reply(404, { ok: false });
      },
    };

    const target = createBoatCloudMachineTarget({
      https,
      now: () => clock,
      sleep: async (ms) => {
        clock += ms;
      },
      resumeTimeoutMs: 100,
      pollIntervalMs: 50,
    });

    const servers = new ShieldServerStore({
      journal,
      personActor: person,
      hostActor: { kind: "system", actorId: OCTANT_LOCAL_ACTOR_ID },
      uuid: randomUUID,
      clock: () => "2026-12-11T12:00:00.000Z",
    });
    servers.load();
    const boundProjectId = decodeProjectId(randomUUID());
    const decodeServerProject = Schema.decodeUnknownSync(ServerProject);
    const projects = {
      bind: async (input: {
        readonly name: string;
        readonly serverId: string;
        readonly folder: string;
        readonly mode?: "work" | undefined;
      }) => ({
        kind: "changed" as const,
        project: decodeServerProject({
          id: boundProjectId,
          name: input.name,
          serverId: input.serverId,
          folder: input.folder,
          ...(input.mode === undefined ? {} : { mode: input.mode }),
          boundAt: "2026-12-11T12:00:00.000Z",
        }),
      }),
    };

    let handleSeq = 0;
    let boatEnabled = false;
    const machines = new CloudMachineService({
      journal,
      provisioningEnabled: () => true,
      personActor: person,
      uuid: randomUUID,
      clock: () => "2026-12-11T12:00:00.000Z",
      now: () => Date.parse("2026-12-11T12:00:00.000Z"),
      targets: () =>
        offeredCloudMachineTargets([
          {
            targetId: BOAT_CLOUD_MACHINE_TARGET_ID,
            displayName: BOAT_CLOUD_MACHINE_DISPLAY_NAME,
            facts: { installed: true, trusted: true, enabled: boatEnabled },
            target,
          },
        ]),
      credentialHandle: async ({ act }) => {
        const id = `boat-h-${++handleSeq}`;
        issuedHandles.push({ id, act });
        return { handleId: id };
      },
      releaseCredentialHandle: (handle) => releasedHandles.push(handle.handleId),
      sshKeys: {
        ensure: async (serverId) => {
          const line = `ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIBoatKey${serverId.slice(0, 8)}`;
          mintedKeys.set(serverId, line);
          return line;
        },
        publicKey: async (serverId) => mintedKeys.get(serverId),
        delete: async (serverId) => mintedKeys.delete(serverId),
      },
      servers,
      projects,
    });
    machines.load();
    expect(machines.view().targets).toEqual([]);
    boatEnabled = true;
    expect(machines.view().targets).toEqual([
      { targetId: BOAT_CLOUD_MACHINE_TARGET_ID, displayName: BOAT_CLOUD_MACHINE_DISPLAY_NAME },
    ]);

    const created = await machines.create({
      targetId: BOAT_CLOUD_MACHINE_TARGET_ID,
      name: "Boat Box",
      recipe: { image: "ubuntu-24.04", size: "default", region: "auto" },
      credentialReference: CREDENTIAL_REFERENCE,
      folder: "/home/user",
      principal: "local-window",
    });
    if (created.kind !== "changed" || created.machine?.projectId === undefined) {
      throw Error("Expected created and bound Boat.dev machine");
    }
    const machineId = String(created.machine.id);
    const projectId = String(created.machine.projectId);
    const expectedKey = mintedKeys.get(machineId);
    expect(expectedKey).toBeDefined();
    expect(machines.pinnedHostKeys({ alias: "203.0.113.55", user: "user" })).toEqual([hostKey]);

    // Suspend -> suspended refusal active.
    expect(await machines.suspend({ machineId, principal: "local-window" })).toMatchObject({
      kind: "changed",
      machine: { state: "suspended" },
    });
    expect(machines.suspendedRefusal({ alias: "203.0.113.55", user: "user" })).toBe(
      CLOUD_MACHINE_SUSPENDED_MESSAGE,
    );

    // Non-person principals never acquire a credential handle or contact Boat.dev.
    const handlesBeforeRefusal = issuedHandles.length;
    expect(await machines.wakeForProject({ projectId, principal: "agent" })).toEqual({
      kind: "refused",
      reason: "needs-person",
    });
    expect(await machines.wakeForProject({ projectId, principal: "routine" })).toEqual({
      kind: "refused",
      reason: "needs-person",
    });
    expect(issuedHandles.length).toBe(handlesBeforeRefusal);

    // First wake times out while Boat.dev is still booting -> journals suspended -> resuming.
    const deviceActor = decodeEventActor({
      kind: "remote-device",
      actorId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
      deviceId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
    });
    const pairedPrincipal = {
      kind: "person-paired-device" as const,
      deviceId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
      sessionId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
      credentialGeneration: 3,
      actor: deviceActor,
    };
    const waking = await machines.wakeForProject({ projectId, principal: pairedPrincipal });
    expect(waking).toMatchObject({ kind: "changed", machine: { state: "resuming" } });
    expect(resumePosts).toHaveLength(1);

    // Boat finishes booting and SSH key re-authorization succeeds on reconcile -> resuming -> running.
    sandboxState = "ready";
    sshReady = true;
    const awake = await machines.wakeForProject({ projectId, principal: pairedPrincipal });
    expect(awake).toMatchObject({ kind: "changed", machine: { state: "running" } });
    expect(resumePosts).toHaveLength(1);
    expect(sshKeyPosts).toEqual([expectedKey, expectedKey]);
    expect(machines.suspendedRefusal({ alias: "203.0.113.55", user: "user" })).toBeUndefined();
    expect(machines.pinnedHostKeys({ alias: "203.0.113.55", user: "user" })).toEqual([hostKey]);
    expect(releasedHandles).toEqual(issuedHandles.map((handle) => handle.id));

    const events = journal.replayAggregateType({
      aggregateType: CLOUD_MACHINES_AGGREGATE,
      afterSequence: 0,
      limit: 50,
    });
    expect(events.slice(-2)).toMatchObject([
      {
        eventName: CLOUD_MACHINES_EVENT_NAMES_V2.stateChanged,
        actor: deviceActor,
        payload: {
          act: "resume",
          state: "resuming",
          principal: { kind: "person-paired-device", credentialGeneration: 3 },
        },
      },
      {
        eventName: CLOUD_MACHINES_EVENT_NAMES_V2.stateChanged,
        actor: deviceActor,
        payload: {
          act: "observe",
          state: "running",
          principal: { kind: "person-paired-device", credentialGeneration: 3 },
        },
      },
    ]);
  });
});
