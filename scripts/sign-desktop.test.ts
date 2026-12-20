import { DESKTOP_NODE_RUNTIME_APP } from "../apps/desktop/src/runtimePaths";
import { packagedNativePath } from "./desktop-client-runtime";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { desktopIdentity } from "@octant/host-runtime";
import { describe, expect, it } from "vitest";
import {
  BUNDLED_LANGUAGE_SERVER_SIGNING_PATH,
  createArchiveArgv,
  createCodesignArgv,
  createNotarizationLogArgv,
  createNotarizeArgv,
  createStapleArgv,
  createVerifyArgv,
  ENTITLEMENTS_PATH,
  findMachOFiles,
  MANAGED_TOOLS_PATH,
  parseNotarizationSubmission,
  passkeyKeychainGroupFromProfile,
  requireSigned,
  resolveSigningCredentials,
  SANDBOX_SCOPE_SIGNING_PATH,
  signAndNotarizeDesktop,
  SIGNING_ORDER,
  FIDO_HELPER_SIGNING_PATH,
  SPEECH_HELPER_SIGNING_PATH,
} from "./sign-desktop";
import {
  PACKAGED_ARM64_FILES,
  PACKAGED_EXECUTABLE_FILES,
  REQUIRED_DARWIN_HELPER_FILES,
  resolvePackagePasskeys,
  signPackagedDesktop,
} from "./package-desktop";

const credentials = {
  OCTANT_SIGNING_IDENTITY: "Developer ID Application: Example (TEAMID1234)",
  OCTANT_NOTARY_PROFILE: "octant-notary",
  OCTANT_SIGNING_TEAM_ID: "TEAMID1234",
};

describe("resolveSigningCredentials", () => {
  it("reads the identity, notary profile, and team from the environment", () => {
    const resolution = resolveSigningCredentials(credentials);

    expect(resolution.kind).toBe("available");
    expect(resolution.kind === "available" ? resolution.credentials.teamId : undefined).toBe(
      "TEAMID1234",
    );
  });

  it("names exactly what is missing rather than failing vaguely", () => {
    const resolution = resolveSigningCredentials({
      OCTANT_SIGNING_IDENTITY: credentials.OCTANT_SIGNING_IDENTITY,
    });

    expect(resolution).toEqual({
      kind: "absent",
      missing: ["OCTANT_NOTARY_PROFILE", "OCTANT_SIGNING_TEAM_ID"],
    });
  });

  it("treats a blank secret as absent, not as a value", () => {
    // A secret that failed to load arrives as an empty string, and signing with
    // an empty identity would fail far later and less clearly.
    expect(resolveSigningCredentials({ ...credentials, OCTANT_NOTARY_PROFILE: "   " })).toEqual({
      kind: "absent",
      missing: ["OCTANT_NOTARY_PROFILE"],
    });
  });
});

describe("requireSigned", () => {
  it("is a declaration, never inferred from credentials being present", () => {
    // Otherwise a release would quietly become unsigned the day a secret failed
    // to load, which is the failure the flag exists to make loud.
    expect(requireSigned(credentials)).toBe(false);
    expect(requireSigned({ OCTANT_RELEASE_BUILD: "1" })).toBe(true);
    expect(requireSigned({ OCTANT_RELEASE_BUILD: "0" })).toBe(false);
  });
});

describe("signPackagedDesktop", () => {
  it("packages unsigned without credentials, and says which are missing", async () => {
    const run = async () => {
      throw new Error("nothing should be run without credentials");
    };

    const outcome = await signPackagedDesktop({
      repositoryRoot: "/repo",
      appPath: "/repo/out/Octant.app",
      environment: {},
      run,
      runForOutput: async () => {
        throw new Error("nothing should be run without credentials");
      },
    });

    expect(outcome).toEqual({
      kind: "unsigned",
      missing: ["OCTANT_SIGNING_IDENTITY", "OCTANT_NOTARY_PROFILE", "OCTANT_SIGNING_TEAM_ID"],
    });
  });

  it("refuses to finish a declared release build that cannot be signed", async () => {
    // An updater needs something to check a replacement against, so an unsigned
    // release is not a lesser release; it is one that cannot be updated.
    await expect(
      signPackagedDesktop({
        repositoryRoot: "/repo",
        appPath: "/repo/out/Octant.app",
        environment: { OCTANT_RELEASE_BUILD: "1" },
        run: async () => undefined,
        runForOutput: async () => ({ exitCode: 0, stdout: "", stderr: "" }),
      }),
    ).rejects.toThrow(/must be signed/);
  });

  it("signs, verifies, notarizes, and staples when credentials are present", async () => {
    const argv: string[][] = [];

    const outcome = await signPackagedDesktop({
      repositoryRoot: "/repo",
      appPath: "/repo/out/Octant.app",
      environment: { ...credentials, OCTANT_RELEASE_BUILD: "1" },
      run: async (command) => void argv.push([...command]),
      runForOutput: async (command) => {
        argv.push([...command]);
        return {
          exitCode: 0,
          stdout: JSON.stringify({ id: "submission-id", status: "Accepted" }),
          stderr: "",
        };
      },
    });

    expect(outcome.kind).toBe("signed");
    const commands = argv.map((entry) => `${entry[0]} ${entry[1] ?? ""}`.trim());
    expect(commands).toContain("/usr/bin/xcrun notarytool");
    expect(commands).toContain("/usr/bin/xcrun stapler");
    expect(commands).toContain("/usr/bin/ditto -c");
  });
});

describe("signAndNotarizeDesktop", () => {
  async function record(productName = "Octant") {
    const argv: string[][] = [];
    await signAndNotarizeDesktop({
      repositoryRoot: "/repo",
      appPath: `/repo/out/${productName}.app`,
      identity: desktopIdentity(productName === "Octant" ? "stable" : "nightly"),
      archivePath: "/repo/out/Octant-0.1.0-arm64.zip",
      credentials: { identity: "Developer ID", notaryProfile: "profile", teamId: "TEAM" },
      run: async (command) => void argv.push([...command]),
      runForOutput: async (command) => {
        argv.push([...command]);
        return {
          exitCode: 0,
          stdout: JSON.stringify({ id: "submission-id", status: "Accepted" }),
          stderr: "",
        };
      },
    });
    return argv;
  }

  it("signs Nightly's actual Electron helper bundles under its separate product name", async () => {
    const commands = await record("Octant Nightly");
    const targets = commands.filter((argv) => argv.includes("--sign")).map((argv) => argv.at(-1));
    expect(targets).toContain(
      "/repo/out/Octant Nightly.app/Contents/Frameworks/Octant Nightly Helper.app",
    );
    expect(targets).toContain(
      "/repo/out/Octant Nightly.app/Contents/Frameworks/Octant Nightly Helper (Renderer).app",
    );
    expect(targets.some((target) => target?.includes("/Octant Helper"))).toBe(false);
    expect(targets).toContain(
      "/repo/out/Octant Nightly.app/Contents/Resources/app.asar.unpacked/apps/desktop/node_modules/@trycua/cua-driver-darwin-arm64/cua_driver_node_runtime.node",
    );
    // Nightly carries the worker host tree and runtime as Octant does.
    expect(targets).toContain(
      "/repo/out/Octant Nightly.app/Contents/Resources/app/apps/server/node_modules/@typescript/typescript-darwin-arm64/lib/tsc",
    );
    expect(targets).toContain(
      "/repo/out/Octant Nightly.app/Contents/Frameworks/Octant Runtime.app",
    );
    expect(
      targets.indexOf("/repo/out/Octant Nightly.app/Contents/Frameworks/Octant Runtime.app"),
    ).toBeLessThan(targets.indexOf("/repo/out/Octant Nightly.app"));
    expect(
      targets.some((target) => target?.includes("/Resources/app.asar.unpacked/apps/server/")),
    ).toBe(false);
  });

  it("signs every nested payload before the bundle that contains them", async () => {
    // `codesign` seals a bundle including what is inside it, so a nested binary
    // signed afterwards would invalidate the outer seal.
    const argv = await record();
    const signed = argv
      .filter((command) => command[0] === "/usr/bin/codesign" && command.includes("--sign"))
      .map((command) => command[command.length - 1]);

    expect(signed[signed.length - 1]).toBe("/repo/out/Octant.app");
    expect(signed).toContain("/repo/out/Octant.app/Contents/Frameworks/Octant Runtime.app");
    expect(
      signed.indexOf("/repo/out/Octant.app/Contents/Frameworks/Octant Runtime.app"),
    ).toBeLessThan(signed.length - 1);
    for (const nested of SIGNING_ORDER) {
      expect(signed.indexOf(`/repo/out/Octant.app/${packagedNativePath(nested)}`)).toBeLessThan(
        signed.length - 1,
      );
    }
  });

  it("signs the helpers and native modules, not only the bundle", async () => {
    const argv = await record();
    const signed = argv.map((command) => command[command.length - 1] ?? "");

    for (const payload of [
      "Contents/Resources/native/octant-keychain-helper",
      "Contents/Resources/native/octant-code-file-helper",
      "Contents/Resources/native/octant-desktop-peer-status.node",
      "Contents/Resources/native/octant-browser-text-input.node",
      "Contents/Resources/native/octant-window-glass.node",
      "Contents/Resources/native/octant-device-helper",
      "Contents/Resources/app/apps/server/node_modules/node-pty/build/Release/spawn-helper",
    ]) {
      expect(signed).toContain(`/repo/out/Octant.app/${payload}`);
    }
  });

  it("signs every native file the app ships except the one its publisher signs", async () => {
    // Apple refused eight Nightly builds in a row because a new helper was
    // packaged and never added to the signing list.
    const argv = await record();
    const signed = argv
      .filter((command) => command[0] === "/usr/bin/codesign" && command.includes("--sign"))
      .map((command) => command[command.length - 1]);
    const publisherSigned = "native/cua-driver";

    const shipped = new Set<string>([
      ...PACKAGED_ARM64_FILES,
      ...REQUIRED_DARWIN_HELPER_FILES.map((file) =>
        file.slice("Octant.app/Contents/Resources/".length),
      ),
    ]);
    for (const file of shipped) {
      if (file === publisherSigned) continue;
      expect(signed).toContain(
        `/repo/out/Octant.app/${packagedNativePath(`Contents/Resources/${file}`)}`,
      );
    }
  });

  it.each([
    { helper: "sandbox", path: SANDBOX_SCOPE_SIGNING_PATH },
    { helper: "speech", path: SPEECH_HELPER_SIGNING_PATH },
    { helper: "fido", path: FIDO_HELPER_SIGNING_PATH },
  ])(
    "signs the $helper helper without Octant's entitlements before sealing the app",
    async ({ path }) => {
      const argv = await record();
      const signed = argv.filter(
        (command) => command[0] === "/usr/bin/codesign" && command.includes("--sign"),
      );
      const targets = signed.map((command) => command[command.length - 1]);
      const index = targets.indexOf(`/repo/out/Octant.app/${path}`);

      expect(index).toBeGreaterThanOrEqual(0);
      expect(index).toBeLessThan(targets.indexOf("/repo/out/Octant.app"));
      expect(signed[index]).toEqual(
        expect.arrayContaining(["--sign", "Developer ID", "--options", "runtime", "--timestamp"]),
      );
      expect(signed[index]).not.toContain("--entitlements");
    },
  );

  it("signs the bundled language server with the hardened runtime and no entitlements before sealing the app", async () => {
    // Notarization refuses an executable in the bundle that lacks a Developer
    // ID signature, the hardened runtime, or a timestamp.
    const argv = await record();
    const signed = argv.filter(
      (command) => command[0] === "/usr/bin/codesign" && command.includes("--sign"),
    );
    const targets = signed.map((command) => command[command.length - 1]);
    const languageServer = `/repo/out/Octant.app/${BUNDLED_LANGUAGE_SERVER_SIGNING_PATH}`;
    const index = targets.indexOf(languageServer);

    expect(index).toBeGreaterThanOrEqual(0);
    expect(index).toBeLessThan(targets.indexOf("/repo/out/Octant.app"));
    expect(signed[index]).toEqual(
      expect.arrayContaining(["--sign", "Developer ID", "--options", "runtime", "--timestamp"]),
    );
    expect(signed[index]).not.toContain("--entitlements");
    // The path signed is the one packaging ships and checks as executable.
    expect(PACKAGED_EXECUTABLE_FILES.map((path) => `Contents/Resources/${path}`)).toContain(
      BUNDLED_LANGUAGE_SERVER_SIGNING_PATH,
    );
  });

  it("signs the Electron framework's own libraries and helpers before sealing it, in both apps", async () => {
    // Electron 45 dropped libEGL and libGLESv2 and added app_shim_loader; the
    // 29 November 2026 Nightly failed to package because the signing list still
    // named the two that were gone.
    const app = join(await mkdtemp(join(tmpdir(), "octant-sign-")), "Octant.app");
    const runtime = join(app, DESKTOP_NODE_RUNTIME_APP);
    const machO = Buffer.from([0xcf, 0xfa, 0xed, 0xfe, 0, 0]);
    for (const bundle of [app, runtime]) {
      const version = join(bundle, "Contents/Frameworks/Electron Framework.framework/Versions/A");
      await mkdir(join(version, "Libraries"), { recursive: true });
      await mkdir(join(version, "Helpers"), { recursive: true });
      await writeFile(join(version, "Libraries/libffmpeg.dylib"), machO);
      await writeFile(join(version, "Libraries/libvk_swiftshader.dylib"), machO);
      await writeFile(join(version, "Libraries/vk_swiftshader_icd.json"), "{}\n");
      await writeFile(join(version, "Helpers/chrome_crashpad_handler"), machO);
      await writeFile(join(version, "Helpers/app_shim_loader"), machO);
    }
    try {
      const signed: string[][] = [];
      await signAndNotarizeDesktop({
        repositoryRoot: "/repo",
        appPath: app,
        archivePath: `${app}.zip`,
        credentials: { identity: "Developer ID", notaryProfile: "profile", teamId: "TEAM" },
        run: async (command) => {
          if (command.includes("--sign")) signed.push([...command]);
        },
        runForOutput: async () => ({
          exitCode: 0,
          stdout: JSON.stringify({ id: "submission-id", status: "Accepted" }),
          stderr: "",
        }),
      });
      const targets = signed.map((command) => command[command.length - 1] ?? "");

      for (const bundle of [app, runtime]) {
        const framework = join(bundle, "Contents/Frameworks/Electron Framework.framework");
        const sealed = targets.indexOf(framework);
        expect(sealed).toBeGreaterThanOrEqual(0);
        for (const payload of [
          "Libraries/libffmpeg.dylib",
          "Libraries/libvk_swiftshader.dylib",
          "Helpers/chrome_crashpad_handler",
          "Helpers/app_shim_loader",
        ]) {
          const index = targets.indexOf(join(framework, "Versions/A", payload));
          expect(index, payload).toBeGreaterThanOrEqual(0);
          expect(index, payload).toBeLessThan(sealed);
          expect(signed[index]).toEqual(
            expect.arrayContaining([
              "--sign",
              "Developer ID",
              "--timestamp",
              "--options",
              "runtime",
            ]),
          );
        }
      }
      expect(targets.some((target) => target.endsWith(".json"))).toBe(false);
      expect(targets.some((target) => /lib(EGL|GLESv2)\.dylib$/.test(target))).toBe(false);
    } finally {
      await rm(join(app, ".."), { recursive: true, force: true });
    }
  });

  it("verifies the finished bundle rather than trusting exit codes", async () => {
    const argv = await record();

    expect(argv.some((command) => command.includes("--verify"))).toBe(true);
  });

  it("waits for notarization instead of stapling a ticket that may not exist", async () => {
    const argv = await record();
    const notarize = argv.find((command) => command.includes("notarytool"));

    expect(notarize).toContain("--wait");
    const notarizeIndex = argv.findIndex((command) => command.includes("notarytool"));
    const stapleIndex = argv.findIndex((command) => command.includes("stapler"));
    expect(stapleIndex).toBeGreaterThan(notarizeIndex);
  });

  it("re-creates the published archive after the ticket is stapled", async () => {
    // The ticket lives inside the bundle, so an archive created before the
    // staple ships an app that has to reach Apple before it can launch.
    const argv = await record();
    const stapleIndex = argv.findIndex((command) => command.includes("stapler"));
    const archiveIndexes = argv
      .map((command, index) => ({ command, index }))
      .filter((entry) => entry.command[0] === "/usr/bin/ditto")
      .map((entry) => entry.index);

    expect(stapleIndex).toBeGreaterThanOrEqual(0);
    expect(archiveIndexes).toHaveLength(2);
    expect(archiveIndexes[archiveIndexes.length - 1]).toBeGreaterThan(stapleIndex);
  });

  it("prints Apple's issue log and refuses to staple a rejected submission", async () => {
    const argv: string[][] = [];

    await expect(
      signAndNotarizeDesktop({
        repositoryRoot: "/repo",
        appPath: "/repo/out/Octant.app",
        archivePath: "/repo/out/Octant-0.1.0-arm64.zip",
        credentials: { identity: "Developer ID", notaryProfile: "profile", teamId: "TEAM" },
        run: async (command) => void argv.push([...command]),
        runForOutput: async (command) => {
          argv.push([...command]);
          return {
            exitCode: 0,
            stdout: JSON.stringify({ id: "rejected-submission", status: "Invalid" }),
            stderr: "",
          };
        },
      }),
    ).rejects.toThrow(/notarization.*Invalid/i);

    expect(argv).toContainEqual(
      createNotarizationLogArgv({
        submissionId: "rejected-submission",
        notaryProfile: "profile",
      }),
    );
    expect(argv.some((command) => command.includes("stapler"))).toBe(false);
  });
});

describe("vendored managed-tool binaries", () => {
  async function appWithManagedTool(): Promise<string> {
    const app = join(await mkdtemp(join(tmpdir(), "octant-sign-")), "Octant.app");
    const tool = join(app, MANAGED_TOOLS_PATH, "serve-sim/dist");
    await mkdir(join(tool, "simcam"), { recursive: true });
    // A Mach-O header is all the scan reads; the rest of the file is irrelevant.
    await writeFile(
      join(tool, "simcam/serve-sim-camera-helper"),
      Buffer.from([0xcf, 0xfa, 0xed, 0xfe, 0, 0]),
    );
    await writeFile(
      join(tool, "simcam/libSimCameraInjector.dylib"),
      Buffer.from([0xca, 0xfe, 0xba, 0xbe, 0]),
    );
    await mkdir(join(tool, "native"), { recursive: true });
    await writeFile(join(tool, "native/fat64.node"), Buffer.from([0xca, 0xfe, 0xba, 0xbf, 0]));
    await writeFile(join(tool, "serve-sim.js"), "console.log('not a binary');\n");
    return app;
  }

  it("finds the binaries by content and leaves scripts alone", async () => {
    const app = await appWithManagedTool();
    try {
      const found = await findMachOFiles(join(app, MANAGED_TOOLS_PATH));
      expect(found.map((path) => path.slice(app.length + 1)).sort()).toEqual([
        `${MANAGED_TOOLS_PATH}/serve-sim/dist/native/fat64.node`,
        `${MANAGED_TOOLS_PATH}/serve-sim/dist/simcam/libSimCameraInjector.dylib`,
        `${MANAGED_TOOLS_PATH}/serve-sim/dist/simcam/serve-sim-camera-helper`,
      ]);
      expect(await findMachOFiles(join(app, "missing"))).toEqual([]);
    } finally {
      await rm(join(app, ".."), { recursive: true, force: true });
    }
  });

  it("signs a vendored helper with the hardened runtime and no entitlements before sealing the app", async () => {
    // Notarization rejected the preview build because these kept their
    // upstream ad-hoc signatures: no Developer ID, runtime, or timestamp.
    const app = await appWithManagedTool();
    try {
      const signed: string[][] = [];
      await signAndNotarizeDesktop({
        repositoryRoot: "/repo",
        appPath: app,
        archivePath: `${app}.zip`,
        credentials: { identity: "Developer ID", notaryProfile: "profile", teamId: "TEAM" },
        run: async (command) => {
          if (command.includes("--sign")) signed.push([...command]);
        },
        runForOutput: async () => ({
          exitCode: 0,
          stdout: JSON.stringify({ id: "submission-id", status: "Accepted" }),
          stderr: "",
        }),
      });
      const targets = signed.map((command) => command[command.length - 1]);
      const helper = join(app, MANAGED_TOOLS_PATH, "serve-sim/dist/simcam/serve-sim-camera-helper");
      expect(targets.indexOf(helper)).toBeGreaterThanOrEqual(0);
      expect(targets.indexOf(helper)).toBeLessThan(targets.indexOf(app));
      expect(signed[targets.indexOf(helper)]).toEqual(
        expect.arrayContaining(["runtime", "--timestamp"]),
      );
      // No JIT, unsigned-memory, or audio exceptions for a vendored helper.
      expect(signed[targets.indexOf(helper)]).not.toContain("--entitlements");
      expect(signed[targets.indexOf(app)]).toContain("--entitlements");
    } finally {
      await rm(join(app, ".."), { recursive: true, force: true });
    }
  });
});

describe("parseNotarizationSubmission", () => {
  it("requires a submission id and a terminal Apple status", () => {
    expect(
      parseNotarizationSubmission(JSON.stringify({ id: "submission-id", status: "Accepted" })),
    ).toEqual({ id: "submission-id", status: "Accepted" });
    expect(() => parseNotarizationSubmission('{"status":"Invalid"}')).toThrow(/submission id/i);
  });
});

describe("hardened runtime entitlements", () => {
  it("grants only what Octant cannot run without", async () => {
    const plist = await readFile(new URL(`../${ENTITLEMENTS_PATH}`, import.meta.url), "utf8");

    expect(plist).toContain("com.apple.security.cs.allow-jit");
    expect(plist).toContain("com.apple.security.cs.allow-unsigned-executable-memory");
    // An entitlement is a permanent widening of what the notarized build may
    // do; these two are the usual reflexive additions and neither is needed.
    expect(plist).not.toMatch(/<key>com\.apple\.security\.cs\.disable-library-validation<\/key>/);
    expect(plist).not.toMatch(
      /<key>com\.apple\.security\.cs\.allow-dyld-environment-variables<\/key>/,
    );
  });

  it("signs with the hardened runtime and a trusted timestamp", async () => {
    const argv = createCodesignArgv({
      identity: "Developer ID",
      target: "/repo/out/Octant.app",
      entitlements: "/repo/entitlements.plist",
    });

    // Notarization requires both; without the timestamp the signature stops
    // validating when the certificate expires.
    expect(argv).toContain("runtime");
    expect(argv).toContain("--timestamp");
  });

  it("archives with ditto so symlinks and metadata survive", () => {
    expect(createArchiveArgv({ appPath: "/a/Octant.app", archivePath: "/a/Octant.zip" })).toEqual([
      "/usr/bin/ditto",
      "-c",
      "-k",
      "--keepParent",
      "--sequesterRsrc",
      "/a/Octant.app",
      "/a/Octant.zip",
    ]);
    expect(createVerifyArgv("/a/Octant.app")).toContain("--strict");
    expect(createStapleArgv("/a/Octant.app")).toContain("staple");
    expect(createNotarizeArgv({ archivePath: "/a/Octant.zip", notaryProfile: "p" })).toContain(
      "--keychain-profile",
    );
    expect(createNotarizeArgv({ archivePath: "/a/Octant.zip", notaryProfile: "p" })).toContain(
      "json",
    );
  });
});

describe("passkey signing", () => {
  const repositoryRoot = fileURLToPath(new URL("..", import.meta.url));
  const teamId = "TEAMID1234";
  const group = `${teamId}.app.octant.desktop.webauthn`;
  const appPath = "/repo/out/Octant.app";

  /** A profile's entitlements as Apple issues them for Stable's App ID. */
  const issued = (entitlements: Record<string, unknown>) => ({
    "com.apple.application-identifier": `${teamId}.app.octant.desktop`,
    "com.apple.developer.team-identifier": teamId,
    ...entitlements,
  });

  /** Signs Stable through the packaging entry point and records every command. */
  async function sign(input: {
    readonly profile?: string;
    readonly profileEntitlements?: unknown;
    /** The profile's other fields as `plutil` prints them; a fitting Developer ID profile by default. */
    readonly profileFields?: Partial<
      Record<"ExpirationDate" | "Platform" | "ProvisionsAllDevices", string>
    >;
    /** The profile file's digest at each read; the same file by default. */
    readonly profileDigests?: ReadonlyArray<string>;
  }) {
    const digests = [...(input.profileDigests ?? [])];
    const argv: string[][] = [];
    const entitlementsFor = new Map<string, string>();
    const fields: Record<string, string> = {
      Entitlements: JSON.stringify(input.profileEntitlements ?? {}),
      ExpirationDate: "2027-12-09T10:00:00Z",
      Platform: '["OSX"]',
      ProvisionsAllDevices: "true",
      ...input.profileFields,
    };
    const run = async (command: ReadonlyArray<string>) => {
      argv.push([...command]);
      const flag = command.indexOf("--entitlements");
      const file = command[flag + 1];
      const target = command.at(-1);
      if (flag !== -1 && file !== undefined && target !== undefined)
        entitlementsFor.set(target, await readFile(file, "utf8"));
    };
    const runForOutput = async (command: ReadonlyArray<string>) => {
      argv.push([...command]);
      if (command[0] === "/usr/bin/shasum")
        return {
          exitCode: 0,
          stdout: `${digests.shift() ?? "a".repeat(64)}  ${command.at(-1)}\n`,
          stderr: "",
        };
      if (command[0] === "/usr/bin/plutil") {
        const value = fields[command[2] ?? ""];
        return value === undefined
          ? { exitCode: 1, stdout: "", stderr: "No value at that key path" }
          : { exitCode: 0, stdout: value, stderr: "" };
      }
      return {
        exitCode: 0,
        stdout: JSON.stringify({ id: "submission-id", status: "Accepted" }),
        stderr: "",
      };
    };
    const environment = {
      ...credentials,
      ...(input.profile === undefined
        ? {}
        : { OCTANT_PASSKEY_PROVISIONING_PROFILE: input.profile }),
    };
    // Packaging reads the profile once, before staging, and signing reuses it.
    const passkeys = await resolvePackagePasskeys({
      environment,
      identity: desktopIdentity("stable"),
      run,
      runForOutput,
      now: new Date("2026-12-09T00:00:00Z"),
    });
    const readsBeforeSigning = argv.length;
    const refusal = await signPackagedDesktop({
      repositoryRoot,
      appPath,
      environment,
      run,
      runForOutput,
      ...(passkeys === undefined ? {} : { passkeys }),
    }).then(
      () => undefined,
      (error: unknown) => error,
    );
    const base = await readFile(join(repositoryRoot, ENTITLEMENTS_PATH), "utf8");
    return {
      argv,
      entitlementsFor,
      base,
      passkeys,
      refusal,
      signingArgv: argv.slice(readsBeforeSigning),
    };
  }

  it("signs exactly as before when no passkey profile is given", async () => {
    const { argv, entitlementsFor, base } = await sign({});

    expect(argv.some((command) => command[0] === "/usr/bin/security")).toBe(false);
    expect(argv.some((command) => command[0] === "/bin/cp")).toBe(false);
    expect(
      argv.some(
        (command) =>
          command.includes("--entitlements") &&
          !command.includes(join(repositoryRoot, ENTITLEMENTS_PATH)),
      ),
    ).toBe(false);
    for (const text of entitlementsFor.values()) expect(text).toBe(base);
    expect(entitlementsFor.get(appPath)).toBe(base);
  });

  it("embeds the profile before signing the app and gives the Keychain group to the app alone", async () => {
    const { argv, entitlementsFor, base } = await sign({
      profile: "/secrets/octant.provisionprofile",
      profileEntitlements: issued({ "keychain-access-groups": [`${teamId}.*`] }),
    });

    const copy = argv.findIndex(
      (command) =>
        command[0] === "/bin/cp" &&
        command[1] === "/secrets/octant.provisionprofile" &&
        command[2] === `${appPath}/Contents/embedded.provisionprofile`,
    );
    const firstSignature = argv.findIndex((command) => command.includes("--sign"));
    expect(copy).toBeGreaterThan(-1);
    expect(copy).toBeLessThan(firstSignature);

    const app = entitlementsFor.get(appPath) ?? "";
    expect(app).toContain("<key>keychain-access-groups</key>");
    expect(app).toContain(`<string>${group}</string>`);
    expect(app).toContain(`<string>${teamId}.app.octant.desktop</string>`);
    expect(app).toContain("<key>com.apple.developer.team-identifier</key>");
    for (const key of [
      "com.apple.security.cs.allow-jit",
      "com.apple.security.cs.allow-unsigned-executable-memory",
      "com.apple.security.device.audio-input",
    ])
      expect(app).toContain(`<key>${key}</key>`);
    // Every nested payload keeps the shared file.
    for (const [target, text] of entitlementsFor) if (target !== appPath) expect(text).toBe(base);
  });

  it("signs with the passkey signing the manifest was staged from, without reading the profile again", async () => {
    const { signingArgv, passkeys, entitlementsFor } = await sign({
      profile: "/secrets/octant.provisionprofile",
      profileEntitlements: issued({ "keychain-access-groups": [group] }),
    });

    expect(passkeys?.keychainGroup).toBe(group);
    expect(signingArgv.some((command) => command[0] === "/usr/bin/security")).toBe(false);
    expect(signingArgv.some((command) => command[0] === "/usr/bin/plutil")).toBe(false);
    expect(signingArgv.some((command) => command[0] === "/bin/cp")).toBe(true);
    expect(entitlementsFor.get(appPath)).toContain(`<string>${group}</string>`);
  });

  it("refuses to embed a profile file that changed after packaging read it", async () => {
    const { refusal, signingArgv } = await sign({
      profile: "/secrets/octant.provisionprofile",
      profileEntitlements: issued({ "keychain-access-groups": [group] }),
      profileDigests: ["a".repeat(64), "b".repeat(64)],
    });

    expect(refusal).toBeInstanceOf(Error);
    expect(signingArgv.some((command) => command[0] === "/bin/cp")).toBe(false);
    expect(signingArgv.some((command) => command.includes("--sign"))).toBe(false);
  });

  it("keeps passkeys off for a profile that has expired, is for another platform, or is not a Developer ID profile", async () => {
    for (const profileFields of [
      { ExpirationDate: "2026-12-08T23:59:59Z" },
      { ExpirationDate: "not a date" },
      { Platform: '["iOS"]' },
      { ProvisionsAllDevices: "false" },
    ]) {
      const { argv, entitlementsFor, base, passkeys } = await sign({
        profile: "/secrets/octant.provisionprofile",
        profileEntitlements: issued({ "keychain-access-groups": [group] }),
        profileFields,
      });
      expect(passkeys).toBe(undefined);
      expect(argv.some((command) => command[0] === "/bin/cp")).toBe(false);
      expect(entitlementsFor.get(appPath)).toBe(base);
    }
  });

  it("gives Apple's browser passkey entitlement to the app alone, and only when the profile grants it", async () => {
    const entitlement = "<key>com.apple.developer.web-browser.public-key-credential</key>";
    const granted = await sign({
      profile: "/secrets/octant.provisionprofile",
      profileEntitlements: issued({
        "keychain-access-groups": [group],
        "com.apple.developer.web-browser.public-key-credential": true,
      }),
    });
    expect(granted.entitlementsFor.get(appPath)).toContain(entitlement);
    for (const [target, text] of granted.entitlementsFor)
      if (target !== appPath) expect(text).not.toContain(entitlement);

    for (const value of [false, "true", undefined]) {
      const withheld = await sign({
        profile: "/secrets/octant.provisionprofile",
        profileEntitlements: issued({
          "keychain-access-groups": [group],
          "com.apple.developer.web-browser.public-key-credential": value,
        }),
      });
      expect(withheld.entitlementsFor.get(appPath)).toContain("keychain-access-groups");
      expect(withheld.entitlementsFor.get(appPath)).not.toContain(entitlement);
    }
  });

  it("signs as before and names no Keychain group when the profile does not authorize it", async () => {
    for (const profileEntitlements of [
      {},
      issued({ "keychain-access-groups": ["OTHERTEAM1.*"] }),
      issued({ "keychain-access-groups": [`${teamId}.app.octant.desktop.other`] }),
      // A profile for another App ID would stop the signed app from launching.
      {
        "com.apple.application-identifier": `${teamId}.app.octant.desktop.nightly`,
        "com.apple.developer.team-identifier": teamId,
        "keychain-access-groups": [group],
      },
      {
        "com.apple.application-identifier": `${teamId}.app.octant.desktop`,
        "com.apple.developer.team-identifier": "OTHERTEAM1",
        "keychain-access-groups": [group],
      },
      { "keychain-access-groups": [group] },
    ]) {
      const { argv, entitlementsFor, base } = await sign({
        profile: "/secrets/octant.provisionprofile",
        profileEntitlements,
      });
      expect(argv.some((command) => command[0] === "/bin/cp")).toBe(false);
      expect(entitlementsFor.get(appPath)).toBe(base);
    }

    const app = { teamId, bundleId: "app.octant.desktop" };
    expect(
      passkeyKeychainGroupFromProfile(issued({ "keychain-access-groups": [group] }), app),
    ).toBe(group);
    expect(passkeyKeychainGroupFromProfile(issued({ "keychain-access-groups": ["*"] }), app)).toBe(
      group,
    );
    expect(
      passkeyKeychainGroupFromProfile(
        {
          "com.apple.application-identifier": `${teamId}.*`,
          "com.apple.developer.team-identifier": teamId,
          "keychain-access-groups": [group],
        },
        app,
      ),
    ).toBe(group);
    expect(
      passkeyKeychainGroupFromProfile(issued({ "keychain-access-groups": [group] }), {
        ...app,
        teamId: "team",
      }),
    ).toBe(undefined);
    expect(passkeyKeychainGroupFromProfile(issued({ "keychain-access-groups": group }), app)).toBe(
      undefined,
    );
    expect(passkeyKeychainGroupFromProfile(null, app)).toBe(undefined);
  });
});
