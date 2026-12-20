import { describe, expect, it } from "vitest";
import { addressProblem, bedrockProblems, connectProblems } from "./connectProblems";

describe("what an endpoint's Connect step says is wrong", () => {
  it("asks for a name, an address and a required key, each under its own field", () => {
    expect(
      connectProblems({
        kind: "openai-compatible",
        name: " ",
        url: "",
        keyRequired: true,
        keyFilled: false,
      }),
    ).toEqual({ name: "Give it a name.", url: "Enter its address.", key: "Enter its API key." });
  });

  it("has nothing to say once every field is right", () => {
    expect(
      connectProblems({
        kind: "azure-foundry",
        name: "Team Azure",
        url: "https://team.openai.azure.com/openai/v1/",
        keyRequired: true,
        keyFilled: true,
        deployments: 1,
      }),
    ).toEqual({});
  });

  it("refuses an address the host would refuse, in plain words", () => {
    expect(addressProblem("openai-compatible", "not a web address")).toBe(
      "Enter a web address that starts with https.",
    );
    expect(addressProblem("openai-compatible", "ftp://gateway.example/v1")).toBe(
      "Enter a web address that starts with https.",
    );
    expect(addressProblem("openai-compatible", "http://gateway.example/v1")).toBe(
      "Use HTTPS. HTTP works only for this computer.",
    );
    expect(addressProblem("openai-compatible", "https://key:secret@gateway.example/v1")).toBe(
      "Leave out sign-in details and anything after ? or #.",
    );
    expect(addressProblem("openai-compatible", "http://127.0.0.1:8080/v1")).toBeUndefined();
    // Every address the host counts as this computer, not only the common one.
    expect(addressProblem("openai-compatible", "http://127.0.0.2:8080/v1")).toBeUndefined();
    expect(addressProblem("openai-compatible", "http://models.localhost:8080/v1")).toBeUndefined();
    expect(addressProblem("anthropic-compatible", "http://[::1]:8080")).toBeUndefined();
    expect(addressProblem("openai-compatible", "http://192.168.1.20:8080/v1")).toBe(
      "Use HTTPS. HTTP works only for this computer.",
    );
    expect(addressProblem("ollama", "http://192.168.1.20:11434")).toBeUndefined();
    expect(addressProblem("ollama", "http://127.0.0.1:11434/api")).toBe(
      "Enter the address without a path.",
    );
    expect(addressProblem("ollama", "http://models.example.com:11434")).toBe(
      "A public address needs HTTPS.",
    );
  });

  it("asks for the organization's ids as GUIDs and its gateway's issuer, client and scope", () => {
    expect(
      connectProblems({
        kind: "azure-foundry",
        name: "Team Azure",
        url: "https://team.openai.azure.com/openai/v1/",
        keyRequired: false,
        keyFilled: false,
        directoryIds: { tenantId: "tenant", clientId: "6F1C2D3E-4A5B-4C6D-8E7F-9A0B1C2D3E4F" },
        deployments: 0,
      }),
    ).toEqual({
      tenantId: expect.stringMatching(/^Enter it as a GUID/),
      deployments: "Name at least one deployment.",
    });
    expect(
      Object.keys(
        connectProblems({
          kind: "openai-compatible",
          name: "Gateway",
          url: "https://gateway.example/v1",
          keyRequired: false,
          keyFilled: false,
          gatewayDirectory: { issuer: "http://login.example", clientId: "", scope: "openid" },
        }),
      ),
    ).toEqual(["issuer", "gatewayClientId", "scope"]);
  });

  it("names each Amazon Bedrock field the host would refuse", () => {
    expect(
      Object.keys(
        bedrockProblems({
          name: "Amazon Bedrock",
          region: "us-west-2",
          startUrl: "https://example.awsapps.com/start/#/",
          ssoRegion: "cn-north-1",
          accountId: "1234-5678-9012",
          roleName: "",
          manualModelIds: "",
        }),
      ),
    ).toEqual(["ssoRegion", "roleName", "manualModelIds"]);
  });
});
