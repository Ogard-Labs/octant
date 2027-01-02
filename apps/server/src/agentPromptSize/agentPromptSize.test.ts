import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import { describe, expect, it } from "vitest";
import {
  CANVAS_DELIVERY_INSTRUCTIONS,
  nativeArtifactDeliveryInstructions,
} from "../canvas/canvasDeliveryInstructions";
import { WindowsTerminalShell } from "@octant/contracts";
import { windowsShellInstruction } from "../harness/nativeHarnessInstructions";
import { nativeHarnessToolDefinitionsFor } from "../harness/nativeHarnessTools";
import { appToolHostLines } from "../providers/appToolHostLines";
import { firstPartyToolNames } from "../providers/firstPartyToolNames.test-support";
import {
  type AgentPromptContext,
  AGENT_PROMPT_CONTEXTS,
  AGENT_PROMPT_RUNTIMES,
  budgetFor,
  measureAgentPrompts,
  NOT_MEASURED_TOOLS,
  overBudget,
  promptInstructionTexts,
  promptTools,
  readAgentPromptBudget,
  underBudget,
} from "./agentPromptSize";

describe("agent prompt size", () => {
  it("reports each runtime's instruction and tool sizes", () => {
    const report = measureAgentPrompts();
    expect(Object.keys(report)).toEqual([...AGENT_PROMPT_RUNTIMES]);
    for (const runtime of AGENT_PROMPT_RUNTIMES) {
      expect(Object.keys(report[runtime])).toEqual([...AGENT_PROMPT_CONTEXTS]);
      for (const context of AGENT_PROMPT_CONTEXTS) {
        const size = report[runtime][context];
        expect(size.firstPrompt.instructionBytes).toBeGreaterThan(0);
        expect(size.firstPrompt.toolBytes).toBeGreaterThan(0);
        expect(size.firstPrompt.estimatedTokens).toBe(
          Math.ceil((size.firstPrompt.instructionBytes + size.firstPrompt.toolBytes) / 4),
        );
      }
      // A folder grant adds tools beyond those available to text threads.
      expect(report[runtime].folder.firstPrompt.toolBytes).toBeGreaterThan(
        report[runtime].text.firstPrompt.toolBytes,
      );
    }
  });

  it("counts again only what a runtime is sent again on a later turn", () => {
    const report = measureAgentPrompts();
    // A session that keeps its history and its tool list is sent neither twice.
    for (const runtime of ["claude", "codex", "opencode", "pi"] as const)
      expect(report[runtime].checkout.laterTurn).toMatchObject({
        instructionBytes: 0,
        toolBytes: 0,
      });
    // An ACP agent never says it kept a prompt, so it is told again.
    expect(report.acp.checkout.laterTurn.instructionBytes).toBe(
      report.acp.checkout.firstPrompt.instructionBytes,
    );
    expect(report.acp.checkout.laterTurn.toolBytes).toBe(0);
    // An endpoint holds nothing between requests.
    expect(report.harness.checkout.laterTurn).toEqual(report.harness.checkout.firstPrompt);
  });

  it.each(AGENT_PROMPT_RUNTIMES)(
    "guides %s leads to delegate useful parallel work once and leaves managed children out",
    (runtime) => {
      for (const context of AGENT_PROMPT_CONTEXTS) {
        const guidance = promptInstructionTexts(runtime, context).filter((text) =>
          /proactively delegate/i.test(text),
        );
        if (context.endsWith("-child")) {
          expect(guidance).toEqual([]);
          continue;
        }
        expect(guidance).toHaveLength(1);
        expect(guidance[0]).toContain("independent work in parallel");
        expect(guidance[0]).toContain("octant_agents");
        expect(guidance[0]).toContain("work alone");
        expect(guidance[0]).toContain("another provider or model");
      }
    },
  );

  it("measures Claude's artifact delivery rule where a folder or checkout turn can carry it", () => {
    const artifactRule = nativeArtifactDeliveryInstructions({
      toolName: "Artifact",
      canvasOffered: true,
    });
    // Claude alone names an artifact tool, and only for a Work or Code lead.
    for (const context of ["folder", "checkout"] as const) {
      expect(promptInstructionTexts("claude", context)).toContain(artifactRule);
      expect(promptInstructionTexts("codex", context)).toContain(CANVAS_DELIVERY_INSTRUCTIONS);
    }
    expect(promptInstructionTexts("claude", "text")).toContain(CANVAS_DELIVERY_INSTRUCTIONS);
  });

  it("measures the widest form of a tool whose definition depends on the turn", () => {
    const schemaOf = (context: AgentPromptContext, name: string) =>
      JSON.stringify(promptTools(context).find((tool) => tool.name === name));
    // A checkout thread with linked issues may update them.
    expect(schemaOf("checkout", "octant_github")).toContain('"close"');
    expect(schemaOf("checkout", "octant_linear")).toContain('"set-state"');
    // A checkout thread on its Project's shared checkout may ask to move off it.
    expect(schemaOf("checkout", "octant_threads")).toContain('"move-to-worktree"');
    // The widest single shipped profile is described: Runway with both presets.
    expect(schemaOf("folder", "octant_create_video")).toContain("model gen4.5:");
    expect(schemaOf("folder", "octant_create_video")).toContain("model gen4_turbo:");
    // A Zen space's assistant is a text thread carrying its own tool too.
    expect(schemaOf("text", "octant_zen")).not.toBe(undefined);
  });

  it("counts the editable storage tool once on each lead turn and never on child runs", () => {
    const tools = AGENT_PROMPT_CONTEXTS.flatMap((context) =>
      promptTools(context)
        .filter((tool) => tool.name === "octant_storage")
        .map((tool) => ({ context, schema: tool.inputSchema })),
    );
    expect(tools.map(({ context }) => context)).toEqual(["text", "folder", "checkout"]);
    for (const { schema } of tools) {
      expect(schema).toMatchObject({
        properties: { kind: { enum: expect.arrayContaining(["propose"]) } },
      });
    }
  });

  it("counts the editable repository tool only for the Code lead", () => {
    const tools = AGENT_PROMPT_CONTEXTS.flatMap((context) =>
      promptTools(context)
        .filter((tool) => tool.name === "octant_thread_repositories")
        .map((tool) => ({ context, schema: tool.inputSchema })),
    );
    expect(tools.map(({ context }) => context)).toEqual(["checkout"]);
    expect(tools[0]?.schema).toMatchObject({
      properties: { operation: { enum: expect.arrayContaining(["edit"]) } },
    });
  });

  it("measures the longest Windows shell paragraph a Harness folder or checkout turn can carry", () => {
    const paragraphs = WindowsTerminalShell.literals.map(windowsShellInstruction);
    const longest = paragraphs.reduce((a, b) => (b.length > a.length ? b : a));
    for (const context of ["folder", "checkout"] as const)
      expect(promptInstructionTexts("harness", context)).toContain(longest);
    // Chat's harness has no shell.
    const textInstructions = promptInstructionTexts("harness", "text");
    expect(paragraphs.filter((paragraph) => textInstructions.includes(paragraph))).toEqual([]);
  });

  it("measures every guided first-party tool, or says why a turn never carries it", () => {
    const measured = new Set(
      AGENT_PROMPT_CONTEXTS.flatMap((context) => promptTools(context).map((tool) => tool.name)),
    );
    const guided = firstPartyToolNames().filter((name) => appToolHostLines([{ name }]).length > 0);
    expect(guided.length).toBeGreaterThan(20);
    expect(guided.filter((name) => !measured.has(name) && !(name in NOT_MEASURED_TOOLS))).toEqual(
      [],
    );
  });

  it("measures the workspace tools a child run is really given", () => {
    const offered = { askUser: {}, filesystem: {}, webFetch: {}, webSearch: {} };
    for (const [context, mode, ports] of [
      ["text-child", THREAD_ROUTE.text, { askUser: {}, webFetch: {}, webSearch: {} }],
      ["folder-child", THREAD_ROUTE.folder, offered],
      ["checkout-child", THREAD_ROUTE.checkout, { ...offered, shell: {} }],
    ] as const) {
      const given = nativeHarnessToolDefinitionsFor(mode, ports as never).map((tool) => tool.name);
      expect(
        promptTools(context)
          .map((tool) => tool.name)
          .filter((name) => !name.startsWith("octant_")),
      ).toEqual(given);
    }
  });

  it("fails when a runtime grows past its budget", () => {
    const report = measureAgentPrompts();
    const exact = Object.fromEntries(
      AGENT_PROMPT_RUNTIMES.map((runtime) => [
        runtime,
        Object.fromEntries(
          AGENT_PROMPT_CONTEXTS.map((context) => {
            const size = report[runtime][context];
            return [
              context,
              {
                firstPromptBytes: size.firstPrompt.instructionBytes + size.firstPrompt.toolBytes,
                laterTurnBytes: size.laterTurn.instructionBytes + size.laterTurn.toolBytes,
              },
            ];
          }),
        ),
      ]),
    );
    const read = readAgentPromptBudget(exact);
    if (read.status === "refused") throw new Error(read.message);
    expect(overBudget(report, read.budget)).toEqual([]);
    expect(underBudget(report, read.budget)).toEqual([]);

    const tighter = structuredClone(exact);
    const codex = tighter["codex"]?.["checkout"];
    if (codex === undefined) throw new Error("Expected a Codex budget.");
    codex.firstPromptBytes -= 1;
    const readTighter = readAgentPromptBudget(tighter);
    if (readTighter.status === "refused") throw new Error(readTighter.message);
    expect(overBudget(report, readTighter.budget)).toEqual([
      {
        runtime: "codex",
        context: "checkout",
        measure: "firstPromptBytes",
        measured: codex.firstPromptBytes + 1,
        budget: codex.firstPromptBytes,
      },
    ]);
  });

  it("asks for a shrunk prompt to be recorded, so later growth cannot hide in the gap", () => {
    const report = measureAgentPrompts();
    const loose = structuredClone(budgetFor(report)) as {
      pi: { folder: { laterTurnBytes: number } };
    };
    loose.pi.folder.laterTurnBytes += 10;
    const read = readAgentPromptBudget(loose);
    if (read.status === "refused") throw new Error(read.message);
    expect(overBudget(report, read.budget)).toEqual([]);
    expect(underBudget(report, read.budget)).toEqual([
      { runtime: "pi", context: "folder", measure: "laterTurnBytes", measured: 0, budget: 10 },
    ]);
  });

  it("refuses a budget that leaves a runtime or a context out", () => {
    expect(readAgentPromptBudget({ claude: {} }).status).toBe("refused");
    expect(readAgentPromptBudget(undefined).status).toBe("refused");
  });
});
