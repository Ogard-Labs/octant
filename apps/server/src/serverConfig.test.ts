import { chmodSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  parseCredentialBrokerConfig,
  parseCodeFileHelperPath,
  parseDesktopBridgeSecret,
  parseServerLaunchConfig,
  parseHostServiceMode,
  parseServerInstanceId,
  parseServerPort,
  parseTerminalLauncher,
} from "./serverConfig";

const directories: string[] = [];

afterEach(() => {
  for (const directory of directories.splice(0)) {
    rmSync(directory, { recursive: true, force: true });
  }
});

describe("parseCodeFileHelperPath", () => {
  it("keeps an absolute managed helper path optional", () => {
    expect(parseCodeFileHelperPath(undefined)).toBeUndefined();
    expect(
      parseCodeFileHelperPath("/Applications/Octant.app/Contents/Resources/native/helper"),
    ).toBe("/Applications/Octant.app/Contents/Resources/native/helper");
  });

  it.each(["", "relative/helper", "./helper", "../helper"])(
    "rejects a non-absolute helper path without echoing it: %s",
    (helperPath) => {
      expect(() => parseCodeFileHelperPath(helperPath)).toThrow(
        "OCTANT_CODE_FILE_HELPER_PATH must be an absolute path",
      );
      try {
        parseCodeFileHelperPath(helperPath);
      } catch (error) {
        expect(String(error)).not.toContain(helperPath || "never-match-empty");
      }
    },
  );
});

describe("parseTerminalLauncher", () => {
  const packagedMac = {
    packaged: true,
    platform: "darwin" as const,
    execPath: "/Users/person/Applications/Octant.app/Contents/MacOS/Octant",
  };

  it("lets a granted terminal read the launcher and the app runtime it starts with, and nothing else", () => {
    expect(parseTerminalLauncher(undefined, packagedMac)).toBeUndefined();
    expect(
      parseTerminalLauncher(
        "/Users/person/Applications/Octant.app/Contents/Resources/terminal-launcher",
        packagedMac,
      ),
    ).toEqual({
      directory: "/Users/person/Applications/Octant.app/Contents/Resources/terminal-launcher",
      readRoots: [
        "/Users/person/Applications/Octant.app/Contents/Resources/terminal-launcher",
        "/Users/person/Applications/Octant.app/Contents/MacOS/Octant",
        "/Users/person/Applications/Octant.app/Contents/Frameworks",
      ],
    });
  });

  it("grants only the fixed CLI and separate worker resources when its host runs under the nested worker", () => {
    const worker = {
      ...packagedMac,
      execPath:
        "/Users/person/Applications/Octant.app/Contents/Frameworks/Octant Runtime.app/Contents/MacOS/Octant Runtime",
    };
    const directory = "/Users/person/Applications/Octant.app/Contents/Resources/terminal-launcher";
    expect(parseTerminalLauncher(directory, worker)).toEqual({
      directory,
      readRoots: [
        directory,
        worker.execPath,
        "/Users/person/Applications/Octant.app/Contents/Frameworks/Octant Runtime.app/Contents/Frameworks",
      ],
    });
    expect(() =>
      parseTerminalLauncher("/different/Octant.app/Contents/Resources/terminal-launcher", worker),
    ).toThrow(/does not match/);
    expect(() =>
      parseTerminalLauncher(
        "/different/Octant.app/Contents/Resources/terminal-launcher",
        packagedMac,
      ),
    ).toThrow(/does not match/);
    expect(() =>
      parseTerminalLauncher(directory, { ...worker, execPath: "/usr/local/bin/node" }),
    ).toThrow(/does not match/);
  });

  it("refuses a relative folder, and any host that is not the packaged macOS app", () => {
    expect(() => parseTerminalLauncher("terminal-launcher", packagedMac)).toThrow(
      "OCTANT_TERMINAL_LAUNCHER_DIRECTORY must be an absolute path",
    );
    for (const runtime of [
      { ...packagedMac, packaged: false },
      { ...packagedMac, platform: "linux" as const },
    ]) {
      expect(() => parseTerminalLauncher("/opt/octant/terminal-launcher", runtime)).toThrow(
        "OCTANT_TERMINAL_LAUNCHER_DIRECTORY is only for the packaged macOS app",
      );
    }
  });

  it("gives no launcher for a folder that cannot be one PATH entry", () => {
    expect(
      parseTerminalLauncher(
        "/Users/person/a:b/Octant.app/Contents/Resources/terminal-launcher",
        packagedMac,
      ),
    ).toBeUndefined();
  });
});

describe("parseServerPort", () => {
  it("uses the Octant default and accepts a valid explicit port", () => {
    expect(parseServerPort(undefined)).toBe(13_773);
    expect(parseServerPort("4000")).toBe(4_000);
  });

  it.each(["0", "65536", "1.5", "not-a-port"])("rejects invalid port %s", (value) => {
    expect(() => parseServerPort(value)).toThrow(
      "OCTANT_SERVER_PORT must be an integer between 1 and 65535",
    );
  });
});

describe("parseDesktopBridgeSecret", () => {
  it("keeps a canonical 256-bit launch secret optional", () => {
    const secret = "A".repeat(43);
    expect(parseDesktopBridgeSecret(undefined)).toBeUndefined();
    expect(parseDesktopBridgeSecret(secret)).toBe(secret);
  });

  it.each(["", "short", "A".repeat(42), `${"A".repeat(42)}=`, `${"A".repeat(41)}+/`])(
    "rejects malformed launch secret without echoing it: %s",
    (secret) => {
      expect(() => parseDesktopBridgeSecret(secret)).toThrow("invalid");
      try {
        parseDesktopBridgeSecret(secret);
      } catch (error) {
        expect(String(error)).not.toContain(secret || "never-match-empty");
      }
    },
  );
});

describe("parseServerLaunchConfig", () => {
  it("resolves the host gh executable to a canonical absolute launch option", () => {
    const directory = mkdtempSync(join(tmpdir(), "octant-server-gh-"));
    directories.push(directory);
    const executable = join(directory, "gh");
    writeFileSync(executable, "#!/bin/sh\nexit 0\n", { mode: 0o700 });
    chmodSync(executable, 0o700);

    expect(parseServerLaunchConfig({ PATH: directory })).toMatchObject({
      ghExecutable: realpathSync(executable),
    });
  });

  it("does not resolve packaged gh from a non-system PATH directory", () => {
    const directory = mkdtempSync(join(tmpdir(), "octant-packaged-gh-"));
    directories.push(directory);
    const executable = join(directory, "gh");
    writeFileSync(executable, "#!/bin/sh\nexit 0\n", { mode: 0o700 });
    chmodSync(executable, 0o700);

    expect(
      parseServerLaunchConfig({ OCTANT_PACKAGED_RUNTIME: "1", PATH: directory }),
    ).not.toHaveProperty("ghExecutable");
  });

  it("does not let the retired development bootstrap flag select a host mode", () => {
    expect(
      parseServerLaunchConfig({
        OCTANT_PACKAGED_RUNTIME: "1",
        OCTANT_DEV_WEB_BOOTSTRAP: "1",
      }),
    ).not.toHaveProperty("developmentWebBootstrap");
  });

  it("propagates the launch-scoped desktop bridge secret into server startup options", () => {
    const secret = "A".repeat(43);

    expect(
      parseServerLaunchConfig({
        OCTANT_SERVER_PORT: "4000",
        OCTANT_SERVER_INSTANCE_ID: "11111111-1111-4111-8111-111111111111",
        OCTANT_DESKTOP_BRIDGE_SECRET: secret,
        OCTANT_CREDENTIAL_BROKER_TOKEN: "A".repeat(43),
        OCTANT_CREDENTIAL_BROKER_URL: "http://127.0.0.1:41000/",
        OCTANT_CODE_FILE_HELPER_PATH:
          "/Applications/Octant.app/Contents/Resources/native/octant-code-file-helper",
        OCTANT_PACKAGED_PROVIDER_SMOKE_CONTROL: "1",
        OCTANT_HOST_SERVICE_MODE: "desktop",
      }),
    ).toEqual({
      port: 4_000,
      instanceId: "11111111-1111-4111-8111-111111111111",
      desktopBridgeSecret: secret,
      credentialBrokerToken: "A".repeat(43),
      credentialBrokerUrl: "http://127.0.0.1:41000/",
      codeFileHelperPath:
        "/Applications/Octant.app/Contents/Resources/native/octant-code-file-helper",
      packagedProviderSmokeControl: true,
      hostServiceMode: "desktop",
    });
  });

  it("takes the speech helper only from the desktop app, at an absolute path", () => {
    const helper = "/Applications/Octant.app/Contents/Resources/native/octant-speech-helper";
    expect(
      parseServerLaunchConfig({
        OCTANT_HOST_SERVICE_MODE: "desktop",
        OCTANT_SPEECH_HELPER_PATH: helper,
      }),
    ).toMatchObject({ speechHelperPath: helper });
    for (const mode of ["foreground", "web", "service"]) {
      expect(
        parseServerLaunchConfig({
          OCTANT_HOST_SERVICE_MODE: mode,
          OCTANT_SPEECH_HELPER_PATH: helper,
        }),
      ).not.toHaveProperty("speechHelperPath");
    }
    expect(() =>
      parseServerLaunchConfig({
        OCTANT_HOST_SERVICE_MODE: "desktop",
        OCTANT_SPEECH_HELPER_PATH: "octant-speech-helper",
      }),
    ).toThrow("OCTANT_SPEECH_HELPER_PATH must be an absolute path");
  });

  it("enables packaged provider smoke control only for the exact harness flag", () => {
    expect(parseServerLaunchConfig({ OCTANT_PACKAGED_PROVIDER_SMOKE_CONTROL: "1" })).toMatchObject({
      packagedProviderSmokeControl: true,
    });
    expect(() =>
      parseServerLaunchConfig({ OCTANT_PACKAGED_PROVIDER_SMOKE_CONTROL: "true" }),
    ).toThrow("packaged provider smoke control is invalid");
  });

  it("omits optional launch authority when Electron did not provide it", () => {
    expect(parseServerLaunchConfig({})).toEqual({
      port: 13_773,
      hostServiceMode: "foreground",
    });
  });

  it("pins the packaged renderer to a file origin and development to the Vite origin", () => {
    expect(parseServerLaunchConfig({ OCTANT_PACKAGED_RUNTIME: "1" })).toMatchObject({
      allowedRendererHttpOrigin: null,
    });
    expect(parseServerLaunchConfig({ OCTANT_WEB_URL: "http://localhost:5173/" })).toMatchObject({
      allowedRendererHttpOrigin: "http://localhost:5173",
    });
    expect(parseServerLaunchConfig({})).not.toHaveProperty("allowedRendererHttpOrigin");
  });
});

describe("parseServerInstanceId", () => {
  it("keeps a canonical launch instance optional", () => {
    expect(parseServerInstanceId(undefined)).toBeUndefined();
    expect(parseServerInstanceId("11111111-1111-4111-8111-111111111111")).toBe(
      "11111111-1111-4111-8111-111111111111",
    );
  });

  it.each(["", "managed-instance", "11111111-1111-1111-1111-111111111111"])(
    "rejects a malformed launch instance without echoing it: %s",
    (instanceId) => {
      expect(() => parseServerInstanceId(instanceId)).toThrow("server instance id is invalid");
    },
  );
});

describe("parseHostServiceMode", () => {
  it("defaults to foreground and accepts exact entry-point modes", () => {
    expect(parseHostServiceMode(undefined)).toBe("foreground");
    expect(parseHostServiceMode("desktop")).toBe("desktop");
    expect(parseHostServiceMode("web")).toBe("web");
    expect(parseHostServiceMode("service")).toBe("service");
  });

  it.each(["", "run", "daemon", "FOREGROUND", "maintenance"])(
    "rejects an unrecognized launch mode: %s",
    (mode) => {
      expect(() => parseHostServiceMode(mode)).toThrow("host service mode is invalid");
    },
  );
});

describe("parseCredentialBrokerConfig", () => {
  it("keeps broker URL and launch token paired", () => {
    const token = "A".repeat(43);
    expect(parseCredentialBrokerConfig(undefined, undefined)).toBeUndefined();
    expect(parseCredentialBrokerConfig("http://127.0.0.1:41000/", token)).toEqual({
      url: "http://127.0.0.1:41000/",
      token,
    });
    expect(() => parseCredentialBrokerConfig("http://127.0.0.1:41000/", undefined)).toThrow(
      "must be configured together",
    );
    expect(() => parseCredentialBrokerConfig(undefined, token)).toThrow(
      "must be configured together",
    );
  });

  it.each([
    "https://127.0.0.1:41000/",
    "http://localhost:41000/",
    "http://127.0.0.1:41000/path",
    "http://127.0.0.1:41000/?debug=true",
    "http://user@127.0.0.1:41000/",
  ])("rejects an invalid broker URL without echoing it: %s", (url) => {
    const failure = (() => {
      try {
        parseCredentialBrokerConfig(url, "A".repeat(43));
      } catch (error) {
        return error;
      }
    })();
    expect(failure).toBeInstanceOf(Error);
    expect(String(failure)).not.toContain(url);
  });

  it("rejects a malformed token without echoing it", () => {
    const token = "private-malformed-token";
    expect(() => parseCredentialBrokerConfig("http://127.0.0.1:41000/", token)).toThrow("invalid");
    try {
      parseCredentialBrokerConfig("http://127.0.0.1:41000/", token);
    } catch (error) {
      expect(String(error)).not.toContain(token);
    }
  });
});

describe("Nightly renderer registration", () => {
  const environment = {
    OCTANT_PACKAGED_RUNTIME: "1",
    ELECTRON_RUN_AS_NODE: "1",
    OCTANT_HOST_SERVICE_MODE: "desktop",
    OCTANT_DESKTOP_PARENT_WATCH: "1",
    OCTANT_KEYCHAIN_SERVICE_FAMILY: "octant-nightly-test-data",
    OCTANT_SERVER_PORT: "13774",
    OCTANT_ARTIFACT_VERSION: "0.1.0-preview.20261230.1",
    OCTANT_DESKTOP_BRIDGE_SECRET: "A".repeat(43),
    OCTANT_WEB_URL: "http://127.0.0.1:5173",
  };
  const parse = (
    overrides: Record<string, string | undefined>,
    platform: NodeJS.Platform = "darwin",
  ) => parseServerLaunchConfig({ ...environment, ...overrides }, { platform, execPath: "/app" });

  it("enables only the packaged desktop test host and keeps the dev server closed", () => {
    for (const platform of ["darwin", "linux"] as const) {
      expect(parse({}, platform)).toMatchObject({
        nightlyWorktreePreview: true,
        allowedRendererHttpOrigin: null,
      });
    }
    expect(parse({}, "win32").nightlyWorktreePreview).toBeUndefined();
    for (const key of Object.keys(environment).filter((name) => name !== "OCTANT_WEB_URL")) {
      expect(parse({ [key]: undefined }).nightlyWorktreePreview, key).toBeUndefined();
    }
    for (const version of ["0.1.0", "0.1.0-candidate.20261230.1", "dev-preview.fake"]) {
      expect(parse({ OCTANT_ARTIFACT_VERSION: version }).nightlyWorktreePreview).toBeUndefined();
    }
    expect(
      parse({ OCTANT_KEYCHAIN_SERVICE_FAMILY: "octant" }).nightlyWorktreePreview,
    ).toBeUndefined();
  });
});
