import { describe, expect, it } from "vitest";
import type { CommandOutcome, CommandRunner } from "./linkedSecretStores";
import { listOnePasswordBrowserCandidates } from "./onePasswordBrowserCandidates";

const personal = "P".repeat(26);
const work = "W".repeat(26);
const vault = { id: "v".repeat(26), name: "Private" };
const site = "https://login.example:8443";
const itemId = (n: number) => `item${String(n).padStart(22, "0")}`;
const login = (n: number, urls: ReadonlyArray<string>, extra: object = {}) => ({
  id: itemId(n),
  title: `Login ${n}`,
  version: 3,
  vault,
  category: "LOGIN",
  additional_information: "private-user@example.com",
  urls: urls.map((href, index) => ({ href, primary: index === 0 })),
  ...extra,
});
const exited = (stdout: string): CommandOutcome => ({
  kind: "exited",
  exitCode: 0,
  stdout,
  stderr: "",
});

function tool(answers: (args: ReadonlyArray<string>) => CommandOutcome): {
  readonly run: CommandRunner;
  readonly calls: Array<ReadonlyArray<string>>;
} {
  const calls: Array<ReadonlyArray<string>> = [];
  return {
    calls,
    run: async (_file, args) => {
      calls.push(args);
      return answers(args);
    },
  };
}

function accounts(
  items: Readonly<Record<string, ReadonlyArray<unknown>>>,
): (args: ReadonlyArray<string>) => CommandOutcome {
  return (args) => {
    if (args[0] === "account" && args[1] === "list")
      return exited(
        JSON.stringify(
          Object.keys(items).map((id) => ({
            url: "my.1password.com",
            email: "private-person@example.com",
            user_uuid: "U".repeat(26),
            account_uuid: id,
          })),
        ),
      );
    if (args[0] === "account" && args[1] === "get")
      return exited(
        JSON.stringify({ id: args[3], name: args[3] === personal ? "Personal" : "Work" }),
      );
    return exited(JSON.stringify(items[String(args[5])] ?? []));
  };
}

const options = (run: CommandRunner, env: NodeJS.ProcessEnv = {}) => ({
  executable: "/usr/local/bin/op",
  run,
  env,
  timeoutMs: 1000,
});

describe("listing saved logins for a Browser page", () => {
  it("lists only Login items saved for the page's exact site, by name and id, and nothing else an item holds", async () => {
    const { run, calls } = tool(
      accounts({
        [personal]: [
          login(1, [`${site}/sign-in`, "https://other.example"]),
          login(2, ["https://login.example"]),
          login(3, ["http://login.example:8443"]),
          login(4, ["https://other.example"]),
          login(5, ["login.example:8443"]),
          login(6, Array(9).fill(site)),
          login(7, [site], { category: "PASSWORD" }),
          { id: "not-an-id", title: "Odd", vault, category: "LOGIN", urls: [{ href: site }] },
        ],
        [work]: [login(8, [site], { vault: { id: "w".repeat(26), name: "Shared" } })],
      }),
    );
    const result = await listOnePasswordBrowserCandidates(site, options(run));
    expect(result).toEqual({
      status: "listed",
      truncated: false,
      candidates: [
        {
          item: { store: "onepassword", accountId: personal, vaultId: vault.id, itemId: itemId(1) },
          accountName: "Personal",
          vaultName: "Private",
          title: "Login 1",
        },
        {
          item: {
            store: "onepassword",
            accountId: work,
            vaultId: "w".repeat(26),
            itemId: itemId(8),
          },
          accountName: "Work",
          vaultName: "Shared",
          title: "Login 8",
        },
      ],
    });
    const text = JSON.stringify(result);
    expect(text).not.toContain("private");
    expect(text).not.toContain("other.example");
    // Ids alone reach the tool, each as its own argument, and one listing
    // answers each account: no item is read one by one.
    expect(calls).toEqual([
      ["account", "list", "--format", "json"],
      ["account", "get", "--account", personal, "--format", "json"],
      ["item", "list", "--categories", "Login", "--account", personal, "--format", "json"],
      ["account", "get", "--account", work, "--format", "json"],
      ["item", "list", "--categories", "Login", "--account", work, "--format", "json"],
    ]);
  });

  it("stops at twenty and says more exist", async () => {
    const { run } = tool(
      accounts({ [personal]: Array.from({ length: 25 }, (_, n) => login(n, [site])) }),
    );
    const result = await listOnePasswordBrowserCandidates(site, options(run));
    expect(result).toMatchObject({ status: "listed", truncated: true });
    expect(result.status === "listed" ? result.candidates.length : 0).toBe(20);
  });

  it("refuses a locked store, another authority, and output it cannot read", async () => {
    const locked = tool((args) =>
      args[1] === "list" && args[0] === "account"
        ? exited(JSON.stringify([{ account_uuid: personal }]))
        : { kind: "exited", exitCode: 1, stdout: "", stderr: "[ERROR] You are not signed in." },
    );
    expect(await listOnePasswordBrowserCandidates(site, options(locked.run))).toEqual({
      status: "locked",
    });
    const unused = tool(() => exited("[]"));
    expect(
      await listOnePasswordBrowserCandidates(
        site,
        options(unused.run, { OP_SERVICE_ACCOUNT_TOKEN: "fixture" }),
      ),
    ).toEqual({ status: "unavailable" });
    expect(
      await listOnePasswordBrowserCandidates("https://login.example/path", options(unused.run)),
    ).toEqual({ status: "unavailable" });
    expect(unused.calls).toEqual([]);
    const garbled = tool((args) =>
      args[0] === "account" && args[1] === "list" ? exited("{") : exited("[]"),
    );
    expect(await listOnePasswordBrowserCandidates(site, options(garbled.run))).toEqual({
      status: "unavailable",
    });
  });
});
