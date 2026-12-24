import { strictEqual } from "node:assert";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";

const helpers = import.meta.dirname;
const root = resolve(helpers, "../..");
const source = join(root, "apps/mobile");
const packageId = "app.octant.mobile.rehearsal";

const env = {
  PATH: process.env.PATH,
  HOME: process.env.HOME,
  TMPDIR: process.env.TMPDIR,
  JAVA_HOME: process.env.JAVA_HOME,
  GRADLE_USER_HOME: process.env.GRADLE_USER_HOME,
  ANDROID_HOME: process.env.ANDROID_HOME,
  ANDROID_SDK_ROOT: process.env.ANDROID_SDK_ROOT,
  CI: "1",
  EXPO_NO_TELEMETRY: "1",
  EXPO_NO_DOTENV: "1",
  EXPO_OFFLINE: "1",
  NODE_ENV: "production",
  OCTANT_MOBILE_PUSH: "0",
};

// Only tracked phone sources enter this tree. Leave any developer's generated
// project, configuration, credentials and normal demo factory alone.
function stage(app: string) {
  const files = execFileSync("git", ["ls-files", "-z"], { cwd: source, encoding: "utf8" });
  for (const file of files.split("\0").filter(Boolean)) {
    mkdirSync(dirname(join(app, file)), { recursive: true });
    copyFileSync(join(source, file), join(app, file));
  }
  const config = join(app, "app.config.ts");
  writeFileSync(
    config,
    readFileSync(config, "utf8")
      .replace(
        'const androidPackage = "app.octant.mobile"',
        `const androidPackage = "${packageId}"`,
      )
      .replace("blockedPermissions: [", 'blockedPermissions: ["android.permission.INTERNET",'),
  );
  const factory = "offlineMobileDemo.android.ts";
  copyFileSync(join(helpers, factory), join(app, "src/demo", factory));
  const expo = (...args: string[]) =>
    execFileSync("node", [join(root, "node_modules/expo/bin/cli"), ...args], {
      cwd: app,
      env,
      stdio: "inherit",
      timeout: 600_000,
    });
  expo(
    "prebuild",
    "--platform",
    "android",
    "--no-install",
    "--skip-dependency-update",
    "react,react-native,expo,react-native-web",
  );
  const release = join(app, "android/app/src/release");
  mkdirSync(join(release, "java"), { recursive: true });
  copyFileSync(join(helpers, "HostUpdatesTest.java"), join(release, "java/HostUpdatesTest.java"));
  writeFileSync(
    join(release, "AndroidManifest.xml"),
    `<manifest xmlns:android="http://schemas.android.com/apk/res/android">
  <instrumentation android:name="${packageId}.HostUpdatesTest" android:targetPackage="${packageId}" />
</manifest>`,
    { flag: "wx" },
  );
  return expo;
}

interface Emulator {
  readonly serial: string;
  readonly avd: string;
}

export function target(args: ReadonlyArray<string>): Emulator | undefined {
  const [serial, avd] = args;
  if (args.length === 1 && serial === "--bundle-only") return undefined;
  if (
    args.length !== 2 ||
    !serial ||
    !avd ||
    !/^emulator-[0-9]+$/.test(serial) ||
    !/^[A-Za-z0-9_.-]+$/.test(avd)
  )
    throw new Error("Specify the serial and name of a disposable Android emulator.");
  return { serial, avd };
}

type Adb = (...args: string[]) => string;

export function rehearse({ serial, avd }: Emulator, apk: string, adb: Adb) {
  const run = (...args: string[]) => adb("-s", serial, ...args).trim();
  function verifyTarget() {
    if (
      (run("shell", "getprop", "ro.boot.qemu") !== "1" &&
        run("shell", "getprop", "ro.kernel.qemu") !== "1") ||
      run("shell", "getprop", "ro.boot.qemu.avd_name") !== avd
    )
      throw new Error("The selected emulator does not match the disposable AVD.");
  }
  verifyTarget();
  if (run("shell", "pm", "list", "packages", "-u", packageId))
    throw new Error("The rehearsal package already exists. Use a fresh AVD.");
  if (!run("install", "-R", apk).endsWith("Success")) throw new Error("Installation failed.");
  try {
    const output = run("shell", "am", "instrument", "-w", "-r", packageId + "/.HostUpdatesTest");
    if (
      !/^INSTRUMENTATION_RESULT: octant=passed$/m.test(output) ||
      !/^INSTRUMENTATION_CODE: -1$/m.test(output)
    )
      throw new Error("Android host update rehearsal failed.\n" + output);
    return output;
  } finally {
    verifyTarget();
    strictEqual(run("uninstall", packageId), "Success", "Rehearsal cleanup failed.");
  }
}

// The wrapper can download its own distribution before Gradle sees --offline.
// Run the exact cached distribution directly, including on the first build.
export function cachedGradle(properties: string, home: string): string {
  const url = /^distributionUrl=(.+)$/m.exec(properties)?.[1]?.trim().replace("\\:", ":");
  const archive =
    url &&
    /^https:\/\/services\.gradle\.org\/distributions\/(gradle-(\d+(?:\.\d+)+)-(?:bin|all))\.zip$/.exec(
      url,
    );
  if (!url || !archive || !archive[1] || !archive[2])
    throw new Error("Unrecognized Android Gradle distribution.");
  // Gradle's wrapper cache names directories by the base-36 MD5 of the URL.
  const key = BigInt("0x" + createHash("md5").update(url).digest("hex")).toString(36);
  const cache = resolve(home, "wrapper/dists", archive[1], key);
  const gradle = join(cache, "gradle-" + archive[2], "bin/gradle");
  if (!existsSync(join(cache, archive[1] + ".zip.ok")) || !existsSync(gradle))
    throw new Error("Offline Android build requires a cached " + archive[1] + " distribution.");
  return gradle;
}

function main(args: ReadonlyArray<string>) {
  const emulator = target(args);
  const scratch = join(root, ".scratch");
  mkdirSync(scratch, { recursive: true });
  const app = mkdtempSync(join(scratch, "android-host-updates-"));
  try {
    const expo = stage(app);
    if (!emulator) {
      expo("export", "--platform", "android", "--max-workers", "2");
      const bundles = join(app, "dist/_expo/static/js/android");
      if (
        !readdirSync(bundles).some(
          (file) =>
            file.endsWith(".hbc") &&
            readFileSync(join(bundles, file)).includes("Lost the start reply"),
        )
      )
        throw new Error("Android bundle is missing the simulated Linux transport.");
      return;
    }
    const cwd = join(app, "android");
    execFileSync(
      cachedGradle(
        readFileSync(join(cwd, "gradle/wrapper/gradle-wrapper.properties"), "utf8"),
        resolve(cwd, env.GRADLE_USER_HOME || join(homedir(), ".gradle")),
      ),
      ["--offline", "--no-daemon", "--max-workers=2", ":app:assembleRelease"],
      { cwd, env, stdio: "inherit", timeout: 3600000 },
    );
    const apk = join(cwd, "app/build/outputs/apk/release/app-release.apk");
    const manifest = (field: string) =>
      execFileSync("apkanalyzer", ["manifest", field, apk], { env, encoding: "utf8" }).trim();
    if (
      manifest("application-id") !== packageId ||
      manifest("permissions").includes("android.permission.INTERNET")
    )
      throw new Error("Expected the isolated, offline rehearsal package.");
    console.log(
      rehearse(emulator, apk, (...argv) =>
        execFileSync("adb", argv, { env, encoding: "utf8", timeout: 240000 }),
      ),
    );
  } finally {
    rmSync(app, { recursive: true, force: true });
  }
}

if (import.meta.main) main(process.argv.slice(2));
