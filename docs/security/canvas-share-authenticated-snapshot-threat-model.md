# Canvas authenticated snapshot threat model

- Date: 2026-08-04
- Threat model id: `canvas-share-authenticated-snapshot-v1`
- Scope: authenticated browser snapshots, owner-visible audience, expiry,
  revocation, and privacy-preserving access logs

## Assets

- Authenticated snapshot envelope bound to Canvas, version, sequence, host, and Project
- Sanitized offline document payload reused from static export
- Owner-visible audience labels and principal membership
- Privacy-preserving access-log outcomes and coarse browser family

## Explicit non-goals

- Public or anonymous share links
- Live host credentials, Keychain material, or cross-host authority
- Raw user-agent, request body, cookie, path, or authorization retention
- Implicit refresh of snapshot content without owner reissue

## Trust boundaries

1. Snapshot create/revoke is owner-authenticated and consent-gated.
2. Snapshot access evaluates principal membership, expiry, and revocation at the
   request time, never from renderer flags alone.
3. Access-log producers may omit `audienceLabel` for privacy, but lifecycle
   validation still requires authenticated principal context for audience
   outcomes.
4. Historical access-log replay evaluates lifecycle at `occurredAt`, so a later
   revocation does not rewrite earlier allowed events.
5. Contract decoding rejects secret-bearing labels, host paths, active+revoked
   inconsistencies, and document/envelope identity mismatches.

## Threats and mitigations

| ID  | Threat                                                                                                             | Mitigation                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| --- | ------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A1  | Credential or path leakage in audience/export labels                                                               | Privacy-safe label/text filters at contract decode and receipt note sanitize                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| A2  | Revoked share remains usable via malformed active+revokedAt record                                                 | Lifecycle variants require `revokedAt` only for `status: "revoked"`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| A3  | Wrong document bound under authorized envelope                                                                     | Snapshot record filter binds export/canvas/version/sequence/host/project/source manifest to embedded document                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| A4  | Access log records wrong denial reason                                                                             | Policy maps access evaluation denial codes to exact outcomes                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| A5  | Privacy-preserving logs cannot validate audience outcomes                                                          | Authenticated `principalId` is accepted separately from optional `audienceLabel`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| A6  | Later revocation invalidates historical allowed events                                                             | Validate lifecycle at `occurredAt` vs `revokedAt`/`expiresAt`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| A7  | Deleted source still appears allowed                                                                               | Dedicated `denied-deleted-source` outcome independent of audience membership                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| A8  | Targeted scope probing of a valid snapshot id stays invisible                                                      | Scope-mismatched reads journal a `denied-scope-mismatch` event on the snapshot's own scope before refusing                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| A9  | A design's markup carries a secret the filter cannot read                                                          | A Canvas holding a design is shared only with `acknowledgedMarkupSharedAsWritten`; markup holding a token or key in a recognisable shape is refused; a Project-file or Browser-capture asset never leaves                                                                                                                                                                                                                                                                                                                                                                                                |
| A10 | A shared frame is drawn outside the frame policy                                                                   | Frames travel only from share version 10, which an older reader refuses as a future version; the viewer draws them with the live Canvas's own design block                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| A11 | A shared prototype's page is opened without the snapshot's audience                                                | The page is ticketed only on an allowed, journaled share access that names a running design the snapshot holds; the ticket is single-use and expires in 10 seconds                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| A12 | A share copies a picture the document does not show, or other bytes than were shared                               | The share panel shows each image a snapshot copies and the request names their digests, so a snapshot that would copy any other is refused; only the images the document displays (not one named only in a comment) are copied, resolved under the version's own provenance, sniffed as raster images, within 3 MiB each and 4 MiB together, named only by share-local references; the journal names each by SHA-256 and the bytes stay in the managed store, checked against that digest on every read; an image whose bytes are gone or changed is dropped with its references                         |
| A13 | A picture placed on a whiteboard reaches more than an image block does                                             | From Canvas version 51 (share version 32) a board's picture is an item that names one of the Canvas's image blocks and gives it a box; it holds no source, path, digest, or bytes of its own. The Canvas policy refuses a name that holds no image block and a block placed twice, so a share copies exactly the images A12 admits, and an older reader refuses the item as a future version. The viewer draws the picture from the share's own address for that block's image as an SVG image under its image policy, with no script; an image the share does not carry draws as its frame and alt text |
| A14 | A range of cells in its own format carries more than how a number reads                                            | From Canvas version 55 (share version 37) a sheet's cell format is a range of its own sheet, one of six formats, and for a currency one of ten codes; the decode refuses any other field, a range on another sheet, and a code on any other format, and an older reader refuses it as a future version. It holds no text, value, or address outside the sheet, and the public link writes each cell's value as it is                                                                                                                                                                                     |
| A15 | A shared dashboard's filters carry more of the sheet than the share already does, or reach a block they should not | From share version 38 a snapshot's dashboard carries each filter's column label and values (at most 3 filters of 64 values, each a label the export text rule admits) and, per chart it places, one index per point and filter; the values are read from the shared sheet's own cells, so nothing leaves that the sheet does not already carry. The decode refuses a chart the dashboard does not place or the share does not hold, an index past its filter's list, and points that do not line up with the chart; the viewer only hides points, and a public link refuses filters outright             |
| A16 | The rows behind a shared metric or table carry more of the sheet than the share already does                       | From Canvas version 56 (share version 39) a snapshot's metric or table drawn from a sheet carries the rows its range covers, with every column of that sheet, as values, at most 500. The host adds them only when the sheet itself is among the share's blocks, so nothing leaves that the shared sheet does not already carry; the sheet address stays behind. The decode refuses a row without one value per column and a table whose rows behind it are not its own rows one for one; the viewer computes nothing, and a public link refuses them outright                                           |
| A17 | A shared document names a Project file and gives away where the Project keeps it                                   | From Canvas version 57 a Work or Code Canvas's text may name a file of its Project as `octant:file/<path>`. A share, a public link, the phone, and every export write every inline reference as its name alone, as they did for a Canvas or a thread, so the path never leaves the host and the share needs no version of its own; the viewer opens nothing                                                                                                                                                                                                                                              |
| A18 | A share, an export, or another computer carries a change the person has not accepted                               | From Canvas version 58 the person can have the agent suggest its changes. A suggestion is a fact of its own `canvas-suggestions` aggregate, never a version: a share, a public link, the phone's reading, every export, the artifact mirror, and artifact sync read versions only, so they carry the accepted result alone, and a suggestion is erased with its Canvas. A share needs no version of its own: the setting is the Canvas's and no snapshot carries it                                                                                                                                      |

## Runtime surface

The policy is owned by `CanvasShareService` (`apps/server/src/canvas/`) and
reached through `/api/canvas/share`, `/api/canvas/share-revoke`, and
`/api/canvas/share-access` on the loopback Canvas API.

- Create and revoke require the same server-owned Canvas authority as any other
  Canvas mutation, then the snapshot policy's own consent, scope, and expiry
  checks against the authoritative current version.
- Reading a snapshot is authorized by the snapshot alone — audience membership,
  expiry, and revocation evaluated at request time against the host-authenticated
  principal — and serves only the sanitized document admitted at create time.
- Every evaluated read is journaled as an access-log event before its outcome is
  returned; an access that cannot be recorded is refused rather than served
  unaudited. The raw user-agent stops at the route and is reduced to a coarse
  browser family. A request that names a Canvas, host, or Project the snapshot
  was never shared from is journaled as `denied-scope-mismatch` against the
  snapshot's own scope — the owner sees the probe, and the caller still receives
  the same scope-free refusal, learning nothing about the share it guessed at.
- A host that restarts with sharing disabled still holds the snapshots it minted.
  A read that names one of them is journaled as `denied-sharing-disabled` before
  the refusal is returned, so turning sharing off does not blind the owner's log.
  An unknown snapshot id is journaled for nobody — a row for a guessed id would
  make the log an oracle — and both callers receive exactly the same refusal, so
  only the owner's view distinguishes them.
- Snapshot create, revoke, and access-log frames are journaled, so revocation and
  the access log are rebuilt by replay and survive restart.
- Sharing is local-only: a snapshot is served over loopback to a principal this
  host authenticates. There is no link, upload, or relay, and the UI says so.

## Residual risk

- The only principal this host can currently authenticate for a snapshot is the
  local user, so an owner-visible audience is in practice this device. Paired
  devices are already accepted by the contract and policy; publishing them as
  selectable audience members waits on device pairing.
- Static export (`canvas-share-static-export-v1`) has no runtime owner: it
  produces an irrevocable offline copy, which the revocable snapshot surface
  deliberately does not ship.
- Browser UX packaging and native Electron presentation remain outside this
  slice.
