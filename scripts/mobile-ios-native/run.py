#!/usr/bin/env python3
"""Run native offline-demo acceptance only on an owned ephemeral macOS runner."""
import json
import os
from pathlib import Path
import re
import shutil
import signal
import subprocess
import sys
import tempfile
import time
import uuid

ROOT = Path(__file__).resolve().parents[2]
APP = ROOT / "apps/mobile"
HELPERS = Path(__file__).resolve().parent
ACTIVE = set()


def interrupted(_number, _frame):
    raise KeyboardInterrupt("Owned iOS acceptance interrupted")


def group_exists(group):
    try:
        os.killpg(group, 0)
        return True
    except ProcessLookupError:
        return False
    except PermissionError:
        # macOS answers EPERM for a group whose only member is an exiting or
        # unreaped zombie: the group is still present, so keep waiting for it
        # rather than failing cleanup while the kernel finishes with it.
        return True


def stop_owned_group(child):
    def current_group_exists():
        # An unreaped owned zombie can make killpg(..., 0) return EPERM on macOS.
        child.poll()
        return group_exists(child.pid)

    # A joined leader is not evidence that its detached command group is gone.
    for action, bound in ((signal.SIGTERM, 3), (signal.SIGKILL, 3)):
        if not current_group_exists():
            break
        try:
            os.killpg(child.pid, action)
        except (ProcessLookupError, PermissionError):
            pass
        deadline = time.monotonic() + bound
        while current_group_exists() and time.monotonic() < deadline:
            time.sleep(0.05)
    child.wait(timeout=3)
    if current_group_exists():
        raise RuntimeError("Owned command descendants remain after bounded cleanup.")


def recovered_creation(document, runtime, name, device_type, before):
    matches = [entry.get("udid") for entry in document.get("devices", {}).get(runtime, [])
               if entry.get("name") == name and entry.get("deviceTypeIdentifier") == device_type
               and entry.get("udid") not in before]
    if len(matches) != 1 or not isinstance(matches[0], str):
        return None
    return matches[0] if re.fullmatch(r"[0-9A-Fa-f]{8}(?:-[0-9A-Fa-f]{4}){3}-[0-9A-Fa-f]{12}", matches[0]) else None


def record_command_cleanup_failure(child, arguments, error):
    receipt = {"command": Path(arguments[0]).name, "pid": child.pid,
               "returnCode": child.returncode, "cleanupVerified": False,
               "errorType": type(error).__name__, "errno": getattr(error, "errno", None)}
    try:
        observed = subprocess.run(
            ["/bin/ps", "-g", str(child.pid), "-o", "pid=,ppid=,pgid=,uid=,stat="],
            env=ENV, capture_output=True, text=True, timeout=3)
        receipt["groupInspectionExitCode"] = observed.returncode
        receipt["groupProcesses"] = observed.stdout[-8192:]
    except Exception as inspection_error:
        receipt["inspectionErrorType"] = type(inspection_error).__name__
    # Diagnostics never turn an unknown group into absence or authorize a
    # broader signal. Keep only numeric ownership/state, never command args.
    try:
        with (artifacts / "command-cleanup-failures.jsonl").open("a") as output:
            output.write(json.dumps(receipt) + "\n")
    except OSError:
        pass
    print("OCTANT_COMMAND_CLEANUP_FAILURE " + json.dumps(receipt), flush=True)


class CommandFailure(RuntimeError):
    def __init__(self, command, code):
        super().__init__(f"Owned command failed ({code}): {command}")
        self.code = code


def run(arguments, *, cwd=ROOT, timeout=60, capture=False):
    child = subprocess.Popen(arguments, cwd=cwd, env=ENV, start_new_session=True,
                             stdout=subprocess.PIPE if capture else None,
                             text=True)
    ACTIVE.add(child)
    try:
        output, _ = child.communicate(timeout=timeout)
        if child.returncode:
            raise CommandFailure(arguments[0], child.returncode)
        return output or ""
    finally:
        try:
            stop_owned_group(child)
        except BaseException as cleanup_error:
            record_command_cleanup_failure(child, arguments, cleanup_error)
            raise
        ACTIVE.remove(child)


def run_scenario(arguments, label, result):
    try:
        run(arguments, timeout=1800)
    except CommandFailure as failure:
        # On a fresh runner Xcode sometimes times out launching the app before
        # the first UI check. Keep both reports and never retry an assertion.
        if label != "standard" or failure.code != 65 or not result.is_dir():
            raise
        summary = json.loads(run(["xcrun", "xcresulttool", "get", "test-results", "summary",
                                  "--path", str(result)], capture=True))
        failures = summary.get("testFailures", [])
        if (summary.get("totalTestCount") != 1 or len(failures) != 1
                or failures[0].get("testName") != "testColdDemoReplyForegroundAndReset()"
                or not re.fullmatch(r"Failed to launch <XCUIApplicationImpl: .* app\.octant\.mobile .*"
                                    r"> via Xcode: Timed out while launching application via Xcode\.",
                                    failures[0].get("failureText", ""))):
            raise
        result.rename(result.with_name("standard-launch-timeout.xcresult"))
        print("Xcode timed out launching Octant. Retrying the cold demo once.", flush=True)
        run(arguments, timeout=1800)


def set_content_size(device, size):
    """Set the owned Simulator's system text size, rebooting it once if it stalls.

    On hosted macos-26 runners a freshly booted Simulator sometimes reports
    boot complete while its UI services are still settling, and the first
    `simctl ui content_size` then hangs past its deadline. Give each attempt
    longer, and on a stall shut the owned device down and boot it again
    before a second attempt; a second stall is a real failure.
    """
    for attempt in (1, 2):
        try:
            run(["xcrun", "simctl", "ui", device, "content_size", size], timeout=120)
            return
        except subprocess.TimeoutExpired:
            if attempt == 2:
                raise
        print("OCTANT_SIMULATOR_UI_STALLED rebooting the owned Simulator once", flush=True)
        try:
            run(["xcrun", "simctl", "shutdown", device], timeout=120)
        except (RuntimeError, subprocess.TimeoutExpired):
            # shutdown refuses a device that already stopped, and boot refuses
            # one still booted; bootstatus then decides whether it is usable.
            pass
        try:
            run(["xcrun", "simctl", "boot", device])
        except RuntimeError:
            pass
        run(["xcrun", "simctl", "bootstatus", device, "-b"], timeout=180)


if sys.platform != "darwin" or os.environ.get("GITHUB_ACTIONS") != "true":
    raise SystemExit("This fixture runs only on an owned ephemeral macOS CI runner.")
if Path(os.environ.get("GITHUB_WORKSPACE", "")).resolve() != ROOT:
    raise SystemExit("The fixture must run in its checked-out CI workspace.")
ENV = {name: os.environ[name] for name in (
    "HOME", "PATH", "TMPDIR", "LANG", "LC_ALL", "DEVELOPER_DIR", "USER", "LOGNAME",
    "RUNNER_TRACKING_ID"
) if name in os.environ}
ENV.update(CI="1", GITHUB_ACTIONS="true", EXPO_NO_TELEMETRY="1",
           EXPO_NO_DOTENV="1", EXPO_OFFLINE="1", NODE_ENV="production",
           OCTANT_MOBILE_PUSH="0")
signal.signal(signal.SIGTERM, interrupted)
signal.signal(signal.SIGINT, interrupted)
artifacts = Path(os.environ["RUNNER_TEMP"]) / "octant-ios-native-acceptance"
artifacts.mkdir(mode=0o700)
versions = []
for path in Path("/Applications").glob("Xcode*.app"):
    match = re.fullmatch(r"Xcode_(\d+)\.(\d+)(?:\.(\d+))?\.app", path.name)
    if match and int(match[1]) >= 26:
        versions.append((tuple(int(part or 0) for part in match.groups()), path))
if not versions:
    raise SystemExit("No supported release Xcode is installed on this runner.")
ENV["DEVELOPER_DIR"] = str(max(versions)[1] / "Contents/Developer")
run(["xcodebuild", "-version"])
work = Path(tempfile.mkdtemp(prefix="octant-ios-demo-", dir=os.environ["RUNNER_TEMP"]))
derived_data = work / "derived"
device = None
extra_devices = []
creation_attempted = False
creation_name = "Octant offline acceptance " + uuid.uuid4().hex
before_creation = set()
checks = []
try:
    cli = next((path for path in (APP / "node_modules/expo/bin/cli", ROOT / "node_modules/expo/bin/cli") if path.is_file()), None)
    if cli is None:
        raise RuntimeError("The pinned Expo CLI is unavailable.")
    run(["node", str(cli), "prebuild", "--platform", "ios", "--no-install",
         "--skip-dependency-update", "react,react-native,expo,react-native-web"], cwd=APP, timeout=300)
    ios = APP / "ios"
    podfile = ios / "Podfile"
    helper = str(HELPERS / "prepare.rb")
    source = str(HELPERS / "OfflineDemoTests.swift")
    with podfile.open("a") as output:
        output.write("\nrequire " + json.dumps(helper) + "\n")
        output.write("OctantOfflineNativeTests.prepare(__dir__, " + json.dumps(source) + ")\n")
    run(["pod", "install"], cwd=ios, timeout=900)
    available = json.loads(run(["xcrun", "simctl", "list", "devices", "-j"], timeout=180, capture=True))
    before_creation = {entry["udid"] for entries in available["devices"].values() for entry in entries}
    if any(entry.get("name") == creation_name for entries in available["devices"].values() for entry in entries):
        raise RuntimeError("The task-owned Simulator creation name already exists.")
    # A drive on an iPad alone builds for and runs on an iPad; a second
    # Simulator created beside the first was not offered to xcodebuild.
    family = "iPad" if os.environ.get("OCTANT_DRIVE_STEPS") and \
        os.environ.get("OCTANT_DRIVE_DEVICES", "").strip() == "ipad" else "iPhone"
    candidates = [(runtime, entry) for runtime, entries in available["devices"].items()
                  if ".iOS-" in runtime for entry in entries
                  if entry.get("isAvailable") and entry.get("name", "").startswith(family)]
    if not candidates:
        raise RuntimeError("The hosted runner has no available iPhone runtime.")
    runtime, template = candidates[-1]
    creation_attempted = True
    created = run(["xcrun", "simctl", "create", creation_name, template["deviceTypeIdentifier"], runtime], capture=True).strip()
    if not re.fullmatch(r"[0-9A-Fa-f]{8}(?:-[0-9A-Fa-f]{4}){3}-[0-9A-Fa-f]{12}", created) or created in before_creation:
        raise RuntimeError("The owned Simulator identifier is invalid.")
    device = created
    run(["xcrun", "simctl", "boot", device])
    run(["xcrun", "simctl", "bootstatus", device, "-b"], timeout=180)
    # All scenarios reuse one Release build. A cold hosted build was
    # still bundling the app near the 45-minute cutoff. Reserve 25 minutes
    # of the 80-minute job for setup, tests and cleanup.
    # Only this generated Simulator app can resolve the test factory. Never
    # overwrite an existing platform implementation or leave one after bundling.
    factory = APP / "src/demo/offlineMobileDemo.ios.ts"
    with factory.open("x") as output:
        try:
            output.write((HELPERS / factory.name).read_text())
            output.flush()
            run(["xcodebuild", "build-for-testing", "-workspace", str(ios / "Octant.xcworkspace"),
                 "-scheme", "OctantOfflineNativeTests", "-configuration", "Release",
                 "-destination", "id=" + device, "-derivedDataPath", str(derived_data),
                 # A Release build makes every architecture; the Simulator runs one.
                 "ONLY_ACTIVE_ARCH=YES",
                 # Ad hoc, with no account or certificate: the live app's
                 # keychain needs the entitlements that signing links in.
                 "CODE_SIGNING_ALLOWED=YES", "CODE_SIGNING_REQUIRED=NO", "CODE_SIGN_IDENTITY=-",
                 "CODE_SIGN_STYLE=Manual", "DEVELOPMENT_TEAM=", "PROVISIONING_PROFILE_SPECIFIER="],
                timeout=3300)
        finally:
            factory.unlink()
    if os.environ.get("OCTANT_KEEP_SIMULATOR_APP") == "1":
        # The app and its test runner, before the scenarios, so a failing one
        # can be looked into by hand.
        products = derived_data / "Build/Products"
        kept = work / "Products"
        for name in ("Octant.app", "OctantOfflineNativeTests-Runner.app"):
            run(["ditto", str(products / "Release-iphonesimulator" / name),
                 str(kept / "Release-iphonesimulator" / name)], timeout=300)
        for plan in products.glob("*.xctestrun"):
            run(["ditto", str(plan), str(kept / "drive.xctestrun")], timeout=60)
        run(["ditto", "-c", "-k", "--norsrc", "--keepParent", str(kept),
             str(artifacts / "Octant-simulator.zip")], timeout=300)
    drive_steps = os.environ.get("OCTANT_DRIVE_STEPS", "")
    if drive_steps:
        # A run started by hand drives the app through the given steps instead
        # of the acceptance scenarios, on each named device kind, and keeps its
        # screenshots and any crash report for a person to look at.
        started = time.time()
        outcomes = []
        for kind in os.environ.get("OCTANT_DRIVE_DEVICES", "iphone").split(","):
            kind = kind.strip()
            target = device
            if kind == "ipad" and family != "iPad":
                # The iPhone's runtime: Xcode may not offer a device on another one
                # as a destination (seen when an iPad came from a newer runtime).
                tablets = [(runtime, entry) for entry in available["devices"].get(runtime, [])
                           if entry.get("isAvailable") and entry.get("name", "").startswith("iPad")]
                if not tablets:
                    raise RuntimeError("The hosted runner has no available iPad runtime.")
                tablet_runtime, tablet = tablets[-1]
                target = run(["xcrun", "simctl", "create", creation_name + " iPad",
                              tablet["deviceTypeIdentifier"], tablet_runtime], capture=True).strip()
                if not re.fullmatch(r"[0-9A-Fa-f]{8}(?:-[0-9A-Fa-f]{4}){3}-[0-9A-Fa-f]{12}", target):
                    raise RuntimeError("The owned iPad Simulator identifier is invalid.")
                extra_devices.append(target)
                run(["xcrun", "simctl", "boot", target])
                run(["xcrun", "simctl", "bootstatus", target, "-b"], timeout=180)
            elif kind not in ("iphone", "ipad"):
                raise RuntimeError("Drive devices are iphone and ipad.")
            ENV["TEST_RUNNER_OCTANT_DRIVE_STEPS"] = drive_steps
            try:
                run(["xcodebuild", "test-without-building", "-workspace", str(ios / "Octant.xcworkspace"),
                     "-scheme", "OctantOfflineNativeTests", "-configuration", "Release",
                     "-destination", "id=" + target, "-derivedDataPath", str(derived_data),
                     "-resultBundlePath", str(artifacts / ("drive-" + kind + ".xcresult")),
                     "-parallel-testing-enabled", "NO", "-test-timeouts-enabled", "YES",
                     "-maximum-test-execution-time-allowance", "600",
                     "-only-testing:OctantOfflineNativeTests/OfflineDemoTests/testDriveByHand",
                     "CODE_SIGNING_ALLOWED=NO"], timeout=1800)
                outcomes.append({"device": kind, "passed": True})
            except (RuntimeError, subprocess.TimeoutExpired):
                outcomes.append({"device": kind, "passed": False})
            finally:
                del ENV["TEST_RUNNER_OCTANT_DRIVE_STEPS"]
            # The app's own log says what a crash report leaves out, such as
            # the reason of an exception a native module threw.
            try:
                log = run(["xcrun", "simctl", "spawn", target, "log", "show", "--last", "20m",
                           "--style", "compact", "--predicate",
                           'process == "Octant" AND (messageType == error OR messageType == fault'
                           ' OR subsystem == "com.facebook.react.log")'],
                          timeout=300, capture=True)
                (artifacts / ("log-" + kind + ".txt")).write_text(log[-2_000_000:])
            except (RuntimeError, subprocess.TimeoutExpired):
                pass
        reports = Path.home() / "Library/Logs/DiagnosticReports"
        for report in reports.glob("*.ips") if reports.is_dir() else []:
            if report.stat().st_mtime >= started and "Octant" in report.name:
                shutil.copy2(report, artifacts / report.name)
        (artifacts / "drive.json").write_text(json.dumps({"steps": drive_steps, "runs": outcomes}, indent=2) + "\n")
        # Recorded first, so the screenshots and logs of a failed drive are kept;
        # the run still fails.
        if not all(outcome["passed"] for outcome in outcomes):
            raise RuntimeError("A hand-driven run failed; drive.json names the device.")
    for label, size, appearance, method in () if drive_steps else (
        ("standard", "large", "light", "testColdDemoReplyForegroundAndReset"),
        ("large-text", "accessibility-extra-large", "light", "testLargeTextEntryAndReply"),
        ("dark", "large", "dark", "testDarkPlacesAndMenus"),
        ("host-updates", "large", "light", "testInterruptedLinuxHostUpdates"),
        ("way-in", "large", "light", "testWayInKeepsItsQuestionAndWhatWasTyped"),
    ):
        # Set on the device: the test process's own switch left the app light.
        run(["xcrun", "simctl", "ui", device, "appearance", appearance], timeout=120)
        observed_appearance = run(["xcrun", "simctl", "ui", device, "appearance"], timeout=120, capture=True).strip()
        if observed_appearance != appearance:
            raise RuntimeError("The owned Simulator did not adopt the requested appearance.")
        set_content_size(device, size)
        observed_size = run(["xcrun", "simctl", "ui", device, "content_size"], capture=True).strip()
        if observed_size != size:
            raise RuntimeError("The owned Simulator did not adopt the requested system text size.")
        result = artifacts / (label + ".xcresult")
        run_scenario(["xcodebuild", "test-without-building", "-workspace", str(ios / "Octant.xcworkspace"),
             "-scheme", "OctantOfflineNativeTests", "-configuration", "Release",
             "-destination", "id=" + device, "-derivedDataPath", str(derived_data),
             "-resultBundlePath", str(result),
             "-parallel-testing-enabled", "NO", "-test-timeouts-enabled", "YES",
             "-maximum-test-execution-time-allowance", "300",
             "-only-testing:OctantOfflineNativeTests/OfflineDemoTests/" + method,
             "CODE_SIGNING_ALLOWED=NO"], label, result)
        checks.append({"scenario": label, "systemTextSize": observed_size,
                       "systemAppearance": observed_appearance})
    (artifacts / "acceptance.json").write_text(json.dumps({
        "checks": checks, "simulator": device, "runtime": runtime,
        "nativeUi": True, "screenshotProtectionChanged": False,
        "pairedVault": "not-run", "physicalDevice": "not-run", "clientStreaming": "not-run",
    }, indent=2) + "\n")
finally:
    try:
        if creation_attempted and device is None:
            observed = json.loads(run(["xcrun", "simctl", "list", "devices", "-j"], capture=True))
            device = recovered_creation(observed, runtime, creation_name,
                                        template["deviceTypeIdentifier"], before_creation)
            if device is None:
                (artifacts / "cleanup.json").write_text(json.dumps({
                    "ownedSimulatorAbsent": False, "creationUncertain": True,
                    "taskCreationName": creation_name,
                }) + "\n")
                raise RuntimeError("Uncertain Simulator creation has no unique owned UUID; cleanup is unverified.")
        for extra in extra_devices:
            try:
                run(["xcrun", "simctl", "shutdown", extra], timeout=120)
            except (RuntimeError, subprocess.TimeoutExpired):
                pass
            run(["xcrun", "simctl", "delete", extra], timeout=120)
        if device is not None:
            try:
                run(["xcrun", "simctl", "shutdown", device], timeout=120)
            except (RuntimeError, subprocess.TimeoutExpired):
                # A failed boot or the test runner may already have stopped it,
                # or a stalled device may not answer shutdown in time. Delete
                # only the UUID this fixture created, then verify absence.
                pass
            run(["xcrun", "simctl", "delete", device], timeout=120)
        # Every Simulator this run created is gone, the drive's iPad too.
        owned = ([device] if device is not None else []) + extra_devices
        if owned:
            remaining = run(["xcrun", "simctl", "list", "devices", "-j"], capture=True)
            if any(entry in remaining for entry in owned):
                raise RuntimeError("Owned Simulator cleanup is incomplete.")
        if ACTIVE:
            raise RuntimeError("Owned build/test command cleanup is incomplete.")
        (artifacts / "cleanup.json").write_text(json.dumps({
            "ownedSimulatorAbsent": True, "ownedCommandsJoined": True,
        }) + "\n")
    finally:
        if not ACTIVE:
            shutil.rmtree(work)
