import { describe, expect, it } from "vitest";
import { parseDesktopDeepLink } from "./desktopDeepLinks";

it("keeps stable and Nightly links in their own app", () => {
  const path = "code/project/11111111-1111-4111-8111-111111111111";
  expect(parseDesktopDeepLink(`octant-nightly://${path}`, "octant-nightly")).toMatchObject({
    kind: "project",
  });
  expect(() => parseDesktopDeepLink(`octant://${path}`, "octant-nightly")).toThrow();
  expect(() => parseDesktopDeepLink(`octant-nightly://${path}`)).toThrow();
});

const ids = {
  project: "10000000-0000-4000-8000-000000000001",
  thread: "20000000-0000-4000-8000-000000000001",
  checkout: "30000000-0000-4000-8000-000000000001",
  file: "40000000-0000-4000-8000-000000000001",
  test: "50000000-0000-4000-8000-000000000001",
};

describe("parseDesktopDeepLink", () => {
  it.each([
    [`octant://code/project/${ids.project}`, { kind: "project", projectId: ids.project }],
    [`octant://code/thread/${ids.thread}`, { kind: "thread", mode: "code", threadId: ids.thread }],
    [
      `octant://code/file/${ids.thread}/${ids.checkout}/${ids.file}?path=src%2Fapp.ts&line=12&column=4`,
      {
        kind: "file",
        threadId: ids.thread,
        checkoutId: ids.checkout,
        fileId: ids.file,
        relativePath: "src/app.ts",
        line: 12,
        column: 4,
      },
    ],
    [
      `octant://code/diff/${ids.thread}/${ids.checkout}`,
      { kind: "diff", threadId: ids.thread, checkoutId: ids.checkout },
    ],
    [
      `octant://code/test/${ids.thread}/${ids.test}`,
      { kind: "test", threadId: ids.thread, testRunId: ids.test },
    ],
    [
      `octant://code/new?projectId=${ids.project}`,
      { kind: "new-thread", mode: "code", projectId: ids.project },
    ],
  ])("accepts the strict Code route %s", (url, expected) => {
    expect(parseDesktopDeepLink(url)).toEqual(expected);
  });

  it("accepts new-thread links for Code, Work and Chat with a Project id or a repository, a prompt with a backslash, a provider, a model and a branch", () => {
    expect(
      parseDesktopDeepLink(
        `octant://code/new?prompt=Fix+C%3A%5Cpath&repo=Ogard-Labs/octant&provider=codex&model=gpt-5&branch=feature/links`,
      ),
    ).toEqual({
      kind: "new-thread",
      mode: "code",
      repo: { host: "github.com", owner: "Ogard-Labs", name: "octant" },
      prompt: "Fix C:\\path",
      provider: "codex",
      model: "gpt-5",
      branch: "feature/links",
    });
    expect(parseDesktopDeepLink("octant://code/new?repo=git.example.com/team/app")).toEqual({
      kind: "new-thread",
      mode: "code",
      repo: { host: "git.example.com", owner: "team", name: "app" },
    });
    expect(
      parseDesktopDeepLink(`octant://work/new?projectId=${ids.project}&prompt=Draft+the+memo`),
    ).toEqual({
      kind: "new-thread",
      mode: "work",
      projectId: ids.project,
      prompt: "Draft the memo",
    });
    expect(parseDesktopDeepLink("octant://chat/new?model=sonnet&prompt=Hi")).toEqual({
      kind: "new-thread",
      mode: "chat",
      model: "sonnet",
      prompt: "Hi",
    });
    expect(parseDesktopDeepLink("octant://code/new")).toEqual({ kind: "new-thread", mode: "code" });
  });

  it("rejects a new-thread link that names a level, names both a Project id and a repository, repeats a key, carries an empty value, names a branch outside Code or is longer than 16,384 characters", () => {
    const rejected = [
      `octant://code/new?projectId=${ids.project}&access=full-access`,
      `octant://code/new?projectId=${ids.project}&repo=owner/name`,
      "octant://code/new?prompt=a&prompt=b",
      "octant://code/new?prompt=",
      "octant://chat/new?branch=main",
      "octant://work/new?repo=owner/name",
      "octant://code/new?prompt=a%00b",
      "octant://code/new?repo=owner",
      "octant://code/new?repo=Example.COM/owner/name",
      "octant://code/new?provider=Not%20A%20Kind",
      "octant://code%5cnew?prompt=a",
      `octant://code/new?prompt=${"a".repeat(16_384)}`,
    ];
    for (const url of rejected) {
      expect(() => parseDesktopDeepLink(url), url).toThrow("invalid deep link");
    }
    const atBound = "octant://code/new?prompt=";
    expect(parseDesktopDeepLink(`${atBound}${"a".repeat(16_384 - atBound.length)}`)).toMatchObject({
      kind: "new-thread",
    });
  });

  it("accepts thread links with a prompt for Code, Work and Chat, and pull request links with a repository and number", () => {
    for (const mode of ["code", "work", "chat"] as const) {
      expect(parseDesktopDeepLink(`octant://${mode}/thread/${ids.thread}`)).toEqual({
        kind: "thread",
        mode,
        threadId: ids.thread,
      });
      expect(parseDesktopDeepLink(`octant://${mode}/thread/${ids.thread}?prompt=Carry+on`)).toEqual(
        {
          kind: "thread",
          mode,
          threadId: ids.thread,
          prompt: "Carry on",
        },
      );
    }
    expect(
      parseDesktopDeepLink("octant://code/pull?repo=Ogard-Labs/octant&number=12&prompt=Review+it"),
    ).toEqual({
      kind: "pull-request",
      repo: { host: "github.com", owner: "Ogard-Labs", name: "octant" },
      number: 12,
      prompt: "Review it",
    });
  });

  it("rejects a pull request link without a number", () => {
    for (const url of [
      "octant://code/pull?repo=Ogard-Labs/octant",
      "octant://code/pull?repo=Ogard-Labs/octant&number=0",
      "octant://code/pull?number=12",
      "octant://work/pull?repo=Ogard-Labs/octant&number=12",
    ]) {
      expect(() => parseDesktopDeepLink(url), url).toThrow("invalid deep link");
    }
  });

  it.each([
    "https://code/thread/20000000-0000-4000-8000-000000000001",
    "octant://chat/project/10000000-0000-4000-8000-000000000001",
    `octant://code/thread/${ids.thread}?model=gpt`,
    `octant://code/new?projectId=${ids.project}&access=full-access`,
    `octant://code/new?projectId=${ids.project}&checkoutId=${ids.checkout}`,
    `octant://code/file/${ids.thread}/${ids.checkout}/${ids.file}?path=src%2Fapp.ts&line=0&column=1`,
    `octant://code/file/${ids.thread}/${ids.checkout}/${ids.file}?path=src%2Fapp.ts&line=1&line=2&column=1`,
    `octant://code/file/${ids.thread}/${ids.checkout}/${ids.file}?path=..%2Fsecret&line=1&column=1`,
    `octant://code/file/${ids.thread}/${ids.checkout}/${ids.file}?path=a%5cb&line=1&column=1`,
    `octant://code/thread/not-a-uuid`,
  ])("rejects non-canonical or authority-bearing input %s", (url) => {
    expect(() => parseDesktopDeepLink(url)).toThrow("invalid deep link");
  });
});
