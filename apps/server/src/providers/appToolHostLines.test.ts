import { readFileSync } from "node:fs";
import { join } from "node:path";
import { OCTANT_CREDENTIAL_TOOL } from "@octant/contracts/credential-request";
import { ACP_CLIENT_TOOL_NAMES } from "@octant/provider-sdk";
import { BROWSER_TOOL_HOST_LINE } from "@octant/plugin-host/browser-use";
import { describe, expect, it } from "vitest";
import { canvasToolDescription } from "../canvas/canvasAgentTools";
import { CANVAS_DELIVERY_INSTRUCTIONS } from "../canvas/canvasDeliveryInstructions";
import { appToolHostLines } from "./appToolHostLines";
import { firstPartyToolNames } from "./firstPartyToolNames.test-support";

const offered = (...names: ReadonlyArray<string>) => names.map((name) => ({ name }));

const threadsTool = (operations: ReadonlyArray<string>) => ({
  name: "octant_threads",
  inputSchema: {
    type: "object",
    properties: { operation: { type: "string", enum: [...operations] } },
  },
});

/** Every first-party tool a turn can be offered, the widest guide a model can meet. */
const BROADEST = [
  "octant_agents",
  "octant_android",
  "octant_apple",
  "octant_ask_thread",
  "octant_ask_user",
  "octant_browser",
  "octant_canvas",
  "octant_code",
  "octant_computer",
  "octant_create_image",
  "octant_create_video",
  "octant_credential",
  "octant_debug",
  "octant_document",
  "octant_environment",
  "octant_github",
  "octant_html",
  "octant_linear",
  "octant_look",
  "octant_memory",
  "octant_narrate",
  "octant_offer_side_task",
  "octant_past_threads",
  "octant_projects",
  "octant_propose_routine",
  "octant_pull_request",
  "octant_remember_person",
  "octant_report_finished",
  "octant_request_secret",
  "octant_routines",
  "octant_send_to_user",
  "octant_side_chat_list_files",
  "octant_side_chat_read_file",
  "octant_side_chat_search_files",
  "octant_storage",
  "octant_submit_output",
  "octant_terminal",
  "octant_theme",
  "octant_thread_repositories",
  "octant_threads",
  "octant_transcribe",
  "octant_workflows",
  "octant_zen",
];

/**
 * First-party `octant_*` names that no model is told about, each with why. A
 * name found in the source that is neither guided nor listed here fails the
 * coverage test, so a new tool cannot ship without its line.
 */
const NOT_GUIDED: Readonly<Record<string, string>> = {
  octant_capability_echo: "the probe tool a capability check offers, never a turn",
  octant_probe_tool: "the probe tool Pi's capability check offers, never a turn",
  octant_instructions: "a Codex context key, not a tool",
  octant_context: "a Codex context key, not a tool",
  ...Object.fromEntries(
    Object.values(ACP_CLIENT_TOOL_NAMES).map((name) => [
      name,
      "an ACP client service the bridge filters out, never model-visible",
    ]),
  ),
};

const REPOSITORY = join(import.meta.dirname, "../../../..");
const unguided = (names: ReadonlyArray<string>) =>
  names.filter((name) => appToolHostLines(offered(name)).length === 0 && !(name in NOT_GUIDED));

describe("appToolHostLines", () => {
  it("gives every offered first-party tool exactly one line, a tool it lacks none, and no tools no guide", () => {
    const lines = appToolHostLines(offered(...BROADEST));
    expect(lines.map((line) => line.tool)).toEqual(BROADEST);
    for (const line of lines) expect(line.text).toContain(line.tool);
    expect(appToolHostLines(offered("octant_browser"))).toEqual([
      { tool: "octant_browser", text: BROWSER_TOOL_HOST_LINE },
    ]);
    expect(appToolHostLines(offered("someone_elses_tool"))).toEqual([]);
    expect(appToolHostLines([])).toEqual([]);
    expect(appToolHostLines(undefined)).toEqual([]);
  });

  it("writes the same bytes for the same tools in any order", () => {
    const forward = appToolHostLines(offered(...BROADEST));
    const backward = appToolHostLines(offered(...[...BROADEST].reverse(), "octant_canvas"));
    expect(backward).toEqual(forward);
  });

  it("keeps a tool's line when its operations change, except the coordinator's octant_threads", () => {
    const line = (operations: ReadonlyArray<string>) =>
      appToolHostLines([threadsTool(operations)])[0]?.text;
    const reading = line(["list", "read", "wait", "help"]);
    expect(line(["list", "read", "wait", "send", "acknowledge", "receipts", "help"])).toBe(reading);
    expect(line(["list", "read", "wait", "board", "help"])).toBe(reading);
    const coordinating = line(["list", "read", "wait", "send", "start", "help"]);
    expect(coordinating).not.toBe(reading);
    expect(coordinating).toMatch(/start worker threads/);
    expect(reading).not.toMatch(/start/);
    expect(appToolHostLines(offered("octant_threads"))[0]?.text).toBe(reading);
  });

  it("offers inline visuals on the Canvas line and leaves document delivery to its own rule", () => {
    const [canvas] = appToolHostLines(offered("octant_canvas"));
    expect(canvas?.text).toMatch(/inline/);
    expect(canvas?.text).toMatch(/chart/);
    expect(canvas?.text).not.toContain(CANVAS_DELIVERY_INSTRUCTIONS);
    expect(canvas?.text).not.toMatch(/report|deck|document/i);
  });

  it("tells every runtime that findings with numbers become an inline Canvas above the reply", () => {
    const [canvas] = appToolHostLines(offered("octant_canvas"));
    expect(canvas?.text).toContain("findings carry numbers, a trend, or a comparison");
    expect(canvas?.text).toContain("above your reply");
    expect(canvas?.text).not.toMatch(/below/);
    // A visual review's screenshots lead the same summary on every surface.
    expect(canvas?.text).toContain("screenshots");
    expect(CANVAS_DELIVERY_INSTRUCTIONS).toContain("screenshots from a visual review");
    expect(CANVAS_DELIVERY_INSTRUCTIONS).toContain(
      "inline artifact summary drawn above your reply",
    );
    expect(CANVAS_DELIVERY_INSTRUCTIONS).toContain("reply with only what it does not already say");
  });

  it("sends an assessment to the scorecard and not to a Canvas, wherever either is described", () => {
    const [html] = appToolHostLines(offered("octant_html"));
    expect(html?.text).toMatch(/assessment, audit or review.+scorecard, not an artifact/);
    expect(CANVAS_DELIVERY_INSTRUCTIONS).toMatch(
      /assessment, audit or review is an octant_html scorecard instead, when offered/,
    );
    expect(canvasToolDescription("code")).not.toMatch(/\b(?:review|audit), /);
  });

  it("distinguishes interactive replies from reusable artifacts and proof", () => {
    const lines = appToolHostLines(
      offered("octant_html", "octant_canvas", "octant_report_finished"),
    );
    expect(lines.find((line) => line.tool === "octant_html")?.text).toMatch(
      /interactive.+preview then render inline/,
    );
    expect(lines.find((line) => line.tool === "octant_html")?.text).toMatch(/^For an assessment/);
    expect(lines.find((line) => line.tool === "octant_canvas")?.text).toContain("artifact");
    expect(lines.find((line) => line.tool === "octant_report_finished")?.text).toContain(
      "leaves the thread open",
    );
  });

  it("keeps Project memory to this Project's facts and says nothing of the person's preferences", () => {
    const [memory] = appToolHostLines(offered("octant_memory"));
    expect(memory?.text).toContain("this Project");
    expect(memory?.text).toContain("transient task details");
    expect(memory?.text).not.toMatch(/prefer|personal|about the person|the person likes/i);
  });

  it("promises no approval that does not happen at every access level", () => {
    const text = appToolHostLines(offered(...BROADEST))
      .map((line) => line.text)
      .join("\n");
    // Below Full access the browser asks per site; a Private page never does.
    expect(text).not.toMatch(/each new site asks/);
    // Outside Strict at Full access, or under a remembered Project grant, Computer use does not ask.
    expect(text).not.toMatch(/first action on each app asks/);
    // A Project's "Don't ask again" choice skips the image tool's question.
    expect(text).not.toMatch(/confirm first|confirms first/);
    const [image] = appToolHostLines(offered("octant_create_image"));
    expect(image?.text).toMatch(/instead of drawing it as SVG/);
    expect(image?.text).toMatch(/restyle photos or screenshots, use references/);
    expect(image?.text).toMatch(/logos, icons, and diagrams/);
  });

  it("names the right tool for a model that cannot read images, for desktops beyond macOS, and for earlier work", () => {
    expect(appToolHostLines(offered("octant_look"))[0]?.text).toMatch(/cannot read .*image/);
    expect(appToolHostLines(offered("octant_computer"))[0]?.text).not.toMatch(/macOS/);
    expect(appToolHostLines(offered("octant_past_threads"))[0]?.text).toMatch(/earlier/);
    expect(appToolHostLines(offered("octant_agents"))[0]?.text).toMatch(
      /another provider or model/,
    );
  });

  it("keeps every line short and the widest guide near a thousand tokens", () => {
    const lines = appToolHostLines([
      ...offered(
        ...BROADEST.filter((name) => name !== "octant_threads" && name !== "octant_credential"),
      ),
      threadsTool(["list", "read", "wait", "send", "start", "help"]),
      OCTANT_CREDENTIAL_TOOL,
    ]);
    for (const line of lines) expect(line.text.length).toBeLessThanOrEqual(240);
    const characters = lines.reduce((total, line) => total + line.text.length + 1, 0);
    // Raised from 1,000 to 1,050 when adding octant_create_video and
    // octant_linear on top of the expanded Canvas routing line, to 1,075
    // when adding octant_remember_person, to 1,095 when the widest guide
    // was measured with octant_credential's thread-secrets line, to 1,220
    // when adding octant_environment, octant_html, octant_projects,
    // octant_send_to_user, octant_submit_output, and octant_theme, and to
    // 1,270 for octant_request_secret, 1,290 for octant_ask_user, 1,325 for
    // octant_workflows, 1,335 for how a reply links a thread, and 1,351 for
    // which tool an assessment uses.
    expect(Math.ceil(characters / 4)).toBeLessThanOrEqual(1_351);
  });

  it("fails for a first-party tool name with no line and passes for the names deliberately left out", () => {
    expect(unguided(["octant_new_tool"])).toEqual(["octant_new_tool"]);
    expect(unguided(Object.keys(NOT_GUIDED))).toEqual([]);
    const found = firstPartyToolNames();
    expect(found).toEqual(expect.arrayContaining(BROADEST));
    expect(unguided(found)).toEqual([]);
  });

  it("lists every guided tool in the agent tools specification", () => {
    const specification = readFileSync(join(REPOSITORY, "docs/design/agent-tools.md"), "utf8");
    for (const name of BROADEST) expect(specification).toContain(`\`${name}\``);
  });

  it("advertises read-only guidance when platform tools withhold mutation operations", () => {
    const withOps = (name: string, operations: ReadonlyArray<string>) => ({
      name,
      inputSchema: {
        type: "object",
        properties: { operation: { type: "string", enum: [...operations] } },
      },
    });
    const lines = appToolHostLines([
      withOps("octant_projects", ["help", "list", "read"]),
      withOps("octant_environment", ["help", "read"]),
      withOps("octant_theme", ["help", "read"]),
    ]);
    const byTool = new Map(lines.map((line) => [line.tool, line.text]));
    expect(byTool.get("octant_projects")).not.toMatch(/create|update|archive|clone/);
    expect(byTool.get("octant_environment")).not.toMatch(/update preferences/);
    expect(byTool.get("octant_theme")).not.toMatch(/restyle/);
  });
});
