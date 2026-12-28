import { randomBytes, randomUUID } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import {
  decodeWindowId,
  type ThreadWithCheckout,
  type ProjectId,
  type ShellSettings,
} from "@octant/contracts";
import { DEFAULT_THREAD_FOLDER_RULE } from "@octant/contracts/thread-folders";
import { defaultShellSettings } from "@octant/domain/shell-policy";
import { WINDOW_CAPABILITY_HEADER } from "../clientPrincipal";
import { Journal } from "../persistence/journal";
import { applyMigrations, MIGRATIONS } from "../persistence/migrations";
import { createPhase1RuntimeRegistries } from "../persistence/runtimeRegistry";
import { openSqlite } from "../persistence/sqlitePort";
import {
  readThreadFolderState,
  THREAD_FOLDER_AGGREGATE_TYPE,
} from "../persistence/threadFolderProjection";
import { bindPrincipalRouteContext } from "../principalRouteContext";
import { WindowAuthorityStore } from "../windowAuthorityStore";
import { createThreadFolderRouteHandler } from "./threadFolderRoutes";
import { ThreadFolderService } from "./threadFolderService";

const NOW = "2026-12-12T12:00:00.000Z";
const WINDOW_ID = decodeWindowId("11111111-1111-4111-8111-111111111111");
const DEVICE = "55000000-0000-4000-8000-000000000a02";
const PROJECT_A = "22222222-2222-4222-8222-222222222222" as ProjectId;

function createRouteFixture(enabled = true) {
  const connection = openSqlite(":memory:");
  applyMigrations(connection, MIGRATIONS, () => NOW);
  const { events, projections } = createPhase1RuntimeRegistries();
  const journal = new Journal({
    connection,
    registry: events,
    projections,
    clock: () => NOW,
  });
  let settings: ShellSettings = {
    ...defaultShellSettings(),
    threadFoldersEnabled: enabled,
    threadFoldersAgentProposalsEnabled: true,
  };
  const service = new ThreadFolderService({
    persistence: {
      journal,
      readShellSettings: () => ({ settings, aggregateVersion: 1 as never }),
      readThreadFolderState: (mode) => readThreadFolderState(connection, mode),
      readProjects: () => [],
      readThreadsWithoutFolder: () => [],
      readThreadsWithCheckout: () => [
        {
          id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
          projectId: PROJECT_A,
          title: "Sidebar accessibility",
          lifecycle: "active",
          pinned: false,
          updatedAt: NOW,
          checkoutId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
        } as unknown as ThreadWithCheckout,
      ],
      readCodeCheckouts: () => [],
    },
    readThreadsWithFolderGrant: () => [],
    uuid: randomUUID,
    clock: () => NOW,
  });
  const store = new WindowAuthorityStore();
  const capability = randomBytes(32).toString("base64url");
  store.register({ windowId: WINDOW_ID, capability, now: Date.now() });
  const handler = createThreadFolderRouteHandler({
    service,
    windowAuthorityStore: store,
    now: Date.now,
  });

  const authedHeaders = {
    "content-type": "application/json",
    [WINDOW_CAPABILITY_HEADER]: capability,
  };

  /** A request the private listener passed on for a paired device. */
  const fromDevice = (
    admittedBy: "host-person" | "hub-roster" | undefined,
    path: string,
    body?: unknown,
  ) => {
    const request = new Request(`http://127.0.0.1:4123${path}`, {
      ...(body === undefined ? {} : { method: "POST", body: JSON.stringify(body) }),
      headers: { "content-type": "application/json" },
    });
    bindPrincipalRouteContext(request, {
      principal: {
        kind: "remote-device",
        hostId: "11111111-1111-4111-8111-111111111111",
        deviceId: DEVICE,
        credentialGeneration: 1,
        origin: "https://phone.example",
        protocolVersion: 1,
        capabilityDigest: "a".repeat(64),
        sessionId: "55000000-0000-4000-8000-0000000009aa",
        ...(admittedBy === undefined ? {} : { admittedBy }),
      } as never,
      scopeId: DEVICE as never,
    });
    return handler(request);
  };
  const actors = () =>
    journal
      .replayAggregateType({
        aggregateType: THREAD_FOLDER_AGGREGATE_TYPE,
        afterSequence: 0,
        limit: 100,
      })
      .map(({ actor }) => actor);

  return {
    handler,
    service,
    authedHeaders,
    fromDevice,
    actors,
    setEnabled: (next: boolean) => {
      settings = { ...settings, threadFoldersEnabled: next };
    },
    close: () => connection.close(),
  };
}

describe("thread folder routes", () => {
  it("rejects an unsupported thread filter before reading groups or proposals", async () => {
    const fixture = createRouteFixture();
    try {
      const groups = vi.spyOn(fixture.service, "readState");
      const proposals = vi.spyOn(fixture.service, "listProposals");
      for (const path of ["/api/thread-folders", "/api/thread-folders/proposals"]) {
        const response = await fixture.handler(
          new Request(`http://127.0.0.1:4123${path}?mode=unknown`, {
            headers: fixture.authedHeaders,
          }),
        );
        expect(response?.status).toBe(400);
        expect(await response?.json()).toEqual({
          category: "invalid",
          message: "This thread filter isn't supported.",
        });
      }
      expect(groups).not.toHaveBeenCalled();
      expect(proposals).not.toHaveBeenCalled();
    } finally {
      fixture.close();
    }
  });

  it("refuses unauthorized requests, non-loopback hosts, disallowed origins, and disabled feature state", async () => {
    const fixture = createRouteFixture(false);
    try {
      const noAuth = await fixture.handler(
        new Request("http://127.0.0.1:4123/api/thread-folders?mode=code"),
      );
      expect(noAuth?.status).toBe(401);

      const nonLoopback = await fixture.handler(
        new Request("http://example.com/api/thread-folders?mode=code", {
          headers: fixture.authedHeaders,
        }),
      );
      expect(nonLoopback?.status).toBe(400);

      const badOrigin = await fixture.handler(
        new Request("http://127.0.0.1:4123/api/thread-folders?mode=code", {
          headers: { ...fixture.authedHeaders, origin: "https://evil.example" },
        }),
      );
      expect(badOrigin?.status).toBe(400);

      const disabled = await fixture.handler(
        new Request("http://127.0.0.1:4123/api/thread-folders?mode=code", {
          headers: fixture.authedHeaders,
        }),
      );
      expect(disabled?.status).toBe(403);
    } finally {
      fixture.close();
    }
  });

  it("lets a phone the person paired read and change folders, journaled as the phone's, and refuses every other device", async () => {
    const fixture = createRouteFixture(true);
    try {
      const make = { kind: "create-folder", mode: "code", name: "Launch" };
      const made = await fixture.fromDevice("host-person", "/api/thread-folders/commands", make);
      expect(made?.status).toBe(200);
      const read = await fixture.fromDevice("host-person", "/api/thread-folders?mode=code");
      expect(await read?.json()).toMatchObject({ folders: [{ name: "Launch" }] });
      expect(fixture.actors()).toEqual([
        { kind: "remote-device", actorId: DEVICE, deviceId: DEVICE },
      ]);

      // A rule files threads the person never touched, so it is set at the computer.
      const rule = { ...DEFAULT_THREAD_FOLDER_RULE, enabled: true };
      const { folders } = (await made?.json()) as { folders: ReadonlyArray<{ id: string }> };
      for (const command of [
        { ...make, name: "Ruled", rule },
        {
          kind: "save-folder-rule",
          mode: "code",
          folderId: folders[0]?.id,
          rule,
          applyToExisting: true,
        },
      ]) {
        const refused = await fixture.fromDevice(
          "host-person",
          "/api/thread-folders/commands",
          command,
        );
        expect(refused?.status).toBe(403);
      }

      for (const admittedBy of ["hub-roster", undefined] as const) {
        const list = await fixture.fromDevice(admittedBy, "/api/thread-folders?mode=code");
        expect(list?.status).toBe(403);
        expect(JSON.stringify(await list?.json())).not.toContain("Launch");
        const change = await fixture.fromDevice(admittedBy, "/api/thread-folders/commands", make);
        expect(change?.status).toBe(403);
      }
      expect(fixture.actors()).toHaveLength(1);
    } finally {
      fixture.close();
    }
  });

  it("handles folder CRUD, rule preview, related suggestions, proposal decision, and undo", async () => {
    const fixture = createRouteFixture(true);
    try {
      const createdRes = await fixture.handler(
        new Request("http://127.0.0.1:4123/api/thread-folders/commands", {
          method: "POST",
          headers: fixture.authedHeaders,
          body: JSON.stringify({
            kind: "create-folder",
            mode: "code",
            name: "Sidebar",
            colour: "blue",
          }),
        }),
      );
      expect(createdRes?.status).toBe(200);
      const state = (await createdRes?.json()) as {
        readonly folders: ReadonlyArray<{ readonly id: string; readonly name: string }>;
      };
      expect(state.folders).toHaveLength(1);
      const folderId = state.folders[0]?.id;
      expect(folderId).toBeDefined();

      const previewRes = await fixture.handler(
        new Request("http://127.0.0.1:4123/api/thread-folders/rule-preview", {
          method: "POST",
          headers: fixture.authedHeaders,
          body: JSON.stringify({
            mode: "code",
            folderId,
            rule: { ...DEFAULT_THREAD_FOLDER_RULE, enabled: true, titleContains: "sidebar" },
          }),
        }),
      );
      expect(previewRes?.status).toBe(200);
      const preview = (await previewRes?.json()) as {
        readonly newlyMatchedThreadIds: ReadonlyArray<string>;
      };
      expect(preview.newlyMatchedThreadIds).toEqual(["aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"]);

      const relatedRes = await fixture.handler(
        new Request("http://127.0.0.1:4123/api/thread-folders/related-suggestions", {
          method: "POST",
          headers: fixture.authedHeaders,
          body: JSON.stringify({ mode: "code", folderId }),
        }),
      );
      expect(relatedRes?.status).toBe(200);
      const related = (await relatedRes?.json()) as {
        readonly suggestions: ReadonlyArray<{ readonly threadId: string }>;
      };
      expect(related.suggestions.map((entry) => entry.threadId)).toEqual([
        "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
      ]);

      const proposal = fixture.service.createProposal(WINDOW_ID, {
        mode: "code",
        summary: "File sidebar thread",
        groups: [
          {
            folderName: "Sidebar",
            threadIds: ["aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"],
          },
        ],
      });

      const listRes = await fixture.handler(
        new Request("http://127.0.0.1:4123/api/thread-folders/proposals?mode=code", {
          headers: fixture.authedHeaders,
        }),
      );
      expect(listRes?.status).toBe(200);
      const listed = (await listRes?.json()) as {
        readonly proposals: ReadonlyArray<{ readonly proposalId: string }>;
      };
      expect(listed.proposals.map((item) => item.proposalId)).toEqual([proposal.proposalId]);

      const decideRes = await fixture.handler(
        new Request("http://127.0.0.1:4123/api/thread-folders/proposals/decide", {
          method: "POST",
          headers: fixture.authedHeaders,
          body: JSON.stringify({
            kind: "approve",
            proposalId: proposal.proposalId,
            groups: proposal.groups,
          }),
        }),
      );
      expect(decideRes?.status).toBe(200);
      const decided = (await decideRes?.json()) as {
        readonly status: string;
        readonly undoToken: string;
      };
      expect(decided.status).toBe("approved");

      const undoRes = await fixture.handler(
        new Request("http://127.0.0.1:4123/api/thread-folders/undo", {
          method: "POST",
          headers: fixture.authedHeaders,
          body: JSON.stringify({ mode: "code", undoToken: decided.undoToken }),
        }),
      );
      expect(undoRes?.status).toBe(200);
      const undone = (await undoRes?.json()) as {
        readonly state: { readonly memberships: ReadonlyArray<unknown> };
      };
      expect(undone.state.memberships).toEqual([]);
    } finally {
      fixture.close();
    }
  });
});
