# Mobile remote-control threat model

- Date: 2026-08-05
- Threat model id: `mobile-remote-control-v1`
- Scope: Expo iOS/Android remote clients paired to Octant hosts
- Track: Mobile D hardening (first preview)
- Design: `docs/architecture.md`, "Security and authority" (remote clients)

## Assets

- Device credential key material in SecureStore (never provider secrets)
- Per-host session cookies / request-proof material held only for live sessions
- Per-host push tokens registered with hosts
- Thread titles, approval summaries, and redacted notification copy on the phone
- Host registry entries (origin, hostId, label) on the device

## Explicit non-goals

- Host-side Keychain, provider API keys, or desktop Full-access elevation from the phone
- Public App Store / Play listing and store review packaging
- Defeating a determined attacker with a compromised host listener
- Guaranteeing root/jailbreak detection (heuristics fail soft only)

## Trust boundaries

1. The host remains authoritative for mode, Project, thread, and approval policy.
2. The phone is a remote principal; revoke removes only that device registration.
3. High-risk mutations (approve, including Allow this session, and revoke) require
   biometric or device-credential confirmation on the phone in addition to host checks.
   A paired device's pull-request merge needs the reviewed-head confirmation and
   passing required checks, and an owner unlock when the host's switch is on.
4. Lock-screen and recents/screenshot surfaces must never show secrets, absolute
   paths, or full prompts — hosts build redacted payloads via domain policy.
5. Stale or unhealthy hosts present honest read-only state; the phone must not
   queue product mutations when the host is not ready.
6. Extension install/trust/enable remains host-only; mobile cannot bypass quarantine.

## Threats and mitigations

| ID  | Threat                                                            | Mitigation                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| --- | ----------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| T1  | Lost/stolen phone with unlocked vault access                      | SecureStore-backed keys that no backup carries to another phone (Android backup off; iOS Keychain items `WHEN_UNLOCKED_THIS_DEVICE_ONLY`); biometric or device-credential gate for approvals (Allow, Allow this session; Deny is ungated) and revoke; host refuses remote merge; host revoke-self removes device; other clients stay up                                                                                                                                                                                                                                                                                                                                                                                                                            |
| T2  | Lost phone with lock-screen push previews                         | Display text is closed status words and the computer's label; thread, project, and automation names appear only for a phone that opted in (`buildPushAlert`, [decision M2](../design/mobile-maturity.md#maintainer-decisions)); every free-text field is checked on the host against secret patterns and known host secrets before leaving, dropping matching fields whole to fallback and failing closed to a generic placeholder if the secret check cannot run                                                                                                                                                                                                                                                                                                  |
| T3  | Jailbroken/rooted device exfiltrates SecureStore                  | Fail-soft integrity heuristic + soft warn UI; do not brick pairing; host revoke remains available                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| T4  | Screenshots / app switcher leak thread detail                     | Android builds set the secure-window flag from launch (screenshots, recording, recents preview); iOS builds cover the app from launch in the app switcher and while the screen is recorded or mirrored, and cannot block a screenshot; scrub UI strings for secretish/path content and disclose the limit in Settings                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| T5  | Stale host still accepts phone mutations                          | Session health + host mutation gate; stale presentation copy; zero queued mutations when not ready                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| T6  | Concurrent desktop + phone; revoke wrong client                   | Device-scoped revoke; concurrent-session tests (Mobile A)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| T7  | Push token reused across hosts/devices                            | Alert and live-status token store keyed by `{ hostId, deviceId }`, owner-only on the host and outside the journal; cleared on revoke (after best-effort Live Activity `end`), revoke-self, sign-out, `pairing-abandoned`, and every other loss of standing ([What the host keeps](../design/mobile-maturity.md#what-the-host-keeps)); Inbox recent-notifications read (`GET /api/remote/auth/push-deliveries`) derives `{ hostId, deviceId }` strictly from the authenticated principal and refuses agent grants                                                                                                                                                                                                                                                   |
| T8  | Deep link opens wrong host thread                                 | Deep links carry explicit `hostId` + `threadId`; parse rejects foreign schemes; quick actions (`octant://new-chat`, `octant://inbox`) reject query parameters and paths and land behind the vault gate with zero mutating actions                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| T9  | Notification, Live Activity, or widget over-sharing               | Alerts, Live Activities, Android ongoing notifications, and iOS widgets carry only closed status words, counts, IDs, timestamps, and — only when opted in to "Show thread names" — host-checked thread/project/automation names; no prompts, transcripts, diffs, paths, tool input, private addresses, or secrets leave the host ([What leaves the host](../design/mobile-maturity.md#what-leaves-the-host)); Apple and Google see those readable labels in transit; a single host-side branded builder and secret-value check enforce the floor, the keyless iOS extension / Android receiver hide or drop late alerts from removed computers, and iOS widget snapshots live in App Group `Library/Caches/` with `isExcludedFromBackup = true` set on every write |
| T10 | Public store listing before internal evidence                     | Store decision deferred (`MOBILE-LATER-STORE`); internal EAS profiles only                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| T11 | Something at the paired address poses as the host                 | Each hello request names a fresh client nonce, and the host signs it into the hello with its identity key (canonical version 2 payload). Before a claim or challenge the client checks key, fingerprint, that the hello echoes its nonce, signature, and expiry, then the pinned host id and fingerprint. Stops a responder that states the paired fingerprint without the key, relabels another host's hello, or replays a genuine hello it recorded; see residual risk for what it does not stop                                                                                                                                                                                                                                                                 |
| T12 | Another app plants items into share staging                       | Only a share or this app's dedicated App Group (`group.app.octant.mobile.share`) writes there; bare `octant://share` carries no parameter, manifest is strict `ShareManifestV1`, symlinks are refused, sizes and byte-level MIME types are rechecked, bounds apply, and the person must explicitly tap Send                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| T13 | Staged shared files read later                                    | Sandbox isolation, `completeUntilFirstUserAuthentication` file protection, `Caches` with backup exclusion, and deletion after Send, on Discard, after one day, or when the last computer is removed                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| T14 | Share extension reaches a paired computer                         | Extension holds only the share App Group entitlement — no Keychain access group, device key, session, host list, or network code — verified by automated source and entitlement scans                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| T15 | Shared text steers an agent                                       | Shared text and links populate an unsent draft the person reads before tapping Send; never marked typed by the person unless edited by them, and never queued into the outbox on their own                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| T16 | Passive capture of phone TLS traffic for later quantum decryption | Octant listeners and the device relay inner TLS server offer hybrid `X25519MLKEM768` first with classical fallback (`OCTANT_TLS_KEY_EXCHANGE_GROUPS`). The iOS (`Network.framework`) and Android (`SSLContext("TLSv1.3")` / Conscrypt) pinned TLS modules use platform TLS 1.3 defaults with no private APIs or bundled third-party TLS stacks: modern Apple OSes (verified on macOS 27.2.1 direct and relay-stream harnesses against an `X25519MLKEM768`-only listener) and updated Android Conscrypt builds negotiate `X25519MLKEM768`, while older OS builds fall back to classical `X25519`                                                                                                                                                                    |

## Residual risk

- Device-integrity detection and push delivery are unavailable in the current
  client, including device builds. Android builds set the secure-window flag,
  pending the Android device pass. iOS builds cover the app in the app switcher
  and on a captured screen, pending the next TestFlight build and its device
  pass, and iOS offers no public way to keep a screenshot from showing the app,
  so a screenshot taken on an iPhone can still show thread content. Settings
  disclose those limits and omit unavailable capture and push-enablement controls;
  integrity stays unknown. Vault locking is not evidence of native capture protection.
  Platform adapters and device acceptance are still required.
- EAS `projectId`, signing, TestFlight, and Play internal uploads need maintainer-owned
  credentials.
- Live APNs/FCM delivery remains a Mobile C residual.
- A compromised host can still send whatever the host policy allows to a paired
  device; mobile cannot exceed host authority but also cannot save a malicious host.
- The client nonce proves the key holder answered the phone's own hello
  request, so a recorded hello no longer passes. Nothing after the hello is
  bound to it, and the phone does not check the negotiation record's
  `hostSignature`: an attacker who can present a certificate the phone trusts
  for the listener's name and can reach the real host can relay the live hello
  and answer or forward the rest. First contact pins the key from the first
  verified hello over TLS. Pinning the listener certificate closes the relay
  for a listener paired from its pairing code: the desktop app and the phone
  app pin its key and check it during the handshake, before any request. A
  listener with a pasted certificate is still reached under platform trust.
- A phone updated before its host refuses that host ("Update Octant on the
  host") until the host is updated, and keeps the pairing.
- Anything that answers at the paired address can still deny service: a hello
  signed with its own key shows "host identity changed", and a 401 naming the
  device revoked or expired shows that state. Neither deletes the device key;
  the phone deletes it when the person pairs that address again or signs out.
  Removing a host from the phone's list does not delete its key (unchanged).
- Sharing from another app still carries the residual risk of picking the wrong
  paired computer; the Send control names the chosen computer, and the host
  still strips image metadata from every paired upload.
- Post-quantum TLS key exchange on phones depends on the device's OS TLS stack
  (`Network.framework` on iOS; Conscrypt/BoringSSL on Android), because neither
  platform provides a public cross-version API to require `X25519MLKEM768`
  without private APIs or a third-party TLS stack. Older iOS/Android devices
  fall back to classical `X25519` (accepting harvest-now-decrypt-later risk on
  those devices until the OS updates). Desktop JVM runs of the Kotlin harness
  exercise desktop JDK JSSE rather than Android Conscrypt; physical iPhone and
  Android device live smokes remain owed to confirm on-device `X25519MLKEM768`
  negotiation.
