# Artifact format

This topic specification owns the bytes of the two artifact formats Octant
writes outside its own journal, for a reader or writer in another codebase:
the artifact bundle (`octant.artifact-bundle/1`) and the replica entry
(`octant.replica-entry/2`), the keys a replica store holds them under, what a
store has to offer, and the two checked-in files that pin them. It states what
one file is and what a reader concludes from a set of files. When the host
publishes, pulls, restores, or binds, who may approve or revoke, and what the
person sees are owned by [Artifact replica sync](artifact-replica-sync.md);
what a Canvas document may contain is owned by [Canvas](canvas.md); what a
replica is and where it may live is owned by [Architecture:
persistence](../architecture.md#persistence).

The code is the definition: the contract modules for what a file may hold, and
the host's reader and policies for what a reader concludes from it. This page
restates them for someone who cannot import them. No test reads the page.
Tests hold two checked-in files to the code, the [conformance
vectors](#vectors) and the [member listing](#member-listing), and the page
describes those files. Where the page and the code differ, the code governs
and the page is wrong.

| Layer               | Identifier                                | Defined in                                                                                                                                             |
| ------------------- | ----------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Canvas definition   | `schemaVersion`, 1 to the current version | `canvas.ts`, `canvasIdentity.ts`, `canvasCardFields.ts`, `canvasActionBlock.ts`, `canvasBrand.ts`, and `questionnaire.ts` in `packages/contracts/src/` |
| Artifact bundle     | `octant.artifact-bundle/1`                | `packages/contracts/src/artifactBundle.ts`                                                                                                             |
| Replica entry       | `octant.replica-entry/2`                  | `replicaEntry.ts`, `canvasBoard.ts`, and `canvasChoiceAnswer.ts` in `packages/contracts/src/`                                                          |
| What one file is    | A verdict                                 | `replicaMembershipService.ts` and `replicaDeviceKeyService.ts` in `apps/server/src/replica/`                                                           |
| Which records count | Membership                                | `packages/domain/src/replicaMembershipPolicy.ts`                                                                                                       |
| How entries apply   | An outcome or a refusal                   | `packages/domain/src/replicaEntryPolicy.ts` and `apps/server/src/replica/replicaArtifactSyncService.ts`                                                |
| Which text travels  | The share filter                          | `packages/contracts/src/canvasExportText.ts`                                                                                                           |
| Store               | Three operations on keys                  | `packages/plugin-api/src/replicaStore.ts`                                                                                                              |

A bundle is one version of one artifact. An entry is one signed, write-once
record in a store: it carries a bundle, a change to a Canvas's comments or
decision-form answers, or a membership record. A store is a set of keys that
are written once and never replaced.

The current Canvas schema version is `CANVAS_SCHEMA_VERSION` in the Canvas
contract. The member listing carries it as `canvasSchemaVersion`, and this
page names it without repeating the number. The vectors carry under the same
key the latest version their sample documents declare, which stays where it is
when the current version moves.

## Canonical text

An entry is text with exactly one byte form, and a content hash is taken over
text in the same form. A reader decides whether an entry is canonical by
decoding it strictly, writing the result again, and comparing bytes; a writer
writes only that form. The form is what ECMAScript's
`JSON.stringify(value, null, 2)` writes, followed by one line feed, for a
value whose keys are in the order given below. In full:

- **Encoding.** UTF-8 with no byte-order mark. A byte sequence that is not
  valid UTF-8 is not a file of this format.
- **Layout.** Two spaces per level, one member or element per line, `": "`
  between a key and its value, no space before a comma or after an opening
  bracket, line feed (U+000A) line ends, and one line feed after the closing
  brace. An empty array is `[]` and an empty object is `{}`.
- **Strings.** `"` is written `\"`, `\` is `\\`, and U+0008, U+0009, U+000A,
  U+000C, and U+000D are `\b`, `\t`, `\n`, `\f`, and `\r`. Any other character
  below U+0020 is `\u00` and two lowercase hex digits. A surrogate that has no
  partner is `\ud` and three lowercase hex digits. Every other character is
  written as itself: `/`, `<`, `>`, `&`, U+007F, U+2028, U+2029, and every
  character outside ASCII are not escaped.
- **Numbers.** The text ECMAScript gives a number: the shortest digits that
  read back as the same double and, of several equally short, the ones nearest
  its value, so the smallest double is `5e-324` and not `4e-324`. From 10⁻⁶ up
  to, and not including, 10²¹ the text has no exponent (`0.000001`, `1.5`,
  `42`, `9007199254740991`). Outside that range it is digits with an optional
  fraction, `e`, a sign, and an exponent with no leading zero: `1e-7`,
  `1.5e-7`, `1e+21`. Negative zero is `0`. `0.0`, `1.50`, `1E3`, `1e7`, and
  `-0` are not canonical, and a value that is not a finite double cannot be
  written. A field the contract declares a whole number holds at most 2⁵³ − 1
  (`9007199254740991`). Outside a definition those fields are
  `origin.sequence`, `approvalSequence`, a run's `from` and `to`, the header's
  `sequence`, `reviewContext.sequence`, and the `sequence` of an `after`, each
  1 or more; `cut` and `requestedAt`, each 0 or more; and a viewport's `width`
  and `height`. Any other number may be larger when it is written as
  ECMAScript writes the double it reads as: `9007199254740994` is canonical,
  and `9007199254740993`, which reads as `9007199254740992`, is not.
- **Absent fields.** An optional field with no value is left out. `null` is
  written only where the type of a field includes it: `provenance.projectId`;
  the value of a metric, a key-value entry, a summary item, and an action
  block's filter; and a cell of a table or a spreadsheet, a formula cell's
  `cached` value included. Nothing outside a definition is ever `null`.
- **Key order.** An entry's own keys go out in the order the [kinds
  table](#kinds) gives: `format`, `kind`, `origin`, then the keys of its kind.
  The encoder states that order itself, and the listing's `entries` repeats
  it; the contract declares `kind` before `format` for a version and a
  tombstone, and their files have `format` first all the same. Everything an
  entry carries, from the bundle's header to a block or a change, goes out in
  the order its contract declares, which is the order of every table on this
  page and of the member listing. A sentence of this page that names an
  object's keys names them in that order too: `artifact` is `canvasId`,
  `hostId`, `projectName`; `kept` is `version`, `runs`; a run is `from`, `to`;
  and an element of `after` is `instanceId`, `sequence`. A map keyed by names
  its author chose has no declared order: its keys go out in the order an
  ECMAScript object lists them, which is whole-number names first, in
  ascending numeric order, then every other name in the order it was given. A
  whole-number name is the decimal text of a whole number from 0 to
  4294967294, with no sign and no leading zero; `01`, `-1`, `1.5`, and
  `4294967295` are other names. The maps are a design system's and a design
  block's `brand`, a mockup node's `overrides`, a treemap node's `values`, and
  a flow scenario's `initialValues` and `edgeOutcomes`. Two files that differ
  only in the order of a map's other names are two different documents with
  two different hashes. The host's write policy refuses a definition that has
  a key named `__proto__`, `prototype`, or `constructor`, so a map cannot use
  those names: the entry is a record that counts, and no host opens the
  version.
- **Text limits** count UTF-16 code units. A trimmed text has no white space
  at either end as ECMAScript's `trim` defines it: U+0009 to U+000D, U+0020,
  U+00A0, U+1680, U+2000 to U+200A, U+2028, U+2029, U+202F, U+205F, U+3000,
  and U+FEFF. U+0085, U+180E, U+200B, and U+2060 are not white space.
- **Ids** are kept as given. A UUID is 8-4-4-4-12 hex digits in either case,
  with its four hyphens and nothing around it, of any version, the nil UUID
  included. The host writes lowercase. Ids are compared as text, with no
  folding of case, so two ids that differ only in the case of a letter are
  different ids. The id derived from a key and the id in a file's key are
  lowercase. An entry whose `origin.instanceId` holds a capital is therefore a
  path-mismatch, and an approval whose `subject` holds a capital is a
  bad-signature. An `approver` or a `founder` with a capital names no
  computer, and an `artifact.canvasId` that differs from the header's
  `canvasId` only in case is not the header's.

Nothing is normalised on the way in. An entry with a carriage return, a tab
for indentation, a different escape, a duplicated key, a `null` for an absent
field, or a field, kind, or format this page does not define is not a record.

## Artifact bundle

A bundle is one JSON object with two keys, in this order: `octant`, the
header, and `definition`, the Canvas document.

| Header key  | Value                                                                 |
| ----------- | --------------------------------------------------------------------- |
| `format`    | `octant.artifact-bundle/1`                                            |
| `canvasId`  | The artifact's id: a UUID, constant across its versions               |
| `versionId` | This version's id: a UUID                                             |
| `sequence`  | The version's number in its writer's history of the Canvas: 1 or more |
| `title`     | Trimmed, 1 to 256 units                                               |
| `mode`      | `chat`, `work`, or `code`                                             |
| `projectId` | The Project it belongs to on the computer that wrote it: a UUID       |
| `hostId`    | Trimmed, 1 unit or more. See below                                    |
| `createdAt` | A [time](#ids-and-text), as `2026-10-12T08:00:00.000Z`                |

`title`, `mode`, and `projectId` repeat the definition's `title` and its
provenance's `mode` and `projectId`. A host writes them equal, and no reader
compares them, so a file from another writer can carry two titles. A card in
the host's library shows the definition's title and the header's `createdAt`.
The mode it shows is the header's while the artifact is not open in a thread
on that host; once it is, the mode is that of the provenance the host gave it
there.

Every `hostId` is trimmed text of 1 unit or more, with no upper bound and no
pattern: in the header, in an entry's `artifact`, in `provenance`, and in a
source manifest entry. The decoder does not hold it to the form of an instance
id, so an entry whose `artifact.hostId` is not a UUID decodes.

The bundle has two writers. For a version on the computer that wrote it, they
differ in one line:

- **In a replica entry**, `hostId` is the instance id of the computer that
  first published the artifact. A later version another computer writes keeps
  that id; the artifact does not become that computer's. A reader refuses a
  version or a tombstone whose `artifact.canvasId` is not the header's
  `canvasId`, or whose `artifact.hostId` is not the header's `hostId`; either
  difference is enough. The file is still a record, and the refusal is check 7
  of [How entries about a Canvas apply](#how-entries-about-a-canvas-apply). No
  reader checks that the id names a member.
- **In the artifact mirror**, a file the host writes to a folder the person
  chose, `hostId` repeats the definition's `provenance.hostId`, which is
  `local`, the name every host has for itself. The mirror writes
  `<name>.octant.json`, with a Markdown reading and an SVG picture beside it.
  The file names are for people; the header carries the identity. The mirror
  writes the header and the definition it holds without decoding them again;
  the text is canonical because a committed version was decoded when it was
  made. A mirrored file is not signed and is not an entry, and the host reads
  one back in any JSON layout. [Canvas: artifact
  mirror](canvas.md#artifact-mirror) owns where it goes.

So the SHA-256 of a mirrored file is not the content hash of the entry that
carries the same version. On a computer that took a version another computer
wrote from the replica into a thread, the mirrored file differs further. The
header's `sequence` and `projectId` are that computer's own. In the
definition's `provenance`, the first version it took keeps the writer's
`actor`, `providerInstanceId`, `modelId`, `createdAt`, and `mode` and has
`local` as its `hostId` and that computer's `projectId` and `threadId`, and a
later version carries the whole `provenance` of the version it follows there.
Every source manifest entry's `hostId` is the artifact's origin, the `hostId`
its entries carry, in place of the one its writer gave.

The host publishes no version whose bundle, written alone as canonical text,
is longer than 4 MiB (4,194,304 bytes), and its mirror reader refuses a longer
file. The bound is on the bundle and not on the entry: inside an entry the
same lines are indented two spaces further, under the entry's own keys, so an
entry file can be longer. The host's replica reader does not hold an entry to
the bundle bound, so it applies a version whose bundle is longer than a host
would publish. It holds the entry file to a bound of its own: one whose text
is longer than 8,388,608 UTF-16 code units, twice the number of the bundle
bound, is unreadable, as [What a reader concludes about one
file](#what-a-reader-concludes-about-one-file) says. A writer keeps to the
bundle bound.

A bundle holds no file. A picture, a video, a font, or a file is named by
reference (a source manifest entry, a generated image's id, a generated
video's job id, a kept copy's digest and size, a capture's id, and, in a
design or a design system, a Project file's path or a Google font's family),
and the bytes stay with the host that holds them. The one exception is a
`design` block, which may hold bytes as text where the host's write policy
admits them. The markup of a frame or of a component may hold inline SVG, a
`data:image/` address in a `src`, `srcset`, `poster`, or `background`
attribute, and a `data:` address of any type, a font included, in a CSS
`url()` or `image-set()` wherever one stands: in a `style` element, a `style`
attribute, or a presentation attribute such as `fill`. The block's `styles`
may hold the same CSS addresses. An `href` takes no `data:` address. These
bytes count toward the bundle's size like any other text.

## Canvas definition

The definition is a Canvas document as the Canvas contract defines it. Its
top-level keys, in order:

| Key              | Value                                                                  |
| ---------------- | ---------------------------------------------------------------------- |
| `schemaVersion`  | A whole number from 1 to the current Canvas schema version             |
| `title`          | Trimmed, 1 to 256 units                                                |
| `provenance`     | Who made the version and where. See below                              |
| `sourceManifest` | What the version was made from: at most 128 entries                    |
| `presentation`   | Optional: `inline` or `sidebar`                                        |
| `designSystem`   | Optional                                                               |
| `document`       | Optional                                                               |
| `directions`     | Optional: at most 16                                                   |
| `agentEdits`     | Optional: `suggest`                                                    |
| `blocks`         | At most 128, of which at most 64 `image` blocks and at most 16 `video` |

`provenance` holds `hostId`, `projectId`, `actor`, `providerInstanceId`,
`modelId`, `createdAt`, `mode`, and `threadId`, in that order. The host writes
`local` as its `hostId`, and `modelId` is trimmed and 1 to 200 units. An
`actor` is `kind` (`system`, `local-user`, or `agent`) and `actorId`, a UUID.
A source manifest entry holds `sourceId`, `kind`, `hostId`, `projectId`,
`opaqueRef`, `displayName`, and an optional `sourceVersion` with
`contentSha256` (64 lowercase hex digits) and `observedAt`, a time. Its
`displayName` is trimmed, 1 to 256 units, and holds no `/` or `\`. Its `kind`
is `attachment`, `file`, `artifact`, `preview`, `browser`, `evidence`,
`image`, or `thread`, and its `opaqueRef` is a [token](#ids-and-text) of at
most 256 units that does not start with `file:` in any mix of upper and lower
case. The ids in `provenance` and the manifest name things on the computer
that wrote the version and resolve nowhere else.

`projectId` in `provenance` is `null` for a Canvas of a Chat thread that is in
no Project, and only there. The host neither mirrors nor publishes such a
version, so a bundle it wrote names a Project in its header and in its
provenance.

Every block starts with `blockId` and `schemaVersion`. `kind` comes third,
except in the five reference kinds (`artifact-reference`, `file-reference`,
`preview-reference`, `browser-reference`, and `evidence-reference`), where it
comes last, after `sourceId`, `label`, and an optional `detail`. A block's own
`schemaVersion` is a whole number from 1 to the current version. Nothing holds
it to its document's, so it may be earlier or later. The decoder's floors read
the document's version alone. The host's write policy reads the block's own
version for its rules about text, which [Schema versions](#schema-versions)
gives, and for a diagram node's `role`. The decoder holds a `role` to a
[token](#ids-and-text) under every version; the policy takes any token in a
`diagram` block that declares a version before 19, and only `process`,
`decision`, or `terminator` from 19 on.

### Member listing

`docs/design/fixtures/artifact-format/members.json` gives every key of the
bundle, the definition, each of the 49 block kinds, the comment and answer
changes, and an entry of each of its ten kinds, in the order a writer emits
them. It is written from the contracts and a test holds it to them, so it is
the block catalogue for a reader that cannot import the contract. This page
does not restate it.

| Key                   | Holds                                                                                                                                                                              |
| --------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `kit`                 | The version of the listing's own notation                                                                                                                                          |
| `canvasSchemaVersion` | The current Canvas schema version                                                                                                                                                  |
| `floors`              | The version floors the decoder holds, each a version (`since`) and a sentence (`requirement`)                                                                                      |
| `bundle`              | The bundle's two keys and its header                                                                                                                                               |
| `definition`          | The definition's keys, with `provenance`, the source manifest, and the rest                                                                                                        |
| `blocks`              | One shape per block kind, by kind                                                                                                                                                  |
| `commentChanges`      | The four comment changes, by kind, with every anchor                                                                                                                               |
| `choiceAnswerChanges` | The two answer changes, by kind                                                                                                                                                    |
| `entries`             | An entry's own keys, by kind: the head and the keys after it                                                                                                                       |
| `artifactKinds`       | What each block kind counts as (`counts`), the cases of a `design` block (`design`), and block lists with the kind each reads as (`examples`). See [Artifact kind](#artifact-kind) |

A shape is one of four things:

- **A structure** is `{"keys": [...]}`: the keys of an object in declared
  order, each as a pair of the key's name and the shape of its value. A name
  that ends in `?` is an optional key, and the name `[string]` stands for a
  map with names its author chose.
- **A list** is an array holding the shape of one element.
- **A choice** is `{"one of": [...]}`: the value follows one of the shapes,
  the one whose JSON type, literals, and keys it has. A table row is a list or
  a structure, and a spreadsheet cell a text or a structure, so some
  alternatives differ in type alone. A choice stands for `provenance`, an
  anchor, the two forms of `heatmap` and of `math`, and the like.
- **A text** is a JSON type (`string`, `number`, `boolean`, or `null`); a
  literal, which is text in single quotes or a number, `true`, or `false`
  written as it is, so a bare `true` admits `true` alone; alternatives joined
  by `|`; `1 to canvasSchemaVersion` for a schema version; or a name in angle
  brackets where another section nests: `<bundle>` and `<definition>` for
  those two, and `<block>`, `<commentChange>`, and `<choiceAnswerChange>` for
  one shape of `blocks`, `commentChanges`, and `choiceAnswerChanges`.

Every order the listing states is the order of an array. None rides on the
order of a JSON object's members, which not every parser keeps: `blocks`,
`commentChanges`, `choiceAnswerChanges`, `entries`, and the counts of
`artifactKinds` are looked up by name.

The listing gives names, order, optional keys, and alternatives. It does not
give value limits (lengths, counts, ranges, and patterns), rules that span
fields (a chart takes `valueLabels` only when it is a bar or grouped bar
chart), or what each floor covers: a floor's `requirement` is a sentence for a
person, and a floor can cover a kind, a field, one value of a field, or a
count. The floor for version 37, the deck kit, also covers an image block's
`focus` and `aspect` and a video block's `posterAt`. All of these are in the
contract modules, the floors as `CANVAS_VERSION_GATES` in `canvas.ts`, and a
reader that decodes definitions strictly holds them.

### Schema versions

[Canvas: presentation and schema
versions](canvas.md#presentation-and-schema-versions) owns the version rules.
For a reader of this format they come to these:

- A reader that knows versions up to N refuses a document that declares a
  later one. It is a future version, not a damaged file, and an entry that
  carries it is unreadable to that reader.
- A kind or field that has a floor at version N is valid only in a document
  that declares N or later. The decoder holds a document's declared version to
  its floors, which the listing names, so a document that breaks one is not a
  record.
- Versions 2, 39, 40, 41, 42, and 57 have no floor in the decoder. What they
  added decodes in a document that declares an earlier version, and its entry
  is a record that counts. What the host's write policy,
  `validateCanvasDefinition` in `packages/domain/src/canvasPolicy.ts`, makes
  of such a document differs by version:
  - What 39, 41, and 42 added are fields: the definition's `document` and a
    block's `figure` (39); a sheet's `banded` and `dataBars` and a column's
    `validation` and `total` (41); a dashboard's `filters` and a chart's
    `smallMultiples` (42). The policy refuses a document that declares an
    earlier version and carries one of them.
  - What 2 added is a diagram's `layout` and its nodes' `x`, `y`, and
    `positioned`. The policy does not refuse a document that declares version
    1 and carries them.
  - What 40 and 57 added is a form of text and no field: a Markdown link whose
    address names a Canvas, a thread, or a file of the Canvas's Project. It is
    `[name](octant:canvas/<canvasId>)` or `[name](octant:thread/<threadId>)`
    from 40, with the id a UUID in lowercase, and `[name](octant:file/<path>)`
    from 57. A `<path>` is one or more segments joined by `/`, with no `/` at
    either end. A segment is written with `A` to `Z`, `a` to `z`, `0` to `9`,
    `.`, `_`, `~`, and `-`, and with `%` and two hex digits, `A` to `F` as
    capitals, for a byte of its UTF-8; every byte that is not one of those
    characters is written so. Decoded, a segment is valid UTF-8, is not `.` or
    `..`, and holds no `/`, `\`, character below U+0020, or U+007F, and the
    decoded path is at most 1,024 units. The decoder reads all of it as text
    under any version. The policy checks it only in the `text` of a
    `rich-text` or `callout` block, and only where the document and the block
    both declare 40 or later; it refuses the file form unless the block
    declares 57 or later. Its test reads characters and does not parse
    Markdown. Outside a fenced code block and outside a code span that opens
    and closes on one line, it looks for `octant:`, in any mix of upper and
    lower case, in three places: after `](`, any white space, and a `<` or
    none; after any `<`; and after a `[label]:` that starts a reference
    definition within three spaces of the start of a line, any white space,
    and a `<` or none. A fence is a run of three or more backticks, or of
    three or more tildes, within three spaces of the start of its line. Its
    block ends at the next line that starts the same way with a run of the
    same character at least as long, whatever follows the run on that line,
    which can be sooner than Markdown ends it, and with no such line it runs
    to the end of the text. It refuses each one that is not the address of a
    link written `[name](address)`, with a title in double quotes after the
    address or none, in one of the three forms. So it refuses links Markdown
    reads as well formed (a name that runs over a line end or holds a `]`, an
    address in angle brackets, a title in single quotes) and text Markdown
    reads as no link (`<octant:` in a sentence, or in a code block made by
    indentation). A writer keeps to the one form and writes `octant:` nowhere
    else in those two kinds of block.
  - Version 39 also brought two rules about the same text, which the policy
    holds where the document and the block both declare 39 or later. It
    refuses a link written `[name](#block-<blockId>)` whose id names no block
    of the document. And it holds footnotes. A footnote is a line that starts,
    after at most three spaces, with `[^label]:`, where the label is 1 to 64
    units with no white space and no `]`, together with the lines under it
    that are not blank and start with a tab or with two or more spaces; a
    blank line ends it. Within one block the first note of a label is the
    note, and a later one of the same label is not counted. The policy refuses
    a note that reads as nothing or as more than 4,000 units, and a document
    with more than 512 notes in such blocks. Neither rule reads inside a
    fenced code block or a code span, which are found as above. A link to a
    block written another way and a call `[^label]` with no note are not
    refused.
- The policy also holds three budgets over the definition. No object or array
  sits more than 8 levels below the definition object, which is level 0, so
  `blocks` is level 1 and a block level 2. The listing gives nine shapes
  deeper than that, which no document the policy admits holds: under a node of
  a mockup's `definitions`, the `layout` and the `style` of a `breakpoints`
  size sit at level 9, and that `layout`'s `padding`, as an object, at
  level 10. Its string values, ids, kinds, and times included and keys left
  out, take at most 262,144 bytes in all as UTF-8. Written as JSON with no
  white space, the definition takes at most 1,048,576 bytes as UTF-8; its
  canonical text may be longer. The policy measures the document as it is
  given, and again after it has written the value each sheet formula computes,
  what the charts, metrics, and tables bound to a sheet read, and a design's
  component instances as drawn, so a document within a bound as written is
  refused when those additions take it past the bound. When a version enters a
  thread the host holds its own record of the version to the 1,048,576 bytes
  too: the definition inside an object with `schemaVersion`, `canvasId`,
  `versionId`, `sequence`, `createdBy`, and `createdAt`, written the same way.
  Around the first version a thread takes from a replica those keys take 265
  bytes where the document declares a two-digit version, so a host opens no
  such definition of more than 1,048,311 bytes, and a later version has a byte
  less for each further digit of the `sequence` it is given. The definition a
  host measures there is the one it records, in which every source manifest
  entry's `hostId` is the artifact's origin: 31 bytes more than `local` for
  each entry where the origin is an instance id, toward the text budget and
  the size alike.
- These are not all the policy holds. Among other rules it refuses a document
  whose `table` blocks hold more than 1,024 rows between them, whose `chart`
  blocks hold more than 64 series, or whose diagram blocks hold more than 512
  nodes or 1,024 edges between them; ids that repeat or name nothing in the
  document; and markup a design may not hold. A node is one of a `diagram`'s
  or a `mindmap`'s `nodes`, a `sequence`'s `participants`, a `state` block's
  `states`, an `er` block's `entities`, a `swimlane`'s `steps`, or a
  `whiteboard`'s `items`. An edge is one of a `diagram`'s `edges`, a
  `sequence`'s `messages`, a `state` block's `transitions`, an `er` block's
  `relationships`, a `swimlane`'s `connections`, or a `whiteboard`'s
  `connectors`. Rows and series are counted once the policy has written what a
  table or a chart bound to a sheet reads, so such a block counts what it
  reads and not what its file holds. [Canvas](canvas.md) owns those rules, and
  a writer in another codebase keeps all of them if a host is to open what it
  writes. The policy runs when a version enters a thread and not when an entry
  is read, so a host keeps an entry the policy would refuse in its library and
  refuses to open it.
- Every earlier version stays readable. A document keeps the version it was
  written at: a reader does not rewrite it to the current one, and its bytes
  and hash do not change.
- A host does not add, as the next version of a Canvas it holds in a thread, a
  version that declares a lower schema version than the one it holds. The
  entry still counts in the replica.

A reader that does not implement the block catalogue can still hold, verify,
and pass on a bundle: see [Conformance](#conformance).

### Artifact kind

An artifact has no kind field. The kind a library shows (`document`, `chart`,
`table`, `diagram`, `code`, `image`, `video`, `spreadsheet`, `design`,
`prototype`, `plan`, `dashboard`, `deck`, or `mixed`) is read from the blocks
of the version shown, by `artifactKindForBlocks` in
`packages/domain/src/artifactLibraryPolicy.ts`. [What stands](#what-stands)
says which version is shown; for a deleted artifact it is the bundle a
tombstone carries.

1. Each block in the definition's `blocks` counts once toward the kind the
   listing's `artifactKinds.counts` gives for its block kind, and not at all
   where that is `null`. A `design` block counts as `video` when it carries
   `motion`, else as `prototype` when its `runsScript` is `true`, else as
   `design`; `artifactKinds.design` lists those three cases in the order they
   are tried.
2. With nothing counted, the artifact is a `document`.
3. With one kind counted, the artifact is that kind. With two or more, it is
   `mixed` when the highest count is less than twice the count of the kind
   ranked second, which includes every tie for the lead, and otherwise the
   kind with the highest count.

No block holds another. A `tabs` pane, a `columns` track, a `dashboard` cell,
a `deck` slide, and a `flow` screen name blocks of the same `blocks` list by
`blockId`, and each block of the list counts once by its own kind whether or
not another block names it.

So a chart beside a table is `mixed`, and two charts beside a table are a
`chart`. `artifactKinds.examples` in the listing gives block lists with the
kind each reads as.

## Replica entry

### Files and keys

An entry is two files in a store, both written once:

- `<instanceId>/<sequence>.json`, the entry in canonical text;
- `<instanceId>/<sequence>.sig`, its detached signature.

`instanceId` is the writer's instance id in lowercase and `sequence` is a
whole number from 1 with no leading zero. A key names a slot when the whole of
it, from its first character to its last, matches
`^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[1-9][0-9]{0,15}\.json$`
and its number is at most 2⁵³ − 1. A reader lists every other key and does not
read it: a key with a line feed at its end names no slot. A key of the same
form that ends in `.sig` names no slot either. It is read only as the
signature of the `.json` key beside it, and with none beside it it is ignored
like any other key.

Every instance numbers its own entries, of every kind, in one sequence. A
sequence has gaps by design. A writer whose create is answered with "already
there" reads the key back: the same bytes mean its own earlier write landed,
and other bytes, or no file there, mean the slot is taken, so it leaves the
slot and builds the entry again for the next one. When the store cannot answer
that read, the host publishes nothing and tries the same slot again later. The
host gives up after 32 taken slots in a row. A founding record and a join
request have no next slot, because they are valid at sequence 1 alone: a
writer that finds its slot 1 taken starts again under a new key.

A writer writes the signature first and the entry second. A store, or a sync
client between two computers, may still show a reader the entry before its
signature. The reader then finds a bad signature, and reads the slot again on
every pull until the file is a record.

### Head

Every entry starts with the same three keys:

| Key      | Value                                                            |
| -------- | ---------------------------------------------------------------- |
| `format` | `octant.replica-entry/2`                                         |
| `kind`   | One of the ten kinds below                                       |
| `origin` | The writer: `instanceId`, `displayName`, `sequence`, `publicKey` |

`origin.instanceId` and `origin.sequence` are the ones in the file's key.
`displayName` is the name the writing computer gives itself: trimmed, 1 to 128
units, in Unicode normalisation form C, with no character below U+0020, no `/`
or `\`, and not `.` or `..`. A surrogate that has no partner may stand in it:
it counts as one unit and form C leaves it as it is. A reader decides form C
with the Unicode tables it runs on, and the host with those of its runtime;
the format names no Unicode version. Tables of an earlier version take a name
that later ones refuse when it holds a character the earlier ones do not know:
`a`, U+1ACF, U+0323 is in form C by the tables of Unicode 16.0 and is not by
those of 17.0. Such an entry is a record for one reader and unreadable for
another, so a writer keeps a name to characters every reader's tables know.

`publicKey` is the writer's Ed25519 public key as a SubjectPublicKeyInfo: the
12 bytes `302a300506032b6570032100` and the 32 key bytes, 44 in all, in
base64. Its text is 59 characters of the base64 alphabet (`A` to `Z`, `a` to
`z`, `0` to `9`, `+`, and `/`) followed by one `=`, and nothing else. Every
such text names 44 bytes. A key text of any other shape, such as the base64 of
43 or of 45 bytes, does not decode, and the entry is unreadable. The text is
also exactly the one base64 gives its bytes: the last character before the
padding has two bits no byte uses, and a text that sets either one names the
same bytes and is not the key's text.

### Kinds

The keys that follow the head, in order. Every key is required unless marked.

| Kind                   | Keys after the head                                                           |
| ---------------------- | ----------------------------------------------------------------------------- |
| `replica-founded`      | None. The writer's sequence is 1                                              |
| `join-request`         | `requestedAt`. The writer's sequence is 1                                     |
| `join-approved`        | `subject`, `subjectKey`, `subjectName`                                        |
| `join-accepted`        | `approver`, `approvalSequence`, `approvalHash`, `founder`. Sequence 2 or more |
| `revocation`           | `subject`, `cut`, optional `kept`                                             |
| `replica-left`         | `founder`. Sequence 2 or more                                                 |
| `artifact-version`     | `artifact`, `parents`, `contentHash`, `bundle`                                |
| `artifact-tombstone`   | `artifact`, `parents`, `contentHash`, `bundle`                                |
| `canvas-comment`       | `artifact`, `after`, `contentHash`, `change`                                  |
| `canvas-choice-answer` | `artifact`, `after`, `contentHash`, `change`                                  |

The sequence rules are part of the format: a founding record or a join request
at any other sequence, and an acceptance or a leaving record at sequence 1, is
unreadable. A revocation, an approval, and an entry about a Canvas are valid
at any sequence.

Membership records:

- `requestedAt` is when the request was written, in milliseconds since the
  Unix epoch: a whole number, 0 or more.
- `subject` is an instance id, `subjectKey` that instance's public key as a
  key text of the shape [Head](#head) gives, and `subjectName` its display
  name, held to the rules of `displayName`. A reader holds `subjectKey` to
  that shape, to being its bytes' own base64 text, and to `subject` being its
  id, and to nothing else. The key rules under [Signature and instance
  id](#signature-and-instance-id) are for `origin.publicKey` alone: an
  approval of a key that is no sound key is a record, and nobody can accept
  it. No reader compares `subjectName` with the name the subject gives itself.
- `approver` and `approvalSequence` name the slot of the one approval the
  joiner accepted, `approvalSequence` being 1 or more. `approvalHash` is the
  lowercase hex SHA-256 of that approval file's bytes, and `founder` is the
  instance id of the founder the joiner pinned.
- `cut` is the last of the subject's sequences that still counts, 0 when none
  does. `kept` is `version` (the number 1) and `runs`: at most 1,024 objects
  of `from` and `to`, each 1 or more and `from` not after `to`. A run is the
  consecutive sequences from one to the other, both included; runs ascend with
  at least one sequence between two of them, and none ends after `cut`. A
  revocation without `kept` keeps every slot up to its cut. One whose `kept`
  has no runs keeps none.
- `founder`, in a `replica-left` record, is the founder the leaving computer
  pinned.

Entries about a Canvas:

- `artifact` is `canvasId`, `hostId`, and `projectName`: the artifact; its
  origin, which a host writes as the instance id of the computer that first
  published the artifact and which no reader holds to be a UUID or to name a
  member; and the name of the Project its writer filed it under, trimmed and 1
  to 256 units.
- `parents` is at most 16 objects of one key, `versionId`, each named once:
  the versions this one revises, none for a first version and two or more for
  a merge. One made after the artifact was deleted also names some from before
  those. A tombstone's parents are the version heads its writer knew, and with
  more than 16 of them its writer makes several tombstones.
- `bundle` is the artifact bundle, nested. A tombstone carries the bundle of a
  version its writer held for the artifact. The host publishes a deletion from
  its library alone, and takes the version it came to hold last, counting each
  version from the first time it applied or published it; with two version
  heads that need not be the one its library showed. No reader holds that
  bundle to the tombstone's parents.
- `after` is at most 64 objects of `instanceId` and `sequence`, a whole number
  from 1, at most one per instance and in any order: for each other computer,
  the newest entry of the same kind about this Canvas the writer held when it
  made the change.
- `contentHash` is 64 lowercase hex digits. See [Content hash](#content-hash).

The rules above that span the elements of a list are rules of the format, as
the sequence rules are. An entry is unreadable when its `kept` has a run with
`from` after `to`, runs that do not ascend with at least one sequence between
two of them, or a run that ends after `cut`; when its `parents` names a
version twice; and when its `after` names an instance twice. Ids are compared
as text there as everywhere.

### Comment changes

A comment `change` is one of four, by its `kind`:

| `kind`      | Keys after `kind`                                     |
| ----------- | ----------------------------------------------------- |
| `comment`   | `commentId`, `anchor`, `author`, `body`, `createdAt`  |
| `reply`     | `commentId`, `replyId`, `author`, `body`, `createdAt` |
| `resolve`   | `commentId`, `resolvedBy`, `resolvedAt`               |
| `tombstone` | `commentId`, `deletedBy`, `deletedAt`                 |

`author`, `resolvedBy`, and `deletedBy` are actors, a `body` is trimmed and 1
to 4,096 units, and times are in the header's form. An `anchor` says what the
comment is on, by its `kind`, and every anchor carries `blockId` next:

| Anchor `kind` | Keys after `blockId`                                                      |
| ------------- | ------------------------------------------------------------------------- |
| `block`       | None                                                                      |
| `node`        | `nodeId`                                                                  |
| `edge`        | `edgeId`                                                                  |
| `row`         | `rowId`                                                                   |
| `region`      | `regionId`, `x`, `y`, `width`, `height`                                   |
| `stroke`      | `strokeId`, `points`: 2 to 128 objects of `x` and `y`, each from 0 to 100 |
| `frame`       | `frameId`, optional `elementId`                                           |
| `parts`       | `parts`: 2 to 8 `block`, `node`, `edge`, `row`, or `frame` anchors        |

A region's and a stroke's numbers are percent of the block's drawn box from
its top-left corner. A stroke's are bounded, both ends included, and two of
its points may be equal; a region's `x` and `y` are any finite number, so a
region may start outside the box, and its `width` and `height` are 0 or more,
so a region of no width and no height is a point.

A `parts` anchor's `blockId` is its first part's, compared as text, and it
names each part once. Both are rules of the format: an entry whose `parts`
anchor breaks one is unreadable. A part is written whole, with its own `kind`
and `blockId`, and parts may be on different blocks. Two parts are the same
when they have the same `kind` and the same text made by joining, with `:`,
the part's `blockId` and the id after it, and for a `frame` part its
`elementId` as well, empty when it has none. A part of another `kind` is never
the same part, so a block and a node of that block may both be parts, and a
frame may be a part beside one of its elements. Because an id may hold `:`,
two parts with different ids can join to the same text and count as one: a
`node` part with `blockId` `a:b` and `nodeId` `c`, and one with `blockId` `a`
and `nodeId` `b:c`.

### Answer changes

A choice-answer `change` is one of two, by its `kind`, which is its first key:

- `set` has one other key, `answer`: an object of `blockId`, `questionId`,
  `questionFingerprint`, `selectedOptionIds`, optional `customAnswer`,
  optional `note`, optional `acceptedRecommendation`, optional
  `reviewContext`, optional `selectedLabels`, optional `keeps`, `author`, and
  `answeredAt`, in that order.
- `clear` carries, after `kind`, `blockId`, `questionId`, `clearedBy`, and
  `clearedAt`, in that order, and no fingerprint.

A decision form is a `choice` block. An answer's `blockId` is that block's
`blockId`, and its `questionId` is the `id` of one of the block's `questions`.

A question id, an option id, and a fingerprint are trimmed and 1 to 64 units,
of any characters. `selectedOptionIds` is always there and holds 0 to 20
option ids; the decoder does not hold them to differ from one another.
`customAnswer` and `note` are trimmed and 1 to 2,000 units each.
`acceptedRecommendation` is `true` or `false`. `selectedLabels` holds 0 to 20
labels, each trimmed and 1 to 256 units, and nothing holds their number to the
number of option ids. `author` and `clearedBy` are actors, and `answeredAt`
and `clearedAt` are times. No rule spans these fields: an answer with no
option and no written answer decodes.

`reviewContext` is the view the answer was given against: `versionId`, a UUID;
`sequence`, 1 or more; and optional `viewport`, `directionId`, and
`prototypeState`. A `viewport` is `width` and `height`, both there and whole
numbers from 240 to 4,096, and an optional `label`, trimmed and 1 to 64 units.
A `prototypeState` is `flowBlockId`, optional `scenarioId`, `screenId`, and
optional `overlayId`, each a token.

`keeps` is at most 20 objects of `optionId` (trimmed, 1 to 64 units), `label`
(trimmed, 1 to 256 units), `canvasId` and `versionId` (UUIDs), and `keep`
(`look` or `template`). Nothing holds a keep to name a chosen option. It names
versions on the computer that took the answer. A host never writes it into an
entry and drops it from one it reads, so it reaches no other computer; when it
is there it is part of the text the content hash covers, and a malformed one
makes the entry unreadable.

`questionFingerprint` says which wording of the question was answered, so an
answer to a question that has since changed reads as stale. It detects a
change and defends against nothing. Settling which change stands does not read
it. A reader that tells whether an answer still fits its question computes the
fingerprint of the question as the version it shows reads and compares the two
as text, and a writer of a `set` computes it. It is
`canvasChoiceQuestionFingerprint` in
`packages/domain/src/canvasChoiceAnswerPolicy.ts`:

1. Write, as JSON text with no white space between tokens and strings escaped
   as under [Canonical text](#canonical-text), a list of eight values: the
   question's `id`, `prompt`, and `selection`; its options in their order,
   each as the pair of `id` and `label`; and `minSelections`, `maxSelections`,
   `allowCustom`, and `allowNote`, each `null` when absent. A ninth value
   follows only when the question's block has `candidates` whose `questionId`
   is the question's `id`: those candidates, each as the list of `optionId`,
   `canvasId`, and `keep`, sorted in code-unit order of the three joined by
   U+0000. A question's `header` and an option's `description` and
   `recommended` are not part of it.
2. Hash the text's UTF-16 code units with two unsigned 32-bit values, `a` from
   `0xdeadbeef` and `b` from `0x41c6ce57`. Below, × keeps the low 32 bits of a
   product, and `>>>` shifts right and brings in zeros. For each unit `c`, `a`
   becomes (`a` XOR `c`) × 2654435761 and `b` becomes (`b` XOR `c`)
   × 1597334677.
3. At the end `a` becomes ((`a` XOR (`a` >>> 16)) × 2246822507) XOR ((`b` XOR
   (`b` >>> 13)) × 3266489909), and then `b` becomes ((`b` XOR (`b` >>> 16))
   × 2246822507) XOR ((`a` XOR (`a` >>> 13)) × 3266489909) with the new `a`.
4. The fingerprint is (the low 21 bits of `b`) × 2³² + `a`, written in base 36
   with lowercase letters and no leading zero.

For the question `owner` of the vectors the text is
`["owner","Who owns the release notes?","single",[["north","North"],["south","South"]],null,null,true,true]`
and the fingerprint is `1nmutbc3xzs`.

### Ids and text

- **UUIDs:** a canvas id and a version id wherever they occur, a direction's
  `origin.versionId` included; a source id, which is every `sourceId` and each
  of a plan task's `sourceIds`; an instance id, an actor's `actorId`,
  `commentId`, `replyId`, `regionId`, and `strokeId`. In a definition also
  `provenance`'s `projectId` where it is not `null`, its `providerInstanceId`,
  and its `threadId`; a source manifest entry's `projectId`, which is never
  `null`; an image block's `generatedImageId` and `browserCaptureId`; a video
  block's `generatedVideoJobId`; a design asset source's `imageId` and
  `captureId`; and a choice candidate's `canvasId`.
- **Tokens:** `blockId`, `nodeId`, `edgeId`, `rowId`, `frameId`, `elementId`,
  and `directionId` wherever they occur, and the four ids of a
  `prototypeState`. A token is 1 to 128 units unless a field says otherwise
  and matches `^[A-Za-z0-9][A-Za-z0-9._:-]*$` from its first unit to its last:
  it starts with an ASCII letter or digit, continues with ASCII letters,
  digits, `.`, `_`, `:`, and `-`, and holds nothing else. The patterns on this
  page are ECMAScript's without flags, where `$` is the end of the text and
  never the place before a final line feed: `abc` followed by a line feed is
  no token. Inside blocks most other ids are tokens as well, and so are the
  texts that name one, under many key names of which not all end in `Id`
  (`from`, `to`, `source`, `target`, `column`, `groupBy`), and one key name
  can hold a token in one block kind and free text in another. The listing
  writes each as `string`, so the contract modules alone say which text inside
  a block is a token. The exceptions below are the ids that are not.
- **Other ids inside blocks:** in a `choice` block, the `id` of a question, an
  option, and a section, each of a section's `questionIds`, and a candidate's
  `questionId` and `optionId` are trimmed text of 1 to 64 units with no
  pattern. A design asset's `assetId` is 1 to 64 characters: an ASCII letter
  or digit, then ASCII letters, digits, `.`, `_`, and `-`. A mockup definition
  slot's `slotId` is a token of at most 64 units. A direction's
  `origin.screenId` is trimmed text of 1 to 128 units with no pattern. An
  action block's `threadRef` and `pullRequestRef` are trimmed, 1 to 512 units,
  and `opaque:` or `ref:` followed by one or more ASCII letters, digits, `.`,
  `_`, `:`, and `-`.
- **Names in a map** follow the map's own rule and not the token pattern: in a
  `brand`, `color-`, `font-`, `radius-`, or `space-` and then 1 to 32
  lowercase ASCII letters, digits, and `-`, the first of them a letter or a
  digit; in a mockup node's `overrides`, trimmed text of 1 to 64 units; in a
  flow scenario's `initialValues` and `edgeOutcomes`, trimmed text of 1 to 128
  units. A name in a treemap node's `values` is a token.
- **Times** are in one form, `YYYY-MM-DDTHH:MM:SS.mmmZ`: ASCII digits, a
  capital `T` and `Z`, and exactly three digits of milliseconds. A time names
  an instant of the proleptic Gregorian calendar: a year from 0000 to 9999, a
  month from 01 to 12, a day that month has in that year, an hour from 00 to
  23, and a minute and a second from 00 to 59. `24:00:00.000` and a second of
  60 are not times. `requestedAt` alone is a number.
- **Hashes** are SHA-256 in 64 lowercase hex digits.

### Content hash

`contentHash` is the lowercase hex SHA-256 of one part of the entry written
alone as canonical text, final line feed included:

- for `artifact-version` and `artifact-tombstone`, the bundle;
- for `canvas-comment` and `canvas-choice-answer`, the change.

The part is written from the left margin. Inside the entry its first line
follows the part's key (`  "bundle": {` where the part alone has `{`) and
every other line is indented two spaces further, so the hash is not the hash
of a range of the entry file.

### Signature and instance id

The signature is Ed25519 ([RFC 8032](https://www.rfc-editor.org/rfc/rfc8032))
over the bytes of the `.json` file, by the key in `origin.publicKey`. The
`.sig` file is the 64 signature bytes in base64 with padding: 86 characters of
the alphabet a key text uses followed by `==`, 88 ASCII characters in all and
nothing else, no line feed, and exactly the text base64 gives those bytes. The
last character before the padding has four bits no byte uses, and a text that
sets one of them is not the signature's text.

Libraries disagree at the edges of Ed25519, so a reader has to match the host
on each of these:

- The 44 bytes of `origin.publicKey` start with the 12 bytes given under
  [Head](#head).
- Its 32 key bytes, read least significant byte first with the top bit of the
  last byte set aside, are a number below the field prime 2²⁵⁵ − 19.
- The key is not a point of small order. With the top bit of the last byte set
  aside, the 32 key bytes are none of these five, in hex: `00` 32 times; `01`
  and `00` 31 times;
  `26e8958fc2b227b045c3f489f2ef98f0d5dfac05d3c63339b13802886d53fc05`;
  `c7176a703d4dd84fba3c0b760d10670f2a2053fa2c39ccc64ec7fd7792ac037a`; and
  `ec`, `ff` 30 times, and `7f`. The top bit is not compared, so each of the
  five is refused with that bit clear and with it set. Those ten texts are the
  eight points of small order and the two texts that write the points of order
  one and two with the top bit set. A signature under such a key says nothing
  about who signed.
- The first half of the signature, its first 32 bytes with the top bit of the
  last one set aside, is none of those five either. The holder of a key can
  write such a first half, and libraries then disagree about the signature.
- The second half of the signature, read least significant byte first, is
  below the group order.
- The check is the plain equation, without multiplying by the cofactor, and
  the first half is taken as its 32 bytes: a first half that is a second text
  of a point, such as a number at or above the field prime, is no signature.

A key that fails one of the first three rules, and a signature that fails one
of the last three, is a bad-signature. The three key rules hold
`origin.publicKey` alone and not `subjectKey`.

The host checks the key and the first half of the signature itself, by their
bytes, because the libraries it runs on differ there: one takes a key or a
first half of small order when the equation holds, and the other refuses both.
It takes the last two rules from those libraries, which agree on them.

An instance id is derived from the key, so no record can name another key for
an id:

1. Take the SHA-256 of the 44 SubjectPublicKeyInfo bytes.
2. Keep the first 16 bytes, and count them from 0.
3. Set the high four bits of byte 6 to `1000` and the high two bits of byte 8
   to `10`.
4. Write the 16 bytes as lowercase hex in groups of 8, 4, 4, 4, and 12.

The key of RFC 8032's first test vector has the SubjectPublicKeyInfo
`MCowBQYDK2VwAyEA11qYAYKxCrfVS/7TyWQHOg7hcvPapiMlrwIaaPcHURo=`, whose SHA-256
begins `06e3fd8fda29bb60ab59557de61edb0a`, so its instance id is
`06e3fd8f-da29-8b60-ab59-557de61edb0a`. The whole digest in hex is the key's
fingerprint.

### What a reader concludes about one file

A reader decides from the two files alone, in this order, and every reader
reaches the same verdict:

1. The `.json` bytes do not decode as an entry of this format, or are not the
   canonical text of the entry they decode to, or carry a key that is not
   written as its own base64 text, which holds `origin.publicKey` and an
   approval's `subjectKey` alike: **unreadable**.
2. The entry's `origin.instanceId` and `origin.sequence` are not the ones in
   its key: **path-mismatch**.
3. There is no `.sig` file, or it is not exactly the 88 characters of a
   64-byte signature, or the instance id is not the id of `origin.publicKey`,
   or, for a `join-approved`, `subject` is not the id of `subjectKey`, or the
   key or the signature fails a rule above, or the signature does not verify:
   **bad-signature**.
4. Otherwise the file is a record.

The first fault in that order is the verdict: a file that is not canonical and
is also misfiled is unreadable.

The host has one more check, which comes after the four steps and applies to a
file they make a record: the text of its `.json` file, final line feed
included, is no longer than the host's journal keeps, and a longer one is
**unreadable**. The bound is 65,536 UTF-16 code units for the six membership
kinds and 8,388,608 for an entry about a Canvas. A longer file that is also
misfiled or badly signed keeps the verdict of the earlier step. A valid
membership record is longer than its bound only through a long `kept`: a run
takes 50 units and the digits of its two numbers, 82 units at most, and the
rest of a revocation takes at most 1,181, so no revocation of fewer than 785
runs is too long. An entry about a Canvas is longer than the other only
through something the format does not bound: the bundle of a version or a
tombstone, when it is well past the [bound a host publishes
within](#artifact-bundle), or `artifact.hostId`, which all four kinds carry
and where a host writes an instance id.

A record is not yet an entry that counts. Whether it counts depends on its
writer's standing, and for an entry about a Canvas on its content, its hash,
and what it follows. A wrong content hash does not change what the file is:
the file is a record, and the entry is refused when a reader comes to apply
it.

### Which records count

[Artifact replica sync:
membership](artifact-replica-sync.md#membership-as-wired-today) owns this
rule. Membership is a pure function of the founder a reader pinned and the
membership records it holds, so two readers that hold the same records agree.
In outline:

- A reader holds every membership record that is valid on its own, whoever
  wrote it, and keeps what it holds from one pull to the next. A valid
  membership record with other bytes for a slot it already holds one in is
  held beside the first, and neither replaces the other.
- An instance is capped at the lowest of its sequences where the reader holds
  two membership records with different hashes. No membership record of that
  instance at that sequence or later is used, the two in that slot included,
  and its cut is the sequence before it unless a revocation or a leaving
  record sets a lower one. When the slot is the pinned founder's first, its
  founding record is not used and nobody is admitted. Only membership records
  are such evidence: a second entry about a Canvas in a slot caps nothing.
- Nobody is admitted unless the reader holds the pinned founder's
  `replica-founded` record. The pinned founder is the root and has no parent,
  whatever acceptance it wrote.
- A computer's parent is named by its own lowest-sequence `join-accepted`, and
  only when the approval that record names, by writer, sequence, and hash, is
  held, sits before any slot of its writer that holds two different records,
  is a `join-approved`, and names that computer. When that acceptance names no
  such approval the computer has no parent: an acceptance at a higher sequence
  is never read in its place. An approval the cap takes out of use gives no
  parent either, so the computer that accepted it is not listed, where one
  whose approval is past its parent's cut is listed and not admitted. The
  `founder` an acceptance names is not compared with the pinned founder. An
  acceptance is read whatever cut and kept slots its writer has; only the cap
  of two records in one slot takes it out of use.
- From the founder down, a computer is admitted when its parent is admitted
  and the approval's slot counts for the parent.
- A revocation counts against a computer when its writer is an ancestor of
  that computer (its parent, its parent's parent, and so on to the founder),
  the writer is admitted, and the revocation's slot counts for the writer. A
  revocation written by the computer itself, by a computer beside or below it,
  or naming the founder counts against nobody, so the founder cannot be
  revoked. A computer's cut is the lowest of the `cut` of each revocation that
  counts against it and the sequence before its lowest slot that holds two
  different records; a leaving record that takes effect lowers it further.
  Revocations are weighed for every computer in the tree, admitted or not, and
  a revoked computer stays admitted.
- A computer has kept slots only when a revocation that counts against it
  carries `kept`, with or without runs. Its kept slots are then the sequences
  inside a run of every such revocation, which is none when one of them has no
  runs or when their runs share no sequence. A counting revocation without
  `kept` sets a cut and narrows nothing. The derived state gives the kept
  slots as ascending runs cut off at the computer's cut: a run that starts
  after the cut is left out, and a run that passes the cut ends at it.
- A leaving record takes effect when its writer is admitted, it names the
  pinned founder, and its slot counts under the cut and kept slots its writer
  has from revocations and from two records in one slot, before any leaving
  record is weighed. A record at that cut itself counts. The writer's cut is
  then the sequence before its lowest such record, its kept slots end there,
  and the derived state marks it `left`. A leaving record past that cut, in a
  slot not kept, naming another founder, or written by a computer that is not
  admitted changes nothing and does not mark its writer `left`. The founder
  can leave, by a leaving record that sits before any slot of its own that
  holds two records: it stays admitted and stays the root, and its cut is the
  sequence before that record. Leaving gives nobody below a cut. A computer
  the leaver approved at a sequence before the record stays admitted, and an
  approval or a revocation the leaver wrote at or after the record does not
  count.
- What an instance wrote at a sequence counts when the instance is admitted,
  the sequence is at or before its cut, and, when a counting revocation
  carries `kept`, the sequence is in its kept slots.

The derived state lists the pinned founder and every computer a chain of
parent edges connects to it, admitted or not, and no other computer. When the
reader does not hold the pinned founder's `replica-founded` record, or holds a
second membership record in that founder's first slot, the derived state lists
nobody, the founder included. The founder comes first. A reader then takes the
listed computers one at a time from the front of the list and adds, at the end
of the list, the computers whose parent that one is, in ascending order of the
sequences of the approvals they accepted. A computer's children so come after
every computer of their parent's generation: in the vectors the order is
North, South, West, East, Guest. A computer that wrote no acceptance naming a
held approval of it that is in use has no parent and is not listed, whoever
approved it and whatever founding record it wrote. A computer that wrote a
founding record of its own and also accepted a listed computer's approval is
listed under that computer.

A record this derivation does not use is held and changes nothing: another
founder's record, a leaving record that names another founder, an approval
nobody accepted, a revocation by a computer that is not above its subject. The
cap is the one exception, here and for a leaving record that does not take
effect: each of these is still a membership record, and when its slot also
holds a different membership record its writer is capped there.

A host reads only the slots it holds nothing in, so it keeps the first record
it read in a slot and does not see other bytes that show there later. It reads
a held slot again only when it approves a join: it reads the request's slot
from the store, and holds the file there beside any other record it holds for
the slot. Two readers that hold different records for one slot can derive
different memberships, and agree when they hold the same records.

A store can hold more than one founding record, and nothing in it says which
replica is the person's. A member pinned its founder when it founded or
joined. A reader that is not a member has to be told the founder's instance id
by the person.

### How entries about a Canvas apply

[Artifact replica sync: entries](artifact-replica-sync.md#entries) and
[publish and pull](artifact-replica-sync.md#artifact-sync-publish-and-pull)
own these rules.

On one pull a reader first holds every membership record it read, and then
takes the records about a Canvas writer by writer: instance ids in code-unit
order, and each writer's entries by ascending sequence. The order a store
lists keys in plays no part. An entry that has to wait is set aside. After a
pass that applied at least one entry, the reader takes the entries set aside
again, in the same order, and it repeats this until a pass applies none or
sets none aside. Only an applied entry counts: after a pass that applied none
the reader does not look again, even when a refusal in that pass settled the
slot an entry waits for, and that entry applies on the next pull. An entry
that waited and then applied has its outcome and no refusal. One still set
aside at the end is refused as `sequence-gap` for that pull, and the reader
meets it again on the next.

A reader takes each record about a Canvas through these checks, in this order,
and the first that fails is its refusal:

1. Its text passes the [share filter](#share-filter), or it is
   `unsafe-content`.
2. Its `contentHash` is the hash of what it carries, or it is `hash-mismatch`.
3. The reader has applied nothing else at this slot. Two entries are the same
   when their kind and their `contentHash` are the same: the same entry again
   changes nothing, and another one is `hash-mismatch`. A host reads no slot
   again once it has applied the entry there, so this check is for a reader
   that does: one that reads every slot on every pull meets each applied entry
   again, and that changes nothing.
4. Its writer is admitted, or it is `unknown-instance`, and its slot counts
   for its writer, or it is `revoked-instance`. A writer the derived state
   does not list is not admitted.
5. Every earlier slot of its writer that the store lists is settled, or it
   waits as `sequence-gap`. A slot the store does not list holds nothing back,
   nor does one that does not count for its writer. A version or a tombstone
   skips this check during a restore.
6. For a comment or an answer change, every slot its `after` names is settled,
   or it waits as `sequence-gap`. One kind of unsettled named slot holds
   nothing back: a slot of an admitted writer that does not count for that
   writer. Every other unsettled named slot is waited for with no limit: a
   slot nobody wrote, and a slot that holds an entry about a Canvas from a
   writer that is not admitted. A slot of such a writer that is settled,
   because it holds a membership record, a file that is not a record, or an
   entry refused for its content or its hash, holds nothing back.
7. A version or a tombstone's bundle carries the `canvasId` and the `hostId`
   of its entry's `artifact`, each compared as text. And an entry of any of
   the four kinds does not name, with an `artifact.hostId` other than the
   reader's own instance id, an artifact whose origin is the reader's instance
   id, or a Canvas the reader holds in a thread and has neither published nor
   applied a version or a tombstone for. An entry that fails either is
   `names-local-artifact-as-foreign`.
8. A version whose `versionId` the reader already holds for the same artifact
   has the content hash of the version it holds, or it is `hash-mismatch`.
   Version ids are held for each `canvasId` apart, and a tombstone's bundle is
   not checked. A version that arrives again in another slot with the same
   content hash applies and its slot is settled; the version held first keeps
   its parents and its writer.

A restore is the read that brings a store onto a computer under a new
identity. It takes the place of the pulls the host makes on its own, at start
and on its interval, from the moment that identity is admitted and has no cut
until it has finished. A pull the person asks for while it runs is an ordinary
pull, with all eight checks. It reads the slots the computer holds nothing in,
each writer's newest first and one from each writer in turn, in batches, and
ends with one ordinary pull. In those batches a version or a tombstone skips
check 5 and no other check, so it can apply before its writer's earlier slots
are read. A comment or an answer change skips nothing.

Nothing waits for what an entry carries beyond those checks. A version or a
tombstone does not wait for the versions its `parents` name, and a reader need
not hold them: a named parent the reader does not hold is not a head and holds
nothing back, and when it arrives later it is held and is not a head, because
an entry the reader holds already names it. A comment or an answer change does
not wait for a version of the Canvas it names. It applies whether or not the
reader holds a version or a tombstone for that `canvasId`, and its threads and
answers are kept under the `canvasId` and are the Canvas's when a version
arrives.

A slot is settled for a reader once it holds a membership record there, has
applied the entry there, has refused the entry there as `unsafe-content`,
`hash-mismatch`, or `names-local-artifact-as-foreign`, or has read a file
there that is not a record. Nothing waits for a settled slot. Those three
refusals are lasting, whether they come from the entry's bytes or from what
the reader held when it met the entry: which of two bodies under one version
id it applied first, or whether the artifact is its own. A reader does not
read a slot again once it holds a membership record there, has applied the
entry there, or has refused it for one of the three, so it does not see a file
a store shows there later, and what it applied stands. Two readers can so
settle one slot differently, and each keeps its verdict. A second entry about
a Canvas in a slot is never evidence against its writer's key; only a second
membership record is.

A writer's standing is weighed when a reader meets an entry, and not again. An
entry a reader applied stays applied, and its slot stays settled, when a
membership record it reads on a later pull makes that slot stop counting. Two
readers that read a revocation at different times can so hold different
entries of the revoked computer.

The other refusals settle nothing, and the reader meets the entry again on a
later pull: its writer may be admitted by then, or the slot it waits for may
be settled. A key that the store lists and whose bytes the reader cannot get
yet is not settled either, so an entry that has to wait for that slot waits.

A file that was not a record is read again on every pull, and is taken in once
it is one: its signature arrived, or the reader learned its kind. Its slot was
settled all the while, so a change that names it in `after` may have applied
without it, and a reply, a resolve, or a deletion that applied before its
comment is dropped as [below](#comments-and-answers-once-applied). A dropped
deletion is not remembered: the comment stands on that reader once it is taken
in.

So each reader applies comment and answer changes in an order their writers
saw: a reply after its comment, a resolve or a deletion after what it acts on.

An artifact's origin is each reader's own: the `artifact.hostId` of the first
version or tombstone it applied or published for the artifact. Later entries
do not change it, so readers that applied entries in a different order can
hold different origins for one artifact. A comment or an answer change is
filed under its `artifact.canvasId` alone, and its `artifact.hostId` and
`projectName` change nothing a reader holds. An entry's `artifact.hostId` does
not have to be the origin a reader holds. Check 7 is the only place it is
compared: with the bundle header's `hostId`, for a version or a tombstone, and
with the reader's own instance id, when that id is the origin the reader
holds, or when the reader holds the Canvas in a thread and has neither
published nor applied a version or a tombstone for it. So an entry that names
another origin, or a text that is no instance id, such as `local`, is
`names-local-artifact-as-foreign` on such a reader and passes check 7 on every
other, which keeps the origin it holds.

#### Share filter

The host lets no credential, secret-shaped value, or file path out in an
artifact, and takes none in. The rule is `isCanvasShareSafeText` in
`packages/contracts/src/canvasExportText.ts`, which every export shares, and
`unsafe-content` is that function's answer for one of these texts:

- for a comment or a reply, its `body`; a resolve and a deletion carry none;
- for a `set`, its `blockId`, `questionId`, each of `selectedOptionIds`,
  `customAnswer`, `note`, and each of `selectedLabels`; for a `clear`, its
  `blockId` and `questionId`;
- for a version or a tombstone, the definition's `title`, every string value
  at any depth under `blocks` (values, not the names of a map), and each
  source's `displayName`.

Nothing else is read: not the header, `provenance`, `opaqueRef`,
`projectName`, or the definition's other keys. A text fails when it holds any
of the following, anywhere in it. No shape needs a boundary before or after
it, so a longer run of the same characters fails too. The letters and digits
below are ASCII letters and digits, and letter case is ignored for ASCII
letters only: no other character counts as one or stands for one, so `sk-` and
ten Cyrillic letters pass, and so does `baſic training`, written with U+017F.
White space is the set under [Canonical text](#canonical-text), and a quote is
`"` or `'`.

- **A secret-shaped value:** `sk-`, optionally `proj-`, and 10 or more
  letters, digits, `_`, or `-`; `ghp_`, `gho_`, `ghu_`, `ghs_`, or `ghr_` and
  20 or more letters, digits, or `_`; `github_pat_` and 20 or more of the
  same; `AKIA` or `ASIA` and 16 letters or digits; `Bearer`, one or more
  characters of white space, and 12 or more letters, digits, or `._~+/=-`;
  `Basic`, white space likewise, and 8 or more letters, digits, or `+/=`;
  `xoxb-`, `xoxa-`, `xoxp-`, `xoxr-`, or `xoxs-` and 10 or more letters,
  digits, or `-`; or `-----BEGIN `, any letters and U+0020 spaces or none, and
  `PRIVATE KEY-----`.
- **A file path**, which is one of four forms at the very start of the text or
  after white space or one of ``"'`()[]{}<>|,;``: `file://` and at least one
  more character that is not white space, a quote, a backtick, or an angle
  bracket; a `/` that starts two or more segments of letters, digits, `.`,
  `_`, and `-` with `/` between them; `../` or `..\`; or a letter, `:`, and
  `\`.
- **A URL** that parses by the WHATWG URL Standard, which ECMAScript's `URL`
  follows, and has the `file:` scheme, a user name or password, or a parameter
  with a sensitive name. Each text is parsed alone, with no base URL, and a
  user name or a password counts when it is not empty. Two kinds of text are
  tried: the whole text with the white space at its ends removed, and each run
  around a `://`, taken from left to right. Every one of them is read, so a
  whole text that passes does not spare a run inside it:
  `note: https://north@example.com/` fails. A run reaches back from the `://`
  over letters, digits, `+`, `.`, and `-`, never past the end of the run
  before it, starts at the first letter among them, and runs forward to white
  space, a quote, a backtick, or an angle bracket, less every `)`, `,`, `.`,
  and `;` at its end. With no letter before the `://` there is no run, and the
  search goes on after that `://`. Nothing need follow a `://`, so
  `see file:// here` fails. A `://` inside an earlier run starts no run of its
  own, whether or not that run was a URL, so
  `https://a.example/?next=https://b.example/?token=1` is one run whose only
  parameter is `next`, and it passes. Before it reads a text, the standard
  drops the C0 controls and spaces at both ends and every tab and line end
  within it. By that standard a whole text that begins with an ASCII letter,
  then any ASCII letters, digits, `+`, `-`, or `.`, and then a colon is a URL,
  so `note: see ?token=1` fails. It is no URL where the standard asks for a
  host after the colon and cannot read one from what follows: after `http`,
  `https`, `ws`, `wss`, or `ftp`, and after any such word when `//` follows
  the colon. So `http: see ?token=1` passes, and so do `Note 1: see ?token=1`
  and `naïve: see ?token=1`, which begin with no such word. A parameter is one
  of the query, or one of the fragment when the fragment holds a `=` that is
  not percent-encoded. Both are split at `&` only, and a name ends at its
  first `=`. The query begins after the first `?`, so `??token=1` holds the
  name `?token` and passes. One `?` at the start of the fragment is dropped,
  so `#?token=1` fails and `#/?token=1` passes. A parameter needs no value, so
  a URL that ends `?token` fails, and its name is compared after `+` is read
  as a space and percent-encoded bytes are decoded as UTF-8. Bytes that are
  not UTF-8 become U+FFFD, a `%` without two hex digits after it stays as it
  is, and a byte order mark stays in the name; none of them ends the reading
  of the parameters that follow. The sensitive names are `token`,
  `access_token`, `id_token`, `refresh_token`, `auth`, `authorization`,
  `signature`, `sig`, `x-amz-signature`, `x-amz-credential`,
  `x-amz-security-token`, `api_key`, `api-key`, `apikey`, `key`, `password`,
  `passwd`, `secret`, `session`, `code`, and `jwt`.

The filter judges shape and not meaning, so it also refuses ordinary text that
has one of those shapes: `basic` followed by a long word, a word that holds
`sk-` such as `task-management`, a route such as `/api/users`, and a picture
written as a JPEG `data:` address, whose base64 text begins `/9j/`. It is not
versioned with the entry format. A reader that has to agree with a host on
`unsafe-content` implements that function as it stands; the words here are a
guide to it. The vectors carry what it is built on: `shareFilter.patterns`
holds the three regular expressions as this build has them, `secret` for the
first shape above, `filePath` for the second, and `parameterName` for the
sensitive names, and `shareFilter.cases` holds texts with the verdict on each.
The cases follow each step of the URL reading above. They do not walk every
part of the three expressions, which are there to be used as they are. A build
that changes the filter fails the test that reads them.

### What stands

Nothing is overwritten and nothing picks a winner between versions. A version
is a head while no version or tombstone the reader holds for the same artifact
names it as a parent, and a tombstone is always a head. A tombstone takes a
version out of the heads only by naming it in `parents`. A reader lists every
version head first, in code-unit order of its `versionId`, and then every
tombstone, in code-unit order of its writer's instance id and, for one writer,
in ascending order of sequence compared as a number. Ids are compared as
written and never by a language's collation.

- An artifact with one version head is `current`, also when a tombstone stands
  beside it.
- With two or more version heads, however many, it is `two-versions` until a
  person keeps one or merges them, and the result is a new version with every
  head as a parent, or 16 of them where there are more.
- With no version head and at least one tombstone it is `deleted`. A later
  version brings it back, and the tombstone stays in the log.
- With no version head and no tombstone, which takes versions that name
  themselves or each other as parents, it is `current` with no version to
  show, and the host's library does not list it.

These four are what the log alone gives, and what the host shows for an
artifact that is not open in a thread on it once none of its own versions
waits to be published: a host counts a version it has queued as one it holds.
For a Canvas that is open in a thread there the host weighs that thread's own
versions as well, and can show another status for the same heads; [Artifact
replica sync](artifact-replica-sync.md#artifact-sync-publish-and-pull) owns
that.

A version's parents and writer are those of the first entry a reader applied
or published under its version id. A later entry with the same id and body
applies and changes neither, so two readers that applied the two in different
orders can derive different heads.

Of several version heads, a card in the host's library shows the one whose
header carries the latest `createdAt`. For a deleted artifact it shows the
bundle a tombstone carries, and of several tombstones the one whose bundle
carries the latest `createdAt`. The host compares the `createdAt` texts, which
order as their instants do because a time has one form. Of heads with the same
`createdAt` it shows the one it applied first, so two readers can show
different ones.

For the bundle shown, the title is the definition's `title`, and the mode and
the time are the header's `mode` and `createdAt`; for a deleted artifact that
is the time of the version the tombstone carries, since a tombstone has no
time of its own. The dialog a card opens is not the card: with several version
heads its title is that of the head first in the order above, by `versionId`,
and the mode it shows is the `mode` of that definition's `provenance`, not the
header's. The Project name shown is the `artifact.projectName` of the version
or tombstone the reader applied or published last for the artifact, or of a
version of its own that waits to be published, whichever bundle it shows, so
it too can differ between readers. A comment or an answer entry does not
change it.

### Comments and answers once applied

A comment change that applies is then taken into the Canvas's threads, and a
change that can no longer take effect is dropped without a refusal:

- a comment whose id is already held, or one that arrives when the Canvas
  already holds 1,024 comments;
- a reply whose comment is not held, whose `replyId` is already held under any
  comment of that Canvas, or one that arrives when its comment already holds
  128 replies;
- a resolve of a comment that is not held or is already resolved, so the first
  resolve a reader applies stands;
- a deletion of a comment that is not held.

A deletion removes the comment and its replies. Ids are held per Canvas, and
only while what they name is there: a comment's id while the comment is on the
Canvas, and a `replyId` while its reply is. A deletion frees the comment's id
and the ids of its replies. A later comment with the same `commentId` then
applies as a new comment with no replies, and until one does, a reply, a
resolve, or a deletion that names the id is dropped. Both counts are of what
the reader holds when the change applies, whoever wrote it, so a deletion
makes room.

The resolve that stands is the first one a reader applies, whatever times the
resolves carry, so two readers can hold different `resolvedBy` and
`resolvedAt` for a comment that two computers resolved without seeing each
other. A comment or a reply keeps the change's `author` as its author, and the
host records beside it the entry's `origin.instanceId` and
`origin.displayName` as the computer it came from. A resolve keeps
`resolvedBy` and `resolvedAt` and records no computer.

A dropped change has still applied: its slot is settled, nothing waits behind
it, and it is not taken in later. Inside a thread a reply stands after its
comment and after every change its writer had seen. Replies that two computers
wrote without seeing each other, like threads they started so, stand in the
order a reader applied them, which can differ between readers.

Answers to one question of a decision form settle on one. A question is one
`questionId` in one `blockId` of one Canvas, each compared as text.
`questionFingerprint` is not part of it, so answers to two wordings of one
question compete, and a change for another question is never compared. Among
the changes a reader holds for a question:

1. A change is superseded by a change of the same writer for the same question
   at a higher sequence, whatever times the two carry, and by another writer's
   change for the same question whose `after` names a slot of this writer at
   the same or a higher sequence. The named slot may hold an entry about
   another question. Having seen a change counts for more than the time on it.
2. Of the changes nothing supersedes, the one whose `answeredAt` or
   `clearedAt` is the latest instant stands.
3. Between equal instants the one whose instance id is last in code-unit order
   stands, and between two of one instance the one at the higher sequence.
4. Should every change be superseded by another, which takes entries that name
   each other, rules 2 and 3 run over all of them.

When a `set` stands, the question's answer is its `answer` without `keeps`.
When a `clear` stands, the question has no answer. Every reader that holds the
same changes settles on the same change. A host that already holds an answer
equal to the standing one in every field but `reviewContext` keeps the one it
holds, and an absent `selectedLabels` counts as equal to an empty one. So two
hosts that hold the same changes can show different `reviewContext` for the
answer, and one can show an empty `selectedLabels` where the other shows none.

### Joining

When a computer joins, both screens show a six-digit code. It is a consistency
check and not a secret. It is derived from nine values joined by single line
feeds, with none after the last: the text `octant.replica-join.v2`; the
joiner's instance id, display name, instance id again, and public key; the
approver's instance id and public key; and the founder's instance id and
public key. Each instance id is written as the records write it, in lowercase,
and each public key as the 60-character text of an `origin.publicKey`. The
joiner's instance id, display name, and public key are those of the `origin`
of its `join-request`; the approver's key is the one in the `origin` of its
approval, and the founder's is the one in its `replica-founded` record. An
approval's `subjectName` and `subjectKey` are not read for the code. Take the
SHA-256 of that text in UTF-8, with U+FFFD in the place of a surrogate that
has no partner, read its first four bytes as a big-endian unsigned number,
take the remainder after dividing by 1,000,000, and write it as six digits
with leading zeros.

The joiner finds the founder itself. It takes the approver's lowest-sequence
`join-approved` that names it, then walks up from the approver, one accepted
approval at a time, to the first computer whose `replica-founded` record it
holds. Each step is a record the lower computer signed, so the walk reaches at
most one founder, and a loop reaches none. The walk begins at the approver
itself and follows the parent edges of [Which records
count](#which-records-count). At each computer a held `replica-founded` record
ends the walk with that computer as the founder, also when the computer wrote
an acceptance as well. Otherwise the walk moves to the writer of the approval
that the computer's lowest-sequence `join-accepted` names, and reaches no
founder when the computer has no such parent. The walk weighs no cut, kept
slot, or leaving record. A record at or after a slot of its writer that holds
two different records is not used, in the walk or in choosing the approval.

A host approves a request only while it is fresh: `requestedAt` is not later
than the approver's clock and not more than 24 hours before it. The format
does not carry that rule, and a reader does not apply it to an approval it
reads.

## Store

A store holds bytes under keys and offers three operations. It never parses a
file and needs no knowledge of this format.

- **List** every key, in pages when there are many.
- **Get** the bytes of one key, whole.
- **Create** a key with bytes only when the key is absent. When the key exists
  the store leaves it untouched and says so.

No key of the form under [Files and keys](#files-and-keys), `.json` or `.sig`,
is ever replaced, removed, or expired: readers that hold a record keep it, and
a reader that comes later has to find the same bytes. A store that cannot
refuse a second write to a key is not a store for this format: a computer that
lost an answer and wrote again, or two that share an identity, would otherwise
replace a record other readers already hold. A reader that comes to hold two
different membership records for one slot treats them as evidence against that
instance's key.

A store need not answer in order or at once. A new key may be missing from a
listing for a while, and a reader meets it on a later pull. A key that is
listed and that a get answers with "no such key" gets no verdict: its slot is
not settled, the pull goes on, and the key is read on a later pull. An entry
whose signature key gets that answer is a bad signature until the signature
shows; a reader asks for the signature by its name, listed or not. Any other
answer to a get, and a list that fails, ends that pull, and no entry about a
Canvas applies in it. A list that fails ends it before any file is read. A get
that fails ends it at that key: the membership records read before it are
held, and the verdicts reached before it stand.

What a store may not do is show a key and later show other bytes under it. It
also answers "already there" only for a key a get can read: a writer that is
told so and reads back nothing takes the slot for taken and builds its entry
again for the next one.

Keys are relative to the store's root. A store may hold other keys: a reader
ignores every key that names no slot, including the reserved `.octant-probe/`
names a connection test writes and never removes. A store or its operator may
remove a key of any other form at any time, a probe key included. No reader
concludes anything from one, and each counts toward the listing bound below.

The host bounds what it reads. It asks for the whole listing on every pull,
takes at most 1,000 pages, and refuses the listing whole when it does not end
there. A page is up to 1,000 keys of a bucket and 64 files of a folder, so a
host reads nothing from a bucket that holds more than 1,000,000 keys under its
prefix, or from a folder that holds more than 64,000 files, whatever those
keys and files name. Of one instance it reads the 100,000 lowest sequences,
and a slot past them is to it a slot the store does not list. A reader that is
to agree with hosts holds that bound and the two length bounds under [What a
reader concludes about one file](#what-a-reader-concludes-about-one-file); the
page bound decides only whether a host reads a store at all.

The largest file a host writes is an entry that carries a bundle. It publishes
no bundle over 4,194,304 bytes, and inside the entry each line of the bundle
gains two bytes, so such a file is under 6,300,000 bytes when its
`artifact.hostId` is an instance id, as a host writes it. No reader takes an
entry over 8,388,608 UTF-16 code units, which is at most 25,165,824 bytes of
UTF-8, so a store that takes that many bytes under one key holds every file a
reader takes. A signature is 88 bytes.

The provider of a store can read every file in it; nothing here is encrypted.

[Artifact replica sync: store](artifact-replica-sync.md#store) owns the two
stores a host opens, and [store
selection](artifact-replica-sync.md#store-selection) their settings and
credentials. A host opens no other kind. What each asks of the other side:

### A folder

The root is a directory named `Octant Sync` inside the folder the person
chose, and a key is a relative path under it, so an entry is the file
`Octant Sync/<instanceId>/<sequence>.json`. Another program that shares the
folder reads and writes those files directly. To create a key it has to fail
when the file exists and never show a half-written file under the key's name;
the host writes a temporary file beside the key, whose name starts with `.`,
and links it to the key's name only when that name is free.

The host lists and reads regular files only, and a key is the path as the
directory listing spells it: where a disk folds letter case, a writer's
directory named in capitals still holds no slot. It does not list:

- a symbolic link in a file's place;
- a file the sync client has not downloaded, which the host knows by a name
  that ends `.icloud` or, on macOS, by the flag that marks a file whose bytes
  are not on the disk;
- a conflict copy, which it knows by a name that holds `.sync-conflict-`, or
  ` (conflicted copy` in any letter case with no letter, digit, or `_`
  straight after it. No such name matches the key pattern, and neither does a
  name that ends `.icloud`.

When an entry is there and its signature is a symbolic link, or a file whose
bytes the sync client has not brought down, the pull ends at it with no
verdict. A signature the sync client still keeps under a placeholder name of
its own, such as `.3.sig.icloud`, is not there yet, so its entry is a bad
signature until it arrives.

A directory that is a symbolic link is not passed over as a linked file is. On
the runtime the server runs on, the listing goes into it, so a file under a
linked directory named as an instance id is a key. The host reads it when the
link leads inside `Octant Sync`. When the link leads outside, the read is
refused and every pull ends there, so a writer's directory has to be a real
one.

### A bucket

The host speaks a small part of the S3 protocol, over HTTPS only, to an
endpoint that may name a port and has no path of its own, and treats a
redirect as a failure. The bucket is in the path
(`https://<endpoint>/<bucket>/<key>`) or in the host name
(`https://<bucket>.<endpoint>/<key>`), as its settings say. An optional prefix
is a folder inside the bucket: the host drops any `/` at its ends and writes
it, and one `/`, before every key, so under the prefix `team/sync` an entry is
the object `team/sync/<instanceId>/<sequence>.json` and a list request's
`prefix` is `team/sync/`. The host sends `GET` and `PUT` and no other method,
and the four requests below and no other.

| Operation | Request                                                                         | Answers the host acts on                                                |
| --------- | ------------------------------------------------------------------------------- | ----------------------------------------------------------------------- |
| List      | `GET` on the bucket with `list-type=2` and `max-keys=1000`                      | 200 with an XML body; any other status ends the read                    |
| Get       | `GET` on the key                                                                | 200 with the bytes; 404 for no such key; any other status ends the read |
| Create    | `PUT` on the key with the header `If-None-Match: *`                             | 200 or 201 for stored; 409 or 412 for already there; any other fails    |
| Probe     | The same `PUT`, with no body, on `.octant-probe/<random UUID>` under the prefix | 200, 201, 409, or 412 for reachable                                     |

- **Addresses.** A list request is `GET /<bucket>?<parameters>` with the
  bucket in the path and `GET /?<parameters>` on the bucket's host name. Its
  parameters are `list-type=2` and `max-keys=1000`, `prefix` when one is set,
  and `continuation-token` on later pages, in the order of their names. The
  host sends no `delimiter`, no `encoding-type`, and no `start-after`, and
  relies on no order of the keys. In a path and in a parameter every byte but
  an ASCII letter, a digit, `_`, `.`, `~`, and `-` is written as `%` and two
  capital hex digits, a `/` inside a parameter included; the `/` between the
  parts of a key's path stands as it is.
- **Listing.** The host does not parse the body as XML. It searches the text
  for every `<Key>`, text with no `<` in it, `</Key>`, and for the first
  `<NextContinuationToken>` written the same way, with the element names
  exactly so: no namespace prefix, no attribute, and no CDATA section. In what
  it finds it reads `&lt;`, `&gt;`, `&quot;`, `&apos;`, and `&amp;` as their
  characters and no numeric reference. A listing ends at the first page that
  has no `NextContinuationToken` or an empty one; `IsTruncated` is not read. A
  page may hold fewer keys than `max-keys`, or none, and still go on. Each
  `Key` is the whole object key, prefix included: the host passes over a key
  that does not start with the prefix and takes a key listed twice once. Pages
  need not be one snapshot.
- **Bodies.** A create sends the whole file as one body, and a probe an empty
  one. The headers the host sets itself are `x-amz-content-sha256`,
  `x-amz-date`, `Authorization`, and, on a create and a probe,
  `If-None-Match`; its HTTP library adds the rest, `Host` and `Content-Length`
  included. A get returns the whole object; the host asks for no range.
- **Signing.** Every request is signed with AWS Signature Version 4 in the
  `Authorization` header, for the service `s3` and the region in the settings,
  over the headers `host`, `x-amz-content-sha256` (the SHA-256 of the body in
  hex), and `x-amz-date`. The `If-None-Match` header is sent and is not among
  the signed headers. The credential is an access key id and a secret key; the
  host sends no session token.
- **Waiting.** The host gives a request 30 seconds, its body included. A 408,
  429, 500, 502, 503, or 504, a redirect, and a request that gets no answer in
  that time, is tried three times in all, 0.1 and then 0.2 seconds apart, with
  the same signature. `Retry-After` is not read. A 401 or 403 is not tried
  again.
- **Create.** An endpoint has to honour `If-None-Match: *` by refusing the
  write when the key exists. The probe cannot tell an endpoint that ignores
  the header from one that honours it, since its key is new. The store module
  holds a fallback that asks first and then writes, for an endpoint without
  the header; no setting selects it.
- **Get.** A 404 for a `.json` key is "no such key", and for a `.sig` key a
  missing signature, as under [Store](#store).

## Versions

A reader of an entry that does not know an identifier, a kind, or a field
refuses the whole file. There is no partial read and no fallback. The host's
mirror reader is looser with a bundle file: it refuses an identifier it does
not know, wants the header's `canvasId` to be the Canvas's own and its
`versionId` to be text, passes over every other key of the header and of the
file, known or not, and takes the blocks of a definition that decodes
strictly.

- The header of `octant.artifact-bundle/1` is the nine keys above. What its
  definition may hold is versioned by the definition's own `schemaVersion`.
- `octant.replica-entry/2` is the ten kinds above with the fields this page
  gives. A kind, a field, or an anchor can be added under the same identifier,
  so the identifier alone does not say which build wrote a file; the member
  listing's `entries` gives the kinds and their keys as this build has them.
  No reader takes `octant.replica-entry/1`.

So a reader in another codebase should expect new kinds and fields under an
identifier it knows, treat an entry it cannot decode as unreadable and not as
damage, and keep the bytes of what it cannot read. An older reader finds such
an entry unreadable. Its slot is settled, so nothing waits for it, and the
reader takes the entry in once it is updated. For a revocation that means the
older reader goes on counting what the revocation cut until then, and keeps
what it applied in the meantime: [How entries about a Canvas
apply](#how-entries-about-a-canvas-apply) says why.

The vectors hold their documents at the Canvas schema version they were
written at, which makes the test fail when a later build would write or read
an existing entry differently.

## Conformance

What an implementation has to do depends on what it is for.

- **A store** implements list, get, and create-when-absent, and holds bytes
  unchanged.
- **A verifier** decides what one file is without the Canvas block catalogue.
  It takes one number from the member listing, `canvasSchemaVersion`, without
  which it cannot refuse a document for declaring a later version. It checks
  the layout, strings, and numbers of the canonical text by parsing and
  writing again, the key, the instance id, the signature, and the two length
  bounds. For the six membership kinds, and for a comment or an answer entry,
  whose limits this page gives, it reaches the host's verdict. For an entry
  that carries a definition it can show that a file is not a record; with the
  member listing it can also check key order, and still cannot check value
  limits or the version floors, which the listing gives as sentences, so it
  cannot show that such a file is one. It can check the content hash too,
  which decides not what the file is but whether a reader applies it.
- **An indexer** also derives membership and applies entries as above, the
  share filter included: the texts that filter reads are found by their place
  and need no block catalogue. It holds the two length bounds and the 100,000
  bound a host holds. It takes a definition as far as the member listing
  reaches: names, order, optional keys, alternatives, and a `schemaVersion` no
  later than the listing's `canvasSchemaVersion`, and a file that fails there
  is unreadable to it as to a host. Past that it does not interpret a
  definition. It knows which versions exist, their parents and heads, each
  artifact's status (`current`, `two-versions`, or `deleted`), title, and
  kind, and the comments and answers. A definition that a host's decoder
  refuses for a value limit, a rule that spans fields, or a floor is a record
  to an indexer and unreadable to the host, and the two then differ on that
  artifact's versions and heads. A replica store holds no Markdown reading and
  no picture; those come from a host's mirror or from rendering the
  definition.
- **A reader** also decodes the definition strictly. It agrees with a host on
  every file.
- **A writer** produces canonical text, so it either holds the contract's key
  order for everything it writes or passes on a definition a host wrote,
  changing nothing but its indent. A writer is a member: it holds a key, and
  either founded the replica or was approved by a member and accepted that
  approval.

### Vectors

`docs/design/fixtures/artifact-format/vectors.json` is one small replica store
with everything needed to check an implementation against it. The file is
plain JSON and every string in it is well-formed Unicode, so a strict parser
reads it. Every file of the store is a string in it, so no tool that rewrites
line ends or reformats JSON can change a byte of a record. Three characters a
record holds as themselves, U+007F, U+2028, and U+2029, are written in this
file as `\u` escapes, which a JSON parser reads back as the characters: some
tools take the last two for line ends.

| Key                   | Holds                                                                                                                                                                                                                                                                     |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `kit`                 | The version of the file's own layout                                                                                                                                                                                                                                      |
| `formats`             | The two identifiers, as `bundle` and `entry`                                                                                                                                                                                                                              |
| `canvasSchemaVersion` | The Canvas schema version the sample was written under                                                                                                                                                                                                                    |
| `keys`                | The six Ed25519 keys of the story: `name`, `source`, `seed`, `publicKey`, `fingerprint`, `instanceId`                                                                                                                                                                     |
| `store`               | Every file of the sample store: `key` and `text`                                                                                                                                                                                                                          |
| `entries`             | One row per record. See below                                                                                                                                                                                                                                             |
| `joins`               | For each join: `joiner`, `approver`, `founder`, `preimage` (the text its matching code is derived from), and `code`                                                                                                                                                       |
| `membership`          | For a reader that pinned North: `founder`, and `computers`, the computers reached from North, each with `name`, `instanceId`, `parent`, `admitted`, `cut`, `kept`, and `left`                                                                                             |
| `artifacts`           | For that reader, each artifact's `canvasId`, `title`, `kind`, `origin`, `versions`, `heads`, `status` (`current`, `two-versions`, or `deleted`), and `shown`: the `versionId` and `createdAt` of the version a library shows                                              |
| `comments`            | For that reader, the threads that remain on each Canvas: `canvasId`, `commentId`, `writer`, `anchor`, `body`, `resolved`, and `replies`, each `replyId`, `writer`, and `body`                                                                                             |
| `answers`             | For that reader, each question (`canvasId`, `blockId`, `questionId`), the slot of the change that stands for it (`writer`, `sequence`), and its `answer`, or `null` when a `clear` stands                                                                                 |
| `mirroredBundle`      | One version as the artifact mirror writes it: `path`, `text`, `sha256`                                                                                                                                                                                                    |
| `refused`             | Files that are not records, each with the verdict its fault earns; two carry two faults to show which is weighed first                                                                                                                                                    |
| `ignoredKeys`         | Keys a reader lists and does not read: nine of another form or with a number above 2⁵³ − 1, and one `.sig` with no entry beside it. Names only, with no bytes, and not in `store`                                                                                         |
| `shareFilter`         | `patterns`: the three regular expressions the [share filter](#share-filter) is built on, `secret`, `filePath`, and `parameterName`, each as the `source` and `flags` of an ECMAScript `RegExp`. `cases`: texts, each with `safe`, the filter's verdict on it, and `about` |

A row of `entries` holds the record's `key`, `writer`, `sequence`, `kind`, and
`about`, a sentence on why it is there; `sha256`, the hash of the file's
bytes; and `signature`, the text of its `.sig`. For an entry about a Canvas it
also holds `contentHashPreimage`, the canonical text of the bundle or change
it carries, whose SHA-256 is the entry's `contentHash` in every row but the
three whose `refusal` is `hash-mismatch`; `standing`, for its writer at that
slot; and, where a check other than the writer's standing is the first to
fail, `refusal` (`unsafe-content`, `hash-mismatch`,
`names-local-artifact-as-foreign`, or `sequence-gap`). `standing` is `unknown`
when the writer is not admitted, whether or not the derived state lists it;
`revoked` when the writer is admitted and the slot does not count for it,
whatever took the slot out: a revocation, a leaving record, or two records in
one slot; and `member` otherwise. A row with no `refusal` applies when its
`standing` is `member`, is refused as `revoked-instance` when it is `revoked`,
and as `unknown-instance` when it is `unknown`. A row with a `refusal` is
refused for that reason whatever its `standing`: in two rows the share filter
and the content hash come before a writer that does not count. `sequence-gap`
is the refusal of an entry that still waits when a pull ends. Every `refusal`,
and each derived section, is what a reader that held nothing concludes from
one pull of the whole store.

A row of `refused` holds `name`, `about`, `key`, `file`, `signature` (or
`null` for none), `verdict`, and `inStore`, which is `true` for the one
refused file the sample store itself holds. `file` and `signature` are each an
object of one key: `text` when the bytes are that text in UTF-8, or `base64`
when the bytes are not valid UTF-8 or begin with a byte-order mark, which many
tools drop from a text. Every refused file has a key of its own, so the store
and all of them can be laid out together.

`entries`, `joins`, and the derived sections name a computer by its `name` in
`keys`, where a record carries its instance id; a row of
`membership.computers` carries both. Those rows are in the order of the
derived state under [Which records count](#which-records-count), which lists
no computer the founder does not reach: Stray has no row. A computer's
`parent` is `null` for the founder, its `cut` and `kept` are `null` when it
has none, `kept` is a list of `from` and `to`, and `left` is `true` only when
a leaving record took effect. An artifact's `versions` are the ids of the
versions the reader applied, a deleted artifact's included. Its `heads` are in
the order [What stands](#what-stands) gives, each
`{"kind": "version", "versionId"}` or
`{"kind": "tombstone", "writer", "sequence"}`. `comments` is one list of
threads for all Canvases, and a thread's or a reply's `writer` is the computer
whose entry carried it, not the change's `author`. The order of `entries`,
`artifacts`, `comments`, `answers`, and an artifact's `versions` is the order
the story wrote them in and carries no meaning; a reader need not match it. A
thread's `replies` are in the order the reader applied them.

The store tells one story. North founds the replica and publishes an artifact.
South joins; the two revise one parent, North merges, and both revise again
without merging, so the artifact ends with two heads, and the one a library
shows is not the one listed first. They comment on every kind of anchor,
reply, resolve, and delete a comment. They answer three questions of a
decision form: one answer is cleared by a computer whose clock runs behind,
one is given twice at the same instant, and one is given twice at different
times. West joins, finds one of its slots taken, publishes, and is revoked
with the three slots where North read no record of West's left out of `kept`;
its key then writes into the two of them that were empty and after its cut,
and approves a computer, Guest, that is therefore never admitted. North
deletes West's artifact. East joins through South and writes the entries a
reader refuses for their content, their hash, their artifact, and what they
wait for. South revokes West, which it is not above, and leaves. Stray, which
North approved and which accepted nothing, founds its own replica in the same
store.

The last rows are there for the order of the checks and for what stands. Four
entries have two things wrong: a comment with a file path from West after its
cut, a version with a wrong hash from Guest, a version from Stray whose bundle
names another artifact, and a comment with a wrong hash from East behind two
of East's entries that wait. North publishes a second artifact under a version
id West's artifact uses, deletes it, and publishes a version over the
deletion, so that artifact ends `current` with a tombstone beside its head.
North then writes two comments that name slots of computers that are not
admitted: one names membership records and applies, and one names Guest's
comment and waits without end.

Between them the records and the refused files earn each of the nine reasons a
host gives for not taking a file, and all but two of the refused files isolate
one fault. Most are a mistake an encoder or a signer in another language makes
first: a byte-order mark, an invalid byte, an escaped `/`, an escaped letter,
`0.0`, an exponent, `-0`, `null` for an absent field, a duplicated key, an
order of keys or of whole-number names, an indent, a line end, a kind at a
sequence it cannot have, an id in capitals, a key or a signature in another
base64 text, a key text of another length, a signature in hex or the URL
alphabet, a key of small order in each of its texts, a key or a first half at
or above the field prime, a first half of small order, a signature that holds
only with the cofactor, and a signature whose second half is out of range. The
rest are plainer: text that is not JSON, a field, a kind, or an identifier no
reader knows, a definition that declares a later version, an approval sequence
of 0, a `kept` whose runs touch, are out of order, end before they start, or
pass the cut, a parent or an instance of `after` named twice, a parts anchor
under another block or with one part twice, a file in another writer's slot or
at another of its writer's sequences, a signature by another key or of other
bytes, an id or a subject that is not its key's, a key in a
SubjectPublicKeyInfo that declares a spare bit, and no signature file. The
other two, `misfiled-without-signature` and `non-canonical-and-misfiled`, hold
two faults each and fix the order in which the verdicts are weighed.

The sample does not reach every rule above. It leaves out two membership
records in one slot, a second `join-accepted`, a `kept` with no runs, a
founder that leaves, an answer with `keeps`, a restore, and most block kinds;
the member listing covers every block kind. It holds no comment change that
applies and is then dropped, no second body under one version id or in one
slot, no entry that names the reader's own artifact as another computer's, no
answers that name each other, and nothing near a limit on a length or a count.
Its numbers do reach both ends of a double. Nor does it tell some readings
apart, because every one of them gives its results: the order in which a
reader takes the records about a Canvas, whether a file that is not a record
or a `names-local-artifact-as-foreign` refusal settles a slot, whether a
parent named in another artifact removes a head, the order of several
tombstones or of several replies to one comment, and an `after` that names a
slot nobody wrote past its writer's cut. No row fails check 3, check 8, or the
second half of check 7: each turns on what a reader held before. One row
passes check 8 only because version ids are held for each `canvasId` apart:
North's sequence 20.

The keys of the story are the published test keys of RFC 8032, sections 7.1
and 7.2. Their secret halves are public, so nothing they sign is to be trusted
outside a test. Some refused files are written under further keys: keys made
the same way from a seed the generator derives from a name, keys that have no
secret at all, and North's own key bytes in a SubjectPublicKeyInfo that
declares a spare bit, which gives another instance id.

`docs/design/fixtures/artifact-format.ts` writes both checked-in files from
the contracts and lays the sample store out as files:

```sh
bun --no-install docs/design/fixtures/artifact-format.ts members
bun --no-install docs/design/fixtures/artifact-format.ts vectors
bun --no-install docs/design/fixtures/artifact-format.ts store <empty folder> [--refused]
```

Run `members` whenever a Canvas contract gains a block kind, a field, or a
version floor, the Canvas schema version moves, or an entry gains a kind or a
field: the test fails until the listing follows the contracts, and the file's
diff is the change to the format. Run `vectors` only when the sample itself
changes. When that test fails without such a change, the bytes a build writes
or accepts have changed, and every store already written is affected. With
`--refused` the `store` command also writes every refused file and its
signature. It never writes the keys of `ignoredKeys`: one of them sits in a
folder whose name differs from North's in letter case alone, and a disk on
many computers holds the two as one folder.

## What the formats do not carry

- **No encryption.** Entries and bundles are readable by whoever can read the
  store.
- **No files.** See [Artifact bundle](#artifact-bundle).
- **No threads, Projects, or settings.** An entry names a Project by its name
  on the writing computer and binds to nothing on the reading one.
- **No schema file.** The contracts are Effect schemas in TypeScript. A JSON
  Schema generated from them keeps the UUID and trimming patterns and loses
  the rest: the other text patterns, every rule that spans fields, and the
  sequence rules, and it admits `null` for an absent field. None is published
  as the definition; the member listing and the vectors are what a reader in
  another language works from.
- **No bundle import by itself.** A host takes a bundle in through a replica
  entry, or through its own mirror for a Canvas it already holds. A bundle
  file on its own creates nothing.
- **Nothing else the host writes.** Exports, public links, and the mirror's
  Markdown and SVG files are other formats with other owners.

## Verification

In `apps/server/src/replica/`:

- `artifactFormatVectors.test.ts` builds the vectors from the contracts and
  compares them with the checked-in file; checks every record with JSON,
  SHA-256, and Ed25519 alone; holds the files at the edges of Ed25519 to the
  equation each is built on; decodes and re-encodes every record through the
  contracts and validates every definition; and joins the sample replica as a
  new computer, pulls it through the host's own reader, import, comment
  service, and answer service, and holds every refusal, the membership, the
  artifacts with their heads and the version shown, the threads, and the
  answers to what the vectors say. It also weighs every share-filter case
  twice, with the contract's function and with the three patterns and the URL
  standard alone. It makes that pull twice: on the runtime the tests run on,
  and with a stand-in for the Ed25519 of the runtime the server runs on, which
  takes a key or a first half of small order.
- `artifactFormatMembers.test.ts` builds the member listing from the contracts
  and compares it with the checked-in file, holds the version floors, the
  place of `kind`, the maps, and the artifact kinds to the contracts and the
  policy, and checks that every record, bundle, and change in the sample store
  follows the listing and that a copy with two keys the other way round does
  not. The sample holds eleven of the 49 block kinds. For the others the
  listing rests on its generator, which reads each structure's declared order
  from the contract.
- `replicaMembershipService.test.ts` and `replicaDeviceKeyService.test.ts`
  cover the reader's canonical-bytes rule, the signing-key rules, and the rule
  for the first half of a signature, and `replicaArtifactSync.test.ts` the
  length a reader holds an entry about a Canvas to.

`artifactFormatVectors.test-support.ts` and
`artifactFormatMembers.test-support.ts` are the generators, and
`artifactFormatEd25519.test-support.ts` holds the arithmetic for the files no
signer produces. A change under `docs/design/fixtures/artifact-format/` runs
the server tests in CI.
