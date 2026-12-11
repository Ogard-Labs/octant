import { describe, expect, it } from "vitest";
import { decodeCodeProjectFilePath } from "@octant/contracts";
import { decodeExtensionComponentQualifiedId } from "@octant/contracts/extensions";
import {
  attachDigestOf,
  fillAttachArguments,
  fillLaunchArguments,
  parseJsonWithComments,
} from "./codeDebugService";
import {
  createLiveDebugAttachTargetInspector,
  extractCandidateProgramPaths,
  isAttachPortEligible,
  isAttachProcessEligible,
  normalizeLoopbackAttachHost,
  parseLinuxProcNetTcp,
  parseLinuxProcStatus,
  parseLsofAttachListeners,
  parseLsofCwdAndExecutable,
  parsePidParentTable,
  parsePsProcessMeta,
} from "./debugAttachTargetInspector";

describe("reading a repository launch file", () => {
  it("reads JSON with comments and trailing commas, and leaves text inside strings alone", () => {
    expect(
      parseJsonWithComments(`﻿{
  // a line comment
  "url": "http://example.com/a,b", /* a block comment */
  "list": [1, 2,],
  "text": "has // no comment and a , ]",
}`),
    ).toEqual({ url: "http://example.com/a,b", list: [1, 2], text: "has // no comment and a , ]" });
  });

  it("reads an unterminated comment or broken JSON as nothing", () => {
    expect(parseJsonWithComments("{ /* never closed }")).toBeUndefined();
    expect(parseJsonWithComments("{ configurations: [] }")).toBeUndefined();
  });
});

describe("filling an adapter's launch body", () => {
  const values = {
    program: "/work/checkout/src/main.py",
    args: ["--port", "8080"],
    cwd: "/work/checkout",
    env: { MODE: "debug" },
    stopOnEntry: true,
    debugPort: 41_000,
  };

  it("replaces whole-value placeholders with the checked values and keeps every literal", () => {
    expect(
      fillLaunchArguments(
        {
          type: "python",
          program: "{{program}}",
          args: "{{args}}",
          cwd: "{{cwd}}",
          env: "{{env}}",
          stopOnEntry: "{{stopOnEntry}}",
          connect: { port: "{{debugPort}}", host: "127.0.0.1" },
          console: "internalConsole",
          list: ["{{cwd}}", 3, null],
        },
        values,
      ),
    ).toEqual({
      type: "python",
      program: "/work/checkout/src/main.py",
      args: ["--port", "8080"],
      cwd: "/work/checkout",
      env: { MODE: "debug" },
      stopOnEntry: true,
      connect: { port: 41_000, host: "127.0.0.1" },
      console: "internalConsole",
      list: ["/work/checkout", 3, null],
    });
  });

  it("keeps an environment entry named like an object's prototype as plain data", () => {
    const filled = fillLaunchArguments(
      { env: "{{env}}" },
      { ...values, env: JSON.parse('{"__proto__": "value"}') as Record<string, string> },
    );
    expect(JSON.stringify(filled)).toBe('{"env":{"__proto__":"value"}}');
    expect(Object.getPrototypeOf({})).toBe(Object.prototype);
  });
});

describe("filling an adapter's attach body and target inspection rules", () => {
  it("replaces attach placeholders cleanly and computes deterministic attach digests", () => {
    expect(
      fillAttachArguments(
        {
          type: "node",
          processId: "{{processId}}",
          connect: { host: "{{host}}", port: "{{port}}" },
          program: "{{program}}",
          cwd: "{{cwd}}",
          literal: "keep",
        },
        {
          processId: 4242,
          host: "127.0.0.1",
          port: 9229,
          program: "/work/checkout/src/server.js",
          cwd: "/work/checkout",
        },
      ),
    ).toEqual({
      type: "node",
      processId: 4242,
      connect: { host: "127.0.0.1", port: 9229 },
      program: "/work/checkout/src/server.js",
      cwd: "/work/checkout",
      literal: "keep",
    });

    const adapter = decodeExtensionComponentQualifiedId(
      "10000000-0000-4000-8000-000000000001/adapter",
    );
    const program = decodeCodeProjectFilePath("src/server.js");
    const first = attachDigestOf({ adapter, pid: 4242, program });
    const second = attachDigestOf({ adapter, pid: 4242, program });
    const withPort = attachDigestOf({ adapter, pid: 4242, program, port: 9229 });
    expect(first).toBe(second);
    expect(first).not.toBe(withPort);
  });

  it("accepts only loopback hosts for port attach", () => {
    expect(normalizeLoopbackAttachHost(undefined)).toBe("127.0.0.1");
    expect(normalizeLoopbackAttachHost("127.0.0.1")).toBe("127.0.0.1");
    expect(normalizeLoopbackAttachHost("::1")).toBe("::1");
    expect(normalizeLoopbackAttachHost("LOCALHOST")).toBe("localhost");
    for (const host of ["0.0.0.0", "::", "127.0.0.2", "192.168.1.10", "example.com", ""]) {
      expect(normalizeLoopbackAttachHost(host)).toBeUndefined();
    }
  });

  it("refuses Octant roots, descendants, server ancestors, PID <= 1, and mismatched UIDs", () => {
    const processTable = new Map<number, number>([
      [100, 1], // desktop app
      [200, 100], // octant server
      [201, 200], // provider runtime
      [202, 201], // provider grandchild
      [150, 100], // credential broker (child of desktop)
      [500, 1], // user's external terminal
      [501, 500], // user's checkout program
    ]);
    const octantRootPids = new Set([100, 200]);
    const octantServerPids = new Set([200]);

    const eligible = (pid: number, parentPid: number, uid = 501, realUid = 501) =>
      isAttachProcessEligible({
        currentUid: 501,
        process: {
          pid,
          parentPid,
          uid,
          realUid,
          executablePath: "/work/checkout/bin/app",
          commandLine: undefined,
          cwd: "/work/checkout",
        },
        processTable,
        octantRootPids,
        octantServerPids,
      });

    expect(eligible(501, 500)).toBe(true);
    expect(eligible(1, 0)).toBe(false);
    expect(eligible(100, 1)).toBe(false);
    expect(eligible(200, 100)).toBe(false);
    expect(eligible(201, 200)).toBe(false);
    expect(eligible(202, 201)).toBe(false);
    expect(eligible(150, 100)).toBe(false);
    expect(eligible(501, 500, 0, 0)).toBe(false);
    expect(eligible(501, 500, 501, 502)).toBe(false);
    // Even if octantRootPids omitted the desktop parent, the server-ancestor check still refuses it.
    expect(
      isAttachProcessEligible({
        currentUid: 501,
        process: {
          pid: 100,
          parentPid: 1,
          uid: 501,
          realUid: 501,
          executablePath: "/Applications/Octant.app/Contents/MacOS/Octant",
          commandLine: undefined,
          cwd: "/",
        },
        processTable,
        octantRootPids: new Set([200]),
        octantServerPids: new Set([200]),
      }),
    ).toBe(false);
  });

  it("refuses Octant ports, other-user listeners, and multi-PID port bindings", () => {
    expect(
      isAttachPortEligible({
        port: 9229,
        currentUid: 501,
        targetPid: 501,
        listeners: [{ pid: 501, uid: 501, port: 9229, bindAddress: "127.0.0.1" }],
        octantListeningPorts: new Set([13_773]),
      }),
    ).toBe(true);
    expect(
      isAttachPortEligible({
        port: 13_773,
        currentUid: 501,
        targetPid: 501,
        listeners: [{ pid: 501, uid: 501, port: 13_773, bindAddress: "127.0.0.1" }],
        octantListeningPorts: new Set([13_773]),
      }),
    ).toBe(false);
    expect(
      isAttachPortEligible({
        port: 9229,
        currentUid: 501,
        targetPid: 501,
        listeners: [{ pid: 501, uid: 0, port: 9229, bindAddress: "127.0.0.1" }],
        octantListeningPorts: new Set(),
      }),
    ).toBe(false);
    expect(
      isAttachPortEligible({
        port: 9229,
        currentUid: 501,
        targetPid: 501,
        listeners: [
          { pid: 501, uid: 501, port: 9229, bindAddress: "127.0.0.1" },
          { pid: 502, uid: 501, port: 9229, bindAddress: "::1" },
        ],
        octantListeningPorts: new Set(),
      }),
    ).toBe(false);
  });

  it("extracts script paths for known runtimes while refusing inline code and non-interpreters", () => {
    expect(
      extractCandidateProgramPaths({
        pid: 501,
        parentPid: 500,
        uid: 501,
        executablePath: "/usr/local/bin/node",
        commandLine: ["/usr/local/bin/node", "--inspect=127.0.0.1:9229", "src/server.js"],
        cwd: "/work/checkout",
      }),
    ).toEqual(["/usr/local/bin/node", "/work/checkout/src/server.js"]);

    expect(
      extractCandidateProgramPaths({
        pid: 502,
        parentPid: 500,
        uid: 501,
        executablePath: "/usr/bin/python3",
        commandLine: ["python3", "-m", "debugpy", "--listen", "127.0.0.1:5678", "app.py"],
        cwd: "/work/checkout",
      }),
    ).toEqual(["/usr/bin/python3", "/work/checkout/app.py"]);

    // Inline code (-e / -c) and non-interpreters (cat / sh) never turn an argument into a checkout program.
    expect(
      extractCandidateProgramPaths({
        pid: 503,
        parentPid: 500,
        uid: 501,
        executablePath: "/usr/local/bin/node",
        commandLine: ["node", "-e", "while(true){}", "/work/checkout/src/server.js"],
        cwd: "/work/checkout",
      }),
    ).toEqual(["/usr/local/bin/node"]);

    expect(
      extractCandidateProgramPaths({
        pid: 504,
        parentPid: 500,
        uid: 501,
        executablePath: "/usr/bin/python3",
        commandLine: ["python3", "-uc", "import time", "/work/checkout/app.py"],
        cwd: "/work/checkout",
      }),
    ).toEqual(["/usr/bin/python3"]);

    expect(
      extractCandidateProgramPaths({
        pid: 505,
        parentPid: 500,
        uid: 501,
        executablePath: "/bin/cat",
        commandLine: ["/bin/cat", "/work/checkout/src/server.js"],
        cwd: "/work/checkout",
      }),
    ).toEqual(["/bin/cat"]);

    // Recovers script paths containing spaces from macOS space-joined ps output.
    expect(
      extractCandidateProgramPaths({
        pid: 506,
        parentPid: 500,
        uid: 501,
        executablePath: "/usr/local/bin/node",
        commandLine: ["/usr/local/bin/node", "/work/My", "Repo/src/server.js", "--port", "3000"],
        rawCommandLine: "/usr/local/bin/node /work/My Repo/src/server.js --port 3000",
        cwd: "/work/My Repo",
      }),
    ).toContain("/work/My Repo/src/server.js");
  });

  it("parses macOS and Linux process and listener outputs cleanly and fails closed on missing tools", async () => {
    expect(parsePsProcessMeta("  4242   500   501   501\n", 4242)).toEqual({
      parentPid: 500,
      uid: 501,
      realUid: 501,
    });
    expect(parsePidParentTable("   1 0\n 500 1\n 4242 500\n")).toEqual(
      new Map([
        [1, 0],
        [500, 1],
        [4242, 500],
      ]),
    );
    expect(
      parseLsofCwdAndExecutable(
        "p4242\nfcwd\nn/work/checkout\nftxt\nn/usr/local/bin/node\nftxt\nn/usr/lib/dyld\n",
      ),
    ).toEqual({ cwd: "/work/checkout", executablePath: "/usr/local/bin/node" });
    expect(parseLsofAttachListeners("p4242\ncnode\nu501\nn127.0.0.1:9229\n")).toEqual([
      { pid: 4242, uid: 501, port: 9229, bindAddress: "127.0.0.1" },
    ]);
    expect(parseLinuxProcStatus("Name:\tnode\nPPid:\t500\nUid:\t1000\t1000\t1000\t1000\n")).toEqual(
      { parentPid: 500, realUid: 1000, effectiveUid: 1000 },
    );
    expect(
      parseLinuxProcNetTcp(
        "  sl  local_address rem_address   st tx_queue rx_queue tr tm->when retrnsmt   uid  timeout inode\n   0: 0100007F:240D 00000000:0000 0A 00000000:00000000 00:00000000 00000000  1000        0 998877\n",
        false,
        9229,
      ),
    ).toEqual([{ bindAddress: "127.0.0.1", uid: 1000, inode: "998877" }]);

    // Linux inspector fallback when lsof is absent uses /proc/net/tcp and fails closed on other UIDs.
    const linuxInspector = createLiveDebugAttachTargetInspector({
      platform: "linux",
      currentUid: 1000,
      execute: async (command) => {
        if (command === "lsof") {
          const err = Object.assign(new Error("not found"), { code: "ENOENT" });
          throw err;
        }
        return " 500 1\n 4242 500\n";
      },
      readFile: async (path) => {
        if (path === "/proc/net/tcp") {
          return "  sl local_address rem_address st tx rx tr tm retrnsmt uid timeout inode\n   0: 0100007F:240D 00000000:0000 0A 0:0 0:0 0 0 0 998877\n";
        }
        throw Object.assign(new Error("missing"), { code: "ENOENT" });
      },
      readdir: async () => [],
      readlink: async () => "",
    });
    expect(await linuxInspector.inspectLoopbackPort("127.0.0.1", 9229)).toEqual({
      status: "prohibited",
    });
  });
});
