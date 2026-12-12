import { describe, expect, it } from "vitest";
import { Schema } from "effect";
import {
  DelegationRequestId,
  ProjectId,
  type DelegationStartCommand,
  type PeerDelegationPosture,
  type SiblingThreadMemberMayDo,
} from "@octant/contracts";
import type { RemoteDelegationPort } from "../agentRun/agentRunDelegation";
import {
  createAgentRemoteDelegation,
  heldToStartingMember,
  type AgentRemoteDelegationOptions,
} from "./agentRemoteDelegation";
import type { DelegateOutcome, DelegationTargetListing } from "./delegatingSpokeService";

const decodeRequestId = Schema.decodeUnknownSync(DelegationRequestId);
const decodeProjectId = Schema.decodeUnknownSync(ProjectId);

describe("helpers of a thread another computer's agent started here", () => {
  const started: string[] = [];
  const port: RemoteDelegationPort = {
    start: async (input) => {
      started.push(input.targetMemberId);
      return {
        status: "delegated-remote",
        requestId: "r-1",
        targetMemberId: input.targetMemberId,
        state: "accepted",
      };
    },
  };
  const held = heldToStartingMember(port, (threadId) =>
    threadId === "held" ? { memberId: "m-laptop", fenced: true } : undefined,
  );
  const ask = (parentThreadId: string, targetMemberId: string) =>
    held.start({
      parentThreadId,
      windowId: "w-1",
      mode: "code",
      projectId: undefined,
      targetMemberId,
      targetProjectId: "p-1",
      task: "Run the tests.",
    });

  it("run on the computer that started the thread, and on no third one", async () => {
    expect((await ask("held", "m-laptop")).status).toBe("delegated-remote");
    expect((await ask("held", "m-desktop")).status).toBe("refused");
    expect((await ask("own", "m-desktop")).status).toBe("delegated-remote");
    expect(started).toEqual(["m-laptop", "m-desktop"]);
  });
});

describe("a helper an agent starts on another computer", () => {
  const unused = () => {
    throw new Error("unused");
  };
  const requestId = decodeRequestId("44444444-4444-4444-8444-444444444444");
  function remote(input: {
    readonly answers: ReadonlyArray<DelegateOutcome>;
    readonly parentLevel?: PeerDelegationPosture;
    readonly listing?: DelegationTargetListing;
    /** What the member's grant lets this computer's agents do there, as it answered. */
    readonly mayDo?: SiblingThreadMemberMayDo;
  }) {
    const sent: DelegationStartCommand[] = [];
    const answers = [...input.answers];
    const listedWith: Array<ReadonlyArray<string>> = [];
    const delegation: AgentRemoteDelegationOptions["delegation"] = {
      answer: unused,
      cancel: unused,
      followUp: unused,
      markParentForQuestion: unused,
      pendingFor: unused,
      listTargets: unused,
      listForParent: unused,
      parentThreadOf: unused,
      refresh: unused,
      settleResultDelivery: unused,
      parentLevel: () => input.parentLevel ?? "auto",
      listTargetFor: async (_memberId, remotes) => {
        listedWith.push(remotes);
        return input.listing;
      },
      delegate: async (command) => {
        sent.push(command);
        return answers.shift() ?? { status: "delegated", requestId, authority: command.authority };
      },
    };
    const port = createAgentRemoteDelegation({
      delegation,
      readProject: () => ({ type: "code" }),
      isWorkEnabled: () => true,
      providerKindOf: (id) => (id === "provider-here" ? "claude" : undefined),
      repositoryRemotes: async () => ["git@github.com:acme/widget.git"],
      grantOf: async () => input.mayDo,
    });
    const start = (
      extra: Partial<Parameters<RemoteDelegationPort["start"]>[0]> = {},
      projectNamed = true,
    ) =>
      port.start({
        parentThreadId: "55555555-5555-4555-8555-555555555555",
        windowId: "w-1",
        mode: "code",
        projectId: "66666666-6666-4666-8666-666666666666",
        targetMemberId: "77777777-7777-4777-8777-777777777777",
        ...(projectNamed ? { targetProjectId: "88888888-8888-4888-8888-888888888888" } : {}),
        task: "Run the tests.",
        ...extra,
      });
    return { start, sent, listedWith };
  }
  const aboveGrant = (allowedPosture: PeerDelegationPosture): DelegateOutcome => ({
    status: "refused-by-target",
    httpStatus: 403,
    reason: "above-granted-authority",
    allowedPosture,
  });

  it("runs at the parent's own level, lowered once to what the member's grant allows", async () => {
    const { start, sent } = remote({ answers: [aboveGrant("auto-accept-edits")] });

    expect(await start()).toMatchObject({ status: "delegated-remote" });
    expect(sent.map((command) => command.authority.posture)).toEqual(["auto", "auto-accept-edits"]);
  });

  it("refuses a named level above the member's grant in this computer's words before anything is sent", async () => {
    const mayDo: SiblingThreadMemberMayDo = {
      threadActions: { projects: "all", level: "plan" },
      providerProfiles: { allowDefault: true, profileIds: [] },
    };
    const { start, sent } = remote({ answers: [], mayDo });

    expect(await start({ level: "approval-gated" })).toMatchObject({
      status: "refused",
      message: expect.stringContaining("at most plan"),
    });
    expect(sent).toEqual([]);
    // Without a named level the helper takes the lower of the parent's and the grant's, at once.
    expect(await start()).toMatchObject({ status: "delegated-remote" });
    expect(sent.map((command) => command.authority.posture)).toEqual(["plan"]);
  });

  it("refuses a helper here when the member's grant gives this computer's agents none", async () => {
    const { start, sent } = remote({
      answers: [],
      mayDo: { threadActions: { projects: "all", level: "ask-first" } },
    });
    expect(await start()).toMatchObject({ status: "refused", reason: "target-refused" });
    expect(sent).toEqual([]);
  });

  it("words every refusal the member sends the same, whatever its reason", async () => {
    const reasons = ["above-granted-authority", "provider-unavailable", "profile-not-granted"];
    const messages = new Set<unknown>();
    for (const reason of reasons) {
      const { start } = remote({
        answers: [{ status: "refused-by-target", httpStatus: 403, reason } as DelegateOutcome],
      });
      const answer = await start({ level: "plan" });
      expect(answer).toMatchObject({ status: "refused", reason: "target-refused" });
      messages.add("message" in answer ? answer.message : undefined);
    }
    expect(messages.size).toBe(1);
  });

  it("refuses a named level above the parent's own before anything is sent", async () => {
    const { start, sent, listedWith } = remote({ answers: [], parentLevel: "approval-gated" });

    expect(await start({ level: "full-access" }, false)).toMatchObject({
      status: "refused",
      reason: "level-above-parent",
    });
    // Not even the repository's remotes went out to find its Project.
    expect(listedWith).toEqual([]);
    expect(sent).toEqual([]);
  });

  it("sends the provider's kind, never this host's provider id, with the model and reasoning", async () => {
    const { start, sent } = remote({ answers: [] });

    await start({ providerInstanceId: "provider-here", modelId: "model-b", reasoning: "high" });
    const unknown = await start({ providerInstanceId: "provider-elsewhere" });

    expect(sent[0]?.model).toEqual({
      providerKind: "claude",
      modelId: "model-b",
      reasoning: "high",
    });
    expect(unknown).toMatchObject({ status: "refused", reason: "delegate-target-unavailable" });
    expect(sent).toHaveLength(1);
  });

  it("says a member running an earlier Octant does not answer a model or a new level yet", async () => {
    const invalid: DelegateOutcome = {
      status: "refused-by-target",
      httpStatus: 400,
      reason: "invalid",
    };
    const { start } = remote({ answers: [invalid] });

    expect(await start({ level: "auto-accept-edits" })).toMatchObject({
      status: "refused",
      reason: "target-answers-not-yet",
      message: expect.stringContaining("does not answer this yet"),
    });
  });

  it("sends a Code helper to the member's one Code Project for the same repository", async () => {
    const listing = (projects: DelegationTargetListing["projects"]): DelegationTargetListing => ({
      memberId: "77777777-7777-4777-8777-777777777777",
      name: "Desktop",
      reachable: true,
      projects,
    });
    const project = (id: string, sameRepository: boolean) => ({
      projectId: decodeProjectId(id),
      name: `Widget ${id.slice(0, 1)}`,
      modes: ["code" as const],
      ...(sameRepository ? { sameRepository: true as const } : {}),
    });
    const one = remote({
      answers: [],
      listing: listing([
        project("99999999-9999-4999-8999-999999999999", true),
        project("aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", false),
      ]),
    });
    const several = remote({
      answers: [],
      listing: listing([
        project("99999999-9999-4999-8999-999999999999", true),
        project("aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", true),
      ]),
    });
    const none = remote({ answers: [], listing: listing([]) });

    expect(await one.start({}, false)).toMatchObject({
      status: "delegated-remote",
    });
    expect(String(one.sent[0]?.projectId)).toBe("99999999-9999-4999-8999-999999999999");
    expect(one.listedWith).toEqual([["git@github.com:acme/widget.git"]]);
    // The refusal names the ids to choose from and what to send, so the agent can ask again.
    expect(await several.start({}, false)).toMatchObject({
      reason: "remote-delegation-project-required",
      message:
        "More than one of that member's Code Projects has a checkout of this repository: 99999999-9999-4999-8999-999999999999, aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa. Name one of these as targetProjectId (capabilities lists their names) and ask again.",
    });
    // The member's Project names are its own text, kept out of a refusal.
    expect(JSON.stringify(await several.start({}, false))).not.toContain("Widget");
    expect(await none.start({}, false)).toMatchObject({
      reason: "remote-delegation-project-required",
      message: expect.stringContaining("Name the Project to run in (targetProjectId)"),
    });
    expect(several.sent).toEqual([]);
  });
});
