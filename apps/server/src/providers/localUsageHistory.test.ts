import { appendFileSync } from "node:fs";
import { mkdir, mkdtemp, symlink, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Effect } from "effect";
import { describe, expect, it } from "vitest";
import type { ProviderInstanceId } from "@octant/contracts";
import { LOCAL_PRICING_REVISION } from "@octant/domain/local-usage-pricing";
import {
  createClaudeLocalUsageHistorySource,
  createCodexLocalUsageHistorySource,
  createLocalUsageHistorySourceForDriver,
  createOpenCodeLocalUsageHistorySource,
  createPiLocalUsageHistorySource,
  localUsageHistorySourceKey,
} from "./providerUsageHistorySources";
import { openSqlite } from "../persistence/sqlitePort";
import { readLocalUsageHistory } from "./localUsageHistoryReader";

async function codexFixtureRoot(prefix: string): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), prefix));
  await mkdir(join(root, "sessions"), { recursive: true });
  await mkdir(join(root, "archived_sessions"), { recursive: true });
  return root;
}

const request = {
  from: "2026-09-01T00:00:00.000Z",
  to: "2026-09-30T23:59:59.999Z",
  timeZone: "UTC",
} as never;

describe("local provider usage history", () => {
  it("projects Codex per-turn token_count events without cumulative double counting", async () => {
    const root = await codexFixtureRoot("octant-codex-history-");
    await writeFile(
      join(
        root,
        "sessions",
        "rollout-2026-09-09T10-00-00-00000000-0000-4000-8000-000000000001.jsonl",
      ),
      [
        JSON.stringify({
          type: "session_meta",
          payload: { id: "session-1", base_instructions: { provenance: { model: "gpt-5.6-sol" } } },
        }),
        JSON.stringify({
          timestamp: "2026-09-09T10:00:00.000Z",
          type: "event_msg",
          payload: {
            type: "token_count",
            thread_id: "session-1",
            info: {
              total_token_usage: { input_tokens: 30, output_tokens: 5 },
              last_token_usage: {
                input_tokens: 20,
                cached_input_tokens: 15,
                output_tokens: 4,
                reasoning_output_tokens: 1,
              },
            },
          },
        }),
        JSON.stringify({
          type: "turn_context",
          payload: { thread_id: "session-1", model: "gpt-5.6-luna" },
        }),
        JSON.stringify({
          timestamp: "2026-09-09T10:01:00.000Z",
          type: "event_msg",
          payload: {
            type: "token_count",
            thread_id: "session-1",
            info: {
              total_token_usage: {
                inputTokens: 50,
                cachedInputTokens: 15,
                cacheWriteInputTokens: 0,
                outputTokens: 8,
              },
              last_token_usage: {
                inputTokens: 20,
                cachedInputTokens: 15,
                cacheWriteInputTokens: 0,
                outputTokens: 3,
              },
            },
          },
        }),
        JSON.stringify({
          timestamp: "2026-09-09T10:02:00.000Z",
          type: "event_msg",
          payload: {
            type: "token_count",
            thread_id: "session-1",
            info: {
              total_token_usage: {
                inputTokens: 50,
                cachedInputTokens: 15,
                cacheWriteInputTokens: 0,
                outputTokens: 8,
              },
              last_token_usage: { input_tokens: 20, cached_input_tokens: 15, output_tokens: 3 },
            },
          },
        }),
        JSON.stringify({
          timestamp: "2026-09-09T10:03:00.000Z",
          type: "event_msg",
          payload: {
            type: "token_count",
            thread_id: "session-1",
            info: {
              total_token_usage: { input_tokens: 40, output_tokens: 6 },
              last_token_usage: { input_tokens: 10, cached_input_tokens: 5, output_tokens: 1 },
            },
          },
        }),
      ].join("\n"),
    );
    const source = createCodexLocalUsageHistorySource({ root });
    const result = await Effect.runPromise(source.read(request));
    expect(result.records).toHaveLength(2);
    expect(result.records[0]).toMatchObject({
      inputTokens: 20,
      cacheReadInputTokens: 15,
      outputTokens: 4,
      reasoningTokens: 1,
      modelId: "gpt-5.6-sol",
    });
    expect(result.records[1]?.modelId).toBe("gpt-5.6-luna");
    expect(result.records[1]?.cacheWriteInputTokens).toBe(0);
    expect(result.coverage.status).toBe("ready");
  });

  it("reads Codex usage from the account home rather than the host default", async () => {
    const root = await codexFixtureRoot("octant-codex-account-home-");
    await writeFile(
      join(
        root,
        "sessions",
        "rollout-2026-09-09T10-00-00-00000000-0000-4000-8000-000000000009.jsonl",
      ),
      JSON.stringify({
        timestamp: "2026-09-09T10:00:00.000Z",
        type: "event_msg",
        payload: {
          type: "token_count",
          info: {
            last_token_usage: { input_tokens: 7, output_tokens: 2 },
          },
        },
      }),
    );
    const source = createLocalUsageHistorySourceForDriver({
      driverKind: "codex",
      home: join(tmpdir(), "unused-codex-home"),
      codexHome: root,
    });
    if (source === undefined) {
      throw new Error("expected a Codex usage source");
    }
    const result = await Effect.runPromise(source.read(request));
    expect(result.records).toEqual([
      expect.objectContaining({
        inputTokens: 7,
        outputTokens: 2,
      }),
    ]);
  });

  it("scans only Codex sessions and archived_sessions directories", async () => {
    const root = await codexFixtureRoot("octant-codex-scope-");
    await mkdir(join(root, "worktrees", "repo", "node_modules"), { recursive: true });
    const usage = JSON.stringify({
      timestamp: "2026-09-09T10:00:00.000Z",
      type: "event_msg",
      payload: {
        type: "token_count",
        info: {
          last_token_usage: { input_tokens: 10, cached_input_tokens: 2, output_tokens: 3 },
        },
      },
    });
    await writeFile(join(root, "sessions", "session.jsonl"), usage);
    await writeFile(join(root, "archived_sessions", "archived.jsonl"), usage);
    await writeFile(join(root, "worktrees", "repo", "node_modules", "hostile.jsonl"), usage);
    await writeFile(join(root, "auth.jsonl"), usage);
    const source = createCodexLocalUsageHistorySource({ root });
    const result = await Effect.runPromise(source.read(request));
    expect(result.records).toHaveLength(2);
    expect(result.coverage.scannedFileCount).toBe(2);
  });

  it("leaves unvisited files pending when the per-pass byte budget is exhausted", async () => {
    const root = await codexFixtureRoot("octant-codex-byte-budget-");
    const usage = (session: string) =>
      JSON.stringify({
        timestamp: "2026-09-09T10:00:00.000Z",
        type: "event_msg",
        payload: {
          type: "token_count",
          thread_id: session,
          info: { last_token_usage: { input_tokens: 10, output_tokens: 3 } },
        },
      });
    const body = (session: string) => `${usage(session)}\n${"x".repeat(300 * 1024)}\n`;
    await writeFile(join(root, "sessions", "a.jsonl"), body("session-a"));
    await writeFile(join(root, "sessions", "b.jsonl"), body("session-b"));
    const options = { maxFiles: 1, maxTotalBytes: 350 * 1024 };
    const source = createCodexLocalUsageHistorySource({ root, ...options });
    const first = await Effect.runPromise(source.read(request));
    expect(first.records).toHaveLength(1);
    expect(first.coverage.hasMore).toBe(true);
    const second = await Effect.runPromise(source.read(request));
    expect(second.records).toHaveLength(2);
    expect(second.coverage.hasMore).toBe(false);
  });

  it("prioritizes a pending long-file cursor before untouched files", async () => {
    const root = await codexFixtureRoot("octant-codex-pending-priority-");
    const usage = (session: string) =>
      JSON.stringify({
        timestamp: "2026-09-09T10:00:00.000Z",
        type: "event_msg",
        payload: {
          type: "token_count",
          thread_id: session,
          info: { last_token_usage: { input_tokens: 10, output_tokens: 3 } },
        },
      });
    const hugeFile = join(root, "sessions", "huge.jsonl");
    const otherFile = join(root, "sessions", "other.jsonl");
    await writeFile(hugeFile, `${usage("huge-session")}\n${"x".repeat(9 * 1024 * 1024)}\n`);
    await writeFile(otherFile, `${usage("other-session")}\n`);
    await utimes(
      hugeFile,
      new Date("2026-09-09T00:00:00.000Z"),
      new Date("2026-09-09T00:00:00.000Z"),
    );
    await utimes(
      otherFile,
      new Date("2026-09-01T00:00:00.000Z"),
      new Date("2026-09-01T00:00:00.000Z"),
    );
    const source = createCodexLocalUsageHistorySource({ root, maxFiles: 1, maxFileBytes: 1024 });
    const first = await Effect.runPromise(source.read(request));
    expect(first.records).toHaveLength(1);
    expect(first.coverage.hasMore).toBe(true);
    const second = await Effect.runPromise(source.read(request));
    expect(second.records).toHaveLength(1);
    expect(second.records[0]?.sourceSessionId).toBe("huge-session");
    expect(second.coverage.hasMore).toBe(true);
  });

  it("keeps no-identity Codex events distinct by timestamp and line position", async () => {
    const root = await codexFixtureRoot("octant-codex-no-identity-");
    const makeLine = (timestamp: string) =>
      JSON.stringify({
        timestamp,
        type: "event_msg",
        payload: {
          type: "token_count",
          info: {
            last_token_usage: { input_tokens: 10, cached_input_tokens: 2, output_tokens: 3 },
          },
        },
      });
    await writeFile(
      join(root, "sessions", "rollout.jsonl"),
      `${makeLine("2026-09-09T10:00:00.000Z")}\n${makeLine("2026-09-09T10:01:00.000Z")}\n`,
    );
    const source = createCodexLocalUsageHistorySource({ root });
    const result = await Effect.runPromise(source.read(request));
    expect(result.records).toHaveLength(2);
    expect(result.records[0]?.sourceEventId).not.toBe(result.records[1]?.sourceEventId);
  });

  it("retains Codex session model metadata while a long rollout resumes", async () => {
    const root = await codexFixtureRoot("octant-codex-resume-model-");
    const meta = JSON.stringify({
      type: "session_meta",
      payload: {
        id: "session-resume",
        base_instructions: { provenance: { model: "gpt-5.6-sol" } },
      },
    });
    const token = JSON.stringify({
      timestamp: "2026-09-09T10:00:00.000Z",
      type: "event_msg",
      payload: {
        type: "token_count",
        thread_id: "session-resume",
        info: {
          total_token_usage: { input_tokens: 30, output_tokens: 5 },
          last_token_usage: { input_tokens: 20, cached_input_tokens: 15, output_tokens: 4 },
        },
      },
    });
    await writeFile(join(root, "sessions", "rollout.jsonl"), `${meta}\n${token}\n`);
    const source = createCodexLocalUsageHistorySource({
      root,
      maxFileBytes: Buffer.byteLength(`${meta}\n`),
    });
    const first = await Effect.runPromise(source.read(request));
    expect(first.records).toHaveLength(0);
    expect(first.coverage.status).toBe("partial");
    expect(first.coverage.hasMore).toBe(true);
    const second = await Effect.runPromise(source.read(request));
    expect(second.records[0]?.modelId).toBe("gpt-5.6-sol");
  });

  it("normalizes Claude uncached input plus cache dimensions into processed input", async () => {
    const root = await mkdtemp(join(tmpdir(), "octant-claude-history-"));
    await writeFile(
      join(root, "session.jsonl"),
      JSON.stringify({
        type: "assistant",
        session_id: "claude-session-1",
        timestamp: "2026-09-09T11:00:00.000Z",
        message: {
          id: "message-1",
          model: "claude-sonnet-4-6",
          usage: {
            input_tokens: 10,
            cache_read_input_tokens: 20,
            cache_creation_input_tokens: 5,
            output_tokens: 4,
          },
        },
        cost_usd: 0.001,
      }),
    );
    const source = createClaudeLocalUsageHistorySource({ root });
    const result = await Effect.runPromise(source.read(request));
    expect(result.records).toEqual([
      expect.objectContaining({
        inputTokens: 35,
        uncachedInputTokens: 10,
        cacheReadInputTokens: 20,
        cacheWriteInputTokens: 5,
        outputTokens: 4,
        cost: expect.objectContaining({
          amount: 0.001,
          kind: "provider-recorded",
          currency: "USD",
        }),
      }),
    ]);
  });

  it("reads isolated Claude account usage from that account directory", async () => {
    const account = await mkdtemp(join(tmpdir(), "octant-claude-account-"));
    const root = join(account, "projects");
    await mkdir(root, { recursive: true });
    await writeFile(
      join(root, "session.jsonl"),
      JSON.stringify({
        type: "assistant",
        session_id: "claude-session-isolated",
        timestamp: "2026-09-09T12:00:00.000Z",
        message: {
          id: "message-isolated",
          model: "claude-sonnet-4-6",
          usage: { input_tokens: 3, output_tokens: 2 },
        },
      }),
    );
    const source = createLocalUsageHistorySourceForDriver({
      driverKind: "claude",
      home: join(tmpdir(), "unused-home"),
      claudeConfigDirectory: account,
    });
    if (source === undefined) {
      throw new Error("expected a Claude usage source");
    }
    const result = await Effect.runPromise(source.read(request));
    expect(result.records).toEqual([
      expect.objectContaining({
        inputTokens: 3,
        outputTokens: 2,
      }),
    ]);
  });

  it("estimates Claude API-equivalent cost only when cache-write TTL is explicit", async () => {
    const root = await mkdtemp(join(tmpdir(), "octant-claude-pricing-"));
    await writeFile(
      join(root, "session.jsonl"),
      [
        JSON.stringify({
          type: "assistant",
          session_id: "claude-session-priced",
          timestamp: "2026-09-09T11:00:00.000Z",
          message: {
            id: "message-priced",
            model: "claude-sonnet-4-6",
            usage: {
              input_tokens: 10,
              cache_read_input_tokens: 20,
              cache_creation: { ephemeral_5m_input_tokens: 5 },
              output_tokens: 4,
            },
          },
        }),
        JSON.stringify({
          type: "assistant",
          session_id: "claude-session-unpriced",
          timestamp: "2026-09-09T11:01:00.000Z",
          message: {
            id: "message-unpriced",
            model: "claude-sonnet-4-6",
            usage: {
              input_tokens: 10,
              cache_creation_input_tokens: 5,
              output_tokens: 4,
            },
          },
        }),
      ].join("\n"),
    );
    const source = createClaudeLocalUsageHistorySource({ root });
    const result = await Effect.runPromise(source.read(request));
    expect(result.records[0]?.cost).toMatchObject({
      kind: "api-estimate",
      amount: 0.00011475,
      pricingRevision: LOCAL_PRICING_REVISION,
      pricingSource: "https://platform.claude.com/docs/en/about-claude/pricing",
      cacheSavingsUsd: expect.any(Number),
    });
    expect(result.records[1]?.cost).toBeUndefined();
    expect(result.records[1]?.cacheWriteInputTokens).toBe(5);
  });

  it("prices a realistic Claude record with both cache-write TTL partitions", async () => {
    const root = await mkdtemp(join(tmpdir(), "octant-claude-mixed-cache-pricing-"));
    await writeFile(
      join(root, "session.jsonl"),
      JSON.stringify({
        type: "assistant",
        session_id: "claude-session-mixed-cache",
        timestamp: "2026-09-09T11:02:00.000Z",
        message: {
          id: "message-mixed-cache",
          model: "claude-sonnet-4-5-20250929",
          usage: {
            input_tokens: 100,
            cache_read_input_tokens: 200,
            cache_creation: {
              ephemeral_5m_input_tokens: 50,
              ephemeral_1h_input_tokens: 25,
            },
            output_tokens: 30,
          },
        },
      }),
    );
    const source = createClaudeLocalUsageHistorySource({ root });
    const result = await Effect.runPromise(source.read(request));
    expect(result.records[0]).toMatchObject({
      modelId: "claude-sonnet-4-5-20250929",
      inputTokens: 375,
      cacheReadInputTokens: 200,
      cacheWriteInputTokens: 75,
      cacheWrite5mInputTokens: 50,
      cacheWrite1hInputTokens: 25,
      cacheWriteDuration: "unknown",
      cost: {
        kind: "api-estimate",
        amount: 0.0011475,
        pricingRevision: LOCAL_PRICING_REVISION,
        pricingSource: "https://platform.claude.com/docs/en/about-claude/pricing",
      },
    });
  });

  it("does not treat an empty Claude cache object as a measured zero", async () => {
    const root = await mkdtemp(join(tmpdir(), "octant-claude-empty-cache-"));
    await writeFile(
      join(root, "session.jsonl"),
      JSON.stringify({
        type: "assistant",
        session_id: "claude-empty-cache",
        timestamp: "2026-09-09T11:00:00.000Z",
        message: {
          id: "message-empty-cache",
          model: "claude-sonnet-4-6",
          usage: { input_tokens: 10, cache_creation: {}, output_tokens: 4 },
        },
      }),
    );
    const source = createClaudeLocalUsageHistorySource({ root });
    const result = await Effect.runPromise(source.read(request));
    expect(result.records[0]?.cacheWriteInputTokens).toBeUndefined();
    expect(result.records[0]?.cacheWriteDuration).toBeUndefined();
  });

  it("reads a fixed file snapshot and honors cancellation", async () => {
    const root = await mkdtemp(join(tmpdir(), "octant-history-snapshot-"));
    const file = join(root, "events.jsonl");
    const firstLine = JSON.stringify({ marker: "first" });
    const secondLine = JSON.stringify({ marker: "appended" });
    await writeFile(file, `${firstLine}\n`);
    const parser = ({ line }: { readonly line: string }) => {
      if (line.includes("first")) appendFileSync(file, `${secondLine}\n`);
      return {
        sourceKind: "fixture",
        sourceInstallationId: "fixture-install",
        sourceSessionId: "fixture-session",
        sourceEventId: "fixture-event",
        providerKey: "fixture",
        modelId: "fixture",
        observedAt: "2026-09-09T12:00:00.000Z" as never,
        inputTokens: 1,
        outputTokens: 1,
      };
    };
    const result = await readLocalUsageHistory(
      { sourceKind: "fixture" as never, providerKey: "fixture", root },
      request,
      parser as never,
    );
    expect(result.records).toHaveLength(1);

    const controller = new AbortController();
    controller.abort(new Error("cancelled"));
    await expect(
      readLocalUsageHistory(
        { sourceKind: "fixture" as never, providerKey: "fixture", root },
        request,
        parser as never,
        controller.signal,
      ),
    ).rejects.toBeDefined();
  });

  it("does not let one coalesced caller cancellation cancel another", async () => {
    const root = await mkdtemp(join(tmpdir(), "octant-history-coalesced-cancel-"));
    await writeFile(join(root, "events.jsonl"), JSON.stringify({ marker: "event" }));
    const parser = ({ line }: { readonly line: string }) => ({
      sourceKind: "fixture",
      sourceInstallationId: "fixture-install",
      sourceSessionId: "fixture-session",
      sourceEventId: JSON.parse(line).marker,
      providerKey: "fixture",
      modelId: "fixture",
      observedAt: "2026-09-09T12:00:00.000Z" as never,
      inputTokens: 1,
      outputTokens: 1,
    });
    const firstController = new AbortController();
    const secondController = new AbortController();
    const options = { sourceKind: "fixture" as never, providerKey: "fixture", root };
    const first = readLocalUsageHistory(options, request, parser as never, firstController.signal);
    const second = readLocalUsageHistory(
      options,
      request,
      parser as never,
      secondController.signal,
    );
    firstController.abort(new Error("first caller cancelled"));
    await expect(first).rejects.toBeDefined();
    await expect(second).resolves.toMatchObject({ records: [{ sourceEventId: "event" }] });
  });

  it("resumes a long file from its bounded cursor across refreshes", async () => {
    const root = await mkdtemp(join(tmpdir(), "octant-history-resume-"));
    const file = join(root, "events.jsonl");
    const firstLine = JSON.stringify({ marker: "first" });
    const secondLine = JSON.stringify({ marker: "second" });
    await writeFile(file, `${firstLine}\n${secondLine}\n`);
    const parser = ({ line }: { readonly line: string }) => {
      const marker = JSON.parse(line).marker;
      return {
        sourceKind: "fixture",
        sourceInstallationId: "fixture-install",
        sourceSessionId: "fixture-session",
        sourceEventId: marker,
        providerKey: "fixture",
        modelId: "fixture",
        observedAt: "2026-09-09T12:00:00.000Z" as never,
        inputTokens: 1,
        outputTokens: 1,
      };
    };
    const options = {
      sourceKind: "fixture" as never,
      providerKey: "fixture",
      root,
      maxFileBytes: Buffer.byteLength(`${firstLine}\n`),
    };
    const first = await readLocalUsageHistory(options, request, parser as never);
    expect(first.records).toHaveLength(1);
    expect(first.coverage.status).toBe("partial");
    const second = await readLocalUsageHistory(options, request, parser as never);
    expect(second.records).toHaveLength(2);
    expect(second.records.map((record) => record.sourceEventId)).toEqual(["first", "second"]);
    expect(second.coverage.status).toBe("ready");
    expect(second.coverage.hasMore).toBe(false);
    const unchanged = await readLocalUsageHistory(options, request, parser as never);
    expect(unchanged.records).toHaveLength(2);
    expect(unchanged.coverage.scannedFileCount).toBe(0);
    expect(unchanged.coverage.status).toBe("ready");
  });

  it("prioritizes the newest files when a bounded file-count window applies", async () => {
    const root = await mkdtemp(join(tmpdir(), "octant-history-newest-"));
    const older = join(root, "older.jsonl");
    const newer = join(root, "newer.jsonl");
    await writeFile(older, JSON.stringify({ marker: "older" }));
    await writeFile(newer, JSON.stringify({ marker: "newer" }));
    await utimes(older, new Date("2026-09-01T00:00:00.000Z"), new Date("2026-09-01T00:00:00.000Z"));
    await utimes(newer, new Date("2026-09-09T00:00:00.000Z"), new Date("2026-09-09T00:00:00.000Z"));
    const parser = ({ line }: { readonly line: string }) => {
      const marker = JSON.parse(line).marker;
      return {
        sourceKind: "fixture",
        sourceInstallationId: "fixture-install",
        sourceSessionId: "fixture-session",
        sourceEventId: marker,
        providerKey: "fixture",
        modelId: "fixture",
        observedAt: "2026-09-09T12:00:00.000Z" as never,
        inputTokens: 1,
        outputTokens: 1,
      };
    };
    const result = await readLocalUsageHistory(
      { sourceKind: "fixture" as never, providerKey: "fixture", root, maxFiles: 1 },
      request,
      parser as never,
    );
    expect(result.records[0]?.sourceEventId).toBe("newer");
    expect(result.coverage.truncated).toBe(true);
    const next = await readLocalUsageHistory(
      { sourceKind: "fixture" as never, providerKey: "fixture", root, maxFiles: 1 },
      request,
      parser as never,
    );
    expect(next.records.map((record) => record.sourceEventId)).toEqual(["newer", "older"]);
    expect(next.coverage.status).toBe("ready");
  });

  it("retains the newest observed records when its cache bound evicts", async () => {
    const root = await mkdtemp(join(tmpdir(), "octant-history-cache-order-"));
    await writeFile(
      join(root, "events.jsonl"),
      ["old", "newest", "middle"].map((marker) => JSON.stringify({ marker })).join("\n"),
    );
    const observedAt: Record<string, string> = {
      old: "2026-09-01T00:00:00.000Z",
      middle: "2026-09-03T00:00:00.000Z",
      newest: "2026-09-09T00:00:00.000Z",
    };
    const parser = ({ line }: { readonly line: string }) => {
      const marker = JSON.parse(line).marker as string;
      return {
        sourceKind: "fixture",
        sourceInstallationId: "fixture-install",
        sourceSessionId: "fixture-session",
        sourceEventId: marker,
        providerKey: "fixture",
        modelId: "fixture",
        observedAt: observedAt[marker] as never,
        inputTokens: 1,
        outputTokens: 1,
      };
    };
    const result = await readLocalUsageHistory(
      { sourceKind: "fixture" as never, providerKey: "fixture", root, maxRecords: 2 },
      request,
      parser as never,
    );
    expect(result.records.map((record) => record.sourceEventId)).toEqual(["newest", "middle"]);
    expect(result.coverage.status).toBe("partial");
    expect(result.coverage.hasMore).toBe(false);
  });

  it("invalidates cached records when a file is replaced in place", async () => {
    const root = await mkdtemp(join(tmpdir(), "octant-history-replace-"));
    const file = join(root, "events.jsonl");
    const parser = ({ line }: { readonly line: string }) => {
      const marker = JSON.parse(line).marker;
      return {
        sourceKind: "fixture",
        sourceInstallationId: "fixture-install",
        sourceSessionId: "fixture-session",
        sourceEventId: marker,
        providerKey: "fixture",
        modelId: "fixture",
        observedAt: "2026-09-09T12:00:00.000Z" as never,
        inputTokens: 1,
        outputTokens: 1,
      };
    };
    const stable = join(root, "stable.jsonl");
    await writeFile(file, JSON.stringify({ marker: "old" }));
    await writeFile(stable, JSON.stringify({ marker: "stable" }));
    const options = { sourceKind: "fixture" as never, providerKey: "fixture", root, maxFiles: 2 };
    const first = await readLocalUsageHistory(options, request, parser as never);
    expect(first.records.map((record) => record.sourceEventId)).toEqual(
      expect.arrayContaining(["old", "stable"]),
    );
    await writeFile(file, "");
    const empty = await readLocalUsageHistory(options, request, parser as never);
    expect(empty.records.map((record) => record.sourceEventId)).toEqual(["stable"]);
    expect(empty.coverage.status).toBe("partial");
    expect(empty.coverage.hasMore).toBe(false);
    await writeFile(file, JSON.stringify({ marker: "new" }));
    const second = await readLocalUsageHistory(options, request, parser as never);
    expect(second.records.map((record) => record.sourceEventId)).toEqual(
      expect.arrayContaining(["new", "stable"]),
    );
    expect(second.coverage.status).toBe("partial");
    expect(second.coverage.hasMore).toBe(false);
  });

  it("keeps cached records when a small append extends the file", async () => {
    const root = await mkdtemp(join(tmpdir(), "octant-history-append-"));
    const file = join(root, "events.jsonl");
    const parser = ({ line }: { readonly line: string }) => {
      const marker = JSON.parse(line).marker;
      return {
        sourceKind: "fixture",
        sourceInstallationId: "fixture-install",
        sourceSessionId: "fixture-session",
        sourceEventId: marker,
        providerKey: "fixture",
        modelId: "fixture",
        observedAt: "2026-09-09T12:00:00.000Z" as never,
        inputTokens: 1,
        outputTokens: 1,
      };
    };
    await writeFile(file, JSON.stringify({ marker: "first" }));
    const options = { sourceKind: "fixture" as never, providerKey: "fixture", root };
    const first = await readLocalUsageHistory(options, request, parser as never);
    appendFileSync(file, `\n${JSON.stringify({ marker: "second" })}`);
    const second = await readLocalUsageHistory(options, request, parser as never);
    expect(first.records).toHaveLength(1);
    expect(second.records.map((record) => record.sourceEventId)).toEqual(["first", "second"]);
    expect(second.coverage.status).toBe("ready");
  });

  it("resumes a trailing partial JSON record after the file is appended", async () => {
    const root = await mkdtemp(join(tmpdir(), "octant-history-partial-append-"));
    const file = join(root, "events.jsonl");
    const parser = ({ line }: { readonly line: string }) => {
      const marker = JSON.parse(line).marker;
      return {
        sourceKind: "fixture",
        sourceInstallationId: "fixture-install",
        sourceSessionId: "fixture-session",
        sourceEventId: marker,
        providerKey: "fixture",
        modelId: "fixture",
        observedAt: "2026-09-09T12:00:00.000Z" as never,
        inputTokens: 1,
        outputTokens: 1,
      };
    };
    await writeFile(file, JSON.stringify({ marker: "first" }));
    const options = { sourceKind: "fixture" as never, providerKey: "fixture", root };
    await readLocalUsageHistory(options, request, parser as never);
    appendFileSync(file, `\n{"marker":"second`);
    const partial = await readLocalUsageHistory(options, request, parser as never);
    expect(partial.records.map((record) => record.sourceEventId)).toEqual(["first"]);
    expect(partial.coverage.hasMore).toBe(false);
    const unchanged = await readLocalUsageHistory(options, request, parser as never);
    expect(unchanged.records.map((record) => record.sourceEventId)).toEqual(["first"]);
    expect(unchanged.coverage.scannedFileCount).toBe(0);
    expect(unchanged.coverage.hasMore).toBe(false);
    appendFileSync(file, `"}`);
    const complete = await readLocalUsageHistory(options, request, parser as never);
    expect(complete.records.map((record) => record.sourceEventId)).toEqual(["first", "second"]);
    expect(complete.coverage.hasMore).toBe(false);
  });

  it("reports partial coverage for malformed input and does not follow symlinks", async () => {
    const root = await mkdtemp(join(tmpdir(), "octant-history-bounded-"));
    const outside = await mkdtemp(join(tmpdir(), "octant-history-outside-"));
    await writeFile(join(outside, "outside.jsonl"), "not-read\n");
    await symlink(join(outside, "outside.jsonl"), join(root, "linked.jsonl"));
    await writeFile(join(root, "partial.jsonl"), "{malformed}\n");
    const source = createClaudeLocalUsageHistorySource({ root });
    const result = await Effect.runPromise(source.read(request));
    expect(result.records).toEqual([]);
    expect(result.coverage.status).toBe("partial");
    expect(result.coverage.omittedRecordCount).toBeGreaterThan(0);
    const unchanged = await Effect.runPromise(source.read(request));
    expect(unchanged.coverage.status).toBe("partial");
    expect(unchanged.coverage.omittedRecordCount).toBe(result.coverage.omittedRecordCount);
    expect(unchanged.coverage.scannedFileCount).toBe(0);
  });

  it("counts Oh My Pi assistant and background usage once across copied sessions, separately from Pi", async () => {
    const root = await mkdtemp(join(tmpdir(), "octant-omp-history-"));
    const timestamp = "2026-09-09T10:00:02.000Z";
    const assistant = piAssistant("m1", timestamp, { input: 100, cacheRead: 40, cost: 0.25 });
    const side = JSON.stringify({
      type: "model_usage",
      id: "m2",
      timestamp,
      model: "tiny",
      usage: { input: 3, output: 4, cost: { total: 0.01 } },
    });
    for (const id of ["a", "b"])
      await writeFile(join(root, id + ".jsonl"), [piHeader(id), assistant, side].join("\n") + "\n");
    const source = createLocalUsageHistorySourceForDriver({
      driverKind: "oh-my-pi",
      home: root,
      piRoots: [root],
    });
    if (!source) throw new Error("Expected Oh My Pi local history.");
    expect(source.sourceKind).toBe("oh-my-pi");
    const { records } = await Effect.runPromise(source.read(request));
    expect(records).toHaveLength(2);
    expect(records).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          sourceKind: "oh-my-pi",
          providerKey: "oh-my-pi",
          inputTokens: 145,
          outputTokens: 20,
        }),
        expect.objectContaining({
          sourceKind: "oh-my-pi",
          providerKey: "oh-my-pi",
          inputTokens: 3,
          outputTokens: 4,
          modelId: "tiny",
        }),
      ]),
    );
    const pi = await Effect.runPromise(
      createPiLocalUsageHistorySource({ roots: [root] }).read(request),
    );
    expect(pi.records).toHaveLength(1);
    expect(records.map((entry) => entry.sourceEventId)).not.toContain(pi.records[0]?.sourceEventId);
  });

  it("reads Pi usage with Pi's own recorded cost", async () => {
    const people = await mkdtemp(join(tmpdir(), "octant-pi-person-"));
    const homes = await mkdtemp(join(tmpdir(), "octant-pi-homes-"));
    await mkdir(join(people, "--project--"), { recursive: true });
    await writeFile(
      join(people, "--project--", "2026-09-09T10-00-00-000Z_session-a.jsonl"),
      [
        piHeader("session-a"),
        piUser("u1"),
        piAssistant("m1", "2026-09-09T10:00:02.000Z", { input: 100, cacheRead: 40, cost: 0.25 }),
        JSON.stringify({ type: "model_change", id: "x", provider: "openai", modelId: "gpt" }),
      ].join("\n") + "\n",
    );
    const source = createPiLocalUsageHistorySource({ roots: [people, homes] });
    const result = await Effect.runPromise(source.read(request));
    expect(source.sourceKind).toBe("pi");
    expect(result.records).toHaveLength(1);
    expect(result.records[0]).toMatchObject({
      providerKey: "pi",
      sourceSessionId: "session-a",
      modelId: "claude-sonnet-4-5",
      inputTokens: 145,
      uncachedInputTokens: 100,
      cacheReadInputTokens: 40,
      cacheWriteInputTokens: 5,
      outputTokens: 20,
      cost: { amount: 0.25, currency: "USD", kind: "provider-recorded" },
    });
    expect(result.coverage.status).toBe("ready");
  });

  it("counts a Pi session the person continued in Octant once", async () => {
    const people = await mkdtemp(join(tmpdir(), "octant-pi-person-"));
    const homes = await mkdtemp(join(tmpdir(), "octant-pi-homes-"));
    await mkdir(join(homes, "instance-1", "sessions"), { recursive: true });
    const shared = piAssistant("m1", "2026-09-09T10:00:02.000Z", { input: 100, cost: 0.25 });
    await writeFile(
      join(people, "2026-09-09T10-00-00-000Z_session-a.jsonl"),
      [piHeader("session-a"), shared].join("\n") + "\n",
    );
    await writeFile(
      join(homes, "instance-1", "sessions", "octant-session.jsonl"),
      [
        piHeader("octant-session"),
        shared,
        piAssistant("m2", "2026-09-09T11:00:00.000Z", { input: 7, cost: 0.01 }),
      ].join("\n") + "\n",
    );
    const source = createPiLocalUsageHistorySource({ roots: [people, homes] });
    const result = await Effect.runPromise(source.read(request));
    expect(result.records.map((entry) => entry.uncachedInputTokens).sort()).toEqual([100, 7]);
    expect(result.coverage.acceptedRecordCount).toBe(2);
    expect(
      createLocalUsageHistorySourceForDriver({
        driverKind: "pi",
        home: people,
        piRoots: [people, homes],
      })?.sourceKind,
    ).toBe("pi");
  });

  it("marks Pi coverage partial when a usage entry is malformed", async () => {
    const people = await mkdtemp(join(tmpdir(), "octant-pi-person-"));
    await writeFile(
      join(people, "2026-09-09T10-00-00-000Z_session-a.jsonl"),
      [
        piHeader("session-a"),
        piAssistant("m1", "2026-09-09T10:00:02.000Z", { input: 100 }),
        JSON.stringify({
          type: "message",
          id: "m2",
          timestamp: "2026-09-09T10:00:03.000Z",
          message: { role: "assistant", model: "claude-sonnet-4-5", usage: { input: "many" } },
        }),
      ].join("\n") + "\n",
    );
    const result = await Effect.runPromise(
      createPiLocalUsageHistorySource({ roots: [people] }).read(request),
    );
    expect(result.records).toHaveLength(1);
    expect(result.coverage.status).toBe("partial");
    expect(result.coverage.omittedRecordCount).toBe(1);
  });

  it("reads OpenCode usage from its database with OpenCode's recorded cost", async () => {
    const root = await mkdtemp(join(tmpdir(), "octant-opencode-"));
    openCodeDatabase(join(root, "opencode.db"), [
      openCodeRow("r1", "ses_1", "assistant", {
        tokens: { input: 300, output: 20, reasoning: 5, cache: { read: 600, write: 10 } },
        cost: 0.42,
        model: { id: "claude-sonnet-4-5", providerID: "anthropic" },
        time: { created: Date.parse("2026-09-09T10:00:00.000Z") },
      }),
      openCodeRow("r2", "ses_1", "user", { text: "never read" }),
    ]);
    openCodeLegacyDatabase(join(root, "opencode-beta.db"), {
      role: "assistant",
      tokens: { input: 9, output: 1, reasoning: 0, cache: { read: 0, write: 0 } },
      cost: 0,
      modelID: "gpt-5",
      providerID: "openai",
      time: { created: Date.parse("2026-09-10T10:00:00.000Z") },
    });
    const source = createOpenCodeLocalUsageHistorySource({ dataDirectory: root });
    const result = await Effect.runPromise(source.read(request));
    expect(source.sourceKind).toBe("opencode");
    expect(result.records).toHaveLength(2);
    expect(result.records.find((entry) => entry.modelId === "claude-sonnet-4-5")).toMatchObject({
      providerKey: "opencode",
      sourceSessionId: "ses_1",
      inputTokens: 910,
      uncachedInputTokens: 300,
      cacheReadInputTokens: 600,
      cacheWriteInputTokens: 10,
      outputTokens: 25,
      reasoningTokens: 5,
      cost: { amount: 0.42, currency: "USD", kind: "provider-recorded" },
    });
    expect(result.coverage.status).toBe("ready");
  });

  it("counts a message an OpenCode fork copied once", async () => {
    const root = await mkdtemp(join(tmpdir(), "octant-opencode-"));
    const data = {
      tokens: { input: 300, output: 20, reasoning: 0, cache: { read: 0, write: 0 } },
      cost: 0.1,
      model: { id: "claude-sonnet-4-5", providerID: "anthropic" },
      time: { created: Date.parse("2026-09-09T10:00:00.000Z") },
    };
    openCodeDatabase(join(root, "opencode.db"), [
      openCodeRow("r1", "ses_source", "assistant", data),
      openCodeRow("r9", "ses_fork", "assistant", data),
    ]);
    const result = await Effect.runPromise(
      createOpenCodeLocalUsageHistorySource({ dataDirectory: root }).read(request),
    );
    expect(result.records).toHaveLength(1);
  });

  it("marks OpenCode coverage partial when a row is malformed or the database is locked", async () => {
    const root = await mkdtemp(join(tmpdir(), "octant-opencode-"));
    openCodeDatabase(join(root, "opencode.db"), [
      openCodeRow("r1", "ses_1", "assistant", {
        tokens: { input: 3, output: 2 },
        model: { id: "m" },
        time: { created: Date.parse("2026-09-09T10:00:00.000Z") },
      }),
      openCodeRow("r2", "ses_1", "assistant", { tokens: "broken" }),
    ]);
    await writeFile(join(root, "opencode-locked.db"), "");
    const source = createOpenCodeLocalUsageHistorySource({
      dataDirectory: root,
      readDatabase: (path, sql) => {
        if (path.endsWith("opencode-locked.db")) throw new Error("database is locked");
        const database = openSqlite(path);
        try {
          return database.prepare(sql).all();
        } finally {
          database.close();
        }
      },
    });
    const result = await Effect.runPromise(source.read(request));
    expect(result.records).toHaveLength(1);
    expect(result.coverage.status).toBe("partial");
    expect(result.coverage.omittedRecordCount).toBe(2);
  });

  it("reads a long OpenCode history in chunks and lets the host answer other work meanwhile", async () => {
    const root = await mkdtemp(join(tmpdir(), "octant-opencode-"));
    const start = Date.parse("2026-09-09T10:00:00.000Z");
    openCodeDatabase(
      join(root, "opencode.db"),
      Array.from({ length: 2_500 }, (_, index) =>
        openCodeRow(`r${String(index)}`, "ses_1", "assistant", {
          tokens: { input: index + 1, output: 1, reasoning: 0, cache: { read: 0, write: 0 } },
          model: { id: "m", providerID: "p" },
          time: { created: start + index * 1_000 },
        }),
      ),
    );
    let queries = 0;
    let turns = 0;
    const counting = setInterval(() => (turns += 1), 0);
    const result = await Effect.runPromise(
      createOpenCodeLocalUsageHistorySource({
        dataDirectory: root,
        readDatabase: (path, sql) => {
          queries += 1;
          const database = openSqlite(path);
          try {
            return database.prepare(sql).all();
          } finally {
            database.close();
          }
        },
      }).read(request),
    ).finally(() => clearInterval(counting));
    expect(result.records).toHaveLength(2_500);
    expect(result.coverage.status).toBe("ready");
    // One query for the tables, then three chunks of at most 1,000 rows.
    expect(queries).toBe(4);
    expect(turns).toBeGreaterThan(0);
  });

  it("gives each OpenCode table its own row cap, so one long table does not cut the next short", async () => {
    const root = await mkdtemp(join(tmpdir(), "octant-opencode-"));
    await writeFile(join(root, "opencode.db"), "");
    const start = Date.parse("2026-09-09T10:00:00.000Z");
    const total = { session_message: 100_500, message: 2_500 } as const;
    const offset = { session_message: 0, message: 10_000_000 } as const;
    const result = await Effect.runPromise(
      createOpenCodeLocalUsageHistorySource({
        dataDirectory: root,
        readDatabase: (_path, sql) => {
          if (sql.includes("sqlite_master"))
            return [{ name: "session_message" }, { name: "message" }];
          const table = sql.includes("FROM session_message") ? "session_message" : "message";
          // Rows numbered newest first; the keyset bound names the last rowid read.
          const after = /rowid < (\d+)/u.exec(sql)?.[1];
          const first = after === undefined ? total[table] : Number(after) - 1;
          return Array.from({ length: Math.max(0, Math.min(1_000, first)) }, (_, index) => {
            const rowId = first - index;
            return {
              rowId,
              sessionId: table,
              timeCreated: start + offset[table] + rowId,
              tokens: JSON.stringify({ input: 1, output: 1 }),
              modelID: "m",
              providerID: "p",
            };
          });
        },
      }).read(request),
    );
    const fromMessageTable = result.records.filter(
      (entry) => Date.parse(String(entry.observedAt)) > start + 10_000_000,
    );
    expect(fromMessageTable).toHaveLength(2_500);
    expect(result.coverage.status).not.toBe("ready");
  });

  it("reads an OpenCode message file only when it is a plain file of message size", async () => {
    const root = await mkdtemp(join(tmpdir(), "octant-opencode-"));
    const folder = join(root, "storage", "message", "ses_files");
    await mkdir(folder, { recursive: true });
    const message = (input: number) =>
      JSON.stringify({
        role: "assistant",
        sessionID: "ses_files",
        tokens: { input, output: 1, reasoning: 0, cache: { read: 0, write: 0 } },
        modelID: "m",
        providerID: "p",
        time: { created: Date.parse("2026-09-09T10:00:00.000Z") + input },
      });
    await writeFile(join(folder, "msg_1.json"), message(1));
    const outside = join(root, "outside.json");
    await writeFile(outside, message(2));
    await symlink(outside, join(folder, "msg_2.json"));
    await writeFile(join(folder, "msg_3.json"), `${message(3)}${" ".repeat(1024 * 1024)}`);
    const result = await Effect.runPromise(
      createOpenCodeLocalUsageHistorySource({ dataDirectory: root }).read(request),
    );
    expect(result.records.map((entry) => entry.uncachedInputTokens)).toEqual([1]);
    expect(result.coverage.status).toBe("partial");
  });

  it("keeps a local usage source for each Codex account", () => {
    const first = "11111111-1111-4111-8111-111111111111" as ProviderInstanceId;
    const second = "22222222-2222-4222-8222-222222222222" as ProviderInstanceId;
    const seen = new Set<string>();
    for (const instanceId of [first, second]) {
      seen.add(
        localUsageHistorySourceKey({
          driverKind: "codex",
          instanceId,
          sourceKind: "codex",
        }),
      );
    }
    expect(seen.size).toBe(2);
    expect(
      localUsageHistorySourceKey({
        driverKind: "opencode",
        instanceId: first,
        sourceKind: "opencode",
      }),
    ).toBe("opencode");
  });
});

function piHeader(id: string): string {
  return JSON.stringify({
    type: "session",
    version: 3,
    id,
    timestamp: "2026-09-09T10:00:00.000Z",
    cwd: "/project",
  });
}

function piUser(id: string): string {
  return JSON.stringify({
    type: "message",
    id,
    timestamp: "2026-09-09T10:00:01.000Z",
    message: { role: "user", content: "Hello", timestamp: 1 },
  });
}

function piAssistant(
  id: string,
  timestamp: string,
  usage: { readonly input: number; readonly cacheRead?: number; readonly cost?: number },
): string {
  return JSON.stringify({
    type: "message",
    id,
    parentId: null,
    timestamp,
    message: {
      role: "assistant",
      content: [{ type: "text", text: "Hi" }],
      provider: "anthropic",
      model: "claude-sonnet-4-5",
      usage: {
        input: usage.input,
        output: 20,
        cacheRead: usage.cacheRead ?? 0,
        cacheWrite: 5,
        totalTokens: usage.input + 25 + (usage.cacheRead ?? 0),
        ...(usage.cost === undefined ? {} : { cost: { total: usage.cost } }),
      },
      timestamp: Date.parse(timestamp),
    },
  });
}

function openCodeRow(
  id: string,
  sessionId: string,
  type: string,
  data: Readonly<Record<string, unknown>>,
): readonly [string, string, string, number, string] {
  const created =
    (data.time as { created?: number } | undefined)?.created ??
    Date.parse("2026-09-09T10:00:00.000Z");
  return [id, sessionId, type, created, JSON.stringify(data)];
}

function openCodeDatabase(
  path: string,
  rows: ReadonlyArray<readonly [string, string, string, number, string]>,
): void {
  const database = openSqlite(path);
  try {
    database.exec(
      "CREATE TABLE session_message (id TEXT PRIMARY KEY, session_id TEXT, type TEXT, seq INTEGER, time_created INTEGER, time_updated INTEGER, data TEXT)",
    );
    database.exec("CREATE TABLE credential (id TEXT, value TEXT)");
    const insert = database.prepare(
      "INSERT INTO session_message (id, session_id, type, seq, time_created, time_updated, data) VALUES (?, ?, ?, 0, ?, ?, ?)",
    );
    for (const [id, session, type, created, data] of rows)
      insert.run(id, session, type, created, created, data);
  } finally {
    database.close();
  }
}

function openCodeLegacyDatabase(path: string, data: Readonly<Record<string, unknown>>): void {
  const database = openSqlite(path);
  try {
    database.exec(
      "CREATE TABLE message (id TEXT PRIMARY KEY, session_id TEXT, time_created INTEGER, time_updated INTEGER, data TEXT)",
    );
    const created = (data.time as { created: number }).created;
    database
      .prepare(
        "INSERT INTO message (id, session_id, time_created, time_updated, data) VALUES (?, ?, ?, ?, ?)",
      )
      .run("msg_1", "ses_legacy", created, created, JSON.stringify(data));
  } finally {
    database.close();
  }
}
