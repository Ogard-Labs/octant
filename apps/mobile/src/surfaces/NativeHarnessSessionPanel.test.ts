// @vitest-environment jsdom
import type { ThreadRoute } from "@octant/contracts/thread-route";
import { createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { act } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  decodeNativeHarnessSessionView,
  type NativeHarnessSessionReadView,
  type NativeHarnessSessionView,
} from "@octant/contracts";
import type { MobileRemoteTransport } from "@octant/client-runtime";
import type { BiometricAuthenticator } from "../security/BiometricGate";
import { ThemeProvider } from "../../design-system/theme";
import {
  NativeHarnessSessionPanel,
  type NativeHarnessSessionPanelProps,
} from "./NativeHarnessSessionPanel";
import { WaitingAsks } from "./WaitingAsks";

vi.mock("react-native", () => vi.importActual("react-native-web"));
vi.mock("expo-clipboard", () => ({ setStringAsync: vi.fn(async () => undefined) }));
vi.mock("expo-file-system", () => ({ File: vi.fn(), Paths: {} }));
vi.mock("../inbox/thread/pickAttachment", () => ({
  pickAttachment: vi.fn(),
  discardPickedCopy: vi.fn(),
  pasteClipboardImage: async () => ({
    status: "pasted",
    bytes: new Uint8Array([1, 2, 3]),
    mediaType: "image/png",
    displayName: "sketch.png",
  }),
}));
vi.mock("expo-blur", () => ({ BlurView: () => null }));
vi.mock("expo-local-authentication", () => ({}));
vi.mock("@expo/vector-icons", () => ({ Ionicons: () => null }));
vi.mock("../../design-system", async () => ({
  ...(await import("../../design-system/theme")),
  ...(await import("../../design-system/tokens")),
  ...(await import("../../design-system/GlassChip")),
  ...(await import("../../design-system/tone")),
}));
vi.mock("@octant/client-runtime", async () => {
  const actual =
    await vi.importActual<typeof import("@octant/client-runtime")>("@octant/client-runtime");
  return {
    ...actual,
    loadMobileNativeHarnessSession: vi.fn(),
  };
});

const { loadMobileNativeHarnessSession } = await import("@octant/client-runtime");
const { setStringAsync } = await import("expo-clipboard");

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const threadId = "00000000-0000-4000-8000-000000000020";
const transport: MobileRemoteTransport = {
  hostId: "00000000-0000-4000-8000-0000000000aa",
  authenticatedFetch: async () => new Response(null, { status: 500 }),
};

const roots: Root[] = [];

afterEach(() => {
  while (roots.length > 0) {
    const root = roots.pop();
    act(() => {
      root?.unmount();
    });
  }
  document.body.replaceChildren();
  vi.mocked(loadMobileNativeHarnessSession).mockReset();
  vi.mocked(setStringAsync).mockClear();
});

function sessionView(approval: {
  readonly id: string;
  readonly toolName: string;
  readonly summary: string;
  readonly detail?: string;
  readonly approvalClass: string;
  readonly status: "pending";
  readonly askedAt: string;
  readonly singleUse?: boolean;
  readonly commandHosts?: ReadonlyArray<{
    readonly host: string;
    readonly port: number;
    readonly from: "thread-rule" | "project-rule" | "proposal";
    readonly preselected: boolean;
  }>;
  readonly outsideContent?: {
    readonly sourceCount: number;
    readonly sources: ReadonlyArray<{
      readonly sourceLabel: string;
      readonly ingestionCount: number;
      readonly firstIngestedAt: string;
      readonly lastIngestedAt: string;
    }>;
  };
  readonly source?: {
    readonly runId: string;
    readonly providerInstanceId: string;
    readonly providerName: string;
    readonly modelId: string;
  };
}): NativeHarnessSessionView {
  return decodeNativeHarnessSessionView({
    session: {
      id: "00000000-0000-4000-8000-000000000010",
      threadId,
      mode: "code",
      leadSlotId: "default",
      lead: {
        hostId: "00000000-0000-4000-8000-0000000000aa",
        providerInstanceId: "00000000-0000-4000-8000-000000000001",
        modelId: "session-lead",
      },
      status: "idle",
      turnsRun: 1,
      cutovers: 0,
      startedAt: "2026-09-05T12:00:00.000Z",
      updatedAt: "2026-09-05T12:05:00.000Z",
      version: 4,
    },
    routes: [],
    turns: [],
    reductions: [],
    interventions: [],
    activatedFollowUpIds: [],
    questions: [],
    approvals: [approval],
  });
}

function confirming(
  outcome: "confirmed" | "denied" | "unavailable" = "confirmed",
): BiometricAuthenticator {
  return {
    hasDeviceCredential: vi.fn(async () => true),
    authenticate: vi.fn(async () => outcome),
  };
}

function pendingLeadApproval() {
  return sessionView({
    id: "00000000-0000-4000-8000-000000000091",
    toolName: "bash",
    summary: "bash: bun run test",
    approvalClass: "shell-commands",
    status: "pending",
    askedAt: "2026-09-05T12:06:00.000Z",
  });
}

function pressChoice(container: ParentNode, label: string) {
  return act(async () => {
    [...container.querySelectorAll<HTMLElement>('[role="button"]')]
      .find((node) => node.textContent?.trim() === label)
      ?.click();
  });
}

function approvalChoices(container: ParentNode): readonly string[] {
  return [...container.querySelectorAll('[role="button"]')]
    .map((node) => node.textContent?.replace(/\s+/g, " ").trim() ?? "")
    .filter(
      (label) => label === "Allow once" || label === "Allow for this session" || label === "Deny",
    );
}

async function renderPanel(
  view: NativeHarnessSessionReadView,
  panelTransport: MobileRemoteTransport = transport,
  authenticator: BiometricAuthenticator = confirming(),
  watchingOnly = false,
  mode?: ThreadRoute,
  more: Partial<NativeHarnessSessionPanelProps> = {},
): Promise<HTMLElement> {
  vi.mocked(loadMobileNativeHarnessSession).mockResolvedValue(view);
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  roots.push(root);
  await act(async () => {
    root.render(
      createElement(ThemeProvider, {
        preference: "light",
        surfaceStyle: "flat",
        children: createElement(
          WaitingAsks,
          null,
          createElement(NativeHarnessSessionPanel, {
            transport: panelTransport,
            authenticator,
            threadId,
            refreshIntervalMs: 60_000,
            watchingOnly,
            onOpenThread: () => undefined,
            onSeedDraft: () => undefined,
            ...(mode === undefined ? {} : { mode }),
            ...more,
          }),
        ),
      }),
    );
  });
  return container;
}

describe("phone harness approvals", () => {
  const questionView = () =>
    decodeNativeHarnessSessionView({
      ...pendingLeadApproval(),
      questions: [
        {
          id: "00000000-0000-4000-8000-000000000092",
          prompt: "What should the run use?",
          options: ["The current configuration"],
          status: "pending",
          askedAt: "2026-09-05T12:06:00.000Z",
        },
      ],
    });

  it("shows pending approvals and questions without actions when watching", async () => {
    const container = await renderPanel(questionView(), transport, confirming(), true);
    expect(container.textContent).toContain("bun run test");
    expect(container.textContent).toContain("What should the run use?");
    expect(container.textContent).toContain("The current configuration");
    expect(approvalChoices(container)).toEqual([]);
    expect(container.querySelector('[aria-label="Answer"]')).toBeNull();
    expect(container.querySelector('[data-testid="mobile-native-harness-answer"]')).toBeNull();
  });

  it("keeps a typed answer when the host refuses it", async () => {
    const authenticatedFetch = vi.fn(async () =>
      Response.json({ error: "Refused" }, { status: 403 }),
    );
    const container = await renderPanel(questionView(), { ...transport, authenticatedFetch });
    await act(async () =>
      container.querySelector<HTMLElement>('[data-testid="mobile-questionnaire-other"]')?.click(),
    );
    const field = container.querySelector<HTMLTextAreaElement>('[aria-label="Your own answer"]');
    if (field === null) throw new Error("Expected an answer field.");
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")?.set?.call(
        field,
        "Keep this",
      );
      field.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () =>
      container.querySelector<HTMLElement>('[data-testid="mobile-questionnaire-submit"]')?.click(),
    );
    expect(authenticatedFetch).toHaveBeenCalledOnce();
    expect(field.value).toBe("Keep this");
    expect(container.textContent).toContain("The answer was refused.");
  });

  const questionnaireView = (source?: { readonly runId: string }) =>
    decodeNativeHarnessSessionView({
      ...pendingLeadApproval(),
      approvals: [],
      questions: [
        {
          id: "00000000-0000-4000-8000-000000000093",
          prompt: "Layout · Tests",
          options: [],
          questionnaire: {
            allowComment: false,
            questions: [
              {
                id: "q0",
                header: "Layout",
                prompt: "Which layout?",
                selection: "single",
                options: [
                  { id: "o0", label: "Grid" },
                  { id: "o1", label: "List", recommended: true },
                ],
              },
              {
                id: "q1",
                header: "Tests",
                prompt: "Add tests?",
                selection: "single",
                options: [
                  { id: "o0", label: "Yes" },
                  { id: "o1", label: "No" },
                ],
              },
            ],
          },
          status: "pending",
          askedAt: "2026-09-05T12:06:00.000Z",
          ...(source === undefined
            ? {}
            : {
                source: {
                  runId: source.runId,
                  providerInstanceId: "00000000-0000-4000-8000-000000000001",
                  modelId: "child-model",
                },
              }),
        },
      ],
    });

  it("keeps files on their written answers through refusal and sends text alone only on request", async () => {
    const view = questionnaireView();
    const requestId = "00000000-0000-4000-8000-000000000093";
    const capable = decodeNativeHarnessSessionView({
      ...view,
      questions: [{ ...view.questions[0], attachmentKinds: ["image", "text"] }],
    });
    const sent: unknown[] = [];
    const phone: MobileRemoteTransport = {
      ...transport,
      authenticatedFetch: async ({ body }) => {
        sent.push(JSON.parse(String(body)));
        return Response.json({
          kind: "question-refused",
          questionId: requestId,
          reason: "invalid-answer",
          message: "The model cannot read this image.",
        });
      },
    };
    const card = await renderPanel(capable, phone, confirming(), false, "code");
    await pressChoice(card, "Other…");
    const field = card.querySelector("textarea");
    if (field === null) throw new Error("Expected a custom answer.");
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")?.set?.call(
        field,
        "Use the sketch",
      );
      field.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await pressChoice(card, "Paste image");
    await act(async () => vi.dynamicImportSettled());
    expect(card.textContent).toContain("sketch.png");
    await pressChoice(card, "Next");
    expect(card.textContent).not.toContain("sketch.png");
    await act(async () =>
      card.querySelector<HTMLElement>('[role="radio"][aria-label="Yes"]')?.click(),
    );
    await pressChoice(card, "Send answers");
    const response = {
      questionId: requestId,
      answer: JSON.stringify({
        version: 1,
        answers: [
          { questionId: "q0", selectedOptionIds: [], customAnswer: "Use the sketch" },
          { questionId: "q1", selectedOptionIds: ["o0"] },
        ],
      }),
    };
    expect(sent).toEqual([
      {
        ...response,
        attachments: [
          {
            threadId,
            requestId,
            questionId: "q0",
            displayName: "sketch.png",
            mediaType: "image/png",
            data: "AQID",
          },
        ],
      },
    ]);
    expect(card.textContent).toContain("The model cannot read this image.");
    act(() => roots.pop()?.unmount());
    // A capability change cannot silently drop the file or reroute its bytes.
    const again = await renderPanel(view, phone, confirming(), false, "code");
    expect(again.textContent).toContain("sketch.png");
    expect(again.querySelector("textarea")?.value).toBe("Use the sketch");
    expect(again.textContent).not.toContain("Paste image");
    await pressChoice(again, "Next");
    await pressChoice(again, "Send answers");
    expect(sent).toHaveLength(1);
    await pressChoice(again, "Send text only");
    expect(sent[1]).toEqual(response);
    await pressChoice(again, "Back");
    await act(async () =>
      again.querySelector<HTMLElement>('[aria-label="Remove sketch.png from Layout"]')?.click(),
    );
    expect(again.textContent).not.toContain("sketch.png");
  });

  it("shows the host's accepted filenames under the corresponding answer", async () => {
    const view = questionnaireView();
    const settled = decodeNativeHarnessSessionView({
      ...view,
      questions: [
        {
          ...view.questions[0],
          status: "answered",
          attachmentKinds: ["image", "text"],
          settledAt: "2026-09-05T12:07:00.000Z",
          answer: JSON.stringify({
            version: 1,
            answers: [
              { questionId: "q0", selectedOptionIds: [], customAnswer: "See sketch" },
              { questionId: "q1", selectedOptionIds: ["o0"] },
            ],
          }),
          answerAttachments: [
            {
              attachmentId: "00000000-0000-4000-8000-000000000094",
              questionId: "q0",
              mediaType: "image/png",
              displayName: "received.png",
              byteLength: 42,
            },
          ],
        },
      ],
    });
    const container = await renderPanel(settled, transport, confirming(), false, "work");
    expect(container.textContent).toContain("Layout · received.png");
    expect(container.querySelector('[data-testid="mobile-native-harness-question"]')).toBeNull();
  });

  it("answers a questionnaire with the JSON response the host checks", async () => {
    const sent: Array<{ readonly path: string; readonly body: unknown }> = [];
    const authenticatedFetch = vi.fn(async (input: { path: string; body?: unknown }) => {
      sent.push({ path: input.path, body: JSON.parse(String(input.body)) });
      return Response.json({ kind: "question-answered" });
    });
    const container = await renderPanel(questionnaireView(), {
      ...transport,
      authenticatedFetch,
    } as MobileRemoteTransport);
    const choose = (label: string) =>
      act(async () =>
        container.querySelector<HTMLElement>(`[role="radio"][aria-label="${label}"]`)?.click(),
      );
    await choose("List, recommended");
    // The phone shows a set one question at a time.
    await act(async () =>
      container.querySelector<HTMLElement>('[data-testid="mobile-questionnaire-next"]')?.click(),
    );
    await choose("Yes");
    await act(async () =>
      container.querySelector<HTMLElement>('[data-testid="mobile-questionnaire-submit"]')?.click(),
    );
    const [answer] = sent;
    expect(answer?.path).toBe(`/api/native-harness/sessions/${threadId}/questions`);
    const body = answer?.body as { questionId: string; answer: string };
    expect(body.questionId).toBe("00000000-0000-4000-8000-000000000093");
    expect(JSON.parse(body.answer)).toEqual({
      version: 1,
      answers: [
        { questionId: "q0", selectedOptionIds: ["o1"] },
        { questionId: "q1", selectedOptionIds: ["o0"] },
      ],
    });
  });

  it("leaves a Chat or Code lead's question to the thread's question card, but answers a subagent's", async () => {
    const lead = await renderPanel(questionnaireView(), transport, confirming(), false, "chat");
    expect(lead.querySelector('[data-testid="mobile-native-harness-question"]')).toBeNull();
    const child = await renderPanel(
      questionnaireView({ runId: "00000000-0000-4000-8000-000000000094" }),
      transport,
      confirming(),
      false,
      "code",
    );
    expect(child.querySelector('[data-testid="mobile-native-harness-question"]')).not.toBeNull();
  });

  it("offers Allow and Deny only when a child asks", async () => {
    const full = sessionView({
      id: "00000000-0000-4000-8000-000000000061",
      toolName: "bash",
      summary: "bash: bun run test",
      approvalClass: "shell-commands",
      status: "pending",
      askedAt: "2026-09-05T12:06:00.000Z",
      source: {
        runId: "00000000-0000-4000-8000-000000000062",
        providerInstanceId: "00000000-0000-4000-8000-000000000063",
        providerName: "Workbench",
        modelId: "session-small",
      },
    });
    const container = await renderPanel({
      kind: "child-requests",

      approvals: full.approvals ?? [],
      questions: [],
    });

    expect(approvalChoices(container)).toEqual(["Deny", "Allow once"]);
    expect(container.textContent).toContain("Approval requested");
    expect(container.textContent).not.toContain("session-lead");
    expect(container.textContent).toContain("Agent 00000000 · Workbench · session-small");
    expect(container.textContent).toContain("This agent asks before it does this.");
  });

  it("names what an agent asks to do and shows its whole command once", async () => {
    const command = `bun run test ${"--project web ".repeat(30)}&& git push`;
    const whole = `Bash · ${command}`;
    const container = await renderPanel(
      sessionView({
        id: "00000000-0000-4000-8000-000000000061",
        toolName: "provider-action",
        summary: whole.slice(0, 240).trim(),
        detail: whole,
        approvalClass: "child-command",
        status: "pending",
        askedAt: "2026-09-05T12:06:00.000Z",
        source: {
          runId: "00000000-0000-4000-8000-000000000062",
          providerInstanceId: "00000000-0000-4000-8000-000000000063",
          providerName: "Workbench",
          modelId: "session-small",
        },
      }),
    );
    expect(container.textContent).toContain("Run a shell command");
    expect(container.textContent?.split(command)).toHaveLength(2);
    expect(container.textContent?.split("bun run test")).toHaveLength(2);
  });

  it("offers a child whose agent can keep the answer Allow for this session between Deny and Allow once", async () => {
    const approvalId = "00000000-0000-4000-8000-000000000061";
    const container = await renderPanel({
      ...sessionView({
        id: approvalId,
        toolName: "provider-action",
        summary: "edit: src/app.ts",
        approvalClass: "child-provider-action",
        status: "pending",
        askedAt: "2026-09-05T12:06:00.000Z",
        source: {
          runId: "00000000-0000-4000-8000-000000000062",
          providerInstanceId: "00000000-0000-4000-8000-000000000063",
          providerName: "Workbench",
          modelId: "session-small",
        },
      }),
      approvalAnswers: [{ approvalId: approvalId as never, session: "offered" }],
    });
    expect(approvalChoices(container)).toEqual(["Deny", "Allow for this session", "Allow once"]);
  });

  it("offers a child whose agent has no one-call allow only the session answer, and says why it was refused", async () => {
    const approvalId = "00000000-0000-4000-8000-000000000061";
    const full = sessionView({
      id: approvalId,
      toolName: "provider-action",
      summary: "edit: src/app.ts",
      approvalClass: "child-provider-action",
      status: "pending",
      askedAt: "2026-09-05T12:06:00.000Z",
      source: {
        runId: "00000000-0000-4000-8000-000000000062",
        providerInstanceId: "00000000-0000-4000-8000-000000000063",
        providerName: "Workbench",
        modelId: "session-small",
      },
    });
    const bodies: unknown[] = [];
    const authenticator = confirming();
    const container = await renderPanel(
      { ...full, approvalAnswers: [{ approvalId: approvalId as never, session: "only" }] },
      {
        hostId: transport.hostId,
        authenticatedFetch: async (request) => {
          bodies.push(JSON.parse(String(request.body)));
          return Response.json(
            {
              kind: "approval-refused",
              approvalId,
              reason: "not-authorized",
              message: "Deny it to go on.",
            },
            { status: 409 },
          );
        },
      },
      authenticator,
    );
    expect(approvalChoices(container)).toEqual(["Deny", "Allow for this session"]);
    await act(async () =>
      [...container.querySelectorAll<HTMLElement>('[role="button"]')]
        .find((node) => node.textContent?.trim() === "Allow for this session")
        ?.click(),
    );
    expect(bodies).toEqual([{ approvalId, decision: "approve-always" }]);
    expect(container.textContent).toContain("Deny it to go on.");
  });

  it("offers Deny alone where only the computer can allow a child's agent, and says so", async () => {
    const approvalId = "00000000-0000-4000-8000-000000000061";
    const full = sessionView({
      id: approvalId,
      toolName: "provider-action",
      summary: "edit: src/app.ts",
      approvalClass: "child-provider-action",
      status: "pending",
      askedAt: "2026-09-05T12:06:00.000Z",
      source: {
        runId: "00000000-0000-4000-8000-000000000062",
        providerInstanceId: "00000000-0000-4000-8000-000000000063",
        providerName: "Workbench",
        modelId: "session-small",
      },
    });
    const container = await renderPanel({
      kind: "child-requests",
      approvals: full.approvals ?? [],
      questions: [],
      approvalAnswers: [{ approvalId: approvalId as never, session: "host-only" }],
    });
    expect(approvalChoices(container)).toEqual(["Deny"]);
    expect(container.textContent).toContain("You can allow this only on the computer.");
  });

  it("asks a lead's request by what it does and still offers the session choice", async () => {
    const container = await renderPanel(
      sessionView({
        id: "00000000-0000-4000-8000-000000000071",
        toolName: "bash",
        summary: "bash: bun run test",
        approvalClass: "shell-commands",
        status: "pending",
        askedAt: "2026-09-05T12:06:00.000Z",
      }),
    );

    expect(approvalChoices(container)).toEqual(["Deny", "Allow for this session", "Allow once"]);
    expect(container.textContent).toContain("Run a shell command");
    expect(container.textContent).toContain("This thread asks before it runs a command.");
    // Copy takes the call as it would be run, never the tool's own name.
    await act(async () =>
      container.querySelector<HTMLElement>('[data-testid="mobile-ask-well-copy"]')?.click(),
    );
    expect(setStringAsync).toHaveBeenCalledWith("bun run test");
  });

  it("offers no session-wide choice after the thread took in outside content", async () => {
    const container = await renderPanel(
      sessionView({
        id: "00000000-0000-4000-8000-000000000081",
        toolName: "bash",
        summary: "bash: bun run test",
        approvalClass: "shell-commands",
        singleUse: true,
        status: "pending",
        askedAt: "2026-09-05T12:06:00.000Z",
      }),
    );

    expect(approvalChoices(container)).toEqual(["Deny", "Allow once"]);
    expect(container.textContent).toContain("This thread asks before it runs a command.");
  });
  it("lists a marked thread's command hosts and sends only the ones left selected", async () => {
    const bodies: unknown[] = [];
    const recording: MobileRemoteTransport = {
      hostId: transport.hostId,
      authenticatedFetch: async (request) => {
        bodies.push(JSON.parse(String(request.body)));
        return new Response(JSON.stringify({ kind: "approval-refused" }), { status: 409 });
      },
    };
    const container = await renderPanel(
      sessionView({
        id: "00000000-0000-4000-8000-000000000066",
        toolName: "bash",
        summary: "bash: npm install",
        approvalClass: "shell-commands",
        status: "pending",
        askedAt: "2026-09-05T12:06:00.000Z",
        singleUse: true,
        commandHosts: [
          { host: "registry.npmjs.org", port: 443, from: "thread-rule", preselected: true },
          { host: "mirror.example.com", port: 8080, from: "project-rule", preselected: true },
          { host: "cdn.example.com", port: 443, from: "proposal", preselected: false },
        ],
      }),
      recording,
    );
    const hosts = container.querySelector('[data-testid="mobile-native-harness-command-hosts"]');
    const chip = (label: string) =>
      [...container.querySelectorAll<HTMLElement>('[role="button"]')].find(
        (node) => node.textContent?.trim() === label,
      );
    expect(hosts?.textContent).toContain("mirror.example.com:8080");
    await act(async () => chip("mirror.example.com:8080")?.click());
    await act(async () => chip("cdn.example.com")?.click());
    await act(async () => chip("Allow once")?.click());

    expect(bodies).toEqual([
      {
        approvalId: "00000000-0000-4000-8000-000000000066",
        decision: "approve",
        commandHosts: [
          { host: "registry.npmjs.org", port: 443 },
          { host: "cdn.example.com", port: 443 },
        ],
      },
    ]);
  });

  it("shows why a marked thread asks and what marked it before the choices", async () => {
    const container = await renderPanel(
      sessionView({
        id: "00000000-0000-4000-8000-000000000082",
        toolName: "bash",
        summary: "bash: bun run test",
        approvalClass: "shell-commands",
        singleUse: true,
        status: "pending",
        askedAt: "2026-09-05T12:06:00.000Z",
        outsideContent: {
          sourceCount: 3,
          sources: [
            {
              sourceLabel: "web-fetch",
              ingestionCount: 2,
              firstIngestedAt: "2026-09-05T11:00:00.000Z",
              lastIngestedAt: "2026-09-05T11:30:00.000Z",
            },
          ],
        },
      }),
    );

    const note = container.querySelector(
      '[data-testid="mobile-native-harness-approval-outside-content"]',
    );
    expect(note?.textContent).toContain("This thread took in outside content");
    expect(note?.textContent).toContain("Web pages · Read 2 times");
    expect(note?.textContent).toContain("and 2 more sources");
    const choice = [...container.querySelectorAll('[role="button"]')].find(
      (node) => node.textContent?.trim() === "Allow once",
    );
    expect(
      note !== null &&
        choice !== undefined &&
        (note.compareDocumentPosition(choice) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0,
    ).toBe(true);
  });

  it("shows no outside content note on a clean thread", async () => {
    const container = await renderPanel(
      sessionView({
        id: "00000000-0000-4000-8000-000000000083",
        toolName: "bash",
        summary: "bash: bun run test",
        approvalClass: "shell-commands",
        status: "pending",
        askedAt: "2026-09-05T12:06:00.000Z",
      }),
    );
    expect(container.textContent).not.toContain("outside content");
  });

  it("sends no Allow when the person does not confirm on the phone", async () => {
    const bodies: unknown[] = [];
    const recording: MobileRemoteTransport = {
      hostId: transport.hostId,
      authenticatedFetch: async (request) => {
        bodies.push(request.body);
        return new Response(null, { status: 500 });
      },
    };
    const container = await renderPanel(
      pendingLeadApproval(),
      recording,
      confirming("unavailable"),
    );
    await pressChoice(container, "Allow once");
    expect(bodies).toEqual([]);
    expect(container.textContent).toContain(
      "Set up Face ID, Touch ID or a passcode to allow from this phone.",
    );
  });

  it("denies without asking for confirmation", async () => {
    const bodies: unknown[] = [];
    const authenticator = confirming("denied");
    const recording: MobileRemoteTransport = {
      hostId: transport.hostId,
      authenticatedFetch: async (request) => {
        bodies.push(JSON.parse(String(request.body)));
        return new Response(JSON.stringify({ kind: "approval-decided" }), { status: 200 });
      },
    };
    const container = await renderPanel(pendingLeadApproval(), recording, authenticator);
    await pressChoice(container, "Deny");
    expect(bodies).toHaveLength(1);
    expect(authenticator.authenticate).not.toHaveBeenCalled();
  });

  it("says the answer could not be sent when the connection fails", async () => {
    const failing: MobileRemoteTransport = {
      hostId: transport.hostId,
      authenticatedFetch: async () => {
        throw new Error("offline");
      },
    };
    const container = await renderPanel(pendingLeadApproval(), failing);
    await pressChoice(container, "Deny");
    expect(container.textContent).toContain(
      "Couldn't send that. Check the connection and try again.",
    );
  });

  it("keeps the pending approval on screen when a later read fails", async () => {
    const container = await renderPanel(pendingLeadApproval());
    vi.mocked(loadMobileNativeHarnessSession).mockRejectedValue(new Error("offline"));
    await pressChoice(container, "Deny");
    expect(approvalChoices(container)).toContain("Allow once");
    expect(container.textContent).toContain("Reconnecting…");
  });

  it("shows the call's detail and why Shield handed it over", async () => {
    const container = await renderPanel(
      decodeNativeHarnessSessionView({
        ...pendingLeadApproval(),
        approvals: [
          {
            ...pendingLeadApproval().approvals?.[0],
            detail: "Writes to the shared cache folder.",
            shield: {
              reviewer: "octant-shield",
              verdict: "ask",
              stage: "model",
              reason: "It writes outside the Project.",
              latencyMs: 12,
              decidedAt: "2026-09-05T12:06:00.000Z",
            },
          },
        ],
      }),
    );
    expect(container.textContent).toContain("Writes to the shared cache folder.");
    expect(container.textContent).toContain(
      "Octant Shield asks you: It writes outside the Project.",
    );
  });

  it("counts each request as one of the thread's asks", async () => {
    const lead = pendingLeadApproval().approvals?.[0];
    const container = await renderPanel(
      decodeNativeHarnessSessionView({
        ...questionView(),
        approvals: [
          lead,
          {
            ...lead,
            id: "00000000-0000-4000-8000-000000000095",
            summary: "bash: bun run build",
          },
        ],
      }),
    );
    expect(container.querySelector('[data-testid="mobile-thread-asks-pager"]')?.textContent).toBe(
      "1 of 3",
    );
    expect(container.querySelectorAll('[data-testid="mobile-thread-ask-aside"]')).toHaveLength(2);
  });

  it("draws nothing for a session that needs no answer", async () => {
    const container = await renderPanel(
      decodeNativeHarnessSessionView({ ...pendingLeadApproval(), approvals: [] }),
    );
    expect(container.textContent).toBe("");
  });

  it("says where a secret is answered and draws no field for it", async () => {
    const container = await renderPanel(
      decodeNativeHarnessSessionView({
        ...questionView(),
        approvals: [],
        questions: [
          {
            ...questionView().questions[0],
            prompt: "The registry password",
            options: [],
            secret: true,
            source: {
              runId: "00000000-0000-4000-8000-000000000062",
              providerInstanceId: "00000000-0000-4000-8000-000000000063",
              providerName: "Workbench",
              modelId: "session-small",
            },
          },
        ],
      }),
      transport,
      confirming(),
      false,
      "work",
    );
    expect(container.textContent).toContain("The registry password");
    expect(container.textContent).toContain("Answer this on the computer.");
    expect(container.querySelector("input, textarea")).toBeNull();
  });

  it("hands the retry countdown over and clears it when it leaves", async () => {
    const onRetryStatus = vi.fn();
    const view = decodeNativeHarnessSessionView({
      ...pendingLeadApproval(),
      approvals: [],
      retrying: {
        attempt: 2,
        maxAttempts: 5,
        delayMs: 4_000,
        reason: "unavailable",
        announcedAt: new Date().toISOString(),
      },
    });
    await renderPanel(view, transport, confirming(), false, undefined, { onRetryStatus });
    expect(onRetryStatus).toHaveBeenLastCalledWith(
      expect.stringMatching(/^Provider busy, retrying 2\/5/),
    );
    act(() => roots.pop()?.unmount());
    expect(onRetryStatus).toHaveBeenLastCalledWith(undefined);
  });
});

describe("phone harness recovery", () => {
  const recovering = (approvals: ReadonlyArray<unknown>) =>
    decodeNativeHarnessSessionView({
      ...pendingLeadApproval(),
      session: {
        ...pendingLeadApproval().session,
        status: "recovery-required",
        detail: "The turn stopped at a restart.",
      },
      approvals,
      questions: [
        {
          id: "00000000-0000-4000-8000-000000000092",
          prompt: "What should the run use?",
          options: [],
          status: "pending",
          askedAt: "2026-09-05T12:06:00.000Z",
        },
      ],
    });
  const accepting = () => {
    const bodies: unknown[] = [];
    const phone: MobileRemoteTransport = {
      hostId: transport.hostId,
      authenticatedFetch: async (request) => {
        bodies.push(JSON.parse(String(request.body)));
        return Response.json({});
      },
    };
    return { bodies, phone };
  };

  it("offers Resume instead of an answer to an approval the restart ended", async () => {
    const { bodies, phone } = accepting();
    const container = await renderPanel(recovering([pendingLeadApproval().approvals?.[0]]), phone);
    expect(container.textContent).toContain("Approval was waiting at restart");
    expect(approvalChoices(container)).toEqual([]);
    expect(container.textContent).not.toContain("What should the run use?");
    await pressChoice(container, "Resume");
    expect(bodies).toEqual([
      expect.objectContaining({
        kind: "resume-native-harness-session",
        continueInterrupted: true,
      }),
    ]);
  });

  it("hands the thread a notice with Resume when no approval waits", async () => {
    const { bodies, phone } = accepting();
    const onRecovery = vi.fn<NonNullable<NativeHarnessSessionPanelProps["onRecovery"]>>();
    const container = await renderPanel(recovering([]), phone, confirming(), false, "work", {
      onRecovery,
    });
    expect(container.textContent).toBe("");
    const notice = onRecovery.mock.lastCall?.[0];
    expect(notice?.label).toBe(
      "Octant restarted before this turn finished. Review any changes before continuing.",
    );
    await act(async () => notice?.action?.onPress());
    expect(bodies).toEqual([
      expect.objectContaining({
        kind: "resume-native-harness-session",
        continueInterrupted: true,
      }),
    ]);
    act(() => roots.pop()?.unmount());
    expect(onRecovery).toHaveBeenLastCalledWith(undefined);
  });

  it("offers a watching device no Resume", async () => {
    const onRecovery = vi.fn<NonNullable<NativeHarnessSessionPanelProps["onRecovery"]>>();
    await renderPanel(recovering([]), transport, confirming(), true, "work", { onRecovery });
    expect(onRecovery.mock.lastCall?.[0]?.action).toBeUndefined();
    const lost = await renderPanel(
      recovering([pendingLeadApproval().approvals?.[0]]),
      transport,
      confirming(),
      true,
    );
    expect(lost.textContent).toContain("Approval was waiting at restart");
    expect(lost.querySelector('[data-testid="mobile-native-harness-resume"]')).toBeNull();
  });
});

describe("phone harness follow-ups", () => {
  const suggestionId = "00000000-0000-4000-8000-000000000096";
  const startedId = "00000000-0000-4000-8000-000000000097";
  const prompt = "Add a test for the empty list.";
  const start = async (
    target: "same-thread" | "new-thread",
    reply: { readonly sent?: boolean; readonly delivery?: "sent" | "queued" | "unconfirmed" },
  ) => {
    const suggestion = { id: suggestionId, title: "Cover the empty list", prompt, target };
    const created = (withThread: boolean) =>
      target === "same-thread"
        ? { kind: target, threadId }
        : {
            kind: target,
            mode: "work",
            title: "Cover the empty list",
            ...(withThread ? { threadId: startedId } : {}),
          };
    const phone: MobileRemoteTransport = {
      hostId: transport.hostId,
      authenticatedFetch: async (request) =>
        Response.json(
          request.path.endsWith("/preview")
            ? { preview: { suggestion, wouldCreate: created(false) } }
            : {
                kind: "follow-up-activated",
                suggestionId,
                created: created(true),
                ...reply,
              },
        ),
    };
    const onSeedDraft = vi.fn();
    const onOpenThread = vi.fn();
    const container = await renderPanel(
      decodeNativeHarnessSessionView({
        ...pendingLeadApproval(),
        approvals: [],
        followUps: {
          turnId: "00000000-0000-4000-8000-000000000098",
          suggestions: [suggestion],
        },
      }),
      phone,
      confirming(),
      false,
      "work",
      { onOpenThread, onSeedDraft },
    );
    await pressChoice(container, "Cover the empty list");
    expect(container.textContent).toContain(prompt);
    await pressChoice(container, target === "same-thread" ? "Do it here" : "New thread");
    return {
      container,
      onOpenThread,
      onSeedDraft,
      said: container.querySelector('[data-testid="mobile-native-harness-follow-up-said"]')
        ?.textContent,
    };
  };

  it("says what became of a prompt the computer took and leaves the draft alone", async () => {
    for (const [delivery, words] of [
      ["sent", "Sent."],
      ["queued", "Queued."],
      ["unconfirmed", "Octant could not confirm the send. Check the thread before trying again."],
    ] as const) {
      const done = await start("same-thread", { sent: true, delivery });
      expect(done.said).toBe(words);
      expect(done.onSeedDraft).not.toHaveBeenCalled();
    }
    expect(setStringAsync).not.toHaveBeenCalled();
  });

  it("opens the thread a suggestion started", async () => {
    const done = await start("new-thread", { sent: true, delivery: "sent" });
    expect(done.said).toBe("Started “Cover the empty list”.");
    await pressChoice(done.container, "Open");
    expect(done.onOpenThread).toHaveBeenCalledWith(
      expect.objectContaining({ mode: "work", threadId: startedId }),
    );
    expect(done.onSeedDraft).not.toHaveBeenCalled();
  });

  it("keeps an unsent prompt as a draft where it was meant to run", async () => {
    const here = await start("same-thread", {});
    expect(here.onSeedDraft).toHaveBeenCalledWith(prompt, undefined);
    const there = await start("new-thread", { sent: false });
    expect(there.onSeedDraft).toHaveBeenCalledWith(
      prompt,
      expect.objectContaining({ threadId: startedId }),
    );
    expect(setStringAsync).not.toHaveBeenCalled();
  });

  /** Starts one of two suggestions on a computer that gives `answers` in turn. */
  const startThrough = async (
    answers: ReadonlyArray<() => Response>,
    recorded: ReadonlyArray<string>,
  ) => {
    const suggestion = { id: suggestionId, title: "Cover the empty list", prompt };
    const left = [...answers];
    const asked: unknown[] = [];
    const phone: MobileRemoteTransport = {
      hostId: transport.hostId,
      authenticatedFetch: async (request) => {
        if (request.path.endsWith("/preview")) {
          return Response.json({
            preview: {
              suggestion: { ...suggestion, target: "new-thread" },
              wouldCreate: { kind: "new-thread", mode: "work", title: suggestion.title },
            },
          });
        }
        asked.push(JSON.parse(String(request.body)));
        const answer = left.shift();
        if (answer === undefined) throw new Error("Unexpected start.");
        return answer();
      },
    };
    const view = (activatedFollowUpIds: ReadonlyArray<string>) =>
      decodeNativeHarnessSessionView({
        ...pendingLeadApproval(),
        approvals: [],
        activatedFollowUpIds,
        followUps: {
          turnId: "00000000-0000-4000-8000-000000000098",
          suggestions: [{ ...suggestion, target: "new-thread" }],
        },
      });
    const onSeedDraft = vi.fn();
    const onOpenThread = vi.fn();
    const container = await renderPanel(view([]), phone, confirming(), false, "work", {
      onOpenThread,
      onSeedDraft,
    });
    await pressChoice(container, suggestion.title);
    // The computer recorded the start, whatever became of its answer.
    vi.mocked(loadMobileNativeHarnessSession).mockResolvedValue(view(recorded));
    await pressChoice(container, "New thread");
    const find = (testID: string) =>
      container.querySelector<HTMLElement>(`[data-testid="${testID}"]`);
    /** The connection comes back as a new one, and the panel is drawn anew on it. */
    const reconnect = async () => {
      await act(async () => roots.pop()?.unmount());
      const again = await renderPanel(view(recorded), { ...phone }, confirming(), false, "work", {
        onOpenThread,
        onSeedDraft,
      });
      return {
        container: again,
        find: (testID: string) => again.querySelector<HTMLElement>(`[data-testid="${testID}"]`),
      };
    };
    return { asked, container, find, onOpenThread, onSeedDraft, reconnect };
  };
  const lost = (): Response => {
    throw new Error("The connection was lost.");
  };
  const turnedAway = (reason: string, message: string) => () =>
    Response.json({ kind: "follow-up-refused", suggestionId, reason, message }, { status: 409 });
  const startedElsewhere = (sent: boolean) => () =>
    Response.json({
      kind: "follow-up-activated",
      suggestionId,
      created: {
        kind: "new-thread",
        mode: "work",
        title: "Cover the empty list",
        threadId: startedId,
      },
      ...(sent ? { sent, delivery: "sent" } : { sent }),
    });

  it("keeps a start whose answer was lost until the computer answers for it", async () => {
    const { asked, container, find, onOpenThread, onSeedDraft } = await startThrough(
      [
        lost,
        turnedAway("already-activated", "The follow-up was refused: already-activated."),
        startedElsewhere(true),
      ],
      [suggestionId],
    );
    const unconfirmed = () => find("mobile-native-harness-follow-up-unconfirmed")?.textContent;
    expect(unconfirmed()).toContain(prompt);
    expect(unconfirmed()).toContain("Octant could not confirm that this started.");

    // The first start still runs, so nothing is known about it yet.
    await pressChoice(container, "Try again");
    expect(unconfirmed()).toContain("Octant could not confirm that this started.");
    expect(container.textContent).not.toContain("refused");

    await pressChoice(container, "Try again");
    expect(unconfirmed()).toBeUndefined();
    expect(find("mobile-native-harness-follow-up-said")?.textContent).toBe(
      "Started “Cover the empty list”.",
    );
    await pressChoice(container, "Open");
    expect(onOpenThread).toHaveBeenCalledWith(expect.objectContaining({ threadId: startedId }));
    expect(onSeedDraft).not.toHaveBeenCalled();
    expect(asked).toHaveLength(3);
    expect(new Set(asked.map((body) => JSON.stringify(body))).size).toBe(1);
  });

  it("still offers a lost start again once the phone has reconnected", async () => {
    const started = await startThrough([lost, startedElsewhere(true)], [suggestionId]);
    const { container, find } = await started.reconnect();
    expect(find("mobile-native-harness-follow-up-unconfirmed")?.textContent).toContain(prompt);
    await pressChoice(container, "Try again");
    expect(find("mobile-native-harness-follow-up-unconfirmed")).toBeNull();
    await pressChoice(container, "Open");
    expect(started.onOpenThread).toHaveBeenCalledWith(
      expect.objectContaining({ threadId: startedId }),
    );
  });

  it("puts the prompt in the started thread's draft when an unreadable answer is asked for again", async () => {
    const { container, find, onSeedDraft } = await startThrough(
      [() => new Response("<html>", { status: 502 }), startedElsewhere(false)],
      [suggestionId],
    );
    expect(find("mobile-native-harness-follow-up-unconfirmed")).not.toBeNull();
    expect(onSeedDraft).not.toHaveBeenCalled();
    await pressChoice(container, "Try again");
    expect(onSeedDraft).toHaveBeenCalledExactlyOnceWith(
      prompt,
      expect.objectContaining({ threadId: startedId }),
    );
    expect(find("mobile-native-harness-follow-up-unconfirmed")).toBeNull();
  });

  it("gives a refused start the computer's own words and offers the suggestion again", async () => {
    const words = "That folder is no longer on this computer.";
    const { container, find } = await startThrough(
      [lost, turnedAway("target-unavailable", words)],
      [],
    );
    // Its card stands for it, so the chip does not offer a second start.
    expect(find(`mobile-native-harness-follow-up-${suggestionId}`)).toBeNull();
    await pressChoice(container, "Try again");
    expect(find("mobile-native-harness-follow-up-said")?.textContent).toBe(words);
    expect(find("mobile-native-harness-follow-up-unconfirmed")).toBeNull();
    expect(find(`mobile-native-harness-follow-up-${suggestionId}`)).not.toBeNull();
  });
});
