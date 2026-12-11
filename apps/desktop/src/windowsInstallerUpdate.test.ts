import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  type AuthenticodeReport,
  createPackagedWindowsInstallerPort,
  createWindowsInstallerPort,
  isPortableExecutable,
  judgeAuthenticode,
  OCTANT_WINDOWS_PUBLISHER,
  parseAuthenticodeReport,
  readWindowsInstallLocation,
  runVerifiedInstaller,
  type WindowsInstallerFiles,
  windowsInstallDirectory,
} from "./windowsInstallerUpdate";

/** The smallest bytes Windows would call a PE image: `MZ`, a header offset, `PE\0\0`. */
function portableExecutable(body = "octant-setup"): Uint8Array {
  const bytes = Buffer.alloc(0x80 + body.length);
  bytes.write("MZ", 0, "latin1");
  bytes.writeUInt32LE(0x40, 0x3c);
  bytes.write("PE\0\0", 0x40, "latin1");
  bytes.write(body, 0x80, "latin1");
  return new Uint8Array(bytes);
}

function sha256(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

function memoryFiles(options: { readonly corruptOnDisk?: boolean } = {}) {
  const written = new Map<string, Uint8Array>();
  const removed: string[] = [];
  const files: WindowsInstallerFiles = {
    makePrivateDirectory: async () => "C:\\Users\\person\\AppData\\Local\\Temp\\octant-update-1",
    writeFile: async (path, bytes) => {
      written.set(path, options.corruptOnDisk === true ? new Uint8Array([0]) : bytes);
    },
    readFile: async (path) => {
      const bytes = written.get(path);
      if (bytes === undefined) throw new Error("missing");
      return bytes;
    },
    removeDirectory: async (path) => {
      removed.push(path);
      for (const key of written.keys()) if (key.startsWith(path)) written.delete(key);
    },
  };
  return { files, written, removed };
}

function installer(
  report: AuthenticodeReport | "throws",
  options: { readonly bytes?: Uint8Array; readonly corruptOnDisk?: boolean } = {},
) {
  const bytes = options.bytes ?? portableExecutable();
  const memory = memoryFiles(options);
  const launched: Array<{ readonly path: string; readonly args: ReadonlyArray<string> }> = [];
  const checked: string[] = [];
  const run = (expectedSha256 = sha256(bytes)) =>
    runVerifiedInstaller({
      bytes,
      expectedSha256,
      publisher: OCTANT_WINDOWS_PUBLISHER,
      files: memory.files,
      readSignature: async (path) => {
        checked.push(path);
        if (report === "throws") throw new Error("powershell missing");
        return report;
      },
      launch: async (path, args) => {
        launched.push({ path, args });
      },
    });
  return { run, launched, checked, ...memory };
}

const SIGNED_BY_OCTANT: AuthenticodeReport = {
  kind: "read",
  status: "Valid",
  publisher: "Henrik Øgård",
};

describe("Windows installer updates", () => {
  it("runs the verified installer silently and asks it to relaunch Octant", async () => {
    const { run, launched, checked } = installer(SIGNED_BY_OCTANT);

    expect(await run()).toEqual({ kind: "launched" });
    expect(checked).toHaveLength(1);
    expect(launched).toEqual([{ path: checked[0], args: ["/S", "/relaunch"] }]);
  });

  it("refuses bytes that do not match the signed hash before writing anything", async () => {
    const { run, launched, written, checked } = installer(SIGNED_BY_OCTANT);

    expect(await run("0".repeat(64))).toEqual({ kind: "corrupt" });
    expect(written.size).toBe(0);
    expect(checked).toHaveLength(0);
    expect(launched).toHaveLength(0);
  });

  it("refuses a signed download that is not a Windows program", async () => {
    const zip = new Uint8Array(Buffer.from("PK\u0003\u0004 not an installer"));
    const { run, launched, written } = installer(SIGNED_BY_OCTANT, { bytes: zip });

    expect(await run()).toEqual({ kind: "corrupt" });
    expect(written.size).toBe(0);
    expect(launched).toHaveLength(0);
  });

  it("checks the bytes it wrote, not only the ones it downloaded", async () => {
    const { run, launched, removed } = installer(SIGNED_BY_OCTANT, { corruptOnDisk: true });

    expect(await run()).toEqual({ kind: "corrupt" });
    expect(launched).toHaveLength(0);
    expect(removed).toHaveLength(1);
  });

  it("refuses an unsigned installer, removes it and never runs it", async () => {
    const { run, launched, written, removed } = installer({
      kind: "read",
      status: "NotSigned",
      publisher: null,
    });

    expect(await run()).toEqual({ kind: "untrusted-publisher", reason: "unsigned" });
    expect(launched).toHaveLength(0);
    expect(removed).toHaveLength(1);
    expect(written.size).toBe(0);
  });

  it("refuses an installer validly signed by another publisher", async () => {
    const { run, launched } = installer({
      kind: "read",
      status: "Valid",
      publisher: "Microsoft Windows",
    });

    expect(await run()).toEqual({ kind: "untrusted-publisher", reason: "other-publisher" });
    expect(launched).toHaveLength(0);
  });

  it("refuses Octant's name on a signature Windows does not accept", async () => {
    const { run, launched } = installer({
      kind: "read",
      status: "HashMismatch",
      publisher: OCTANT_WINDOWS_PUBLISHER,
    });

    expect(await run()).toEqual({ kind: "untrusted-publisher", reason: "invalid" });
    expect(launched).toHaveLength(0);
  });

  it("says the signature check could not run rather than blaming the publisher", async () => {
    const unreadable = installer({ kind: "unavailable" });
    expect(await unreadable.run()).toEqual({ kind: "check-unavailable" });
    expect(unreadable.launched).toHaveLength(0);

    const failing = installer("throws");
    expect(await failing.run()).toEqual({ kind: "check-unavailable" });
    expect(failing.launched).toHaveLength(0);
    expect(failing.removed).toHaveLength(1);
  });

  it("removes the verified installer again when Windows will not start it", async () => {
    const memory = memoryFiles();
    const bytes = portableExecutable();
    const result = await runVerifiedInstaller({
      bytes,
      expectedSha256: sha256(bytes),
      publisher: OCTANT_WINDOWS_PUBLISHER,
      files: memory.files,
      readSignature: async () => SIGNED_BY_OCTANT,
      launch: async () => {
        throw new Error("spawn EACCES");
      },
    });

    expect(result).toEqual({ kind: "launch-failed" });
    expect(memory.removed).toHaveLength(1);
  });

  it("stops the owned host only after digest and Authenticode checks pass, and before launching the installer", async () => {
    const order: string[] = [];
    const memory = memoryFiles();
    const bytes = portableExecutable();
    const result = await runVerifiedInstaller({
      bytes,
      expectedSha256: sha256(bytes),
      publisher: OCTANT_WINDOWS_PUBLISHER,
      files: memory.files,
      readSignature: async () => {
        order.push("read-signature");
        return SIGNED_BY_OCTANT;
      },
      beforeLaunch: async () => {
        order.push("stop-host");
      },
      launch: async (_path, args) => {
        order.push(`launch:${args.join(" ")}`);
      },
    });

    expect(result).toEqual({ kind: "launched" });
    expect(order).toEqual(["read-signature", "stop-host", "launch:/S /relaunch"]);
  });

  it("never stops the owned host when an unsigned or tampered installer is refused", async () => {
    let hostStopped = false;
    const memory = memoryFiles();
    const bytes = portableExecutable();
    const unsigned = await runVerifiedInstaller({
      bytes,
      expectedSha256: sha256(bytes),
      publisher: OCTANT_WINDOWS_PUBLISHER,
      files: memory.files,
      readSignature: async () => ({ kind: "read", status: "NotSigned", publisher: null }),
      beforeLaunch: async () => {
        hostStopped = true;
      },
      launch: async () => {
        throw new Error("Unsigned installer must not launch.");
      },
    });

    expect(unsigned).toEqual({ kind: "untrusted-publisher", reason: "unsigned" });
    expect(hostStopped).toBe(false);
    expect(memory.removed).toHaveLength(1);
  });

  it("removes the staged installer and never launches when stopping the host fails", async () => {
    const memory = memoryFiles();
    const bytes = portableExecutable();
    let launched = false;
    const result = await runVerifiedInstaller({
      bytes,
      expectedSha256: sha256(bytes),
      publisher: OCTANT_WINDOWS_PUBLISHER,
      files: memory.files,
      readSignature: async () => SIGNED_BY_OCTANT,
      beforeLaunch: async () => {
        throw new Error("host busy");
      },
      launch: async () => {
        launched = true;
      },
    });

    expect(result).toEqual({ kind: "host-stop-failed" });
    expect(launched).toBe(false);
    expect(memory.removed).toHaveLength(1);
  });

  it("releases the host-start hold and removes the staged installer if launching fails", async () => {
    const memory = memoryFiles();
    const bytes = portableExecutable();
    let released = false;
    const result = await runVerifiedInstaller({
      bytes,
      expectedSha256: sha256(bytes),
      publisher: OCTANT_WINDOWS_PUBLISHER,
      files: memory.files,
      readSignature: async () => SIGNED_BY_OCTANT,
      beforeLaunch: async () => () => {
        released = true;
      },
      launch: async () => {
        throw new Error("spawn EACCES");
      },
    });

    expect(result).toEqual({ kind: "launch-failed" });
    expect(released).toBe(true);
    expect(memory.removed).toHaveLength(1);
  });
});

describe("packaged Windows installer port wiring", () => {
  it("constructs the installer port only for packaged Windows builds and leaves macOS, Linux, and dev builds untouched", () => {
    const base = {
      productName: "Octant",
      quit: () => undefined,
    };
    expect(
      createPackagedWindowsInstallerPort({ ...base, platform: "darwin", packaged: true }),
    ).toBeUndefined();
    expect(
      createPackagedWindowsInstallerPort({ ...base, platform: "linux", packaged: true }),
    ).toBeUndefined();
    expect(
      createPackagedWindowsInstallerPort({ ...base, platform: "win32", packaged: false }),
    ).toBeUndefined();
    expect(
      createPackagedWindowsInstallerPort({ ...base, platform: "win32", packaged: true }),
    ).toBeDefined();
  });

  it("verifies location, digest, and Authenticode, stops the host, launches detached, and then quits", async () => {
    const localAppData = "C:\\Users\\person\\AppData\\Local";
    const installDir = windowsInstallDirectory(localAppData, "Octant");
    const bytes = portableExecutable("octant-0.4.0");
    const memory = memoryFiles();
    const order: string[] = [];
    const port = createWindowsInstallerPort({
      productName: "Octant",
      executablePath: `${installDir}\\Octant.exe`,
      environment: { LOCALAPPDATA: localAppData },
      exists: async (path) =>
        path.toLowerCase() === `${installDir}\\uninstall octant.exe`.toLowerCase(),
      files: memory.files,
      readSignature: async () => {
        order.push("verify-authenticode");
        return SIGNED_BY_OCTANT;
      },
      beforeLaunch: async () => {
        order.push("stop-host");
      },
      launch: async (_path, args) => {
        order.push(`launch:${args.join(" ")}`);
      },
      quit: () => {
        order.push("quit");
      },
    });

    expect(await port.locate()).toEqual({ kind: "installed", installDirectory: installDir });
    expect(await port.verifyAndRun(bytes, sha256(bytes))).toEqual({ kind: "launched" });
    expect(order).toEqual(["verify-authenticode", "stop-host", "launch:/S /relaunch", "quit"]);
  });

  it("defers installation without launching or quitting when work starts during Authenticode verification", async () => {
    const localAppData = "C:\\Users\\person\\AppData\\Local";
    const installDir = windowsInstallDirectory(localAppData, "Octant");
    const bytes = portableExecutable("octant-0.4.0");
    const memory = memoryFiles();
    let launched = false;
    let quitCalled = false;
    const port = createWindowsInstallerPort({
      productName: "Octant",
      executablePath: `${installDir}\\Octant.exe`,
      environment: { LOCALAPPDATA: localAppData },
      exists: async (path) =>
        path.toLowerCase() === `${installDir}\\uninstall octant.exe`.toLowerCase(),
      files: memory.files,
      readSignature: async () => SIGNED_BY_OCTANT,
      beforeLaunch: async () => ({
        kind: "wait",
        activeAgentCount: 1,
        activityUnconfirmed: false,
      }),
      launch: async () => {
        launched = true;
      },
      quit: () => {
        quitCalled = true;
      },
    });

    expect(await port.verifyAndRun(bytes, sha256(bytes))).toEqual({
      kind: "wait",
      activeAgentCount: 1,
      activityUnconfirmed: false,
    });
    expect(launched).toBe(false);
    expect(quitCalled).toBe(false);
    expect(memory.removed).toHaveLength(1);
  });

  it("refuses an unpacked QA archive copy without touching staging files or quitting", async () => {
    const bytes = portableExecutable("octant-0.4.0");
    const memory = memoryFiles();
    let quitCalled = false;
    const port = createWindowsInstallerPort({
      productName: "Octant",
      executablePath: "C:\\Users\\person\\Downloads\\Octant-win32-x64\\Octant.exe",
      environment: { LOCALAPPDATA: "C:\\Users\\person\\AppData\\Local" },
      exists: async () => true,
      files: memory.files,
      readSignature: async () => SIGNED_BY_OCTANT,
      launch: async () => {
        throw new Error("QA archive must not launch an installer.");
      },
      quit: () => {
        quitCalled = true;
      },
    });

    expect(await port.locate()).toEqual({ kind: "not-installed" });
    expect(await port.verifyAndRun(bytes, sha256(bytes))).toEqual({ kind: "not-installed" });
    expect(memory.written.size).toBe(0);
    expect(quitCalled).toBe(false);
  });
});

describe("judging a Windows signature", () => {
  it("trusts only a valid signature whose signer is exactly Octant's publisher", () => {
    expect(judgeAuthenticode(SIGNED_BY_OCTANT, OCTANT_WINDOWS_PUBLISHER)).toEqual({
      kind: "trusted",
    });
    expect(
      judgeAuthenticode(
        { kind: "read", status: "Valid", publisher: `${OCTANT_WINDOWS_PUBLISHER} Ltd` },
        OCTANT_WINDOWS_PUBLISHER,
      ),
    ).toEqual({ kind: "refused", reason: "other-publisher" });
    expect(
      judgeAuthenticode(
        { kind: "read", status: "Valid", publisher: OCTANT_WINDOWS_PUBLISHER.toUpperCase() },
        OCTANT_WINDOWS_PUBLISHER,
      ),
    ).toEqual({ kind: "refused", reason: "other-publisher" });
    expect(
      judgeAuthenticode({ kind: "read", status: "Valid", publisher: null }, "Henrik Øgård"),
    ).toEqual({ kind: "refused", reason: "other-publisher" });
  });

  it("reads the checker's report strictly", () => {
    expect(parseAuthenticodeReport('{"status":"Valid","publisher":"Henrik Øgård"}')).toEqual({
      kind: "read",
      status: "Valid",
      publisher: "Henrik Øgård",
    });
    expect(parseAuthenticodeReport('{"status":"NotSigned","publisher":null}')).toEqual({
      kind: "read",
      status: "NotSigned",
      publisher: null,
    });
    for (const unreadable of [
      "",
      "Valid",
      "[]",
      '{"status":"Valid"}',
      '{"status":1,"publisher":null}',
      '{"status":"Valid","publisher":"Henrik Øgård","extra":true}',
    ]) {
      expect(parseAuthenticodeReport(unreadable)).toEqual({ kind: "unavailable" });
    }
  });

  it("recognizes a Windows program by its headers, not its name", () => {
    expect(isPortableExecutable(portableExecutable())).toBe(true);
    const truncated = portableExecutable().slice(0, 0x42);
    expect(isPortableExecutable(truncated)).toBe(false);
    const wrongSignature = portableExecutable();
    wrongSignature[0x41] = 0x46;
    expect(isPortableExecutable(wrongSignature)).toBe(false);
    expect(isPortableExecutable(new Uint8Array(Buffer.from("MZ")))).toBe(false);
  });
});

describe("where an installed copy lives", () => {
  const localAppData = "C:\\Users\\person\\AppData\\Local";
  const installed = windowsInstallDirectory(localAppData, "Octant");
  const beside = (present: ReadonlyArray<string>) => async (path: string) =>
    present.some((entry) => entry.toLowerCase() === path.toLowerCase());

  it("offers updates only to the copy at the installer's own location with its uninstaller", async () => {
    expect(installed).toBe("C:\\Users\\person\\AppData\\Local\\Programs\\Octant");
    expect(
      await readWindowsInstallLocation({
        executablePath: `${installed}\\Octant.exe`,
        localAppData,
        productName: "Octant",
        exists: beside([`${installed}\\Uninstall Octant.exe`]),
      }),
    ).toEqual({ kind: "installed", installDirectory: installed });
  });

  it("accepts the folder in any letter case, as Windows does", async () => {
    expect(
      await readWindowsInstallLocation({
        executablePath: `${installed.toLowerCase()}\\octant.exe`,
        localAppData,
        productName: "Octant",
        exists: beside([`${installed}\\Uninstall Octant.exe`]),
      }),
    ).toMatchObject({ kind: "installed" });
  });

  it("refuses the unpacked QA archive, a copy without its uninstaller, and the other app", async () => {
    const exists = beside([`${installed}\\Uninstall Octant.exe`]);
    for (const executablePath of [
      "C:\\Users\\person\\Downloads\\Octant-win32-x64\\Octant.exe",
      `${installed}\\..\\Octant\\Octant.exe`,
      `${installed}\\resources\\Octant.exe`,
      `\\\\server\\share\\Programs\\Octant\\Octant.exe`,
      "Octant.exe",
    ]) {
      expect(
        await readWindowsInstallLocation({
          executablePath,
          localAppData,
          productName: "Octant",
          exists,
        }),
      ).toEqual({ kind: "not-installed" });
    }
    expect(
      await readWindowsInstallLocation({
        executablePath: `${installed}\\Octant.exe`,
        localAppData,
        productName: "Octant",
        exists: beside([]),
      }),
    ).toEqual({ kind: "not-installed" });
    expect(
      await readWindowsInstallLocation({
        executablePath: `${installed}\\Octant.exe`,
        localAppData,
        productName: "Octant Nightly",
        exists,
      }),
    ).toEqual({ kind: "not-installed" });
    expect(
      await readWindowsInstallLocation({
        executablePath: `${installed}\\Octant.exe`,
        localAppData: "relative\\Local",
        productName: "Octant",
        exists,
      }),
    ).toEqual({ kind: "not-installed" });
  });
});
