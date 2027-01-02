# Octant Mobile internal TestFlight

This is the operator runbook for the internal TestFlight track, which carries the existing remote client.
It does not open a public App Store listing or submit an app version to App
Review.

## Registered identity

| System                     | Value                                  |
| -------------------------- | -------------------------------------- |
| Apple App ID               | `app.octant.mobile` (`Octant Mobile`)  |
| App Store Connect Apple ID | `6813937035`                           |
| Installed display name     | `Octant`                               |
| App Store Connect name     | `Octant Mobile`                        |
| Apple team                 | `45AD7E7G5G`                           |
| Expo account and project   | `@henrikogard/octant-mobile`           |
| EAS project ID             | `348816ec-d222-4e6a-bc5c-1c2c89e4bff6` |

The unqualified App Store name `Octant` is already in use. The store record's
qualified name does not change the name shown beneath the installed app icon.

## Credential boundary

The GitHub `mobile-testflight` environment contains one secret:

- `EXPO_TOKEN` — a revocable Expo access token that can operate the EAS
  project.

The environment allows only `main` and has no required reviewers. Pull-request jobs never receive the token.

EAS stores the iOS Distribution certificate, App Store provisioning profile,
and App Store Connect API key. Do not add `.p8`, `.p12`, provisioning profiles,
Apple passwords, or their encoded contents to GitHub variables, repository
files, workflow artifacts, or logs. Prefer a Developer-role App Store Connect
team key for build upload; a public App Store release would need a separate
review of whether broader permission is required.

## One-time setup

1. In Expo, create a revocable access token for the account and save it as the
   `EXPO_TOKEN` secret in GitHub's `mobile-testflight` environment.
2. Set up the signing credentials for every target the production build
   ships: the app (`app.octant.mobile`), its share extension
   (`app.octant.mobile.share`), and, because the production profile builds with
   push on, the notification service
   (`app.octant.mobile.notification-service`) and status widget
   (`app.octant.mobile.status-widget`). The share targets use the App Group
   `group.app.octant.mobile.share`; the push targets use
   `group.app.octant.mobile.status`.
   - Start from current `main`. In `apps/mobile`, with `OCTANT_MOBILE_PUSH=1`,
     run `eas credentials -p ios` and choose the `production` profile.
   - Sign in with the Apple ID when asked, not only the App Store Connect API
     key. Only that sign-in lets EAS turn on App Groups for each App ID,
     register the group, and link it. Apple's API key cannot manage App
     Groups.
   - Choose to set up all build credentials. The output should say App Groups
     is enabled and the group is created or linked for both bundle IDs. EAS
     should end with one Apple Distribution certificate and two App Store
     provisioning profiles, one per target (four with push on).
   - Once EAS has ended with all four profiles, set the variable
     `MOBILE_PUSH_CREDENTIALS_CONFIRMED=true` in the GitHub `mobile-testflight`
     environment. The workflow stops before building, with this step named,
     until it is set. Clear it again whenever the targets or capabilities
     change.
   - A profile made for `app.octant.mobile` before the share extension existed
     lacks the App Groups entitlement. EAS reuses it without checking
     entitlements, and signing then fails. Let EAS regenerate it.
3. Configure the App Store Connect API key for EAS Submit. Keep the private key
   only in Apple's one-time download backup and EAS's encrypted credential
   store.
4. Confirm the GitHub environment allows only the `main` branch. Leave required
   reviewers empty so a dispatched upload can proceed unattended.

The first interactive EAS credential setup is intentionally local and
maintainer-authenticated. Once it succeeds, GitHub runs non-interactively.
It must be run again whenever the set of targets or their capabilities
changes. A build run from GitHub cannot add a capability or profile:
`--non-interactive` skips the Apple sign-in, and a target with no stored
credentials fails with "Credentials are not set up".

### A build with push on

The production profile in `apps/mobile/eas.json` sets `OCTANT_MOBILE_PUSH=1`,
so every production build is a build with push on. It adds two more targets:
`app.octant.mobile.notification-service` and `app.octant.mobile.status-widget`.
It also adds the Push Notifications capability and the App Group
`group.app.octant.mobile.status`.

- The setting lives in the repository, so the credentials resolved on the
  runner and the project generated on the EAS build machine agree on which
  targets exist. The `validate` job resolves the same push-on configuration.
- Run the interactive setup in step 2 with the variable set before the first
  push-on build, so EAS makes the two new App IDs and their profiles. Until
  then a build fails with "Credentials are not set up", and the workflow says
  which step to run.
- On the host, store the Apple key with Bundle ID `app.octant.mobile`: the
  app's own ID, never an extension's.
- Turning push on or off changes the app's capabilities and makes its profile
  out of date, so run step 2 again after every switch.

A build with push off still contains the push module's call that registers
for remote notifications. App Store Connect therefore sends an ITMS-90078
"Missing Push Notification Entitlement" email for it. That is expected and
needs no action.

## Build and upload

Run the `Mobile (TestFlight)` workflow from `main`:

- `submit: false` builds the App Store-signed `.ipa` in EAS and stops before
  Apple upload.
- `submit: true` builds and hands the successful artifact to EAS Submit. The iOS
  submission profile names the existing `Octant Internal` group. EAS assigns
  the build to its testers after Apple finishes processing it.

Treat the states independently:

1. GitHub validation passed.
2. EAS build completed and signed.
3. EAS Submit uploaded the build.
4. Apple processing completed without errors or unresolved warnings.
5. The build was assigned to the intended internal tester group.
6. The real-device acceptance pass completed.

## Internal tester notes

Use this initial “What to Test” text:

> Pair Octant with a host you control, then exercise Inbox, Agents, thread
> follow-ups, approvals, and host switching. Please report pairing or reconnect
> failures, stale state that still allows mutation, biometric prompts that can
> be bypassed, exposed paths or secrets, and screenshots that retain sensitive
> thread content.

Do not create an external group or public TestFlight link in this phase.

## Native connection preflight

Before queuing a TestFlight build, use a native Simulator build against an
isolated Octant host with its own `OCTANT_DATA_DIR` and a private HTTPS listener.
Trust the test certificate only in that Simulator; never disable TLS verification.

1. Cold-launch the app and unlock the vault. A build alone does not prove launch.
2. Pair through a fresh ticket and host approval, then read the real inbox.
3. Create a text thread, send a prompt, and verify the response in both mobile and the
   host's thread API. A deterministic local provider is sufficient to isolate
   transport and journal behavior; real-provider behavior remains a separate check.
4. Verify NDJSON event replay, terminate/relaunch, and resume with the saved
   device key. Confirm the routes this build still keeps host-only are refused
   to the remote principal (the rule is that a paired device may do what a local
   window may; [Remote clients](design/remote-client-authority.md#remote-client-authority-and-pairing) lists
   what is not built yet).
5. Revoke that test device on the host and verify that resumption is refused.
6. Test background/foreground and network loss through the ordinary app UI;
   native transport probes do not replace vault or device UX acceptance.

The mobile Vitest suite runs in Node. It cannot validate Hermes cryptography,
SecureStore, URLSession cookie handling, or UIKit launch behavior. The existing
key-store and remote-client tests complement this native pass. Push
notifications have native adapters on both platforms and are available in
builds made with push; they pass only after live delivery is checked on a
device. Device-integrity detection currently has unavailable native adapters
on both platforms and must not be recorded as a passing check. The
Android build sets the secure-window flag; the iOS build covers the app in the
app switcher and on a recorded or mirrored screen, cannot block a screenshot,
and says so in Settings. Neither counts until its device pass below.
The app names those limitations before interaction: unavailable capture settings
and push enablement are not offered, while clearing a previously registered push
token remains possible on a connected host. Device-integrity status remains
unknown and does not block pairing. Installing a TestFlight build does not enable
any of these missing adapters.

## Checkout connection validation

A paired device uses authenticated request-scoped checkout Project access.
The host checks active Projects and the thread's checkout, provider, and approval
policy without creating a desktop workspace for the device. Checkout prompt evidence
uses the route's bounded plain-text upload with the ordinary device proof.

Validate creation, completed provider response, follow-up, and transcript reload
against the intended host. A successful transport smoke does not replace the
physical-device acceptance pass below. Root binding and desktop shell commands
remain local-only.

Saved-host reads are cancelled when the vault session is torn down. A read that
finishes after locking cannot restart host connections; a new unlocked session
reads and reconnects normally. Pairing approvals that finish during locking are
saved for the next unlock but cannot reconnect the closed session. Include
locking immediately after launch or while polling pairing approval in the
lifecycle acceptance pass.

The Simulator supports biometric testing through Xcode's device tools. Enable
simulated biometrics with `xcrun devicectl device settings biometrics --device
<SIMULATOR_UDID> --enable`, launch Octant, then send a match with `xcrun devicectl
device simulate biometrics --device <SIMULATOR_UDID> --success`. No personal
passcode is needed. A successful result received while the authentication sheet
is dismissing waits for the active transition; backgrounding invalidates it.

## Device acceptance pass

The same pass covers Android: install the APK from the EAS internal link
([Android runbook](mobile-android-internal.md)) and run every item below on a
physical Android phone, plus the Android items at its end.

- Install from TestFlight, cold launch, terminate, and relaunch.
- Pair with a real host over its supported HTTPS listener; refuse plain HTTP
  away from loopback.
- Pair with a host whose listener made its own certificate by scanning its
  pairing QR code, then again by pasting the code; grant and then deny the
  camera. With the camera denied, confirm the scan sheet's Open Settings opens
  Octant's page in the system settings, and that Paste a code instead closes
  the sheet and opens the code field. Pair with a code whose pin was changed
  and confirm the refusal, that the typed code is still in its field, and that
  the host saw no request. Test both a Tailscale and a private LAN address, on
  iOS and Android.
- At the largest accessibility text size, confirm the welcome screen's title
  breaks only between words and its buttons and the vault's Unlock grow with
  their text. On a phone with no passcode and no paired computer, confirm Back
  to start on the Unlock screen returns to the welcome choice.
- Open a thread and take a screenshot where allowed. Dismiss the preview
  and confirm the same thread and draft stay open without another prompt.
  Repeat with Control Center on iOS.
- With the default 30-second delay, switch apps for a few seconds. Return
  and confirm the same thread reopens without another prompt. Confirm an approval still asks
  for authentication. Switch away again for at least 30 seconds, return
  and cancel authentication. Confirm the thread stays hidden until you
  unlock. Open a different thread from a notification while away and
  confirm it takes precedence. Terminate and relaunch within 30 seconds
  and confirm a fresh unlock is required.
- Search Settings for “lock delay”. Open **Privacy and security**, set
  **Lock after** to **Immediately** and check that even a quick app switch
  prompts. Select **1 minute**, switch away for 40 seconds and confirm no
  prompt. Relaunch, unlock and confirm the choice persisted. Repeat at the
  one-minute cutoff and restore the original choice.
- Lock and unlock the vault; exercise passcode fallback and cancel paths.
- Read all threads and send only mutations the host advertises
  as remotely available.
- Attach a camera photo, a library photo, and a document-picker file to a text, a folder and a checkout thread; grant and then deny the camera and the
  photo library and confirm the permission text names both camera uses.
  Confirm the photo the host stored carries no location or camera model, and
  that a thread whose model takes no images offers no camera.
- Confirm the actions this build still keeps to the host are unavailable on the
  phone, and that each action already opened to a paired device works there. The
  local-host-required class is removed (maintainer decision, 2026-11-12) and is
  built in steps, so check the build's notes for which is which.
- Dictation: with **Transcribe with** set to Off in the host's Settings › Voice,
  images & video, confirm no microphone shows; choose a provider there, return to
  the app, and confirm it does. Grant and then deny the microphone. Dictate a
  short clip and confirm the words land in the draft unsent; let a clip run to
  sixty seconds and confirm it stops and transcribes; background the app mid-clip
  and confirm nothing is sent. On a development build, confirm the app's cache directory
  holds no `.m4a` afterwards (Xcode's container download on iOS, or
  `adb shell run-as` on Android).
- Background the app, let the session age, return, and verify reconnect/replay
  without duplicate turns or queued offline mutations.
- Make the host stale or unreachable and verify honest read-only presentation.
- Revoke the phone from the host and verify sessions and streams stop.
- Inspect app-switcher and screenshot behavior for prompts, paths, credentials,
  and other sensitive content.
- iOS: with a thread open, open the app switcher and confirm Octant's preview
  is blank; start a screen recording from Control Center and confirm Octant
  shows only the explanation of why it is hidden, and that the recording shows
  no thread content. Confirm Computers › Privacy & security says a screenshot
  is not blocked. Switch to standard capture, confirm the app switcher shows
  the thread, then relaunch and confirm the cover is back.
- iOS: confirm Privacy & security says the keys are kept in this phone's
  Keychain under its Secure Enclave. On a phone that had paired with an
  earlier build, install this build over it and confirm every computer is
  still paired without pairing again.
- Record the EAS build ID, App Store Connect build number, device and iOS
  version, host revision, and each failed or skipped scenario.
- Android: with a thread open, take a screenshot and start a screen recording
  and confirm neither shows Octant content, and confirm the recents preview is
  blank. Switch Computers › Privacy & security to standard capture, confirm a
  screenshot now works, then relaunch and confirm the protection is back.
- Android: confirm Privacy & security says the keys are held in secure
  hardware (or record that the phone offers none).
- Android: with only a face unlock that Android rates Class 2 enrolled beside
  a PIN, confirm unlock and approval ask for the PIN; with a fingerprint
  enrolled, confirm it is accepted. On Android 9 or 10, confirm the prompt
  opens without a crash (it may accept the face unlock there).
- Android: confirm the app's system settings list no location or overlay
  permission, and that Android backup offers no Octant data.
- Android: record the EAS build ID, version code, device, Android version and
  security patch level, host revision, and each failed or skipped scenario.

Physical-device acceptance remains a maintainer gate. A green repository suite,
successful EAS archive, Apple upload, or TestFlight processing does not replace
it.
