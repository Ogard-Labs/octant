import { randomUUID } from "node:crypto";
import { afterEach, expect, it, vi } from "vitest";
import {
  decodeComputerLinkCommand,
  decodeEventActor,
  decodeProjectId,
  type ComputerLinkAccess,
} from "@octant/contracts";
import { HubTestNetwork, startHubTestHost, type HubTestHost } from "./hubHost.test-support";
import type { SharedPullRequestForge } from "./sharedPullRequests";

const cleanups: Array<() => Promise<void> | void> = [];
afterEach(async () => {
  for (const close of cleanups.splice(0).reverse()) await close();
});

it("reads and comments on the approved revision only through two matching direct computer grants", async () => {
  const network = new HubTestNetwork();
  const projectId = decodeProjectId("20000000-0000-4000-8000-000000000010");
  const headSha = "a".repeat(40);
  const grant = {
    projectId,
    account: "fixture-user",
    repository: { host: "github.com", owner: "example", repository: "notes" },
    level: "act",
  } as const;
  let account = "fixture-user",
    repository = "notes",
    sha = headSha;
  let advanceDuringPost = false;
  const review = vi.fn(async () => {
    if (advanceDuringPost) sha = "b".repeat(40);
    return { status: "done" } as const;
  });
  let whileReading: (() => Promise<void>) | undefined;
  const forge: SharedPullRequestForge = {
    resolveRepository: async () => ({ host: "github.com", owner: "example", name: repository }),
    observeViewerLogin: async () => account,
    summary: async () => {
      await whileReading?.();
      return {
        status: "read",
        headSha: sha,
        title: "Notes preview",
        headBranch: "fix",
        baseBranch: "main",
        state: "open",
        url: "https://private.example",
        bodySha256: "not-shared",
      };
    },
    review,
  };
  const first = await startHubTestHost({
    network,
    cleanups,
    name: "Laptop",
    address: "100.64.0.1",
  });
  const other = await startHubTestHost({
    network,
    cleanups,
    name: "Studio",
    address: "100.64.0.2",
    sharedForge: forge,
    lanAddresses: ["192.168.0.3"],
  });
  const studio = other.direct.endpoint();
  if (!studio) throw new Error("Studio unavailable");
  const actor = decodeEventActor({ kind: "local-user", actorId: randomUUID() });
  const change = async (
    host: HubTestHost,
    peer: HubTestHost,
    access: Partial<ComputerLinkAccess>,
  ) => {
    const expectedVersion = host.direct.inventory().links[0]?.version ?? 0;
    const command = decodeComputerLinkCommand({
      kind: "approve",
      peer: peer.direct.endpoint(),
      expectedVersion,
      access: {
        incoming: "off",
        outgoing: false,
        projects: "all",
        sendMoves: false,
        receiveMoves: false,
        ...access,
      },
    });
    if (command.kind !== "approve") throw new Error("Missing approval.");
    return host.direct.change(command, actor, () => true);
  };
  async function run(kind: "read" | "review-comment", version = 1) {
    const command = decodeComputerLinkCommand({
      kind: "pull-request",
      id: studio?.id,
      expectedVersion: first.direct.inventory().links[0]?.version ?? 0,
      request:
        kind === "read"
          ? { kind, number: 15 }
          : {
              kind,
              number: 15,
              headSha,
              providerVersion: version,
              body: "Thanks for the context.",
            },
    });
    if (command.kind !== "pull-request") throw new Error("Missing request.");
    return first.sharing.execute(command, new AbortController().signal, () => true);
  }
  const offer = { incoming: "full", projects: [projectId], offerPullRequests: grant } as const;
  expect(await change(first, other, { outgoing: true, usePullRequests: grant })).toMatchObject({
    status: "saved",
  });
  expect(await run("read")).toMatchObject({ status: "refused" });
  expect(first.direct.inventory().links[0]).not.toHaveProperty("lastUsedAt");
  expect(await change(other, first, { ...offer, incoming: "view" })).toMatchObject({
    status: "refused",
  });
  expect(
    await change(other, first, { ...offer, projects: [decodeProjectId(randomUUID())] }),
  ).toMatchObject({ status: "refused" });
  expect(await change(other, first, offer)).toMatchObject({ status: "saved" });
  const preview = await run("read");
  for (const host of [first, other]) {
    expect(host.reopenLinks().inventory().links[0]).toMatchObject({
      version: 1,
      lastUsedAt: expect.any(String),
    });
  }
  expect(preview).toEqual({
    status: "read",
    headSha,
    number: 15,
    title: "Notes preview",
    state: "open",
    providerVersion: 1,
    canComment: true,
  });
  await change(first, other, { outgoing: true, usePullRequests: { ...grant, level: "read" } });
  expect(await run("read")).toMatchObject({ status: "read", canComment: false });
  expect(await run("review-comment")).toMatchObject({ status: "refused" });
  await change(first, other, { outgoing: true, usePullRequests: grant });
  account = "another";
  expect(await run("read")).toMatchObject({ status: "refused" });
  account = "fixture-user";
  repository = "other-project";
  expect(await run("review-comment")).toMatchObject({ status: "refused" });
  repository = "notes";
  sha = "b".repeat(40);
  expect(await run("review-comment")).toMatchObject({ status: "refused" });
  sha = headSha;
  whileReading = async () => {
    account = "someone-else";
  };
  expect(await run("review-comment")).toMatchObject({ status: "refused" });
  account = "fixture-user";
  whileReading = undefined;
  expect(review).not.toHaveBeenCalled();
  network.stop(other.address);
  expect(await run("review-comment")).toEqual({ status: "done" });
  network.start(other.address);
  expect(review).toHaveBeenCalledWith(
    {
      projectId,
      host: "github.com",
      owner: "example",
      name: "notes",
      number: 15,
      event: "comment",
      headSha,
      body: "Thanks for the context.",
    },
    expect.anything(),
  );
  whileReading = async () => {
    await change(other, first, { incoming: "view" });
  };
  expect(await run("review-comment")).toMatchObject({ status: "refused" });
  whileReading = undefined;
  await change(other, first, offer);
  expect(await run("review-comment", 1)).toMatchObject({ status: "refused" });
  expect(review).toHaveBeenCalledTimes(1);
  advanceDuringPost = true;
  expect(await run("review-comment", 3)).toMatchObject({ status: "refused" });
  expect(review).toHaveBeenCalledTimes(2);
});
