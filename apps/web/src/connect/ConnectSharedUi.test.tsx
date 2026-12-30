import {
  CANVAS_SCHEMA_VERSION,
  decodeCanvasActor,
  decodeCanvasBlock,
  decodeCanvasId,
  decodeCanvasVersion,
  decodeCanvasVersionId,
  decodeProviderInstanceId,
  decodeProviderModelId,
  decodeThreadId,
  decodeUtcTimestamp,
  LOCAL_HOST_ID,
} from "@octant/contracts";
import type { ConnectInvitationName, ConnectSharedId } from "@octant/contracts/connect-shared";
import type {
  ConnectSharedHostCommand,
  ConnectSharedHostStatus,
  ConnectSharedPageEditRequest,
  ConnectSharedPageGetAnswer,
  ConnectSharedPageHistoryAnswer,
  ConnectSharedPageTarget,
} from "@octant/contracts/connect-shared-host";
import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { HubAdministrationBridge } from "../shell/hostBridge";
import { ConnectShareArtifactDialog } from "./ConnectShareArtifactDialog";
import { ConnectSharedInWindow } from "./ConnectSharedPrompts";
import { ConnectSharedSection } from "./ConnectSharedSection";
import { SharedArtifactPage } from "./SharedArtifactPage";
import { connectSharesOf } from "./useConnectShares";

const SHARE_ID = "a".repeat(32) as ConnectSharedId;
const NEXT_SHARE_ID = "b".repeat(32) as ConnectSharedId;
const INVITATION_ID = "c".repeat(32) as ConnectInvitationName;
const OFFER_DIGEST = "e".repeat(64);
const ANSWER_DIGEST = "d".repeat(64);
const ANNA_CARD = "1".repeat(64);
const BEN_CARD = "2".repeat(64);
const CANVAS_ID = decodeCanvasId("11111111-1111-4111-8111-111111111111");
const VERSION_1 = decodeCanvasVersionId("22222222-2222-4222-8222-222222222222");
const VERSION_2 = decodeCanvasVersionId("33333333-3333-4333-8333-333333333333");
const COPIED_CANVAS_ID = decodeCanvasId("44444444-4444-4444-8444-444444444444");
const COPIED_THREAD_ID = decodeThreadId("55555555-5555-4555-8555-555555555555");
const NOW_ISO = decodeUtcTimestamp("2026-12-29T12:00:00.000Z");

function sampleVersion(
  title = "Quarterly Plan",
  text = "Hello from Anna.",
  options: { readonly versionId?: typeof VERSION_2; readonly sequence?: number } = {},
) {
  return decodeCanvasVersion({
    schemaVersion: CANVAS_SCHEMA_VERSION,
    canvasId: CANVAS_ID,
    versionId: options.versionId ?? VERSION_2,
    sequence: options.sequence ?? 2,
    definition: {
      schemaVersion: CANVAS_SCHEMA_VERSION,
      title,
      blocks: [
        decodeCanvasBlock({
          blockId: "intro-1",
          schemaVersion: CANVAS_SCHEMA_VERSION,
          kind: "rich-text",
          text,
        }),
      ],
      sourceManifest: [],
      provenance: {
        mode: THREAD_ROUTE.text,
        hostId: LOCAL_HOST_ID,
        projectId: null,
        threadId: COPIED_THREAD_ID,
        actor: decodeCanvasActor({
          kind: "local-user",
          actorId: "00000000-0000-4000-8000-000000000000",
        }),
        providerInstanceId: decodeProviderInstanceId("00000000-0000-4000-8000-000000000003"),
        modelId: decodeProviderModelId("octant-local"),
        createdAt: NOW_ISO,
      },
    },
    createdBy: decodeCanvasActor({
      kind: "local-user",
      actorId: "00000000-0000-4000-8000-000000000000",
    }),
    createdAt: NOW_ISO,
  });
}

function emptyStatus(change: Partial<ConnectSharedHostStatus> = {}): ConnectSharedHostStatus {
  return {
    address: "https://connect.example.org",
    takes: true,
    name: "Anna",
    card: ANNA_CARD,
    reportTo: "abuse@connect.example.org",
    own: [],
    others: [],
    asks: [],
    asked: [],
    work: [],
    ...change,
  };
}

function makeSharesHub(options: {
  readonly status: ConnectSharedHostStatus;
  readonly onCommand?: (
    command: ConnectSharedHostCommand,
    current: ConnectSharedHostStatus,
  ) => Readonly<Record<string, unknown>> | undefined;
  readonly pageGet?: (target: ConnectSharedPageTarget) => ConnectSharedPageGetAnswer;
  readonly pageHistory?: () => ConnectSharedPageHistoryAnswer;
  readonly onEdit?: (request: ConnectSharedPageEditRequest) => unknown;
}) {
  let status = options.status;
  const commands: ConnectSharedHostCommand[] = [];
  const edits: ConnectSharedPageEditRequest[] = [];
  let pageGetCount = 0;
  const hub: HubAdministrationBridge = {
    hubAdministrationRequest: async (operation, body) => {
      switch (operation) {
        case "connect-shares":
          return { status: 200, body: status };
        case "connect-shares-command": {
          const command = body as ConnectSharedHostCommand;
          commands.push(command);
          if (command.kind === "numbers") {
            return {
              status: 200,
              body: {
                status: "ok",
                shares: status,
                numbers: command.cards.map((_, idx) =>
                  idx === 0 ? "1111 2222 3333 4444 5555" : "6666 7777 8888 9999 0000",
                ),
              },
            };
          }
          const custom = options.onCommand?.(command, status);
          const reply = { status: "ok", shares: status, ...custom };
          if ("shares" in reply && reply.shares !== undefined) {
            status = reply.shares as ConnectSharedHostStatus;
          }
          return { status: 200, body: reply };
        }
        case "connect-shares-page-get":
          pageGetCount += 1;
          return {
            status: 200,
            body:
              options.pageGet?.(body as ConnectSharedPageTarget) ??
              ({
                outcome: { kind: "ready", version: sampleVersion() },
                meta: {
                  share: SHARE_ID,
                  may: "edit",
                  standing: { kind: "in-step" },
                  from: { name: "Anna", address: "anna@example.org" },
                  title: "Quarterly Plan",
                  reportTo: "abuse@connect.example.org",
                  passedOver: [],
                },
              } satisfies ConnectSharedPageGetAnswer),
          };
        case "connect-shares-page-history":
          return {
            status: 200,
            body:
              options.pageHistory?.() ??
              ({
                outcome: {
                  kind: "ready",
                  history: {
                    canvasId: CANVAS_ID,
                    currentVersionId: VERSION_2,
                    entries: [
                      {
                        versionId: VERSION_2,
                        sequence: 2,
                        title: "Quarterly Plan",
                        createdAt: NOW_ISO,
                        createdBy: decodeCanvasActor({
                          kind: "local-user",
                          actorId: "00000000-0000-4000-8000-000000000000",
                        }),
                        providerInstanceId: decodeProviderInstanceId(
                          "00000000-0000-4000-8000-000000000003",
                        ),
                        modelId: decodeProviderModelId("octant-local"),
                        schemaVersion: CANVAS_SCHEMA_VERSION,
                      },
                      {
                        versionId: VERSION_1,
                        sequence: 1,
                        title: "Quarterly Plan (draft)",
                        createdAt: NOW_ISO,
                        createdBy: decodeCanvasActor({
                          kind: "local-user",
                          actorId: "00000000-0000-4000-8000-000000000000",
                        }),
                        providerInstanceId: decodeProviderInstanceId(
                          "00000000-0000-4000-8000-000000000003",
                        ),
                        modelId: decodeProviderModelId("octant-local"),
                        schemaVersion: CANVAS_SCHEMA_VERSION,
                      },
                    ],
                  },
                },
                isCapped: true,
                passedOver: [
                  {
                    place: 2,
                    person: 1,
                    name: "Cara",
                    at: NOW_ISO,
                  },
                ],
                authors: {
                  [String(VERSION_2)]: { person: 0, name: "Anna" },
                  [String(VERSION_1)]: { person: 1, name: "Ben", isOwn: true },
                },
              } satisfies ConnectSharedPageHistoryAnswer),
          };
        case "connect-shares-page-edit": {
          const req = body as ConnectSharedPageEditRequest;
          edits.push(req);
          const result = options.onEdit?.(req) ?? {
            kind: "accepted",
            canvasId: CANVAS_ID,
            versionId: VERSION_2,
            sequence: 3,
          };
          return { status: 200, body: { result, shares: status } };
        }
        default:
          return { status: 404, body: undefined };
      }
    },
  };
  return {
    hub,
    commands,
    edits,
    getPageGetCount: () => pageGetCount,
    setStatus: (next: ConnectSharedHostStatus) => {
      status = next;
    },
  };
}

describe("Connect shared artifacts UI", () => {
  it("prompts for incoming invitation asks, requires 20-digit confirmation when mustCompare is set, and lets the owner begin held shares anew", async () => {
    const { commands, hub } = makeSharesHub({
      status: emptyStatus({
        asks: [
          {
            invitation: INVITATION_ID,
            offer: OFFER_DIGEST,
            answer: ANSWER_DIGEST,
            share: SHARE_ID,
            title: "Quarterly Plan",
            name: "Ben",
            address: "ben@example.org",
            card: BEN_CARD,
            may: "edit",
            at: NOW_ISO,
            mustCompare: true,
          },
        ],
        own: [
          {
            share: SHARE_ID,
            canvasId: CANVAS_ID,
            title: "Quarterly Plan",
            people: 1,
            standing: { kind: "held" },
          },
        ],
      }),
      onCommand: (command, current) => {
        if (command.kind === "let-in") {
          return { shares: { ...current, asks: [] } };
        }
        if (command.kind === "list") {
          return {
            list: {
              share: SHARE_ID,
              people: [
                { person: 0, name: "Anna", may: "own", own: true, cards: [ANNA_CARD] },
                {
                  person: 1,
                  name: "Ben",
                  address: "ben@example.org",
                  may: "edit",
                  cards: [BEN_CARD],
                },
              ],
              invitations: [],
            },
          };
        }
        if (command.kind === "begin-anew") {
          return {
            shares: { ...current, own: [] },
            begunAnew: [
              {
                from: SHARE_ID,
                next: NEXT_SHARE_ID,
                reinvite: [{ name: "Cara", address: "cara@example.org" }],
              },
            ],
          };
        }
        return undefined;
      },
    });

    render(<ConnectSharedInWindow hub={hub} />);

    // Open the incoming ask review dialog.
    fireEvent.click(await screen.findByRole("button", { name: "Compare numbers…" }));
    const askDialog = await screen.findByRole("dialog", { name: /Let Ben in/i });
    expect(await within(askDialog).findByText("1111 2222 3333 4444 5555")).toBeVisible();
    expect(within(askDialog).getByText("6666 7777 8888 9999 0000")).toBeVisible();

    // Let in stays disabled until the person checks the 20-digit comparison box.
    const letInButton = within(askDialog).getByRole("button", { name: "Let in" });
    expect(letInButton).toBeDisabled();
    fireEvent.click(within(askDialog).getByRole("checkbox"));
    expect(letInButton).toBeEnabled();
    fireEvent.click(letInButton);

    await waitFor(() =>
      expect(commands).toContainEqual({
        kind: "let-in",
        invitation: INVITATION_ID,
        answer: ANSWER_DIGEST,
        may: "edit",
        hasCompared: true,
        expected: { offer: OFFER_DIGEST, card: BEN_CARD, ownCard: ANNA_CARD },
      }),
    );

    // Open the held-after-restore prompt, wait for recipient list to load, and begin anew.
    fireEvent.click(await screen.findByRole("button", { name: "Review & begin anew…" }));
    const restoreDialog = await screen.findByRole("dialog", { name: /Begin shares anew\?/i });
    expect(
      await within(restoreDialog).findByText(/Ben \(ben@example\.org\) — Can edit/),
    ).toBeVisible();
    const beginBtn = within(restoreDialog).getByRole("button", { name: "Begin anew" });
    await waitFor(() => expect(beginBtn).toBeEnabled());
    fireEvent.click(beginBtn);
    expect(await within(restoreDialog).findByText(/Cara \(cara@example.org\)/)).toBeVisible();
    expect(commands).toContainEqual({
      kind: "begin-anew",
      shares: [SHARE_ID],
      reviewed: [
        {
          share: SHARE_ID,
          people: [{ person: 1, may: "edit", cards: [BEN_CARD] }],
        },
      ],
    });
  });

  it("lets an owner preview disclosures, copy an invitation, and stop sharing with close-preview", async () => {
    const { commands, hub } = makeSharesHub({
      status: emptyStatus({
        own: [
          {
            share: SHARE_ID,
            canvasId: CANVAS_ID,
            title: "Quarterly Plan",
            people: 1,
            standing: { kind: "in-step" },
          },
        ],
      }),
      onCommand: (command, current) => {
        if (command.kind === "preview") {
          return {
            preview: {
              leaves: { kind: "ready", sources: 2, links: 1 },
              known: [
                {
                  share: NEXT_SHARE_ID,
                  person: 1,
                  name: "Cara",
                  address: "cara@example.org",
                },
              ],
            },
          };
        }
        if (command.kind === "list") {
          return {
            list: {
              share: SHARE_ID,
              people: [
                { person: 0, name: "Anna", may: "own", own: true, cards: [ANNA_CARD] },
                {
                  person: 1,
                  name: "Ben",
                  address: "ben@example.org",
                  may: "view",
                  cards: [BEN_CARD],
                },
              ],
              invitations: [],
            },
          };
        }
        if (command.kind === "share") {
          return { share: SHARE_ID, code: "[octant-share testcode1234]" };
        }
        if (command.kind === "close-preview") {
          return {
            closePreview: {
              mayLack: true,
              writers: [{ name: "Ben", address: "ben@example.org" }],
            },
          };
        }
        if (command.kind === "stop") {
          return { shares: { ...current, own: [] } };
        }
        return undefined;
      },
    });

    const onClose = vi.fn();
    render(
      <ConnectShareArtifactDialog
        artifactTitle="Quarterly Plan"
        canvasId={CANVAS_ID}
        hub={hub}
        onClose={onClose}
      />,
    );

    const dialog = await screen.findByRole("dialog", { name: "Share with a person" });
    expect(await within(dialog).findByText("Cara")).toBeVisible();
    expect(within(dialog).getByText("Ben")).toBeVisible();

    fireEvent.click(within(dialog).getByRole("button", { name: "Copy an invitation" }));
    expect(await within(dialog).findByText(/\[octant-share testcode1234\]/)).toBeVisible();

    fireEvent.click(within(dialog).getByRole("button", { name: "Stop sharing for everybody…" }));
    const confirmDialog = await screen.findByRole("dialog", {
      name: "Stop sharing with everybody?",
    });
    expect(within(confirmDialog).getByText(/changes by Ben/i)).toBeVisible();
    fireEvent.click(within(confirmDialog).getByRole("button", { name: "Stop sharing" }));
    await waitFor(() => expect(commands).toContainEqual({ kind: "stop", share: SHARE_ID }));
    expect(onClose).toHaveBeenCalled();
  });

  it("lets a guest paste an invitation, open Shared with me, and keep a copy of 30-day kept work", async () => {
    const { commands, hub } = makeSharesHub({
      status: emptyStatus({
        name: "Ben",
        others: [
          {
            share: SHARE_ID,
            title: "Quarterly Plan",
            from: { name: "Anna", address: "anna@example.org" },
            may: "edit",
            standing: { kind: "in-step" },
            unsent: true,
          },
        ],
        work: [
          {
            workId: "work-1",
            share: NEXT_SHARE_ID,
            kind: "unsent",
            title: "Old Notes",
            from: { name: "Anna", address: "anna@example.org" },
            writtenAt: NOW_ISO,
            keptUntil: decodeUtcTimestamp("2027-01-28T12:00:00.000Z"),
          },
        ],
      }),
      onCommand: (command) => {
        if (command.kind === "find") {
          return {
            found: {
              offer: "7".repeat(64),
              name: "Anna",
              address: "anna@example.org",
              card: ANNA_CARD,
              may: "view",
              until: decodeUtcTimestamp("2027-01-05T12:00:00.000Z"),
              mustCompare: true,
            },
          };
        }
        if (command.kind === "keep-copy") {
          return {
            copied: {
              canvasId: COPIED_CANVAS_ID,
              threadId: COPIED_THREAD_ID,
              title: "Old Notes",
            },
          };
        }
        return undefined;
      },
    });

    const onOpenShared = vi.fn();
    const onOpenCopied = vi.fn();
    render(
      <ConnectSharedSection hub={hub} onOpenCopied={onOpenCopied} onOpenShared={onOpenShared} />,
    );

    expect(await screen.findByText("Quarterly Plan")).toBeVisible();
    expect(screen.getByText("Sending changes…")).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Open" }));
    expect(onOpenShared).toHaveBeenCalledWith({ kind: "share", share: SHARE_ID });

    // Keep a copy of 30-day kept work.
    fireEvent.click(screen.getByRole("button", { name: "Keep a copy" }));
    await waitFor(() =>
      expect(onOpenCopied).toHaveBeenCalledWith({
        canvasId: COPIED_CANVAS_ID,
        threadId: COPIED_THREAD_ID,
        title: "Old Notes",
      }),
    );

    // Paste an invitation and confirm 20-digit comparison before asking.
    fireEvent.click(screen.getByRole("button", { name: "Paste an invitation…" }));
    const pasteDialog = await screen.findByRole("dialog", { name: "Paste an invitation" });
    fireEvent.change(within(pasteDialog).getByLabelText("Invitation message or code"), {
      target: { value: "[octant-share pastedcode]" },
    });
    fireEvent.click(within(pasteDialog).getByRole("button", { name: "Check invitation" }));
    const askBtn = await within(pasteDialog).findByRole("button", { name: "Ask to be let in" });
    expect(askBtn).toBeDisabled();
    fireEvent.click(within(pasteDialog).getByRole("checkbox"));
    expect(askBtn).toBeEnabled();
    fireEvent.click(askBtn);
    await waitFor(() =>
      expect(commands).toContainEqual({
        kind: "ask",
        pasted: "[octant-share pastedcode]",
        name: "Ben",
        hasCompared: true,
        expected: { offer: "7".repeat(64), card: ANNA_CARD, ownCard: ANNA_CARD },
      }),
    );
  });

  it("renders a shared artifact on its own page with history authors, people numbers, report info, and keep a copy", async () => {
    const { commands, edits, hub } = makeSharesHub({
      status: emptyStatus({ name: "Ben", card: BEN_CARD }),
      onCommand: (command) => {
        if (command.kind === "list") {
          return {
            list: {
              share: SHARE_ID,
              people: [
                {
                  person: 0,
                  name: "Anna",
                  address: "anna@example.org",
                  may: "own",
                  cards: [ANNA_CARD],
                },
                { person: 1, name: "Ben", may: "edit", own: true, cards: [BEN_CARD] },
              ],
              invitations: [],
            },
          };
        }
        if (command.kind === "keep-copy") {
          return {
            copied: {
              canvasId: COPIED_CANVAS_ID,
              threadId: COPIED_THREAD_ID,
              title: "Quarterly Plan",
            },
          };
        }
        return undefined;
      },
    });

    const onClose = vi.fn();
    const onOpenCopied = vi.fn();
    render(
      <SharedArtifactPage
        hub={hub}
        onClose={onClose}
        onOpenCopied={onOpenCopied}
        serverUrl="http://127.0.0.1:4317"
        target={{ kind: "share", share: SHARE_ID }}
      />,
    );

    expect(await screen.findByText("Hello from Anna.", {}, { timeout: 5_000 })).toBeVisible();
    expect(screen.getByText(/Shared by Anna/)).toBeVisible();
    // Comments, Export, and Share-on must not be offered on the shared artifact page.
    expect(screen.queryByRole("button", { name: "Comments" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Export" })).toBeNull();

    // History drawer shows authors, 50-version cap note, and Restore.
    fireEvent.click(screen.getByRole("button", { name: "History" }));
    expect(await screen.findByText(/Only the newest 50 versions/)).toBeVisible();
    expect(screen.getByText("Ben (you)")).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Restore" }));
    await waitFor(() => expect(edits.some((req) => req.edit.kind === "restore")).toBe(true));

    // People dialog shows names and 20-digit numbers.
    fireEvent.click(screen.getByRole("button", { name: "People" }));
    const peopleDialog = await screen.findByRole("dialog", { name: "People in this share" });
    expect(await within(peopleDialog).findByText("Anna")).toBeVisible();
    fireEvent.click(within(peopleDialog).getByRole("button", { name: "Compare numbers" }));
    expect(await within(peopleDialog).findByText("1111 2222 3333 4444 5555")).toBeVisible();
    fireEvent.click(within(peopleDialog).getByRole("button", { name: "Done" }));

    // Keep a copy creates a standalone artifact.
    fireEvent.click(screen.getByRole("button", { name: "Keep a copy" }));
    await waitFor(() =>
      expect(commands).toContainEqual({
        kind: "keep-copy",
        from: { kind: "share", share: SHARE_ID },
      }),
    );
    expect(onOpenCopied).toHaveBeenCalled();
  });

  it("uses the live head sequence when restoring a viewed historical version", async () => {
    const { edits, hub } = makeSharesHub({
      status: emptyStatus({ name: "Ben", card: BEN_CARD }),
      pageGet: (target) => {
        const viewingOld = target.kind === "share" && target.versionId === VERSION_1;
        return {
          outcome: {
            kind: "ready",
            version: viewingOld
              ? sampleVersion("Quarterly Plan (draft)", "Earlier text.", {
                  versionId: VERSION_1,
                  sequence: 1,
                })
              : sampleVersion("Quarterly Plan", "Current text.", {
                  versionId: VERSION_2,
                  sequence: 2,
                }),
          },
          meta: {
            share: SHARE_ID,
            may: "edit",
            standing: { kind: "in-step" },
            from: { name: "Anna", address: "anna@example.org" },
            title: viewingOld ? "Quarterly Plan (draft)" : "Quarterly Plan",
            passedOver: [],
          },
        };
      },
    });

    render(
      <SharedArtifactPage
        hub={hub}
        onClose={() => {}}
        serverUrl="http://127.0.0.1:4317"
        target={{ kind: "share", share: SHARE_ID }}
      />,
    );

    expect(await screen.findByText("Current text.", {}, { timeout: 5_000 })).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "History" }));
    fireEvent.click(await screen.findByRole("button", { name: /v1 · Quarterly Plan \(draft\)/ }));

    const restoreViewed = await screen.findByRole("button", { name: "Restore this version" });
    await waitFor(() => expect(restoreViewed).toBeEnabled());
    fireEvent.click(restoreViewed);

    await waitFor(() => expect(edits).toHaveLength(1));
    expect(edits[0]).toMatchObject({
      share: SHARE_ID,
      edit: {
        kind: "restore",
        command: {
          targetVersionId: VERSION_1,
          expectedSequence: 2,
        },
      },
    });
  });

  it("refreshes page metadata and enables editing when the owner upgrades a guest's right", async () => {
    let currentMay: "view" | "edit" = "view";
    const statusFor = (may: "view" | "edit") =>
      emptyStatus({
        name: "Ben",
        card: BEN_CARD,
        others: [
          {
            share: SHARE_ID,
            title: "Quarterly Plan",
            from: { name: "Anna", address: "anna@example.org" },
            may,
            changedAt: NOW_ISO,
            standing: { kind: "in-step" },
          },
        ],
      });

    const { getPageGetCount, hub, setStatus } = makeSharesHub({
      status: statusFor("view"),
      pageGet: () => ({
        outcome: { kind: "ready", version: sampleVersion() },
        meta: {
          share: SHARE_ID,
          may: currentMay,
          standing: { kind: "in-step" },
          from: { name: "Anna", address: "anna@example.org" },
          title: "Quarterly Plan",
          passedOver: [],
        },
      }),
    });

    render(
      <SharedArtifactPage
        hub={hub}
        onClose={() => {}}
        serverUrl="http://127.0.0.1:4317"
        target={{ kind: "share", share: SHARE_ID }}
      />,
    );

    expect(await screen.findByText("Can view")).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "History" }));
    expect(await screen.findByText(/Only the newest 50 versions/)).toBeVisible();
    expect(screen.queryByRole("button", { name: "Restore" })).toBeNull();

    const loadsBeforeUpgrade = getPageGetCount();
    currentMay = "edit";
    setStatus(statusFor("edit"));
    await connectSharesOf(hub).refresh();

    expect(await screen.findByText("Can edit")).toBeVisible();
    expect(await screen.findByRole("button", { name: "Restore" })).toBeVisible();
    await waitFor(() => expect(getPageGetCount()).toBeGreaterThan(loadsBeforeUpgrade));
  });

  it("flushes pending edits before switching to a historical version, and aborts switching if flush fails", async () => {
    const events: string[] = [];
    let failEdit = false;
    const { edits, hub } = makeSharesHub({
      status: emptyStatus({ name: "Ben", card: BEN_CARD }),
      pageGet: (target) => {
        const viewingOld = target.kind === "share" && target.versionId === VERSION_1;
        events.push(viewingOld ? "get:v1" : "get:head");
        return {
          outcome: {
            kind: "ready",
            version: viewingOld
              ? sampleVersion("Quarterly Plan (draft)", "Earlier text.", {
                  versionId: VERSION_1,
                  sequence: 1,
                })
              : sampleVersion("Quarterly Plan", "- [ ] Ship Q4 checklist", {
                  versionId: VERSION_2,
                  sequence: 2,
                }),
          },
          meta: {
            share: SHARE_ID,
            may: "edit",
            standing: { kind: "in-step" },
            from: { name: "Anna", address: "anna@example.org" },
            title: viewingOld ? "Quarterly Plan (draft)" : "Quarterly Plan",
            passedOver: [],
          },
        };
      },
      onEdit: (req) => {
        events.push(`edit:${req.edit.kind}`);
        if (failEdit) {
          return { kind: "denied", denialCode: "unavailable", message: "Offline right now." };
        }
        return {
          kind: "accepted",
          canvasId: CANVAS_ID,
          versionId: VERSION_2,
          sequence: 3,
        };
      },
    });

    render(
      <SharedArtifactPage
        hub={hub}
        onClose={() => {}}
        serverUrl="http://127.0.0.1:4317"
        target={{ kind: "share", share: SHARE_ID }}
      />,
    );

    const checkbox = await screen.findByRole("checkbox", {}, { timeout: 5_000 });
    fireEvent.click(screen.getByRole("button", { name: "History" }));
    const olderEntry = await screen.findByRole("button", {
      name: /v1 · Quarterly Plan \(draft\)/,
    });

    // If saving fails, switching to the earlier version is aborted so edits stay safe.
    failEdit = true;
    fireEvent.click(checkbox);
    expect(await screen.findByText("Unsaved changes")).toBeVisible();
    fireEvent.click(olderEntry);
    expect(
      await screen.findByText("Save or discard your edits before viewing an earlier version."),
    ).toBeVisible();
    expect(screen.queryByText(/Viewing an earlier version/)).toBeNull();

    // Once saving succeeds, pending edits flush before loading the historical version.
    failEdit = false;
    events.length = 0;
    fireEvent.click(olderEntry);
    expect(await screen.findByText(/Viewing an earlier version/)).toBeVisible();
    await waitFor(() => {
      expect(events.indexOf("edit:document")).toBeGreaterThanOrEqual(0);
      expect(events.indexOf("get:v1")).toBeGreaterThan(events.indexOf("edit:document"));
    });
    const lastDocumentEdit = edits.findLast((req) => req.edit.kind === "document");
    expect(lastDocumentEdit?.edit.kind).toBe("document");
    if (lastDocumentEdit?.edit.kind === "document") {
      expect(lastDocumentEdit.edit.command.blocks[0]).toMatchObject({
        kind: "rich-text",
        text: "- [x] Ship Q4 checklist",
      });
    }
  });

  it("flushes pending edits before Keep a copy and aborts copying if saving fails", async () => {
    const events: string[] = [];
    let failEdit = true;
    const onOpenCopied = vi.fn();
    const { commands, hub } = makeSharesHub({
      status: emptyStatus({ name: "Ben", card: BEN_CARD }),
      pageGet: () => ({
        outcome: {
          kind: "ready",
          version: sampleVersion("Quarterly Plan", "- [ ] Keep this edit"),
        },
        meta: {
          share: SHARE_ID,
          may: "edit",
          standing: { kind: "in-step" },
          from: { name: "Anna", address: "anna@example.org" },
          title: "Quarterly Plan",
          passedOver: [],
        },
      }),
      onEdit: (req) => {
        events.push(`edit:${req.edit.kind}`);
        if (failEdit) {
          return { kind: "denied", denialCode: "unavailable", message: "Save failed." };
        }
        return {
          kind: "accepted",
          canvasId: CANVAS_ID,
          versionId: VERSION_2,
          sequence: 3,
        };
      },
      onCommand: (command) => {
        events.push(`command:${command.kind}`);
        if (command.kind === "keep-copy") {
          return {
            copied: {
              canvasId: COPIED_CANVAS_ID,
              threadId: COPIED_THREAD_ID,
              title: "Quarterly Plan",
            },
          };
        }
        return undefined;
      },
    });

    render(
      <SharedArtifactPage
        hub={hub}
        onClose={() => {}}
        onOpenCopied={onOpenCopied}
        serverUrl="http://127.0.0.1:4317"
        target={{ kind: "share", share: SHARE_ID }}
      />,
    );

    const checkbox = await screen.findByRole("checkbox", {}, { timeout: 5_000 });
    fireEvent.click(checkbox);
    expect(await screen.findByText("Unsaved changes")).toBeVisible();

    // Failed flush must abort Keep a copy rather than copying stale server content.
    fireEvent.click(screen.getByRole("button", { name: "Keep a copy" }));
    expect(
      await screen.findByText("Could not save your latest edits before keeping a copy."),
    ).toBeVisible();
    expect(commands.some((command) => command.kind === "keep-copy")).toBe(false);
    expect(onOpenCopied).not.toHaveBeenCalled();

    // Successful flush commits the draft first, then copies the persisted draft.
    failEdit = false;
    events.length = 0;
    fireEvent.click(screen.getByRole("button", { name: "Keep a copy" }));
    await waitFor(() => expect(onOpenCopied).toHaveBeenCalledTimes(1));
    expect(events.indexOf("edit:document")).toBeGreaterThanOrEqual(0);
    expect(events.indexOf("command:keep-copy")).toBeGreaterThan(events.indexOf("edit:document"));
  });

  it("flushes pending edits before leaving a share and aborts removal if saving fails", async () => {
    const events: string[] = [];
    let failEdit = true;
    const onClose = vi.fn();
    const { commands, hub } = makeSharesHub({
      status: emptyStatus({ name: "Ben", card: BEN_CARD }),
      pageGet: () => ({
        outcome: {
          kind: "ready",
          version: sampleVersion("Quarterly Plan", "- [ ] Keep before leaving"),
        },
        meta: {
          share: SHARE_ID,
          may: "edit",
          standing: { kind: "in-step" },
          from: { name: "Anna", address: "anna@example.org" },
          title: "Quarterly Plan",
          passedOver: [],
        },
      }),
      onEdit: (req) => {
        events.push(`edit:${req.edit.kind}`);
        if (failEdit) {
          return { kind: "denied", denialCode: "unavailable", message: "Save failed." };
        }
        return {
          kind: "accepted",
          canvasId: CANVAS_ID,
          versionId: VERSION_2,
          sequence: 3,
        };
      },
      onCommand: (command) => {
        events.push(`command:${command.kind}`);
        return undefined;
      },
    });

    render(
      <SharedArtifactPage
        hub={hub}
        onClose={onClose}
        serverUrl="http://127.0.0.1:4317"
        target={{ kind: "share", share: SHARE_ID }}
      />,
    );

    const checkbox = await screen.findByRole("checkbox", {}, { timeout: 5_000 });
    fireEvent.click(checkbox);
    expect(await screen.findByText("Unsaved changes")).toBeVisible();

    // Open More actions -> Remove from Shared with me, then confirm while save fails.
    fireEvent.click(screen.getByRole("button", { name: "More actions" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "Remove from Shared with me" }));
    const failDialog = await screen.findByRole("dialog", { name: "Remove from Shared with me?" });
    fireEvent.click(within(failDialog).getByRole("button", { name: "Remove from Shared with me" }));

    expect(
      await screen.findByText("Could not save your latest edits before leaving."),
    ).toBeVisible();
    expect(commands.some((command) => command.kind === "leave")).toBe(false);
    expect(onClose).not.toHaveBeenCalled();

    // Once save succeeds, flush runs before leave so 30-day kept work retains the latest draft.
    failEdit = false;
    events.length = 0;
    fireEvent.click(screen.getByRole("button", { name: "More actions" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "Remove from Shared with me" }));
    const okDialog = await screen.findByRole("dialog", { name: "Remove from Shared with me?" });
    fireEvent.click(within(okDialog).getByRole("button", { name: "Remove from Shared with me" }));

    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
    expect(events.indexOf("edit:document")).toBeGreaterThanOrEqual(0);
    expect(events.indexOf("command:leave")).toBeGreaterThan(events.indexOf("edit:document"));
  });

  it("preserves unsaved edits as local 30-day work when edit access is revoked before autosave, and Keep a copy rescues them", async () => {
    let currentMay: "view" | "edit" = "edit";
    const statusFor = (
      may: "view" | "edit",
      work: ConnectSharedHostStatus["work"] = [],
    ): ConnectSharedHostStatus =>
      emptyStatus({
        name: "Ben",
        card: BEN_CARD,
        others: [
          {
            share: SHARE_ID,
            title: "Quarterly Plan",
            from: { name: "Anna", address: "anna@example.org" },
            may,
            changedAt: NOW_ISO,
            standing: { kind: "in-step" },
          },
        ],
        work,
      });

    const onOpenCopied = vi.fn();
    const { commands, edits, hub, setStatus } = makeSharesHub({
      status: statusFor("edit"),
      pageGet: () => ({
        outcome: {
          kind: "ready",
          version: sampleVersion("Quarterly Plan", "- [ ] Draft before downgrade"),
        },
        meta: {
          share: SHARE_ID,
          may: currentMay,
          standing: { kind: "in-step" },
          from: { name: "Anna", address: "anna@example.org" },
          title: "Quarterly Plan",
          passedOver: [],
        },
      }),
      onEdit: (req) => {
        if (req.edit.kind === "preserve-work") {
          setStatus(
            statusFor("view", [
              {
                workId: "work-preserved-1",
                share: SHARE_ID,
                kind: "unsent",
                title: "Quarterly Plan",
                from: { name: "Anna", address: "anna@example.org" },
                writtenAt: NOW_ISO,
                keptUntil: decodeUtcTimestamp("2027-01-28T12:00:00.000Z"),
              },
            ]),
          );
        }
        return {
          kind: "accepted",
          canvasId: CANVAS_ID,
          versionId: VERSION_2,
          sequence: 2,
        };
      },
      onCommand: (command) => {
        if (command.kind === "keep-copy") {
          return {
            copied: {
              canvasId: COPIED_CANVAS_ID,
              threadId: COPIED_THREAD_ID,
              title: "Quarterly Plan",
            },
          };
        }
        return undefined;
      },
    });

    render(
      <SharedArtifactPage
        hub={hub}
        onClose={() => {}}
        onOpenCopied={onOpenCopied}
        serverUrl="http://127.0.0.1:4317"
        target={{ kind: "share", share: SHARE_ID }}
      />,
    );

    const checkbox = await screen.findByRole("checkbox", {}, { timeout: 5_000 });
    fireEvent.click(checkbox);
    expect(await screen.findByText("Unsaved changes")).toBeVisible();

    // Owner downgrades Ben to view-only before autosave settles.
    currentMay = "view";
    setStatus(statusFor("view"));
    await connectSharesOf(hub).refresh();

    // Dirty buffer is immediately preserved via preserve-work without granting further edit authority.
    expect(
      await screen.findByText(
        "Editing access ended. Your unsaved edits were saved to this computer for 30 days.",
      ),
    ).toBeVisible();
    expect(screen.getByText("Can view")).toBeVisible();
    expect(edits).toHaveLength(1);
    expect(edits[0]?.edit.kind).toBe("preserve-work");
    if (edits[0]?.edit.kind === "preserve-work") {
      expect(edits[0].edit.command.blocks[0]).toMatchObject({
        kind: "rich-text",
        text: "- [x] Draft before downgrade",
      });
    }

    // Keep a copy rescues the preserved 30-day work item rather than copying the older share version.
    fireEvent.click(screen.getByRole("button", { name: "Keep a copy" }));
    await waitFor(() => expect(onOpenCopied).toHaveBeenCalledTimes(1));
    expect(commands).toContainEqual({
      kind: "keep-copy",
      from: { kind: "work", workId: "work-preserved-1" },
    });
  });

  it("keeps the local draft editable after a sending error such as artifact-too-large so the guest can correct it", async () => {
    const { edits, hub } = makeSharesHub({
      status: emptyStatus({
        name: "Ben",
        card: BEN_CARD,
        others: [
          {
            share: SHARE_ID,
            title: "Quarterly Plan",
            from: { name: "Anna", address: "anna@example.org" },
            may: "edit",
            changedAt: NOW_ISO,
            unsent: true,
            standing: { kind: "refused", why: "artifact-too-large" },
          },
        ],
      }),
      pageGet: () => ({
        outcome: {
          kind: "ready",
          version: sampleVersion("Quarterly Plan", "- [ ] Trim oversized draft"),
        },
        meta: {
          share: SHARE_ID,
          may: "edit",
          unsent: true,
          sendingProblem: "artifact-too-large",
          standing: { kind: "refused", why: "artifact-too-large" },
          from: { name: "Anna", address: "anna@example.org" },
          title: "Quarterly Plan",
          passedOver: [],
        },
      }),
    });

    render(
      <SharedArtifactPage
        hub={hub}
        onClose={() => {}}
        serverUrl="http://127.0.0.1:4317"
        target={{ kind: "share", share: SHARE_ID }}
      />,
    );

    const checkbox = await screen.findByRole("checkbox", {}, { timeout: 5_000 });
    expect(checkbox).toBeEnabled();
    fireEvent.click(checkbox);
    expect(await screen.findByText("Unsaved changes")).toBeVisible();

    // Pressing Cmd+S saves a normal document revision rather than failing or preserving work.
    fireEvent.keyDown(screen.getByTestId("shared-artifact-page"), { key: "s", metaKey: true });
    await waitFor(() => expect(edits).toHaveLength(1));
    expect(edits[0]?.edit.kind).toBe("document");
  });

  it("invalidates a delayed invitation find response when the pasted text changes before it resolves", async () => {
    let resolveFirst: ((value: unknown) => void) | undefined;
    const OFFER_A = "a".repeat(64);
    const OFFER_B = "b".repeat(64);
    const CARD_A = "1".repeat(64);
    const CARD_B = "2".repeat(64);
    const commands: ConnectSharedHostCommand[] = [];
    const status = emptyStatus({ name: "Ben", card: BEN_CARD });

    const hub: HubAdministrationBridge = {
      hubAdministrationRequest: vi.fn(async (kind: string, body?: unknown) => {
        if (kind === "connect-shares") return { status: 200, body: status };
        if (kind === "connect-shares-command") {
          const command = body as ConnectSharedHostCommand;
          commands.push(command);
          if (command.kind === "find" && command.pasted === "[octant-share invite-A]") {
            return await new Promise((resolve) => {
              resolveFirst = resolve;
            });
          }
          if (command.kind === "find" && command.pasted === "[octant-share invite-B]") {
            return {
              status: 200,
              body: {
                status: "ok",
                shares: status,
                found: {
                  offer: OFFER_B,
                  name: "Cara",
                  address: "cara@example.org",
                  card: CARD_B,
                  may: "view",
                  until: decodeUtcTimestamp("2027-01-05T12:00:00.000Z"),
                  mustCompare: true,
                },
              },
            };
          }
          if (command.kind === "numbers") {
            return {
              status: 200,
              body: {
                status: "ok",
                shares: status,
                numbers: command.cards.map(() => "1111 2222 3333 4444 5555"),
              },
            };
          }
          return { status: 200, body: { status: "ok", shares: status } };
        }
        return { status: 404, body: {} };
      }),
    } as never;

    render(<ConnectSharedSection hub={hub} onOpenShared={() => {}} />);
    fireEvent.click(await screen.findByRole("button", { name: "Paste an invitation…" }));
    const dialog = await screen.findByRole("dialog", { name: "Paste an invitation" });
    const textarea = within(dialog).getByLabelText("Invitation message or code");

    // Start checking invitation A, then swap textarea to B BEFORE A's response resolves.
    fireEvent.change(textarea, { target: { value: "[octant-share invite-A]" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Check invitation" }));
    await waitFor(() => expect(resolveFirst).toBeDefined());

    fireEvent.change(textarea, { target: { value: "[octant-share invite-B]" } });
    resolveFirst!({
      status: 200,
      body: {
        status: "ok",
        shares: status,
        found: {
          offer: OFFER_A,
          name: "Anna",
          address: "anna@example.org",
          card: CARD_A,
          may: "edit",
          until: decodeUtcTimestamp("2027-01-05T12:00:00.000Z"),
          mustCompare: true,
        },
      },
    });
    await new Promise((r) => setTimeout(r, 20));
    // Delayed response for A must NOT populate the UI!
    expect(within(dialog).queryByRole("button", { name: "Ask to be let in" })).toBeNull();
    expect(within(dialog).queryByText("Anna")).toBeNull();

    // Now check B explicitly and confirm comparison -> ask carries B's exact offer, card, and ownCard.
    fireEvent.click(within(dialog).getByRole("button", { name: "Check invitation" }));
    const askBtn = await within(dialog).findByRole("button", { name: "Ask to be let in" });
    fireEvent.click(within(dialog).getByRole("checkbox"));
    await waitFor(() => expect(askBtn).toBeEnabled());
    fireEvent.click(askBtn);
    await waitFor(() =>
      expect(commands).toContainEqual({
        kind: "ask",
        pasted: "[octant-share invite-B]",
        name: "Ben",
        hasCompared: true,
        expected: { offer: OFFER_B, card: CARD_B, ownCard: BEN_CARD },
      }),
    );
  });

  it("keeps Begin anew disabled until every recipient list loads and offers Reload lists on failure", async () => {
    let failFirst = true;
    const { hub } = makeSharesHub({
      status: emptyStatus({
        own: [
          {
            share: SHARE_ID,
            canvasId: CANVAS_ID,
            title: "Held Doc",
            people: 1,
            standing: { kind: "held" },
          },
        ],
      }),
      onCommand: (command) => {
        if (command.kind === "list") {
          if (failFirst) {
            failFirst = false;
            return { refusedKind: "unavailable" as never };
          }
          return {
            list: {
              share: SHARE_ID,
              people: [
                { person: 0, name: "Anna", may: "own", own: true, cards: [ANNA_CARD] },
                {
                  person: 1,
                  name: "Ben",
                  address: "ben@example.org",
                  may: "view",
                  cards: [BEN_CARD],
                },
              ],
              invitations: [],
            },
          };
        }
        return undefined;
      },
    });

    render(<ConnectSharedInWindow hub={hub} />);
    fireEvent.click(await screen.findByRole("button", { name: "Review & begin anew…" }));
    const dialog = await screen.findByRole("dialog", { name: /Begin shares anew\?/i });
    const beginBtn = within(dialog).getByRole("button", { name: "Begin anew" });
    expect(beginBtn).toBeDisabled();

    // After first list fails, Reload lists appears and Begin anew remains disabled.
    const reloadBtn = await within(dialog).findByRole("button", { name: "Reload lists" });
    expect(beginBtn).toBeDisabled();
    fireEvent.click(reloadBtn);

    // Once reloaded with full identity and right, Begin anew becomes enabled.
    expect(await within(dialog).findByText(/Ben \(ben@example\.org\) — Can view/)).toBeVisible();
    await waitFor(() => expect(beginBtn).toBeEnabled());
  });

  it("selects the exact workId created by preserve-work when older unsent drafts already exist", async () => {
    let currentMay: "edit" | "view" = "edit";
    const statusFor = (
      may: "edit" | "view",
      work?: ConnectSharedHostStatus["work"],
    ): ConnectSharedHostStatus =>
      emptyStatus({
        name: "Ben",
        card: BEN_CARD,
        others: [
          {
            share: SHARE_ID,
            title: "Quarterly Plan",
            from: { name: "Anna", address: "anna@example.org" },
            may,
            changedAt: NOW_ISO,
            standing: { kind: "in-step" },
          },
        ],
        work,
      });

    const olderWork = {
      workId: "work-older",
      share: SHARE_ID,
      kind: "unsent" as const,
      title: "Quarterly Plan",
      from: { name: "Anna", address: "anna@example.org" },
      writtenAt: decodeUtcTimestamp("2026-12-28T10:00:00.000Z"),
      keptUntil: decodeUtcTimestamp("2027-01-27T10:00:00.000Z"),
    };
    const newerWork = {
      workId: "work-newer",
      share: SHARE_ID,
      kind: "unsent" as const,
      title: "Quarterly Plan",
      from: { name: "Anna", address: "anna@example.org" },
      writtenAt: NOW_ISO,
      keptUntil: decodeUtcTimestamp("2027-01-28T12:00:00.000Z"),
    };

    const commands: ConnectSharedHostCommand[] = [];
    let currentStatus = statusFor("edit", [olderWork]);
    const hub: HubAdministrationBridge = {
      hubAdministrationRequest: vi.fn(async (kind: string, body?: unknown) => {
        if (kind === "connect-shares") return { status: 200, body: currentStatus };
        if (kind === "connect-shares-page-get") {
          return {
            status: 200,
            body: {
              outcome: {
                kind: "ready",
                version: sampleVersion("Quarterly Plan", "- [ ] Newer unsaved edit"),
              },
              meta: {
                share: SHARE_ID,
                may: currentMay,
                standing: { kind: "in-step" },
                from: { name: "Anna", address: "anna@example.org" },
                title: "Quarterly Plan",
                passedOver: [],
              },
            },
          };
        }
        if (kind === "connect-shares-page-edit") {
          // Status is sorted newest-first: [newerWork, olderWork]!
          currentStatus = statusFor("view", [newerWork, olderWork]);
          return {
            status: 200,
            body: {
              result: {
                kind: "accepted",
                canvasId: CANVAS_ID,
                versionId: VERSION_2,
                sequence: 2,
              },
              shares: currentStatus,
              workId: "work-newer",
            },
          };
        }
        if (kind === "connect-shares-command") {
          const command = body as ConnectSharedHostCommand;
          commands.push(command);
          if (command.kind === "keep-copy") {
            return {
              status: 200,
              body: {
                status: "ok",
                shares: currentStatus,
                copied: {
                  canvasId: COPIED_CANVAS_ID,
                  threadId: COPIED_THREAD_ID,
                  title: "Quarterly Plan",
                },
              },
            };
          }
          return { status: 200, body: { status: "ok", shares: currentStatus } };
        }
        return { status: 404, body: {} };
      }),
    } as never;

    const onOpenCopied = vi.fn();
    render(
      <SharedArtifactPage
        hub={hub}
        onClose={() => {}}
        onOpenCopied={onOpenCopied}
        serverUrl="http://127.0.0.1:4317"
        target={{ kind: "share", share: SHARE_ID }}
      />,
    );

    const checkbox = await screen.findByRole("checkbox", {}, { timeout: 5_000 });
    fireEvent.click(checkbox);
    currentMay = "view";
    currentStatus = statusFor("view", [olderWork]);
    await connectSharesOf(hub).refresh();

    expect(
      await screen.findByText(
        "Editing access ended. Your unsaved edits were saved to this computer for 30 days.",
      ),
    ).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Keep a copy" }));
    await waitFor(() => expect(onOpenCopied).toHaveBeenCalledTimes(1));
    expect(commands).toContainEqual({
      kind: "keep-copy",
      from: { kind: "work", workId: "work-newer" },
    });
  });

  it("offers explicit Keep a copy without missing media recovery for kept work missing uncached video", async () => {
    const MISSING_DIGEST = "d".repeat(64);
    const { commands, hub } = makeSharesHub({
      status: emptyStatus({
        work: [
          {
            workId: "work-missing-1",
            share: NEXT_SHARE_ID,
            kind: "unsent",
            title: "Video Notes",
            from: { name: "Anna", address: "anna@example.org" },
            writtenAt: NOW_ISO,
            keptUntil: decodeUtcTimestamp("2027-01-28T12:00:00.000Z"),
            missingMedia: {
              images: 0,
              videos: 1,
              fonts: 0,
              total: 1,
              digest: MISSING_DIGEST,
              canFetch: false,
            },
          },
        ],
      }),
      onCommand: (command) => {
        if (command.kind === "keep-work-without-missing-media") {
          return {
            copied: {
              canvasId: COPIED_CANVAS_ID,
              threadId: COPIED_THREAD_ID,
              title: "Video Notes",
            },
          };
        }
        return undefined;
      },
    });

    const onOpenCopied = vi.fn();
    render(<ConnectSharedSection hub={hub} onOpenCopied={onOpenCopied} onOpenShared={() => {}} />);

    expect(await screen.findByText(/1 video is missing/i)).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Keep a copy" }));
    const recoveryDialog = await screen.findByRole("dialog", {
      name: /Keep a copy of “Video Notes”\?/i,
    });
    fireEvent.click(
      within(recoveryDialog).getByRole("button", { name: "Keep a copy without missing media" }),
    );
    await waitFor(() => expect(onOpenCopied).toHaveBeenCalledTimes(1));
    expect(commands).toContainEqual({
      kind: "keep-work-without-missing-media",
      workId: "work-missing-1",
      expectedMissingDigest: MISSING_DIGEST,
    });
  });

  it("loads the exact preserved work metadata when Keep a copy hits media-missing after revocation", async () => {
    let currentMay: "edit" | "view" = "edit";
    const MISSING_DIGEST = "f".repeat(64);
    const statusFor = (may: "edit" | "view"): ConnectSharedHostStatus =>
      emptyStatus({
        name: "Ben",
        card: BEN_CARD,
        others: [
          {
            share: SHARE_ID,
            title: "Quarterly Plan",
            from: { name: "Anna", address: "anna@example.org" },
            may,
            changedAt: NOW_ISO,
            standing: { kind: "in-step" },
          },
        ],
      });

    const commands: ConnectSharedHostCommand[] = [];
    const pageGetTargets: ConnectSharedPageTarget[] = [];
    let currentStatus = statusFor("edit");
    const hub: HubAdministrationBridge = {
      hubAdministrationRequest: vi.fn(async (kind: string, body?: unknown) => {
        if (kind === "connect-shares") return { status: 200, body: currentStatus };
        if (kind === "connect-shares-page-get") {
          const target = body as ConnectSharedPageTarget;
          pageGetTargets.push(target);
          if (target.kind === "work" && target.workId === "work-revoked-missing") {
            return {
              status: 200,
              body: {
                outcome: {
                  kind: "ready",
                  version: sampleVersion("Quarterly Plan", "- [x] Preserved edit"),
                },
                meta: {
                  share: SHARE_ID,
                  workId: "work-revoked-missing",
                  workKind: "unsent",
                  may: "view",
                  standing: { kind: "in-step" },
                  from: { name: "Anna", address: "anna@example.org" },
                  title: "Quarterly Plan",
                  keptUntil: decodeUtcTimestamp("2027-01-28T12:00:00.000Z"),
                  missingMedia: {
                    images: 0,
                    videos: 1,
                    fonts: 0,
                    total: 1,
                    digest: MISSING_DIGEST,
                    canFetch: false,
                  },
                  passedOver: [],
                },
              },
            };
          }
          return {
            status: 200,
            body: {
              outcome: {
                kind: "ready",
                version: sampleVersion("Quarterly Plan", "- [ ] Preserved edit"),
              },
              meta: {
                share: SHARE_ID,
                may: currentMay,
                standing: { kind: "in-step" },
                from: { name: "Anna", address: "anna@example.org" },
                title: "Quarterly Plan",
                passedOver: [],
              },
            },
          };
        }
        if (kind === "connect-shares-page-edit") {
          return {
            status: 200,
            body: {
              result: {
                kind: "accepted",
                canvasId: CANVAS_ID,
                versionId: VERSION_2,
                sequence: 2,
              },
              shares: currentStatus,
              workId: "work-revoked-missing",
            },
          };
        }
        if (kind === "connect-shares-command") {
          const command = body as ConnectSharedHostCommand;
          commands.push(command);
          if (command.kind === "keep-copy") {
            return {
              status: 200,
              body: { status: "refused", kind: "media-missing", shares: currentStatus },
            };
          }
          if (command.kind === "keep-work-without-missing-media") {
            return {
              status: 200,
              body: {
                status: "ok",
                shares: currentStatus,
                copied: {
                  canvasId: COPIED_CANVAS_ID,
                  threadId: COPIED_THREAD_ID,
                  title: "Quarterly Plan",
                },
              },
            };
          }
          return { status: 200, body: { status: "ok", shares: currentStatus } };
        }
        return { status: 404, body: {} };
      }),
    } as never;

    const onOpenCopied = vi.fn();
    render(
      <SharedArtifactPage
        hub={hub}
        onClose={() => {}}
        onOpenCopied={onOpenCopied}
        serverUrl="http://127.0.0.1:4317"
        target={{ kind: "share", share: SHARE_ID }}
      />,
    );

    const checkbox = await screen.findByRole("checkbox", {}, { timeout: 5_000 });
    fireEvent.click(checkbox);
    currentMay = "view";
    currentStatus = statusFor("view");
    await connectSharesOf(hub).refresh();

    expect(
      await screen.findByText(
        "Editing access ended. Your unsaved edits were saved to this computer for 30 days.",
      ),
    ).toBeVisible();

    // Clicking Keep a copy hits media-missing, fetches the exact work target, and opens the partial recovery dialog!
    fireEvent.click(screen.getByRole("button", { name: "Keep a copy" }));
    const dialog = await screen.findByRole("dialog", {
      name: /Keep a copy of “Quarterly Plan”\?/i,
    });
    expect(pageGetTargets).toContainEqual({ kind: "work", workId: "work-revoked-missing" });
    expect(dialog).toHaveTextContent(/1 video is missing/i);
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Keep a copy without missing media" }),
    );
    await waitFor(() => expect(onOpenCopied).toHaveBeenCalledTimes(1));
    expect(commands).toContainEqual({
      kind: "keep-work-without-missing-media",
      workId: "work-revoked-missing",
      expectedMissingDigest: MISSING_DIGEST,
    });
  });

  it("blocks Begin anew when any recipient lacks both name and address, and notes unavailable addresses", async () => {
    let listCall = 0;
    const { commands, hub } = makeSharesHub({
      status: emptyStatus({
        own: [
          {
            share: SHARE_ID,
            canvasId: CANVAS_ID,
            title: "Quarterly Plan",
            people: 2,
            standing: { kind: "held" },
          },
        ],
      }),
      onCommand: (command) => {
        if (command.kind === "list") {
          listCall += 1;
          if (listCall === 1) {
            return {
              list: {
                share: SHARE_ID,
                people: [
                  { person: 0, name: "Anna", may: "own", own: true, cards: [ANNA_CARD] },
                  { person: 1, may: "edit", cards: [BEN_CARD] },
                ],
                invitations: [],
              },
            };
          }
          return {
            list: {
              share: SHARE_ID,
              people: [
                { person: 0, name: "Anna", may: "own", own: true, cards: [ANNA_CARD] },
                { person: 1, name: "Ben", may: "edit", cards: [BEN_CARD] },
              ],
              invitations: [],
            },
          };
        }
        if (command.kind === "begin-anew") {
          return {
            begunAnew: [{ from: SHARE_ID, next: NEXT_SHARE_ID, reinvite: [] }],
          };
        }
        return undefined;
      },
    });

    render(<ConnectSharedInWindow hub={hub} />);
    fireEvent.click(await screen.findByRole("button", { name: "Review & begin anew…" }));
    const dialog = await screen.findByRole("dialog", { name: /Begin shares anew\?/i });

    expect(await within(dialog).findByText(/Unidentified recipient — Can edit/)).toBeVisible();
    expect(within(dialog).queryByText(/Someone/)).toBeNull();
    const beginBtn = within(dialog).getByRole("button", { name: "Begin anew" });
    expect(beginBtn).toBeDisabled();

    // Reloading populates the name (with unavailable address explicitly noted) and enables Begin anew.
    fireEvent.click(within(dialog).getByRole("button", { name: "Reload lists" }));
    expect(
      await within(dialog).findByText(/Ben \(account address unavailable\) — Can edit/),
    ).toBeVisible();
    await waitFor(() => expect(beginBtn).toBeEnabled());
    fireEvent.click(beginBtn);
    await waitFor(() => expect(commands.some((cmd) => cmd.kind === "begin-anew")).toBe(true));
  });

  it("disables Begin anew when the held artifact is on another computer instead of reporting empty success", async () => {
    const { commands, hub } = makeSharesHub({
      status: emptyStatus({
        own: [
          {
            share: SHARE_ID,
            title: "Remote Only Doc",
            people: 1,
            standing: { kind: "held" },
          },
        ],
      }),
      onCommand: (command) => {
        if (command.kind === "list") {
          return {
            list: {
              share: SHARE_ID,
              people: [
                { person: 0, name: "Anna", may: "own", own: true, cards: [ANNA_CARD] },
                {
                  person: 1,
                  name: "Ben",
                  address: "ben@example.org",
                  may: "view",
                  cards: [BEN_CARD],
                },
              ],
              invitations: [],
            },
          };
        }
        return undefined;
      },
    });

    render(<ConnectSharedInWindow hub={hub} />);
    fireEvent.click(await screen.findByRole("button", { name: "Review & begin anew…" }));
    const dialog = await screen.findByRole("dialog", { name: /Begin shares anew\?/i });
    expect(
      await within(dialog).findByText(
        /Open Octant on the computer that holds it to begin this share anew/i,
      ),
    ).toBeVisible();
    expect(within(dialog).getByRole("button", { name: "Begin anew" })).toBeDisabled();
    expect(commands.some((cmd) => cmd.kind === "begin-anew")).toBe(false);
  });

  it("sends the dirty buffer's pinned base sequence on preserve-work even after a background head refresh advances sequence", async () => {
    let headSeq = 2;
    let currentMay: "edit" | "view" = "edit";
    let changedAt = "2026-12-29T12:00:00.000Z";

    const statusFor = () =>
      emptyStatus({
        name: "Ben",
        card: BEN_CARD,
        others: [
          {
            share: SHARE_ID,
            title: "Shared Plan",
            from: { name: "Anna", address: "anna@example.org" },
            may: currentMay,
            changedAt: decodeUtcTimestamp(changedAt),
            standing: { kind: "in-step" },
          },
        ],
      });

    const { edits, hub, setStatus } = makeSharesHub({
      status: statusFor(),
      pageGet: () => ({
        outcome: {
          kind: "ready",
          version: sampleVersion(
            "Shared Plan",
            headSeq === 2 ? "- [ ] Block 1 item" : "- [ ] Block 1 item\n\nAnna update",
            {
              versionId: headSeq === 2 ? VERSION_1 : VERSION_2,
              sequence: headSeq,
            },
          ),
        },
        meta: {
          title: "Shared Plan",
          share: SHARE_ID,
          may: currentMay,
          standing: { kind: "in-step" },
          from: { name: "Anna", address: "anna@example.org" },
          passedOver: [],
        },
      }),
      onEdit: () => ({
        kind: "accepted",
        canvasId: CANVAS_ID,
        versionId: VERSION_2,
        sequence: headSeq,
      }),
    });

    render(
      <SharedArtifactPage
        hub={hub}
        onClose={() => {}}
        serverUrl="http://127.0.0.1:4317"
        target={{ kind: "share", share: SHARE_ID }}
      />,
    );

    // Ben edits Block 1 while the buffer's pinned base sequence is 2.
    const checkbox = await screen.findByRole("checkbox", {}, { timeout: 5_000 });
    fireEvent.click(checkbox);
    expect(await screen.findByText("Unsaved changes")).toBeVisible();

    // Background refresh delivers Anna's Block 2 update at sequence 3 while Ben's buffer stays dirty.
    headSeq = 3;
    changedAt = "2026-12-29T12:01:00.000Z";
    setStatus(statusFor());
    await connectSharesOf(hub).refresh();

    // Owner downgrades Ben to view-only -> preserve-work MUST send pinned sequence 2, NOT head sequence 3!
    currentMay = "view";
    changedAt = "2026-12-29T12:02:00.000Z";
    setStatus(statusFor());
    await connectSharesOf(hub).refresh();

    await waitFor(() => expect(edits.some((e) => e.edit.kind === "preserve-work")).toBe(true));
    const preserve = edits.find((e) => e.edit.kind === "preserve-work");
    expect(preserve).toBeDefined();
    if (preserve?.edit.kind === "preserve-work") {
      expect(preserve.edit.command.expectedSequence).toBe(2);
    }
  });

  it("flushes pending edits before Back closes the page and keeps the editor open if saving fails", async () => {
    let failEdit = true;
    const onClose = vi.fn();
    const { edits, hub } = makeSharesHub({
      status: emptyStatus({
        name: "Ben",
        card: BEN_CARD,
        others: [
          {
            share: SHARE_ID,
            title: "Back Flush Plan",
            from: { name: "Anna", address: "anna@example.org" },
            may: "edit",
            changedAt: NOW_ISO,
            standing: { kind: "in-step" },
          },
        ],
      }),
      pageGet: () => ({
        outcome: {
          kind: "ready",
          version: sampleVersion("Back Flush Plan", "- [ ] Pending change"),
        },
        meta: {
          title: "Back Flush Plan",
          share: SHARE_ID,
          may: "edit",
          standing: { kind: "in-step" },
          from: { name: "Anna", address: "anna@example.org" },
          passedOver: [],
        },
      }),
      onEdit: () =>
        failEdit
          ? {
              kind: "denied",
              denialCode: "unavailable",
              message: "Save failed temporarily.",
            }
          : {
              kind: "accepted",
              canvasId: CANVAS_ID,
              versionId: VERSION_2,
              sequence: 3,
            },
    });

    render(
      <SharedArtifactPage
        hub={hub}
        onClose={onClose}
        serverUrl="http://127.0.0.1:4317"
        target={{ kind: "share", share: SHARE_ID }}
      />,
    );

    const checkbox = await screen.findByRole("checkbox", {}, { timeout: 5_000 });
    fireEvent.click(checkbox);
    expect(await screen.findByText("Unsaved changes")).toBeVisible();

    // Clicking Back while save fails keeps the editor open and surfaces an error.
    fireEvent.click(screen.getByRole("button", { name: "Back" }));
    expect(
      await screen.findByText("Could not save your latest edits before closing."),
    ).toBeVisible();
    expect(onClose).not.toHaveBeenCalled();

    // Once save succeeds, clicking Back flushes and closes the page cleanly.
    failEdit = false;
    fireEvent.click(screen.getByRole("button", { name: "Back" }));
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
    expect(edits.filter((e) => e.edit.kind === "document").length).toBeGreaterThanOrEqual(2);
  });

  it("keeps the editor open and reports an error when Back is clicked and a second edit made during saving fails", async () => {
    const onClose = vi.fn();
    let resolveFirstSave:
      | ((value: {
          readonly kind: "accepted";
          readonly canvasId: typeof CANVAS_ID;
          readonly versionId: typeof VERSION_2;
          readonly sequence: number;
        }) => void)
      | undefined;
    let resolveSecondSave:
      | ((value: {
          readonly kind: "denied";
          readonly denialCode: "unavailable";
          readonly message: string;
        }) => void)
      | undefined;
    let saveCall = 0;

    const currentStatus = emptyStatus({
      name: "Ben",
      card: BEN_CARD,
      others: [
        {
          share: SHARE_ID,
          title: "In-Flight Back Plan",
          from: { name: "Anna", address: "anna@example.org" },
          may: "edit",
          changedAt: NOW_ISO,
          standing: { kind: "in-step" },
        },
      ],
    });

    const hub: HubAdministrationBridge = {
      hubAdministrationRequest: vi.fn(async (kind: string) => {
        if (kind === "connect-shares") return { status: 200, body: currentStatus };
        if (kind === "connect-shares-page-get") {
          return {
            status: 200,
            body: {
              outcome: {
                kind: "ready",
                version: sampleVersion("In-Flight Back Plan", "- [ ] Mid-save item"),
              },
              meta: {
                title: "In-Flight Back Plan",
                share: SHARE_ID,
                may: "edit",
                standing: { kind: "in-step" },
                from: { name: "Anna", address: "anna@example.org" },
                passedOver: [],
              },
            },
          };
        }
        if (kind === "connect-shares-page-edit") {
          saveCall += 1;
          if (saveCall === 1) {
            const result = await new Promise<{
              readonly kind: "accepted";
              readonly canvasId: typeof CANVAS_ID;
              readonly versionId: typeof VERSION_2;
              readonly sequence: number;
            }>((resolve) => {
              resolveFirstSave = resolve;
            });
            return { status: 200, body: { result, shares: currentStatus } };
          }
          if (saveCall === 2) {
            const result = await new Promise<{
              readonly kind: "denied";
              readonly denialCode: "unavailable";
              readonly message: string;
            }>((resolve) => {
              resolveSecondSave = resolve;
            });
            return { status: 200, body: { result, shares: currentStatus } };
          }
          return {
            status: 200,
            body: {
              result: {
                kind: "accepted",
                canvasId: CANVAS_ID,
                versionId: VERSION_2,
                sequence: 4,
              },
              shares: currentStatus,
            },
          };
        }
        return { status: 404, body: {} };
      }),
    } as never;

    render(
      <SharedArtifactPage
        hub={hub}
        onClose={onClose}
        serverUrl="http://127.0.0.1:4317"
        target={{ kind: "share", share: SHARE_ID }}
      />,
    );

    // 1. Check the checkbox and click Back to start the first (delayed) save.
    const checkbox = await screen.findByRole("checkbox", {}, { timeout: 5_000 });
    fireEvent.click(checkbox);
    fireEvent.click(screen.getByRole("button", { name: "Back" }));
    await waitFor(() => expect(saveCall).toBe(1));

    // 2. While save #1 is still in flight, toggle the checkbox again.
    fireEvent.click(checkbox);

    // 3. Accept save #1 -> Back must NOT close yet; it must flush save #2.
    resolveFirstSave?.({
      kind: "accepted",
      canvasId: CANVAS_ID,
      versionId: VERSION_2,
      sequence: 3,
    });
    await waitFor(() => expect(saveCall).toBe(2));
    expect(onClose).not.toHaveBeenCalled();

    // 4. Reject save #2 -> editor stays open and displays an error instead of silently closing!
    resolveSecondSave?.({
      kind: "denied",
      denialCode: "unavailable",
      message: "Second save failed.",
    });
    expect(
      await screen.findByText("Could not save your latest edits before closing."),
    ).toBeVisible();
    expect(onClose).not.toHaveBeenCalled();

    // 5. Clicking Back again once saves succeed flushes the second edit and closes cleanly.
    fireEvent.click(screen.getByRole("button", { name: "Back" }));
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
    expect(saveCall).toBe(3);
  });

  it("does not erase a newer edit when a delayed preserve-work finishes after editing is restored and Back is clicked", async () => {
    const onClose = vi.fn();
    let currentMay: "edit" | "view" = "edit";
    let changedAt = "2026-12-29T12:00:00.000Z";
    let resolvePreserve:
      | ((value: {
          readonly result: {
            readonly kind: "accepted";
            readonly canvasId: typeof CANVAS_ID;
            readonly versionId: typeof VERSION_2;
            readonly sequence: number;
          };
          readonly shares: ConnectSharedHostStatus;
          readonly workId: string;
        }) => void)
      | undefined;
    const committedDocs: unknown[] = [];

    const statusFor = (): ConnectSharedHostStatus =>
      emptyStatus({
        name: "Ben",
        card: BEN_CARD,
        others: [
          {
            share: SHARE_ID,
            title: "Delayed Preserve Plan",
            from: { name: "Anna", address: "anna@example.org" },
            may: currentMay,
            changedAt: decodeUtcTimestamp(changedAt),
            standing: { kind: "in-step" },
          },
        ],
      });

    let currentStatus = statusFor();
    const hub: HubAdministrationBridge = {
      hubAdministrationRequest: vi.fn(async (kind: string, body?: unknown) => {
        if (kind === "connect-shares") return { status: 200, body: currentStatus };
        if (kind === "connect-shares-page-get") {
          return {
            status: 200,
            body: {
              outcome: {
                kind: "ready",
                version: sampleVersion(
                  "Delayed Preserve Plan",
                  "- [ ] First item\n- [ ] Second item",
                ),
              },
              meta: {
                title: "Delayed Preserve Plan",
                share: SHARE_ID,
                may: currentMay,
                standing: { kind: "in-step" },
                from: { name: "Anna", address: "anna@example.org" },
                passedOver: [],
              },
            },
          };
        }
        if (kind === "connect-shares-page-edit") {
          const payload = body as {
            readonly edit: { readonly kind: string; readonly command?: unknown };
          };
          if (payload.edit.kind === "preserve-work") {
            const response = await new Promise<{
              readonly result: {
                readonly kind: "accepted";
                readonly canvasId: typeof CANVAS_ID;
                readonly versionId: typeof VERSION_2;
                readonly sequence: number;
              };
              readonly shares: ConnectSharedHostStatus;
              readonly workId: string;
            }>((resolve) => {
              resolvePreserve = resolve;
            });
            return { status: 200, body: response };
          }
          committedDocs.push(payload.edit.command);
          return {
            status: 200,
            body: {
              result: {
                kind: "accepted",
                canvasId: CANVAS_ID,
                versionId: VERSION_2,
                sequence: 3,
              },
              shares: currentStatus,
            },
          };
        }
        return { status: 404, body: {} };
      }),
    } as never;

    render(
      <SharedArtifactPage
        hub={hub}
        onClose={onClose}
        serverUrl="http://127.0.0.1:4317"
        target={{ kind: "share", share: SHARE_ID }}
      />,
    );

    // 1. Check checkbox #1 while editable.
    const checkboxes = await screen.findAllByRole("checkbox", {}, { timeout: 5_000 });
    expect(checkboxes).toHaveLength(2);
    fireEvent.click(checkboxes[0]!);

    // 2. Revoke editing -> delayed `preserve-work` begins for draft #1.
    currentMay = "view";
    changedAt = "2026-12-29T12:01:00.000Z";
    currentStatus = statusFor();
    await connectSharesOf(hub).refresh();
    await waitFor(() => expect(resolvePreserve).toBeDefined());

    // 3. Restore editing while `preserve-work` is still in flight.
    currentMay = "edit";
    changedAt = "2026-12-29T12:02:00.000Z";
    currentStatus = statusFor();
    await connectSharesOf(hub).refresh();

    // 4. Click Back and check checkbox #2 while `preserve-work` is still pending.
    fireEvent.click(screen.getByRole("button", { name: "Back" }));
    const liveCheckboxes = screen.getAllByRole("checkbox");
    fireEvent.click(liveCheckboxes[1]!);

    // 5. Complete delayed `preserve-work` carrying the STALE view-only status -> must NOT undo the newer
    //    edit permission refresh and must NOT discard draft #2; Back must flush BOTH checkboxes as a live document edit!
    resolvePreserve?.({
      result: {
        kind: "accepted",
        canvasId: CANVAS_ID,
        versionId: VERSION_2,
        sequence: 2,
      },
      shares: emptyStatus({
        name: "Ben",
        card: BEN_CARD,
        others: [
          {
            share: SHARE_ID,
            title: "Delayed Preserve Plan",
            from: { name: "Anna", address: "anna@example.org" },
            may: "view",
            changedAt: decodeUtcTimestamp("2026-12-29T12:01:00.000Z"),
            standing: { kind: "in-step" },
          },
        ],
      }),
      workId: "work-delayed-1",
    });

    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
    expect(committedDocs).toHaveLength(1);
    const savedText = JSON.stringify(committedDocs[0]);
    expect(savedText).toContain("[x] First item");
    expect(savedText).toContain("[x] Second item");
  });

  it("adopts a newer owner revision when delayed preserve-work completes without reverting to an obsolete sequence", async () => {
    let currentMay: "edit" | "view" = "edit";
    let headSeq = 2;
    let changedAt = "2026-12-29T12:00:00.000Z";
    let resolvePreserve:
      | ((value: {
          readonly result: {
            readonly kind: "accepted";
            readonly canvasId: typeof CANVAS_ID;
            readonly versionId: typeof VERSION_2;
            readonly sequence: number;
          };
          readonly shares: ConnectSharedHostStatus;
          readonly workId: string;
        }) => void)
      | undefined;
    const submittedExpectedSequences: number[] = [];

    const statusFor = (): ConnectSharedHostStatus =>
      emptyStatus({
        name: "Ben",
        card: BEN_CARD,
        others: [
          {
            share: SHARE_ID,
            title: "Owner Revision Plan",
            from: { name: "Anna", address: "anna@example.org" },
            may: currentMay,
            changedAt: decodeUtcTimestamp(changedAt),
            standing: { kind: "in-step" },
          },
        ],
      });

    let currentStatus = statusFor();
    const hub: HubAdministrationBridge = {
      hubAdministrationRequest: vi.fn(async (kind: string, body?: unknown) => {
        if (kind === "connect-shares") return { status: 200, body: currentStatus };
        if (kind === "connect-shares-page-get") {
          return {
            status: 200,
            body: {
              outcome: {
                kind: "ready",
                version: sampleVersion(
                  "Owner Revision Plan",
                  headSeq === 2 ? "- [ ] Owner v2 item" : "- [ ] Owner v3 item",
                  {
                    versionId: headSeq === 2 ? VERSION_1 : VERSION_2,
                    sequence: headSeq,
                  },
                ),
              },
              meta: {
                title: "Owner Revision Plan",
                share: SHARE_ID,
                may: currentMay,
                standing: { kind: "in-step" },
                from: { name: "Anna", address: "anna@example.org" },
                passedOver: [],
              },
            },
          };
        }
        if (kind === "connect-shares-page-edit") {
          const payload = body as {
            readonly edit: {
              readonly kind: string;
              readonly command?: { readonly expectedSequence?: number };
            };
          };
          if (payload.edit.kind === "preserve-work") {
            const response = await new Promise<{
              readonly result: {
                readonly kind: "accepted";
                readonly canvasId: typeof CANVAS_ID;
                readonly versionId: typeof VERSION_2;
                readonly sequence: number;
              };
              readonly shares: ConnectSharedHostStatus;
              readonly workId: string;
            }>((resolve) => {
              resolvePreserve = resolve;
            });
            return { status: 200, body: response };
          }
          if (payload.edit.command?.expectedSequence !== undefined) {
            submittedExpectedSequences.push(payload.edit.command.expectedSequence);
          }
          return {
            status: 200,
            body: {
              result: {
                kind: "accepted",
                canvasId: CANVAS_ID,
                versionId: VERSION_2,
                sequence: headSeq + 1,
              },
              shares: currentStatus,
            },
          };
        }
        return { status: 404, body: {} };
      }),
    } as never;

    render(
      <SharedArtifactPage
        hub={hub}
        onClose={() => {}}
        serverUrl="http://127.0.0.1:4317"
        target={{ kind: "share", share: SHARE_ID }}
      />,
    );

    // 1. Edit at sequence 2, then revoke editing so delayed preserve-work starts capturing sequence 2.
    const checkbox = await screen.findByRole("checkbox", {}, { timeout: 5_000 });
    fireEvent.click(checkbox);
    currentMay = "view";
    changedAt = "2026-12-29T12:01:00.000Z";
    currentStatus = statusFor();
    await connectSharesOf(hub).refresh();
    await waitFor(() => expect(resolvePreserve).toBeDefined());

    // 2. Restore editing and advance the owner's document to sequence 3 before preserve completes.
    currentMay = "edit";
    headSeq = 3;
    changedAt = "2026-12-29T12:02:00.000Z";
    currentStatus = statusFor();
    await connectSharesOf(hub).refresh();
    await waitFor(() => expect(headSeq).toBe(3));

    // 3. Complete delayed preserve-work without another local edit -> MUST adopt Owner v3 (sequence 3)!
    resolvePreserve?.({
      result: {
        kind: "accepted",
        canvasId: CANVAS_ID,
        versionId: VERSION_2,
        sequence: 2,
      },
      shares: emptyStatus({
        name: "Ben",
        card: BEN_CARD,
        others: [
          {
            share: SHARE_ID,
            title: "Owner Revision Plan",
            from: { name: "Anna", address: "anna@example.org" },
            may: "view",
            changedAt: decodeUtcTimestamp("2026-12-29T12:01:00.000Z"),
            standing: { kind: "in-step" },
          },
        ],
      }),
      workId: "work-rev-1",
    });

    expect(await screen.findByText("Owner v3 item")).toBeVisible();

    // 4. Next edit + Back MUST submit expectedSequence: 3, not obsolete 2!
    fireEvent.click(screen.getByRole("checkbox"));
    fireEvent.click(screen.getByRole("button", { name: "Back" }));
    await waitFor(() => expect(submittedExpectedSequences).toEqual([3]));
  });

  it("clears stale content and disables Restore this version when loading a historical version fails", async () => {
    let failV1 = true;
    const { edits, hub } = makeSharesHub({
      status: emptyStatus({
        name: "Ben",
        card: BEN_CARD,
        others: [
          {
            share: SHARE_ID,
            title: "Quarterly Plan",
            from: { name: "Anna", address: "anna@example.org" },
            may: "edit",
            changedAt: NOW_ISO,
            standing: { kind: "in-step" },
          },
        ],
      }),
      pageGet: (target) => {
        if (target.kind === "share" && target.versionId === VERSION_1) {
          if (failV1) {
            throw new Error("Network error loading v1");
          }
          return {
            outcome: {
              kind: "ready",
              version: sampleVersion("Quarterly Plan (draft)", "Earlier v1 content", {
                versionId: VERSION_1,
                sequence: 1,
              }),
            },
            meta: {
              title: "Quarterly Plan (draft)",
              share: SHARE_ID,
              may: "edit",
              standing: { kind: "in-step" },
              from: { name: "Anna", address: "anna@example.org" },
              passedOver: [],
            },
          };
        }
        return {
          outcome: {
            kind: "ready",
            version: sampleVersion("Quarterly Plan", "Current v2 content", {
              versionId: VERSION_2,
              sequence: 2,
            }),
          },
          meta: {
            title: "Quarterly Plan",
            share: SHARE_ID,
            may: "edit",
            standing: { kind: "in-step" },
            from: { name: "Anna", address: "anna@example.org" },
            passedOver: [],
          },
        };
      },
      onEdit: () => ({
        kind: "accepted",
        canvasId: CANVAS_ID,
        versionId: VERSION_2,
        sequence: 3,
      }),
    });

    render(
      <SharedArtifactPage
        hub={hub}
        onClose={() => {}}
        serverUrl="http://127.0.0.1:4317"
        target={{ kind: "share", share: SHARE_ID }}
      />,
    );

    expect(await screen.findByText("Current v2 content", {}, { timeout: 5_000 })).toBeVisible();

    // Open history and click v1 while v1 fetch throws.
    fireEvent.click(screen.getByRole("button", { name: "History" }));
    const olderEntry = await screen.findByRole("button", {
      name: /v1 · Quarterly Plan \(draft\)/,
    });
    fireEvent.click(olderEntry);

    expect(await screen.findByText("Could not load this shared artifact.")).toBeVisible();
    // Stale v2 content MUST NOT remain visible under the historical banner!
    expect(screen.queryByText("Current v2 content")).toBeNull();
    // Restore this version MUST be disabled while v1 failed to load!
    const restoreBtn = screen.getByRole("button", { name: "Restore this version" });
    expect(restoreBtn).toBeDisabled();
    fireEvent.click(restoreBtn);
    expect(edits.some((e) => e.edit.kind === "restore")).toBe(false);

    // Once v1 loads successfully on retry, Restore this version becomes enabled and submits v1!
    failV1 = false;
    fireEvent.click(olderEntry);
    expect(await screen.findByText("Earlier v1 content")).toBeVisible();
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Restore this version" })).toBeEnabled(),
    );
    fireEvent.click(screen.getByRole("button", { name: "Restore this version" }));
    await waitFor(() =>
      expect(
        edits.some(
          (e) => e.edit.kind === "restore" && e.edit.command.targetVersionId === VERSION_1,
        ),
      ).toBe(true),
    );
  });

  it("clears loaded historical state and allows retrying when a silent historical refresh fails", async () => {
    let failV1 = false;
    let changedAt = "2026-12-29T12:00:00.000Z";
    const statusFor = () =>
      emptyStatus({
        name: "Ben",
        card: BEN_CARD,
        others: [
          {
            share: SHARE_ID,
            title: "Quarterly Plan",
            from: { name: "Anna", address: "anna@example.org" },
            may: "edit",
            changedAt: decodeUtcTimestamp(changedAt),
            standing: { kind: "in-step" },
          },
        ],
      });

    const { hub, setStatus } = makeSharesHub({
      status: statusFor(),
      pageGet: (target) => {
        if (target.kind === "share" && target.versionId === VERSION_1) {
          if (failV1) throw new Error("Silent refresh failed");
          return {
            outcome: {
              kind: "ready",
              version: sampleVersion("Quarterly Plan (draft)", "Earlier v1 content", {
                versionId: VERSION_1,
                sequence: 1,
              }),
            },
            meta: {
              title: "Quarterly Plan (draft)",
              share: SHARE_ID,
              may: "edit",
              standing: { kind: "in-step" },
              from: { name: "Anna", address: "anna@example.org" },
              passedOver: [],
            },
          };
        }
        return {
          outcome: {
            kind: "ready",
            version: sampleVersion("Quarterly Plan", "Current v2 content", {
              versionId: VERSION_2,
              sequence: 2,
            }),
          },
          meta: {
            title: "Quarterly Plan",
            share: SHARE_ID,
            may: "edit",
            standing: { kind: "in-step" },
            from: { name: "Anna", address: "anna@example.org" },
            passedOver: [],
          },
        };
      },
    });

    render(
      <SharedArtifactPage
        hub={hub}
        onClose={() => {}}
        serverUrl="http://127.0.0.1:4317"
        target={{ kind: "share", share: SHARE_ID }}
      />,
    );

    expect(await screen.findByText("Current v2 content", {}, { timeout: 5_000 })).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "History" }));
    const olderEntry = await screen.findByRole("button", {
      name: /v1 · Quarterly Plan \(draft\)/,
    });
    fireEvent.click(olderEntry);
    expect(await screen.findByText("Earlier v1 content")).toBeVisible();
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Restore this version" })).toBeEnabled(),
    );

    // Trigger a silent background refresh that throws while viewing v1.
    failV1 = true;
    changedAt = "2026-12-29T12:05:00.000Z";
    setStatus(statusFor());
    await connectSharesOf(hub).refresh();

    expect(await screen.findByText("Could not load this shared artifact.")).toBeVisible();
    expect(screen.queryByText("Earlier v1 content")).toBeNull();
    expect(screen.getByRole("button", { name: "Restore this version" })).toBeDisabled();

    // Reselecting v1 in History retries the load and re-enables Restore once v1 succeeds.
    failV1 = false;
    fireEvent.click(olderEntry);
    expect(await screen.findByText("Earlier v1 content")).toBeVisible();
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Restore this version" })).toBeEnabled(),
    );
  });
});
