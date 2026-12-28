import { WIRE_THREAD_COMMAND } from "@octant/contracts/thread-wire";
import { describe, expect, it } from "vitest";
import {
  decodeFolderlessThreadBootstrap,
  decodeCodeBoardView,
  decodeCheckoutThreadBootstrap,
  decodeProviderRegistrySnapshot,
  decodeThreadExportRequest,
  decodeFolderThreadBootstrap,
  LOCAL_HOST_ID,
} from "@octant/contracts";
import type { FolderCandidateId } from "@octant/contracts/folder-browse";
import {
  browseMobileFolders,
  selectMobileFolder,
} from "@octant/client-runtime/mobile-github-clone-client";
import { addMobileProject } from "@octant/client-runtime/mobile-project-client";
import { usageHistoryReadState } from "@octant/domain/usage-history-presentation";
import {
  decodePersonalMoveResult,
  PERSONAL_MOVE_COMMAND_PATH,
} from "@octant/contracts/thread-move-requests";
import { shareMobileThreadSnapshot } from "@octant/client-runtime/thread-export-client";
import { createMobileThreadVisitorLinksClient } from "@octant/client-runtime/thread-visitor-links-client";
import {
  changeMobileFolderlessProvider,
  createLocalUsageHistoryClient,
  createMobileTextThreadWithFirstTurn,
  createMobileCheckoutThreadWithFirstTurn,
  createMobileProductFetch,
  createMobileFolderThreadWithFirstTurn,
  executeMobileGoalLoopCommand,
  executeMobileThreadGoalCommand,
  dismissMobileWorkQuestion,
  fetchMobileCheckoutProjects,
  fetchMobileFolderProjects,
  listAllHostsMobileInbox,
  listMobileCanvasPublicShares,
  listMobilePullRequests,
  listMobileWorkRequests,
  loadMobileCanvas,
  loadMobileFolderlessThread,
  loadMobileCheckoutConversation,
  mobileTextMessages,
  MOBILE_PRODUCT_BASE_URL,
  mobileUsageAccounts,
  openMobileSideChat,
  prepareMobileSideChatReply,
  readMobileGoalLoop,
  readMobileProviderUsageLimits,
  readUsageHistoryToEnd,
  readMobileThreadGoal,
  resolveMobileWorkApproval,
  restoreArchivedMobileThread,
  setMobileThreadRest,
  searchMobileTranscripts,
  sendMobileFolderlessTurn,
  sendMobileCheckoutTurn,
} from "@octant/client-runtime";
import { WORK_GOAL_LOOP_CEILING } from "@octant/domain";
import {
  createMobileMockScenario,
  resolveMobileMockScenario,
  type MobileMockScenarioId,
} from "./mobileMockScenario";

describe("mobile mock scenarios", () => {
  it("finds messages across all thread bindings", async () => {
    const transport = createMobileMockScenario("full").transports[0]!;

    const work = await searchMobileTranscripts(transport, "press kit");
    expect(work).toMatchObject({
      status: "ready",
      hits: [{ mode: "work", turnId: "84000000-0000-4000-8000-000000000002" }],
    });
    const code = await searchMobileTranscripts(transport, "side panes");
    expect(code).toMatchObject({
      status: "ready",
      hits: expect.arrayContaining([
        expect.objectContaining({ mode: "code", turnId: "82000000-0000-4000-8000-000000000001" }),
      ]),
    });
  });

  it("lets a goal be paused, refuses a change it missed, and runs a loop over it", async () => {
    const transport = createMobileMockScenario("full").transports[0]!;
    const threadId = "50000000-0000-4000-8000-000000000001";
    const read = await readMobileThreadGoal(transport, threadId);
    const goal = read.status === "ready" ? read.projection.goal : null;
    if (goal === null) throw new Error("The sample folder thread has no goal.");
    const pause = {
      kind: "pause-thread-goal",
      threadId: goal.threadId,
      expectedVersion: goal.version,
      goalId: goal.id,
    } as const;
    expect(await executeMobileThreadGoalCommand(transport, pause)).toMatchObject({
      status: "updated",
      projection: { goal: { status: "paused" } },
    });
    expect(await executeMobileThreadGoalCommand(transport, pause)).toMatchObject({
      status: "refused",
      stale: true,
    });
    const started = await executeMobileGoalLoopCommand(transport, {
      kind: "start-goal-loop",
      threadId: goal.threadId,
      expectedVersion: 0 as never,
      loopId: "00000000-0000-4000-8000-000000000009" as never,
      goalId: goal.id,
      ceiling: WORK_GOAL_LOOP_CEILING,
      trigger: { kind: "continuous" },
    });
    expect(started).toMatchObject({ status: "updated", loop: { status: "running" } });
    expect(await readMobileGoalLoop(transport, threadId)).toMatchObject({
      projection: { loop: { status: "running", version: 1 } },
    });
  });

  it("opens one Side Chat for a thread, lists it nowhere, and prepares its reply", async () => {
    const transport = createMobileMockScenario("full").transports[0]!;
    const sourceThreadId = "50000000-0000-4000-8000-000000000001";
    const opened = await openMobileSideChat(transport, sourceThreadId);
    if (opened.status !== "opened") throw new Error("The sample opened no Side Chat.");
    expect(await openMobileSideChat(transport, sourceThreadId)).toEqual(opened);
    const sidecarThreadId = String(opened.sidecar.sidecarThreadId);
    const inbox = await listAllHostsMobileInbox([transport]);
    expect(JSON.stringify(inbox)).not.toContain(sidecarThreadId);

    const view = await loadMobileFolderlessThread(transport, sidecarThreadId);
    await sendMobileFolderlessTurn({
      transport,
      threadId: sidecarThreadId,
      expectedVersion: view.thread.version,
      prompt: "Which hotel is missing?",
    });
    const reply = mobileTextMessages(
      await loadMobileFolderlessThread(transport, sidecarThreadId),
    ).find((message) => message.targets?.reply !== undefined)?.targets?.reply;
    if (reply === undefined) throw new Error("The sample gave no reply to use.");
    expect(
      await prepareMobileSideChatReply(transport, { sidecarThreadId, sourceThreadId, ...reply }),
    ).toMatchObject({
      status: "prepared",
      prepared: { text: expect.stringContaining("Which hotel is missing?") },
    });
  });

  it("activates only known scenarios in development", () => {
    expect(resolveMobileMockScenario("full", true)).toBe("full");
    expect(resolveMobileMockScenario("stale", true)).toBe("stale");
    expect(resolveMobileMockScenario("empty", true)).toBe("empty");
    expect(resolveMobileMockScenario("unknown", true)).toBeUndefined();
    expect(resolveMobileMockScenario("full", false)).toBeUndefined();
  });

  it.each<MobileMockScenarioId>(["full", "stale", "empty"])(
    "builds isolated deterministic %s data without external origins",
    (scenarioId) => {
      const first = createMobileMockScenario(scenarioId);
      const second = createMobileMockScenario(scenarioId);

      expect({ id: first.id, hosts: first.hosts, health: first.health }).toEqual({
        id: second.id,
        hosts: second.hosts,
        health: second.health,
      });
      expect(first.hosts.every((host) => host.origin.endsWith(".invalid"))).toBe(true);
      expect(first.transports.every((transport) => transport.hostId.length > 0)).toBe(true);
      expect(JSON.stringify(first)).not.toContain("privateKey");
      expect(JSON.stringify(first)).not.toContain("ticketProof");
    },
  );

  it("serves populated host-owned views through the real mobile transport paths", async () => {
    const scenario = createMobileMockScenario("full");
    const transport = scenario.transports[0]!;

    const chat = await transport.authenticatedFetch({
      method: "GET",
      path: "/api/chat/bootstrap",
    });
    const code = await transport.authenticatedFetch({
      method: "GET",
      path: "/api/code/bootstrap",
    });

    await expect(chat.json()).resolves.toMatchObject({ threads: expect.any(Array) });
    await expect(code.json()).resolves.toMatchObject({ threads: expect.any(Array) });
  });

  it("takes a pin away on Settle and accepts Archive and its Undo in the sample list", async () => {
    const { transports } = createMobileMockScenario("full");
    const [transport] = transports;
    const listed = async () => (await listAllHostsMobileInbox(transports)).rows;
    const row = (await listed()).find((thread) => thread.title === "Sketch the onboarding copy");
    if (!row || !transport) throw new Error("Missing sample thread");
    const pin = await setMobileThreadRest({
      row,
      transport,
      action: { kind: "pin", pinned: true },
    });
    if (pin.status !== "done" || pin.version === undefined) throw new Error("Pin refused");
    const settle = await setMobileThreadRest({
      row: { ...row, version: pin.version },
      transport,
      action: { kind: "put-away" },
    });
    if (settle.status !== "done" || settle.version === undefined) throw new Error("Settle refused");
    expect((await listed()).find((entry) => entry.threadId === row.threadId)?.pinned).not.toBe(
      true,
    );
    const archive = await setMobileThreadRest({
      row: { ...row, version: settle.version },
      transport,
      action: { kind: "archive" },
    });
    if (archive.status !== "done" || archive.version === undefined)
      throw new Error("Archive refused");
    expect((await listed()).some((entry) => entry.threadId === row.threadId)).toBe(false);
    await restoreArchivedMobileThread({ row: { ...row, version: archive.version }, transport });
    expect((await listed()).some((entry) => entry.threadId === row.threadId)).toBe(true);
  });

  it("lets a sample thread be set to never settle automatically and back", async () => {
    const scenario = createMobileMockScenario("full");
    const transport = scenario.transports[0]!;
    const bootstrap = (await (
      await transport.authenticatedFetch({ method: "GET", path: "/api/code/bootstrap" })
    ).json()) as {
      readonly threads: ReadonlyArray<{ readonly id: string; readonly version: number }>;
    };
    const thread = bootstrap.threads[0]!;
    const send = async (autoSettle: "never" | "default", expectedVersion: number) =>
      (await (
        await transport.authenticatedFetch({
          method: "POST",
          path: "/api/code/commands",
          body: JSON.stringify({
            kind: WIRE_THREAD_COMMAND.checkout.setAutoSettle,
            threadId: thread.id,
            expectedVersion,
            autoSettle,
          }),
        })
      ).json()) as { readonly thread: { readonly version: number; readonly autoSettle?: string } };

    const never = await send("never", thread.version);
    expect(never.thread.autoSettle).toBe("never");
    const lifted = await send("default", never.thread.version);
    expect(lifted.thread.autoSettle).toBeUndefined();
  });

  it("decodes every populated mock bootstrap through the real contract decoders", async () => {
    const scenario = createMobileMockScenario("full");
    const transport = scenario.transports[0];
    if (transport === undefined) throw new Error("Expected the Studio Mac mock transport.");

    const [chatResponse, workResponse, codeResponse] = await Promise.all([
      transport.authenticatedFetch({ method: "GET", path: "/api/chat/bootstrap" }),
      transport.authenticatedFetch({ method: "GET", path: "/api/work/threads/bootstrap" }),
      transport.authenticatedFetch({ method: "GET", path: "/api/code/bootstrap" }),
    ]);

    const [chat, work, code] = await Promise.all([
      chatResponse.json().then(decodeFolderlessThreadBootstrap),
      workResponse.json().then(decodeFolderThreadBootstrap),
      codeResponse.json().then(decodeCheckoutThreadBootstrap),
    ]);

    expect(chat.threads).toHaveLength(3);
    expect(work.threads).toHaveLength(2);
    expect(code.threads).toHaveLength(2);

    const inbox = await listAllHostsMobileInbox(scenario.transports);
    expect(inbox.failures).toEqual([]);
    expect(inbox.rows).toHaveLength(7);
  });

  it("opens an old checkout search hit on an earlier page and offers a waiting turn's resume", async () => {
    const transport = createMobileMockScenario("full").transports[0]!;

    const search = await searchMobileTranscripts(transport, "keychain");
    const hit = search.status === "ready" ? search.hits.find((h) => h.mode === "code") : undefined;
    expect(hit).toBeDefined();
    const page = await loadMobileCheckoutConversation(transport, String(hit?.threadId), {
      through: String(hit?.turnId),
    });
    expect(page).toMatchObject({ hasEarlier: false, hasLater: true });
    expect(page.turns.at(-1)?.prompt).toContain("keychain");

    const waiting = await loadMobileCheckoutConversation(
      transport,
      "60000000-0000-4000-8000-000000000002",
    );
    expect(waiting.turns.at(-1)).toMatchObject({
      status: "waiting",
      usageLimit: { kind: "temporary" },
    });
  });

  it("keeps new folderless threads distinct and persists submitted turns", async () => {
    const scenario = createMobileMockScenario("full");
    const transport = scenario.transports[0]!;

    const first = await createMobileTextThreadWithFirstTurn({
      transport,
      prompt: "First mock turn",
    });
    const second = await createMobileTextThreadWithFirstTurn({
      transport,
      prompt: "Second mock turn",
    });

    expect(first.threadId).not.toBe(second.threadId);
    await expect(loadMobileFolderlessThread(transport, first.threadId)).resolves.toMatchObject({
      thread: { id: first.threadId },
      contents: expect.arrayContaining([
        expect.objectContaining({ role: "user", body: "First mock turn" }),
        expect.objectContaining({
          role: "assistant",
          body: 'This is a sample reply to "First mock turn". Connect your own computer and its agent answers here.',
        }),
      ]),
    });
    await expect(loadMobileFolderlessThread(transport, second.threadId)).resolves.toMatchObject({
      thread: { id: second.threadId },
      contents: expect.arrayContaining([
        expect.objectContaining({ role: "user", body: "Second mock turn" }),
      ]),
    });
  });

  it("persists folder thread data from the command and starts the prompt as its first turn", async () => {
    const scenario = createMobileMockScenario("full");
    const transport = scenario.transports[0]!;
    const projects = await fetchMobileFolderProjects(transport);

    const row = await createMobileFolderThreadWithFirstTurn({
      transport,
      prompt: "Prepare release notes",
      projectId: projects[0]!.projectId,
      providerInstanceId: "10000000-0000-4000-8000-000000000001",
      modelId: "balanced",
      bindingRevisionId: projects[0]!.bindingRevisionId,
    });
    const response = await transport.authenticatedFetch({
      method: "GET",
      path: "/api/work/threads/bootstrap",
    });

    await expect(response.json()).resolves.toMatchObject({
      threads: expect.arrayContaining([
        expect.objectContaining({
          id: row.threadId,
          projectId: projects[0]!.projectId,
          title: "Prepare release notes",
        }),
      ]),
    });
    const transcript = await transport.authenticatedFetch({
      method: "GET",
      path: `/api/work/turns/transcript/${String(row.threadId)}`,
    });
    await expect(transcript.json()).resolves.toMatchObject({
      turns: [expect.objectContaining({ prompt: "Prepare release notes" })],
    });
  });

  it("launches a task in a repository entirely inside the mock scenario", async () => {
    const scenario = createMobileMockScenario("full");
    const transport = scenario.transports[0]!;
    const projects = await fetchMobileCheckoutProjects(transport);

    const row = await createMobileCheckoutThreadWithFirstTurn({
      transport,
      prompt: "Polish the phone Code flow",
      project: projects[0]!,
      providerInstanceId: "10000000-0000-4000-8000-000000000001",
      modelId: "balanced",
      threadId: "60000000-0000-4000-8000-000000000099",
      uuid: (() => {
        const ids = [
          "81000000-0000-4000-8000-000000000001",
          "82000000-0000-4000-8000-000000000001",
        ];
        return () => ids.shift()!;
      })(),
    });

    expect(row).toMatchObject({
      mode: "code",
      title: "Polish the phone Code flow",
      threadId: "60000000-0000-4000-8000-000000000099",
    });
  });

  it("keeps checkout prompts and sample replies when the conversation is loaded again", async () => {
    const scenario = createMobileMockScenario("full");
    const transport = scenario.transports[0]!;
    const projects = await fetchMobileCheckoutProjects(transport);
    const threadId = "60000000-0000-4000-8000-000000000099";

    await createMobileCheckoutThreadWithFirstTurn({
      transport,
      prompt: "Polish the phone Code flow",
      project: projects[0]!,
      providerInstanceId: "10000000-0000-4000-8000-000000000001",
      modelId: "balanced",
      threadId,
    });
    await sendMobileCheckoutTurn({
      transport,
      threadId,
      prompt: "Also lint the new screen",
    });

    await expect(loadMobileCheckoutConversation(transport, threadId)).resolves.toEqual({
      turns: [
        expect.objectContaining({
          prompt: "Polish the phone Code flow",
          reply:
            'This is a sample reply to "Polish the phone Code flow". Connect your own computer and its agent answers here.',
        }),
        expect.objectContaining({
          prompt: "Also lint the new screen",
          reply:
            'This is a sample reply to "Also lint the new screen". Connect your own computer and its agent answers here.',
        }),
      ],
      hasEarlier: false,
      hasLater: false,
      text: expect.any(Map),
    });
  });
});

describe("the sample workspace a store reviewer browses", () => {
  const SAMPLE_CHAT_ID = "40000000-0000-4000-8000-000000000001";
  const DAY = 86_400_000;

  it("shows a message sent in a seeded Chat after the conversation before it", async () => {
    const transport = createMobileMockScenario("full").transports[0]!;
    const before = await loadMobileFolderlessThread(transport, SAMPLE_CHAT_ID);
    const seeded = mobileTextMessages(before).map((message) => message.content.body);
    expect(seeded.length).toBeGreaterThan(0);

    await sendMobileFolderlessTurn({
      transport,
      threadId: SAMPLE_CHAT_ID,
      expectedVersion: before.thread.version,
      prompt: "What is left before Friday?",
    });
    const after = mobileTextMessages(
      await loadMobileFolderlessThread(transport, SAMPLE_CHAT_ID),
    ).map((message) => message.content.body);

    expect(after.slice(0, seeded.length)).toEqual(seeded);
    expect(after.at(-2)).toBe("What is left before Friday?");
    expect(after.at(-1)).toContain("What is left before Friday?");
  });

  it("keeps a sample model the person chooses for the next message and after a reload", async () => {
    const transport = createMobileMockScenario("full").transports[0]!;
    const before = await loadMobileFolderlessThread(transport, SAMPLE_CHAT_ID);

    const changed = await changeMobileFolderlessProvider({
      transport,
      threadId: SAMPLE_CHAT_ID,
      expectedVersion: before.thread.version,
      providerInstanceId: before.thread.providerInstanceId,
      modelId: "thorough",
    });
    expect(changed.modelId).toBe("thorough");
    await sendMobileFolderlessTurn({
      transport,
      threadId: SAMPLE_CHAT_ID,
      expectedVersion: changed.version,
      prompt: "Summarise the open questions",
    });

    const after = await loadMobileFolderlessThread(transport, SAMPLE_CHAT_ID);
    expect(after.thread.modelId).toBe("thorough");
  });

  it("dates every seeded thread and pull request from the clock it is given", async () => {
    const now = new Date("2026-11-29T12:00:00.000Z");
    const scenario = createMobileMockScenario("full", { clock: () => now });
    const transport = scenario.transports[0]!;
    const age = (at: string) => now.getTime() - Date.parse(at);

    const inbox = await listAllHostsMobileInbox(scenario.transports);
    for (const row of inbox.rows) {
      expect(age(row.freshness)).toBeGreaterThanOrEqual(0);
      expect(age(row.freshness)).toBeLessThan(30 * DAY);
    }
    const code = decodeCheckoutThreadBootstrap(
      await (
        await transport.authenticatedFetch({ method: "GET", path: "/api/code/bootstrap" })
      ).json(),
    );
    for (const thread of code.threads) expect(age(thread.createdAt)).toBeLessThan(30 * DAY);
    const pulls = await Promise.all(
      scenario.transports.map((each) => listMobilePullRequests(each)),
    );
    const rows = pulls.flatMap((list) => (list.status === "ready" ? list.rows : []));
    expect(rows.length).toBeGreaterThan(0);
    for (const row of rows) {
      expect(age(String(row.updatedAt))).toBeGreaterThanOrEqual(0);
      expect(age(String(row.updatedAt))).toBeLessThan(3 * DAY);
    }
  });

  it("stamps a sent message with the clock's time when it is sent, and keeps a fixed sample fixed", async () => {
    let now = new Date("2026-11-29T12:00:00.000Z");
    const live = createMobileMockScenario("full", { clock: () => now }).transports[0]!;
    now = new Date("2026-11-29T12:20:00.000Z");
    const view = await loadMobileFolderlessThread(live, SAMPLE_CHAT_ID);
    await sendMobileFolderlessTurn({
      transport: live,
      threadId: SAMPLE_CHAT_ID,
      expectedVersion: view.thread.version,
      prompt: "Sent twenty minutes in",
    });
    const sent = await loadMobileFolderlessThread(live, SAMPLE_CHAT_ID);
    expect(sent.turns.at(-1)?.createdAt).toBe("2026-11-29T12:20:00.000Z");
    expect(sent.thread.updatedAt).toBe("2026-11-29T12:20:00.000Z");

    const fixed = createMobileMockScenario("full").transports[0]!;
    const fixedView = await loadMobileFolderlessThread(fixed, SAMPLE_CHAT_ID);
    await sendMobileFolderlessTurn({
      transport: fixed,
      threadId: SAMPLE_CHAT_ID,
      expectedVersion: fixedView.thread.version,
      prompt: "Sent on the fixed clock",
    });
    expect((await loadMobileFolderlessThread(fixed, SAMPLE_CHAT_ID)).turns.at(-1)?.createdAt).toBe(
      "2026-08-10T09:30:00.000Z",
    );
  });

  it("reports sample plan usage for each sample computer", async () => {
    const scenario = createMobileMockScenario("full");
    for (const transport of scenario.transports) {
      for (const refresh of [false, true]) {
        const read = await readMobileProviderUsageLimits(transport, { refresh });
        expect(read.status).toBe("read");
        if (read.status !== "read") continue;
        const accounts = mobileUsageAccounts(read.snapshot, Date.parse(read.snapshot.refreshedAt));
        expect(accounts).toEqual([
          expect.objectContaining({
            state: "windows",
            rows: expect.arrayContaining([
              expect.objectContaining({ usedPercent: expect.any(Number) }),
            ]),
          }),
        ]);
      }
    }
  });

  it("reads a sample usage history as a computer does: the last reading, an import, then the period", async () => {
    const transport = createMobileMockScenario("full").transports[0]!;
    const states: string[] = [];
    let tokens = 0;
    await readUsageHistoryToEnd({
      client: createLocalUsageHistoryClient({
        baseUrl: MOBILE_PRODUCT_BASE_URL,
        fetch: createMobileProductFetch(transport),
        windowCapability: "",
      }),
      range: "30d",
      timeZone: "Europe/Oslo",
      signal: new AbortController().signal,
      onReading: (reading) => {
        states.push(usageHistoryReadState(reading));
        tokens = reading.data?.totals.totalTokens ?? 0;
        if (reading.data === undefined) return;
        expect(reading.data.days.length).toBeGreaterThan(10);
      },
      pause: async () => undefined,
    });
    expect(states[0]).toBe("reading");
    expect(states[1]).toBe("reading-over-last");
    expect(states.at(-1)).toBe("incomplete");
    expect(tokens).toBeGreaterThan(0);
  });

  it("adds a Project from a sample folder and knows one that is there already", async () => {
    const transport = createMobileMockScenario("full").transports[0]!;
    const browse = async (parentCandidateId?: FolderCandidateId, search?: string) => {
      const listed = await browseMobileFolders(transport, {
        hostId: LOCAL_HOST_ID,
        mode: "code",
        ...(parentCandidateId === undefined ? {} : { parentCandidateId }),
        ...(search === undefined ? {} : { search }),
      });
      if (listed.status !== "ready") throw new Error(listed.message);
      return listed.value;
    };
    const home = await browse();
    const projects = home.candidates.find((entry) => entry.displayName === "Projects");
    expect((await browse(projects?.candidateId, "field")).candidates).toHaveLength(1);
    const inside = await browse(projects?.candidateId);
    expect(inside.breadcrumbs.map((crumb) => crumb.label)).toEqual(["Home", "Projects"]);
    const add = async (name: string) => {
      const folder = inside.candidates.find((entry) => entry.displayName === name);
      if (folder === undefined) throw new Error("No such sample folder.");
      const chosen = await selectMobileFolder(transport, {
        hostId: LOCAL_HOST_ID,
        mode: "code",
        candidateId: folder.candidateId,
      });
      if (chosen.status !== "ready") throw new Error(chosen.message);
      return addMobileProject(transport, {
        kind: "code",
        name,
        receiptId: chosen.value.receiptId,
        initializeGit: true,
      });
    };
    expect(await add("octant")).toMatchObject({ status: "already-added", name: "Octant" });
    expect(await add("field-notes")).toMatchObject({ status: "created", name: "field-notes" });
    expect(await add("field-notes")).toMatchObject({ status: "already-added" });
    expect((await fetchMobileCheckoutProjects(transport)).map((project) => project.name)).toContain(
      "field-notes",
    );
  });

  it("lists a thread waiting on the person in the Inbox, and only the sample changes when it is answered", async () => {
    const scenario = createMobileMockScenario("full");
    const transport = scenario.transports[0]!;
    const waiting = (await listAllHostsMobileInbox(scenario.transports)).rows.filter(
      (row) => row.live === "needs-input",
    );
    expect(waiting).toEqual([
      expect.objectContaining({
        mode: "work",
        title: "Travel launch checklist",
        waitingAsk: expect.objectContaining({ label: "Approval" }),
      }),
    ]);

    const thread = { threadId: waiting[0]!.threadId, projectId: String(waiting[0]!.projectId) };
    for (const request of await listMobileWorkRequests(transport, thread)) {
      const answer =
        request.detail.kind === "approval"
          ? await resolveMobileWorkApproval({ transport, request, approved: true })
          : await dismissMobileWorkQuestion({ transport, request });
      expect(answer.status).toBe("answered");
    }
    const answered = await listAllHostsMobileInbox(scenario.transports);
    expect(answered.rows.filter((row) => row.live === "needs-input")).toEqual([]);
    expect(
      (await listAllHostsMobileInbox(createMobileMockScenario("full").transports)).rows.some(
        (row) => row.live === "needs-input",
      ),
    ).toBe(true);
  });

  it("gives each checkout thread the pull request the Pull requests list links to it", async () => {
    const scenario = createMobileMockScenario("full");
    const transport = scenario.transports[0]!;
    const board = decodeCodeBoardView(
      await (
        await transport.authenticatedFetch({ method: "POST", path: "/api/code/board", body: "{}" })
      ).json(),
    );
    const pulls = await listMobilePullRequests(transport);
    if (pulls.status !== "ready") throw new Error("Expected the sample pull requests.");

    expect(board.cards.length).toBeGreaterThan(1);
    const numbers = new Set<number>();
    for (const card of board.cards) {
      const linked = card.linkedPullRequest;
      if (linked.kind !== "linked") throw new Error("Expected a linked pull request.");
      numbers.add(linked.number);
      const row = pulls.rows.find((entry) => entry.number === linked.number);
      expect(row?.linkedThreads.map((link) => String(link.threadId))).toContain(
        String(card.threadId),
      );
      expect(
        row?.linkedThreads.find((link) => String(link.threadId) === String(card.threadId))?.title,
      ).toBe(card.title);
      expect(card.reviewState.state).toBe(row?.review);
      expect(card.checks.state).toBe(row?.checks);
    }
    expect(numbers.size).toBe(board.cards.length);
  });

  it("offers more than one sample model to choose from", async () => {
    const transport = createMobileMockScenario("full").transports[0]!;
    const snapshot = decodeProviderRegistrySnapshot(
      await (
        await transport.authenticatedFetch({ method: "GET", path: "/api/providers/bootstrap" })
      ).json(),
    );
    const models = snapshot.observedStates.flatMap((state) => state.models);
    expect(models.length).toBeGreaterThanOrEqual(2);
    expect(models.length).toBeLessThanOrEqual(3);
  });

  it("reads as product content, naming no sample machinery", async () => {
    const scenario = createMobileMockScenario("full");
    const transport = scenario.transports[0]!;
    const chat = await loadMobileFolderlessThread(transport, SAMPLE_CHAT_ID);
    const code = await loadMobileCheckoutConversation(
      transport,
      "60000000-0000-4000-8000-000000000001",
    );
    const created = await createMobileTextThreadWithFirstTurn({
      transport,
      prompt: "Plan the launch",
    });
    const reply = await loadMobileFolderlessThread(transport, created.threadId);
    const text = JSON.stringify([
      scenario.health,
      chat,
      code,
      reply.contents,
      (await listAllHostsMobileInbox(scenario.transports)).rows.map((row) => row.title),
    ]);
    for (const word of [/mock/i, /listener/i, /host-authoritative/i, /\bhost\b/i]) {
      expect(text).not.toMatch(word);
    }
  });
});

describe("moving and sharing in the offline demo", () => {
  it("answers every step with what a real computer may say", async () => {
    const transport = createMobileMockScenario("full").transports[0]!;
    const travel = "22222222-2222-4222-8222-222222222222";
    const threads = [
      "40000000-0000-4000-8000-000000000001",
      "50000000-0000-4000-8000-000000000001",
      "60000000-0000-4000-8000-000000000001",
    ];
    for (const threadId of threads) {
      const statuses: string[] = [];
      for (const command of [
        { kind: "inspect", threadId },
        { kind: "preview", threadId, destination: travel },
        { kind: "confirm", threadId, destination: travel, review: "7".repeat(64) },
        { kind: "retry", threadId },
      ] as const) {
        const response = await transport.authenticatedFetch({
          method: "POST",
          path: PERSONAL_MOVE_COMMAND_PATH,
          body: JSON.stringify(command),
        });
        statuses.push(decodePersonalMoveResult(await response.json()).status);
      }
      expect(statuses).toEqual(["available", "preview", "pending", "complete"]);
    }
    const thread = { mode: "chat", threadId: threads[0]! } as const;
    const links = createMobileThreadVisitorLinksClient(transport);
    const shared = await links.share({ ...thread, lifetimeMs: 3_600_000 });
    if (typeof shared === "string" || shared.status !== "shared") throw new Error("not shared");
    expect(await links.read(thread)).toMatchObject({ links: [{ linkId: shared.linkId }] });
    expect(await links.stop({ ...thread, linkId: shared.linkId })).toEqual({ status: "stopped" });

    const copy = await shareMobileThreadSnapshot(transport, decodeThreadExportRequest(thread));
    if (typeof copy === "string" || copy.kind !== "accepted") throw new Error("not copied");
    const canvasId = String(copy.card.canvasId);
    expect(await loadMobileCanvas(transport, canvasId)).toMatchObject({ kind: "ready" });
    expect(await listMobileCanvasPublicShares(transport, canvasId)).toMatchObject({ shares: [] });
  });
});
