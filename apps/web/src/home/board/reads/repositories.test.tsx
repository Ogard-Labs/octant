import type { GithubClient } from "@octant/client-runtime/github-client";
import type { GithubCloneClient } from "@octant/client-runtime/github-clone-client";
import {
  decodeUtcTimestamp,
  type GithubConnectedProfile,
  type GithubRepositoryRow,
} from "@octant/contracts";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { normalizeRepositoryKey } from "../../repositories";
import { boardSources, findWidget, NOW, renderWidget } from "../HomeBoard.test-fixtures";
import type { HomeBoardSources } from "./sources";

function repo(
  owner: string,
  name: string,
  overrides: Partial<GithubRepositoryRow> = {},
): GithubRepositoryRow {
  return {
    nodeId: `R_${owner}_${name}`,
    owner,
    name,
    visibility: "private",
    defaultBranch: "main",
    viewerPermission: "admin",
    capabilities: [],
    ...overrides,
  };
}

function makeGithubClient(
  options: {
    readonly profiles?: ReadonlyArray<GithubConnectedProfile>;
    readonly byProfile?: ReadonlyMap<string, ReadonlyArray<GithubRepositoryRow>>;
    readonly defaultRows?: ReadonlyArray<GithubRepositoryRow>;
    readonly unavailable?: { readonly reason: string; readonly remediation?: string };
    readonly reject?: Error;
  } = {},
): { readonly client: GithubClient; readonly readCatalogue: ReturnType<typeof vi.fn> } {
  const readCatalogue = vi.fn(
    async (query: {
      readonly kind: string;
      readonly profile?: { readonly host: string; readonly login: string };
      readonly refresh?: boolean;
    }) => {
      if (options.reject !== undefined) throw options.reject;
      if (options.unavailable !== undefined) {
        return {
          kind: "unavailable" as const,
          reason: options.unavailable.reason,
          ...(options.unavailable.remediation === undefined
            ? {}
            : { remediation: options.unavailable.remediation }),
        };
      }
      const key =
        query.profile === undefined ? "default" : `${query.profile.host}:${query.profile.login}`;
      const rows = options.byProfile?.get(key) ?? options.defaultRows ?? [];
      return {
        kind: "repositories" as const,
        page: {
          rows,
          hasNextPage: false,
          freshness: { status: "fresh" as const },
        },
      };
    },
  );
  const listProfiles =
    options.profiles === undefined
      ? undefined
      : vi.fn(async () => ({ status: "ready" as const, profiles: options.profiles ?? [] }));
  const client = {
    readCatalogue,
    ...(listProfiles === undefined ? {} : { listProfiles }),
  } as unknown as GithubClient;
  return { client, readCatalogue };
}

function withRepositories(
  overrides: Partial<HomeBoardSources["repositories"]> = {},
): HomeBoardSources {
  const base = boardSources();
  return {
    ...base,
    repositories: {
      ...base.repositories,
      availability: { status: "available" },
      ...overrides,
    },
  };
}

describe("Your repositories on Home", () => {
  it("lists the account's repositories that are not on this computer, each with Clone", async () => {
    const user = userEvent.setup();
    const onClone = vi.fn();
    const onOpenAll = vi.fn();
    const oldest = repo("acme", "legacy", {
      visibility: "public",
      pushedAt: decodeUtcTimestamp("2026-12-03T10:00:00.000Z"),
    });
    const newest = repo("acme", "fresh-app", {
      visibility: "private",
      pushedAt: decodeUtcTimestamp("2026-12-04T09:30:00.000Z"),
    });
    const alreadyLocal = repo("Acme", "Octant", {
      pushedAt: decodeUtcTimestamp("2026-12-04T09:50:00.000Z"),
    });
    const alreadyCloned = repo("acme", "cloned-tool", {
      pushedAt: decodeUtcTimestamp("2026-12-04T09:40:00.000Z"),
    });
    const { client } = makeGithubClient({
      defaultRows: [oldest, alreadyLocal, alreadyCloned, newest],
    });
    const cloneClient = {
      listOperations: vi.fn(async () => ({
        operations: [
          {
            operation: {
              state: "completed",
              repository: { host: "github.com", owner: "ACME", name: "CLONED-TOOL" },
            },
          },
          {
            operation: {
              state: "cancelled",
              repository: { host: "github.com", owner: "acme", name: "fresh-app" },
            },
          },
        ],
      })),
    } as unknown as GithubCloneClient;

    renderWidget(
      "your-repositories",
      "wide",
      withRepositories({
        client,
        cloneClient,
        localRepositoryKeys: new Set([
          normalizeRepositoryKey({ host: "github.com", owner: "acme", name: "octant" }),
        ]),
        onClone,
        onOpenAll,
      }),
    );

    const tile = await findWidget("Your repositories");
    await waitFor(() => expect(tile.dataset.state).toBe("ready"));

    const titles = [...tile.querySelectorAll(".home-tile__row-title")].map(
      (element) => element.textContent,
    );
    expect(titles).toEqual(["acme/fresh-app", "acme/legacy"]);
    expect(within(tile).queryByText("Acme/Octant")).toBeNull();
    expect(within(tile).queryByText("acme/cloned-tool")).toBeNull();
    expect(within(tile).getByText("2")).toBeVisible();
    expect(tile.querySelectorAll(".home-tile__slot")).toHaveLength(3);

    await user.click(within(tile).getByRole("button", { name: "Clone acme/fresh-app" }));
    expect(onClone).toHaveBeenCalledExactlyOnceWith(newest);

    await user.click(within(tile).getByRole("button", { name: "See all of Your repositories" }));
    expect(onOpenAll).toHaveBeenCalledTimes(1);
  });

  it("merges repositories across multiple connected GitHub profiles newest activity first and falls back to upstream order without pushedAt", async () => {
    const profiles: ReadonlyArray<GithubConnectedProfile> = [
      {
        host: "github.com",
        login: "ada",
        active: true,
        gitProtocol: "https",
        scopes: ["repo"],
        state: "ready",
      },
      {
        host: "ghe.acme.internal",
        login: "corp",
        active: false,
        gitProtocol: "https",
        scopes: ["repo"],
        state: "ready",
      },
    ];
    const personalOlder = repo("ada", "notes", {
      pushedAt: decodeUtcTimestamp("2026-12-04T08:00:00.000Z"),
    });
    const enterpriseNewest = repo("corp", "platform", {
      pushedAt: decodeUtcTimestamp("2026-12-04T09:55:00.000Z"),
    });
    const undatedA = repo("ada", "undated-first");
    const undatedB = repo("corp", "undated-second");
    const { client } = makeGithubClient({
      profiles,
      byProfile: new Map([
        ["github.com:ada", [personalOlder, undatedA]],
        ["ghe.acme.internal:corp", [enterpriseNewest, undatedB]],
      ]),
    });

    const onClone = vi.fn();
    const user = userEvent.setup();
    renderWidget("your-repositories", "large", withRepositories({ client, onClone }));

    const tile = await findWidget("Your repositories");
    await waitFor(() => expect(tile.dataset.state).toBe("ready"));

    const titles = [...tile.querySelectorAll(".home-tile__row-title")].map(
      (element) => element.textContent,
    );
    expect(titles).toEqual([
      "corp/platform",
      "ada/notes",
      "ada/undated-first",
      "corp/undated-second",
    ]);
    // Enterprise rows name their host alongside visibility.
    expect(within(tile).getAllByText(/ghe\.acme\.internal/)).toHaveLength(2);

    await user.click(within(tile).getByRole("button", { name: "Clone corp/platform" }));
    expect(onClone).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        owner: "corp",
        name: "platform",
        host: "ghe.acme.internal",
        accountLogin: "corp",
      }),
    );
  });

  it("says when every reachable repository is already on this computer", async () => {
    const { client } = makeGithubClient({ defaultRows: [repo("octant", "octant")] });
    renderWidget(
      "your-repositories",
      "wide",
      withRepositories({
        client,
        localRepositoryKeys: new Set([
          normalizeRepositoryKey({ host: "github.com", owner: "octant", name: "octant" }),
        ]),
      }),
    );

    const tile = await findWidget("Your repositories");
    expect(
      await within(tile).findByText("All of your repositories are already on this computer."),
    ).toBeVisible();
    expect(tile.dataset.state).toBe("empty");
    expect(tile.querySelectorAll(".home-tile__slot")).toHaveLength(3);
  });

  it("shows honest loading, unavailable, and failed states in the same fixed box", async () => {
    const pending = {
      readCatalogue: vi.fn(() => new Promise(() => undefined)),
    } as unknown as GithubClient;
    const { rerenderWidget } = renderWidget(
      "your-repositories",
      "wide",
      withRepositories({ client: pending }),
    );
    const tile = await findWidget("Your repositories");
    expect(tile.dataset.state).toBe("loading");
    expect(tile).toHaveAttribute("aria-busy", "true");
    expect(tile.querySelectorAll(".home-tile__slot")).toHaveLength(3);

    rerenderWidget(
      withRepositories({
        availability: { status: "unavailable", sentence: "GitHub is off." },
        client: undefined,
      }),
    );
    expect(within(tile).getByText("GitHub is off.")).toBeVisible();
    expect(tile.dataset.state).toBe("unavailable");
    expect(tile.querySelectorAll(".home-tile__slot")).toHaveLength(3);

    const { client: insecureClient } = makeGithubClient({
      unavailable: { reason: "insecure-storage" },
    });
    rerenderWidget(withRepositories({ client: insecureClient }));
    expect(await within(tile).findByText(/remove the insecure GitHub credential/i)).toBeVisible();
    expect(tile.dataset.state).toBe("unavailable");

    const { client: failingClient } = makeGithubClient({ reject: new Error("offline") });
    rerenderWidget(withRepositories({ client: failingClient }));
    expect(await within(tile).findByText("Octant could not load your repositories.")).toBeVisible();
    expect(tile.dataset.state).toBe("failed");
    expect(within(tile).queryByText(/No repositories to clone/)).toBeNull();
    expect(tile.querySelectorAll(".home-tile__slot")).toHaveLength(3);
  });

  it("re-fetches with refresh when Home refreshes while keeping previous rows visible", async () => {
    const first = repo("acme", "one", {
      pushedAt: decodeUtcTimestamp(new Date(NOW - 60_000).toISOString()),
    });
    const second = repo("acme", "two", {
      pushedAt: decodeUtcTimestamp(new Date(NOW - 30_000).toISOString()),
    });
    const readCatalogue = vi
      .fn()
      .mockResolvedValueOnce({
        kind: "repositories",
        page: { rows: [first], hasNextPage: false, freshness: { status: "fresh" } },
      })
      .mockResolvedValueOnce({
        kind: "repositories",
        page: { rows: [second, first], hasNextPage: false, freshness: { status: "fresh" } },
      });
    const client = { readCatalogue } as unknown as GithubClient;
    const sources = withRepositories({ client });
    const { rerenderWidget } = renderWidget("your-repositories", "wide", sources);

    expect(await screen.findByText("acme/one")).toBeVisible();
    expect(readCatalogue).toHaveBeenCalledTimes(1);

    rerenderWidget(sources, 1);
    expect(await screen.findByText("acme/two")).toBeVisible();
    expect(readCatalogue).toHaveBeenCalledTimes(2);
    expect(readCatalogue.mock.calls[1]?.[0]).toMatchObject({ kind: "repositories", refresh: true });
  });

  it("follows subsequent catalogue pages when the first page is already on this computer", async () => {
    const localRepo = repo("acme", "already-local", {
      pushedAt: decodeUtcTimestamp(new Date(NOW - 60_000).toISOString()),
    });
    const unclonedRepo = repo("acme", "page-two-repo", {
      pushedAt: decodeUtcTimestamp(new Date(NOW - 120_000).toISOString()),
    });
    const readCatalogue = vi
      .fn()
      .mockResolvedValueOnce({
        kind: "repositories",
        page: {
          rows: [localRepo],
          hasNextPage: true,
          endCursor: "cursor-page-2",
          freshness: { status: "fresh" },
        },
      })
      .mockResolvedValueOnce({
        kind: "repositories",
        page: {
          rows: [unclonedRepo],
          hasNextPage: false,
          freshness: { status: "fresh" },
        },
      });
    const client = { readCatalogue } as unknown as GithubClient;
    renderWidget(
      "your-repositories",
      "wide",
      withRepositories({
        client,
        localRepositoryKeys: new Set([
          normalizeRepositoryKey({ host: "github.com", owner: "acme", name: "already-local" }),
        ]),
      }),
    );

    const tile = await findWidget("Your repositories");
    expect(await within(tile).findByText("acme/page-two-repo")).toBeVisible();
    expect(readCatalogue).toHaveBeenCalledTimes(2);
    expect(readCatalogue.mock.calls[1]?.[0]).toMatchObject({
      kind: "repositories",
      cursor: "cursor-page-2",
    });
  });

  it("does not claim every repository is local when later catalogue pages remain unfetched", async () => {
    const onOpenAll = vi.fn();
    const localRepo = repo("acme", "already-local");
    const readCatalogue = vi.fn().mockResolvedValue({
      kind: "repositories",
      page: {
        rows: [localRepo],
        hasNextPage: true,
        freshness: { status: "fresh" },
      },
    });
    const client = { readCatalogue } as unknown as GithubClient;
    renderWidget(
      "your-repositories",
      "wide",
      withRepositories({
        client,
        onOpenAll,
        localRepositoryKeys: new Set([
          normalizeRepositoryKey({ host: "github.com", owner: "acme", name: "already-local" }),
        ]),
      }),
    );

    const tile = await findWidget("Your repositories");
    expect(
      await within(tile).findByText("Your most recent repositories are already on this computer."),
    ).toBeVisible();
    expect(within(tile).queryByText(/All of your repositories/)).toBeNull();
    await userEvent.click(within(tile).getByRole("button", { name: "Browse repositories" }));
    expect(onOpenAll).toHaveBeenCalledTimes(1);
  });
});
