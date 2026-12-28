# Mobile store review pack

Draft for assessment, updated 23 December 2026. This pack does not authorize
store submissions, signing, account changes, releases or deployments.
[Mobile maturity](../design/mobile-maturity.md#phase-e-public-store-distribution)
owns the product boundary. Source implementation and unit checks do not establish
real-device or store-review acceptance.

## Listing copy

| Field                        | Draft                                                                                                                                                                                                                                                                                                                                             |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Name                         | Octant                                                                                                                                                                                                                                                                                                                                            |
| Subtitle / short description | Your workspace, remotely                                                                                                                                                                                                                                                                                                                          |
| Description                  | Keep up with your Octant workspace from your phone. Connect to Octant on your own computer, read Chat, Work and Code conversations, and send follow-up instructions within each task's existing permissions. Explore the offline sample workspace before pairing. No Octant account is needed. Your computer decides which actions are available. |

Do not claim that a particular host platform, push capability, background mode,
provider or release channel works until its corresponding acceptance passes.
Use the publisher, contact and business facts already confirmed by the maintainer;
legal assessment still owns their final store presentation.

## Reviewer path

1. Use a fresh install with no saved computer. Choose **Explore offline demo**
   before device authentication or pairing. The **Offline demo · sample data**
   banner remains visible while browsing.
2. Browse the Inbox, where a sample Work thread waits on an approval, and the
   sample Chat, Work and Code threads. Create a sample conversation or send a
   sample reply: only the in-memory fixture changes, and the sample answers
   with a reply that says it is a sample.
3. Device recording, file capture, pairing, owner recovery and device settings
   are not offered in the demo. No real model call, host or account is involved.
4. Choose **Leave demo** in the banner, or **Leave demo and connect** on the
   demo's Add computer page. Re-entering starts with the original sample data.
   On the first screen, **Sign in to Octant Connect** and **Pair with a code** use
   the normal vault, sign-in and pairing requirements. A phone with saved computers keeps its normal vault
   startup rather than silently switching to sample data.
5. **Sign in to Octant Connect** needs an account on a server. While the app
   comes with no address, that is a server the person runs, so it cannot be tried
   without one. Once it comes with [the public
   one](../design/octant-connect.md#the-address-octant-comes-with), give the
   reviewer an address that may sign in there. Neither pairing nor the demo needs
   an account. On iPhone and iPad it offers an email code and a
   passkey, and no third-party account. The passkey opens in the system's sign-in
   sheet at that server's address.

This path is an assessment candidate. Apple's review guidance requires usable
review access, including necessary hardware/resources; a demo is not an automatic
waiver of those requirements. The assessor must confirm whether the sample path
is sufficient for this remote client and identify any additional review material.
See [App Review Guidelines](https://developer.apple.com/app-store/review/guidelines/#app-completeness).

## Data-flow brief for legal assessment

The following describes the intended software boundaries, not a completed audit
of an installed build or sender deployment.

| Flow                   | Current boundary                                                                                                                                                                                                         | Assessment still needed                                                                                                |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------- |
| Demo                   | Bundled sample data and memory-backed transport/preferences; no pairing or live session                                                                                                                                  | Confirm native build makes no network connection and exposes no device effects                                         |
| Paired content         | Task text, selected files, photos and voice clips go to the computer explicitly paired by the person; that host's selected provider may process them                                                                     | Classify developer/operator responsibilities and store declarations for user-controlled hosts and providers            |
| Device credentials     | Device signing keys stay in platform secure storage; demo uses separate memory storage                                                                                                                                   | Confirm both native platforms and final bundle/SDK behaviour                                                           |
| Optional push          | A phone registers its platform token with its paired computer. See the delivery and withdrawal paths below.                                                                                                              | Confirm actual operator, logs, retention, subprocessors and whether identifiers/metadata require store disclosure      |
| Analytics and tracking | No advertising or analytics feature is intentionally added by this client                                                                                                                                                | Audit the final SDK/bundle and platform services before a final declaration                                            |
| Permissions            | Camera/pickers, microphone, notifications and local authentication serve explicit client actions                                                                                                                         | Check final permission descriptions and real-device refusal/cancellation paths                                         |
| Sites from a computer  | A person can open a development site their paired computer runs, in the app's web view; it is served through a port on the phone's own `127.0.0.1` while shown, with no app bridge and no camera, microphone or location | Confirm the in-app web content and Android's plain-HTTP exception, limited to `127.0.0.1`, against current store rules |

### Background audio

The app declares the iOS audio background mode and Android's
`FOREGROUND_SERVICE_MEDIA_PLAYBACK`, for one use: a reply the person chose
**Read aloud** on plays on when the phone is locked or another app is in front,
with Pause and Resume on the lock screen. Answer Google Play's foreground
service declaration as media playback, started by the person, and record its
video from a paired phone. The microphone is never used in the background. The
offline demo has no voice, so a reviewer needs a paired computer to hear it.

For [phone notifications](../design/mobile-maturity.md#direct-delivery-any-host-and-hub),
the paired computer can send directly, through a [phone notification
service](../design/octant-connect.md#phone-notifications), or use a linked
sender or hub with permission. A delegated sender receives the phone token and
checked message. Apple APNs or Google FCM receives the token, alert title and
body, kind and computer identifier. The message can include a thread identifier
and mode. Through a service, an alert's title and body are a fixed text and the
rest is encrypted to the phone. The service receives the token, the computer's
network address, and what a Live Activity says. If Ogard Labs runs the service a
reviewer's build uses, that makes Ogard Labs a recipient of those, and the
disclosures must say so.
Thread names are off by default. In the
[local recipient pilot](../design/mobile-maturity.md#local-recipient-pilot),
confirm generic text, absence of thread identifiers and mode, and direct
delivery only. The pilot excludes live status. Review live status separately, including
computer names and task details, if the build offers it.

Check opt-out with the computer disconnected. The phone clears local alerts
and keeps a pending removal for the same pairing. Confirm removal on the
computer after reconnecting. A device that stays offline cannot confirm it.

Apple's definition of collection distinguishes real-time request servicing from
longer access or retention; that distinction requires evidence of actual handling.
Do not infer a final answer from the word “stateless.” See
[Apple App Privacy Details](https://developer.apple.com/app-store/app-privacy-details/).

Google's Data safety form asks about off-device processing and includes ephemeral
processing in the form response even when qualifying processing is not displayed
in the public section. Its form covers the package across distributed versions.
Use the release's real flows and configuration, not demo behaviour alone. See
[Google Play Data safety guidance](https://support.google.com/googleplay/android-developer/answer/10787469?hl=en).

Questions for assessment are the applicable data categories, collection/sharing
classification, retention wording, privacy-policy text, publisher identity,
export compliance and review-access sufficiency. Do not select a blanket **No data
collected** or an encryption exemption solely from this pack. Existing build
metadata has not been changed here.

The iOS app manifest declares Device ID, Other User Content, Photos or Videos
and Audio Data as linked for app functionality, without tracking. Inspect the
main app's `PrivacyInfo.xcprivacy` in the signed export and review SDK and
extension manifests separately. The declarations do not enable push or grant
permission to a sender.

## Validation before submission

| Evidence                                   | Required result                                                                                                         | Owner                                                              |
| ------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------ |
| Fresh-install demo on iOS and Android      | Entry, sample create/reply, exit/reset, safe areas and large text work without a host                                   | Implementation agents when native test environments are available  |
| Network/device isolation                   | No host reconnect, deep-link consumption, real credential access, recording, capture or owner operation in demo         | Implementation agents in isolated native tests                     |
| Demo and paired screenshots                | Only fixture data in review material; normal screenshot privacy and refusal behaviour remains correct on both platforms | Maintainer supplies devices/build authority; agents execute checks |
| Push/device acceptance                     | A trusted sender and phones pass their separate checks                                                                  | Maintainer prerequisites and existing live-smoke list              |
| Final privacy answers and policy           | Assessed against final build, SDKs and deployment facts                                                                 | Maintainer and legal assessor                                      |
| Publisher, signing and export declarations | Confirmed for the actual store accounts and release                                                                     | Maintainer                                                         |
| Submission and post-install acceptance     | Explicit submission action, store outcome and installed device pass                                                     | Maintainer                                                         |

Use sample data for all listing screenshots. Do not disable screenshot protection
automatically to generate marketing material. No screenshot, native test, legal
assessment or submission is marked complete by the existence of this document.
