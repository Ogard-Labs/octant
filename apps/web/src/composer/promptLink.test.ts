import { describe, expect, it } from "vitest";
import { buildPromptLink } from "./promptLink";

const project = {
  id: "10000000-0000-4000-8000-000000000001",
  connectedRepository: { host: "github.com" as const, owner: "Ogard-Labs", repository: "octant" },
};

describe("buildPromptLink", () => {
  it("copies a link with the draft's prompt alone", () => {
    expect(buildPromptLink({ mode: "chat", words: "Plan a trip & pack", nightly: false })).toEqual({
      status: "built",
      url: "octant://chat/new?prompt=Plan%20a%20trip%20%26%20pack",
    });
  });

  it("copies a link with the draft's prompt, its Project's repository, its provider and its model", () => {
    expect(
      buildPromptLink({
        mode: "code",
        words: "Fix the build",
        nightly: false,
        project,
        provider: "codex",
        model: "gpt-5",
      }),
    ).toEqual({
      status: "built",
      url: "octant://code/new?repo=Ogard-Labs%2Foctant&prompt=Fix%20the%20build&provider=codex&model=gpt-5",
    });
  });

  it("names the Project by id when it has no repository", () => {
    const built = buildPromptLink({
      mode: "work",
      words: "Draft",
      nightly: false,
      project: { id: project.id },
      model: "ignored-without-provider",
    });
    expect(built).toEqual({
      status: "built",
      url: `octant://work/new?projectId=${project.id}&prompt=Draft`,
    });
  });

  it("uses the octant-nightly scheme in a Nightly window", () => {
    expect(buildPromptLink({ mode: "code", words: "Hi", nightly: true })).toEqual({
      status: "built",
      url: "octant-nightly://code/new?prompt=Hi",
    });
  });

  it("copies nothing for a prompt too long for a link", () => {
    expect(buildPromptLink({ mode: "chat", words: "a".repeat(16_400), nightly: false })).toEqual({
      status: "too-long",
    });
    expect(buildPromptLink({ mode: "chat", words: " \u200B ", nightly: false })).toEqual({
      status: "empty",
    });
  });
});
