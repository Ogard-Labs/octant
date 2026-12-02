import { ProviderApprovalCall } from "@octant/contracts";
import { Schema } from "effect";
import { describe, expect, it } from "vitest";
import { holdSecretValue, noteIssuedSecret } from "../process/secretRedaction";
import { completeOwnerAction, providerApprovalCall } from "./providerApprovalCall";

describe("the pending call a reviewer judges", () => {
  it("keeps only the fields a reviewer judges and redacts credentials in them", () => {
    const call = providerApprovalCall({
      tool: "Bash",
      arguments: {
        command: "deploy --token=fixture-must-not-cross --region north",
        cwd: "/Users/dev/app",
        output: "command output must-not-cross",
        account: "account must-not-cross",
        transcriptPath: "/private/transcript-must-not-cross.jsonl",
        content: "written content must-not-cross",
      },
    });
    expect(call?.tool).toBe("Bash");
    expect(call?.input).toContain("deploy --");
    expect(call?.input).toContain("[redacted]");
    expect(call?.input).toContain('"cwd":"/Users/dev/app"');
    expect(JSON.stringify(call)).not.toContain("must-not-cross");
  });

  it("keeps a location's path inside a judged field", () => {
    const call = providerApprovalCall({
      tool: "edit",
      arguments: { locations: [{ path: "/Users/dev/app/a.ts", line: 3 }] },
    });
    expect(JSON.parse(call?.input ?? "{}")).toEqual({
      locations: [{ path: "/Users/dev/app/a.ts", line: 3 }],
    });
  });

  it("names the tool alone when nothing judged was given, and nothing for a nameless tool", () => {
    expect(providerApprovalCall({ tool: "mystery", arguments: { output: "x" } })).toEqual({
      tool: "mystery",
    });
    expect(providerApprovalCall({ tool: "  " })).toBeUndefined();
  });

  it("cuts a large argument to the bound", () => {
    const call = providerApprovalCall({ tool: "Bash", arguments: { command: "x".repeat(20_000) } });
    expect(call?.input?.length).toBe(8_192);
  });

  it("redacts broker-issued and held secrets in judged arguments and omits ownerAction when they appear", () => {
    const issued = `approval-issued-${"m".repeat(12)}`;
    const held = `approval-held-${"n".repeat(12)}`;
    noteIssuedSecret(issued);
    const release = holdSecretValue(held);
    try {
      const call = providerApprovalCall({
        tool: "Bash",
        ownerShell: true,
        workingDirectory: `/Users/dev/${held}`,
        arguments: { command: `curl https://example.com/${issued}` },
      });
      expect(call?.input).not.toContain(issued);
      expect(call?.workingDirectory).not.toContain(held);
      expect(call?.ownerAction).toBeUndefined();
      expect(
        completeOwnerAction({
          tool: "Write",
          arguments: { file_path: "/tmp/a.txt", content: `value=${held}` },
        }),
      ).toBeUndefined();
    } finally {
      release();
    }
  });

  it("trims a near-limit redacted workingDirectory after slicing so it satisfies the contract", () => {
    const shortSecret = "abc12345";
    const release = holdSecretValue(shortSecret);
    try {
      const call = providerApprovalCall({
        tool: "Bash",
        workingDirectory: `/${"w".repeat(4_085)}${shortSecret}`,
      });
      expect(call).toBeDefined();
      expect(call?.workingDirectory).not.toContain(shortSecret);
      expect(call?.workingDirectory).toBe(call?.workingDirectory?.trim());
      expect(Schema.decodeUnknownSync(ProviderApprovalCall)(call)).toEqual(call);
    } finally {
      release();
    }
  });
});
