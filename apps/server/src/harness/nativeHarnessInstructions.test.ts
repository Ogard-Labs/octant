import type { ThreadRoute } from "@octant/contracts/thread-route";
import { describe, expect, it } from "vitest";
import { octantOrientation } from "../orientation/octantOrientation";
import { appToolHostLines } from "../providers/appToolHostLines";
import {
  nativeHarnessInstructions,
  nativeHarnessToolGuide,
  windowsShellInstruction,
} from "./nativeHarnessInstructions";

const guide = (...names: ReadonlyArray<string>) =>
  nativeHarnessToolGuide(names.map((name) => ({ name })));

const chatText = () =>
  nativeHarnessInstructions("chat")
    .map((block) => block.text)
    .join("\n");

describe("native harness instructions", () => {
  it.each([
    ["chat", "no folder", "no filesystem and no shell"],
    ["work", "this thread's folder", "run commands with bash"],
    ["code", "Project's checkout", "Run the repository's own checks"],
  ] as const)(
    "describes the available resources in the %s route",
    (mode, resource, instruction) => {
      const orientation = octantOrientation(mode).text;
      const harness = nativeHarnessInstructions(mode)
        .map((block) => block.text)
        .join("\n");
      expect(orientation).toContain(resource);
      expect(harness).toContain(instruction);
      for (const text of [orientation, harness]) {
        expect(text).not.toMatch(/\b(Chat|Work|Code) (thread|task|Project)\b|Chat, Work/);
      }
    },
  );

  it.each([
    [undefined, /Windows PowerShell 5\.1/],
    ["powershell", /Windows PowerShell 5\.1/],
    ["pwsh", /PowerShell 7/],
    ["cmd", /Command Prompt batch script under cmd\.exe/],
  ] as const)(
    "tells a lead with a folder on a Windows host which shell runs its commands (%s)",
    (windowsShell, named) => {
      for (const mode of ["work", "code"] as const) {
        const texts = nativeHarnessInstructions(mode, { platform: "win32", windowsShell }).map(
          (block) => block.text,
        );
        expect(texts).toContain(windowsShellInstruction(windowsShell));
        expect(texts.at(-1)).toMatch(named);
      }
    },
  );

  it("says nothing of a Windows shell to a lead without a folder or on another host", () => {
    const shellTexts = (["powershell", "pwsh", "cmd"] as const).map((shell) =>
      windowsShellInstruction(shell),
    );
    for (const blocks of [
      nativeHarnessInstructions("chat", { platform: "win32", windowsShell: "cmd" }),
      nativeHarnessInstructions("code", { platform: "darwin", windowsShell: "cmd" }),
    ])
      for (const block of blocks) expect(shellTexts).not.toContain(block.text);
  });

  it("tells a lead without a folder what the thread lacks and sends it to the tool list for what it has", () => {
    const text = chatText();
    expect(text).toContain("no filesystem and no shell");
    expect(text).toContain("exactly what you can call");
  });

  it("does not promise helper agents in a thread that was not offered the tool", () => {
    expect(chatText()).not.toMatch(/octant_agents|child|helper agent/i);
    expect(guide("octant_canvas")).not.toContain("octant_agents");
    expect(guide()).toBeUndefined();
  });

  it("tells every lead what Octant is in the same words in every mode, ahead of the mode's rules", () => {
    const about = (mode: ThreadRoute) =>
      nativeHarnessInstructions(mode).find((block) => block.text.startsWith("About Octant:"));
    const text = about("chat")?.text ?? "";
    expect(about("work")).toEqual(about("chat"));
    expect(about("code")).toEqual(about("chat"));
    expect(nativeHarnessInstructions("code").at(-1)?.text).toContain("This thread has a checkout.");
    expect(text).toContain("Keep work visible while it runs or needs input.");
    expect(text).toContain("A completed turn is not proof of delivery.");
    expect(text).not.toContain("confirmed delivery target");
    expect(text).toContain("Plan access only reads");
    // Nothing that changes between turns, or the provider's cached prefix breaks.
    expect(text).not.toMatch(/\d/);
  });

  it("points to memory and skill tools only as offered, so the text holds without them", () => {
    const text = chatText();
    expect(text).toContain("When a memory tool is offered");
    expect(text).toContain("When a skill tool is offered");
    expect(text).toContain("below Full access the person approves each change");
  });

  it("names each offered Octant tool in the words every other runtime gets", () => {
    const offered = [{ name: "octant_agents" }, { name: "octant_canvas" }];
    const text = nativeHarnessToolGuide(offered) ?? "";
    for (const line of appToolHostLines(offered)) expect(text).toContain(`- ${line.text}`);
  });

  it("leaves out a tool's line the turn already sent as an instruction, and keeps the harness's own", () => {
    const offered = [{ name: "octant_agents" }, { name: "octant_canvas" }, { name: "skill" }];
    const sent = appToolHostLines(offered).map((line) => line.text);
    const text = nativeHarnessToolGuide(offered, sent) ?? "";
    for (const line of sent) expect(text).not.toContain(line);
    expect(text).toMatch(/^- .*\bskill\b/m);
    expect(nativeHarnessToolGuide(offered.slice(0, 2), sent)).toBeUndefined();
  });

  it.each([
    "diagnostics",
    "octant_past_threads",
    "octant_side_chat_list_files",
    "octant_side_chat_read_file",
    "octant_side_chat_search_files",
    "octant_zen",
    "skill",
  ])("says what %s is for only in a turn that offers it", (name) => {
    expect(guide(name)).toMatch(new RegExp(`^- .*\\b${name}\\b`, "m"));
    expect(guide("octant_canvas")).not.toContain(name);
  });

  it("has no line for a tool name that is no longer offered", () => {
    expect(
      guide(
        "octant_web_research",
        "octant_zen_search_threads",
        "octant_zen_list_widgets",
        "octant_zen_create_widget",
      ),
    ).toBeUndefined();
  });
});
