# Octant Mobile

Expo iOS/Android remote-control client (`@octant/mobile`).

## Status

The remote-control vertical slice, Distilled shell, Chat create,
host-advertised models, deep-link navigation, inbox honesty, and Work create
are on `main`. Internal TestFlight distribution is the active device-build
track. Voice and push notifications are built and wait on the maintainer's
device passes; a public App Store listing stays deferred.

## Push notifications

Native Android changes run the `android-modules` job in **Mobile CI**.
It generates the Android project from the pinned Expo template and compiles the
device-protection, native UI, pinned-TLS, push and share module release Kotlin
targets without signing, a Firebase project or an Expo account. To run that
compile locally:

```sh
node ../../node_modules/expo/bin/cli prebuild --platform android --no-install --skip-dependency-update react,react-native,expo,react-native-web
cd android
./gradlew --no-daemon --max-workers=2 :octant-device-protection:compileReleaseKotlin :octant-native-ui:compileReleaseKotlin :octant-pinned-tls:compileReleaseKotlin :octant-push:compileReleaseKotlin :octant-share:compileReleaseKotlin
```

Run these commands from `apps/mobile`. This is compilation evidence, not an
installed app or device acceptance pass.

A paired computer can notify this phone when a thread finishes, fails, waits, or
needs an approval. The spec is
[Mobile maturity](../../docs/design/mobile-maturity.md#phase-c-host-originated-push);
this is what lives here.

- `modules/octant-push` is the native port: the system's permission, the Apple
  or Firebase token, and forgotten-host tracking. On iOS a keyless notification
  service extension (`modules/octant-push/notification-service`) validates the
  direct v2 `octant` metadata, builds the deep link, and hides alerts from
  removed computers using a non-secret status App Group. On Android the
  Firebase messaging service validates the data-only v2 message, drops messages
  from removed computers, and posts the notification. Both read the same rules
  from `DirectNotification.swift` and `DirectNotification.kt`.
- `src/notifications/` is the JavaScript side: `enablePhoneNotifications.ts`
  (check host v2 support, turn on, toggle thread names, rotate a changed token,
  forget a computer), `pushRegistrationBook.ts` (a digest of the token each
  computer was registered under), and `octantPushModule.ts` (the native port,
  failing closed).
- Push is unavailable, and the Settings panel says so, on the iOS Simulator, in
  an iOS build made without push, in an Android build with no Firebase project,
  in Expo Go, and on the web.
- A build carries the iOS extension and entitlements only when made with
  `OCTANT_MOBILE_PUSH=1`, which needs the push and App Group capabilities on
  the app's App ID and the extension's (`app.octant.mobile.notification-service`).
  Android takes its Firebase project file from the `GOOGLE_SERVICES_JSON` build
  variable, never from the repository. Android internal and production builds
  require a matching file on the EAS builder. See the [push setup and device
  check](../../docs/mobile-android-internal.md#push-on-android).
- To compile the iOS side without signing: `OCTANT_MOBILE_PUSH=1 bunx expo
prebuild --platform ios --no-install`, `pod install` in `ios/`, then
  `xcodebuild build -workspace Octant.xcworkspace -scheme OctantPush -sdk
iphonesimulator -destination 'generic/platform=iOS Simulator'
CODE_SIGNING_ALLOWED=NO` and, for the extension, `xcodebuild build -project
Octant.xcodeproj -target OctantNotificationService -sdk iphonesimulator
CODE_SIGNING_ALLOWED=NO`. The `ios-modules` job in **Mobile CI** does this.
- The server test `apps/server/src/push/directPushNotification.phone.test.ts`
  verifies direct v2 push payloads with the Swift (on a Mac) and the Kotlin
  (where `kotlinc` and `java` exist) the phone runs.

## Threads and storage

Chat / Work / Code threads are **host-owned**. The phone is a remote client:
creates and follow-ups go to the host over authenticated remote-access routes and land
in the host’s SQLite journal (`octant.sqlite3` under `OCTANT_DATA_DIR` /
Application Support). The phone does not keep a separate IndexedDB/SQLite thread
database — only device keys, host registry, and session material locally.
A Code thread opens on its newest 20 turns through the host's conversation
window read; the phone has no Load earlier.

Remove on a host works without a connection to it. After the person confirms, it
stops that host's session, takes the host off the list, and deletes the host's
device key from secure storage. Other hosts' keys stay. Remove sends nothing to
the host and does not revoke: the host still lists this device until it is
revoked from the desktop, and Revoke (offered while the host is reachable) is the
stronger option. If the key cannot be deleted, the host still leaves the list and
the hosts screen says so.

## Develop

From the monorepo root (Bun 1.3+):

```bash
bun install
bun run --filter @octant/mobile typecheck
bun run --filter @octant/mobile test
bun run --filter @octant/mobile start
```

`start` launches Metro. Build the native app with `bun run --cwd apps/mobile ios`
or `bun run --cwd apps/mobile android`; Expo Go cannot load the native device-key
cryptography. Native projects are generated by Expo prebuild and remain untracked.
Rebuild the native app after changing native dependencies.

Native startup installs WebCrypto before the session code loads. Expo SDK 58
generates the iOS 27 scene lifecycle itself. The browser mock keeps its browser-provided crypto.

**Mobile CI** runs the affected native jobs on pull requests. To run one by
hand, choose `android-modules`, `ios-modules` or `ios-acceptance` under
`suite`. The default runs all three. The Simulator options apply only to
`ios-acceptance`.

The `ios-acceptance` job builds a Release app
and exercises public offline entry, a sample reply, foreground return and reset
on a task-owned Simulator, then repeats entry/reply with larger system text.
It also opens **Settings → Linux Studio → Updates**, loses the start reply,
backgrounds the app, reconnects to the unavailable computer on return
and follows the same request through rollback, then
repeats with a newer release that succeeds. Only the Simulator test build
stages the alternate demo factory. Only the host-update test launches it
with `-OctantHostUpdates linux`. The host and request store stay in memory.
Its XCTest target is added only to the generated native project. It uses no
store signing, account or paired computer, and retains screenshot protection.
The job publishes test receipts and cleans up its own Simulator. This does not
replace physical-device, paired-vault, push or store acceptance.

For a live connection, enable **Settings → Computers & devices** on the Octant host
with a private HTTPS address and a certificate trusted by the device. Both
endpoints must be on the same LAN or user-controlled mesh. With no host paired,
the Inbox opens the pairing screen with the QR scanner ready: scan the code
shown in Settings → Computers & devices, compare the code on the host, and approve
there. The phone checks for approval itself every two seconds. "Enter a code
instead" takes the pasted code, and "Type the details instead" takes the
address, pairing ticket and ticket secret. The loopback desktop URL is not a phone endpoint.
See the [native connection preflight](../../docs/mobile-testflight.md#native-connection-preflight).

Native remote requests use the session bridge's explicit proof-bound cookie,
without merging the shared iOS cookie jar. Redirects are refused. Browser
sessions keep normal browser-managed cookies.

## Mock UI review

The development-only mock workspace exercises the real mobile screens and
contract decoders without pairing a host or making network requests. It keeps
all session state in memory and displays a persistent `Mock data` banner.

```bash
# Rich Chat, Work, and Code threads plus ready, stale, and unavailable hosts
bun run --filter @octant/mobile start:mock

# A stale-host failure state for recovery and disabled-action review
bun run --filter @octant/mobile start:mock:stale
```

The full workspace places its threads relative to the device's clock, so each
row's age is counted from now. Its Code thread "Speed up the sync worker"
stopped at a usage limit and offers Resume when it resets. Searching "keychain"
finds a turn older than the review thread's first page, which opens that page
with Jump to latest.

Both commands clear the Expo cache so changing scenarios is deterministic. To
return to live host-backed development after running a mock scenario, clear the
cache once as well:

```bash
bun run --filter @octant/mobile start -- --clear
```

Mock mode is accepted only by a development bundle. Production configuration
omits the scenario entirely, and production code fails closed to live mode.
The mock workspace never reads the paired-host registry, registers push tokens,
opens a remote session, or persists mock thread content.

## Background ground

The background prints the same pictures and Pixelate/Dither effect as the
desktop through `expo-gl`. `expo-gl` is a native module, so the native app must
be rebuilt after this dependency lands; the mock web build renders the same
shader through WebGL.

## Internal and TestFlight builds

EAS profiles live in `eas.json`:

- `development` — dev client, internal distribution
- `preview` — direct internal-distribution artifacts
- `production` — App Store-signed iOS artifact for internal TestFlight
- `android-internal` — signed Android APK for maintainer-chosen testers,
  keystore held in EAS

The app is linked to the maintainer-owned `@henrikogard/octant-mobile` EAS
project and App Store Connect record. A local production build can be queued
from this directory after EAS credentials are configured:

```bash
cd apps/mobile
eas build --profile production --platform ios
```

The repository's manually dispatched `Mobile (TestFlight)` GitHub workflow is
the canonical build path. Its protected `mobile-testflight` environment keeps
the Expo token off pull requests and limits builds to `main`; its `submit`
input decides whether a successful build is also uploaded to TestFlight. An
upload does not submit an App Store version for review.

See [`docs/mobile-testflight.md`](../../docs/mobile-testflight.md) for the
credential boundary, setup checklist, and device acceptance pass.

The manually dispatched `Mobile (Android internal)` workflow builds the
`android-internal` profile from `main` in its own protected
`mobile-android-internal` environment and prints no install link to the public
log. See [`docs/mobile-android-internal.md`](../../docs/mobile-android-internal.md).

## Design

- Design: `docs/architecture.md`, "Security and authority" (remote clients)
- Distribution: `docs/mobile-testflight.md`
- Threat model: `docs/security/mobile-remote-control-threat-model.md`
