# Octant Mobile Design System

The React Native projection of Octant's product-wide design language.
Shared semantic colors come from `@octant/theme`; this directory owns only the
native mapping, mobile-only materials and touch geometry. Do not copy the core
palette here or import third-party product assets, copy, registries, or
distinctive implementation structures.

## Native first

The phone is drawn with the platform's own parts wherever the platform has
one, and with Octant's tokens only inside them. It follows Apple's Human
Interface Guidelines on iOS and Material Design on Android through their own
components; Android is Material, not an iPhone look-alike. The layout,
density and interactions may follow the reference app the maintainer named
for this redesign; its copy, assets, logo, colours, icon set, identifiers and
code are never taken, and it is not named.

| Part           | What the phone uses                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     | Where                                                                                                                                                                                |
| -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Places and bar | Customizable native tabs and right rail with spoken labels. Threads, Inbox, Pull requests and Settings by default, with Activity and To-dos available in Navigation, named in the bar on an iPad, whose floating bar speaks a tab's title; Inbox carries the count of threads that wait for the person; floating glass bar on iOS 26+ that shrinks to the current place while a list scrolls down and steps aside in an open thread and New thread, and Material 3 navigation bar with explicit light/dark glyph tints on Android                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       | `src/navigation/places.ts`, `PlaceTabs.native.tsx`                                                                                                                                   |
| New            | The system New item on iOS 26.1+ or a compact floating action beside the bar                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            | `src/navigation/NewButton.tsx`                                                                                                                                                       |
| Screens        | One native stack per place, with swipe-back on iOS and predictive back (`enableOnBackInvokedCallback`) on Android; large titles on iOS and Material 3 top app bars on Android; edge-to-edge drawing. On iOS 26+, no bar is filled. `ScreenBody` fades a list out under it in the page's own tone while something is under the bar, and a thread draws its own fade. On the wide layout the whole top of the stage and the controls takes that tone with them (`stageTop.tsx`), so a bar shows no edge over a background. A page with a large title takes the system's soft edge. `ScreenBody` keeps lists first for the system. The actions a screen marks for the bar (a thread's Changes and Files) are bar buttons, two where the bar is 462 points or wider and one on an upright phone, and the rest fold into one More, the system's menu on iOS and a sheet of rows on Android; a screen that marks none keeps its first, and a place keeps every action as a button except those it folds (Threads keeps only Search beside More). New thread is a screen of its own, pushed like any other, whose foot is laid out above the keyboard. A title takes the width of its own stack's bar, and on an iPad stands beside Back, clear of the tab bar | `src/navigation/RootNavigator.tsx`, `ScreenHeader.tsx`, `ScreenBody.tsx`, `stageTop.tsx`, `plugins/withOctantAndroidMaterial.ts`                                                     |
| Columns        | Adjustable sidebar and conversation-only stage with an inspector column (`>= 980pt`), all starting and ending on the same lines; preserves open thread, scroll hit, draft, and panes across resizes                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     | `src/navigation/columns.ts`, `PlaceColumns.tsx`, `PlaceSplitHost.tsx`                                                                                                                |
| Sheets         | The system sheet on iOS (its grabber, heights and swipe), the Material 3 bottom sheet on Android (elevated surface container); fitted, half or full height. On iOS 26+ its close button is a 44-point interactive Liquid Glass circle (`expo-glass-effect`). A sheet asked for while another leaves waits for it; a sheet over another opens from it                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    | `src/ui/BottomSheet.tsx`, `sheetsClosing.ts`                                                                                                                                         |
| Menus          | Native system menus on iOS and Material 3 `DropdownMenu` on Android on long press for thread rows and messages, as pull-downs for filters and choices, and as the bar's More menu on iOS; each refused action says why                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  | `src/inbox/ThreadRowMenu.ios.tsx`, `ThreadRowMenu.android.tsx`, `src/ui/MessageMenu.ios.tsx`, `MessageMenu.android.tsx`, `ChoicePill.*.tsx`                                          |
| Confirmations  | The system alert on iOS and Material 3 dialog on Android: Remove computer, the Full access warning, a waiting message that may have been sent                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           | `src/hosts/RemoveHostPanel.tsx`, `src/inbox/thread/ThreadLevelPanel.tsx`                                                                                                             |
| Controls       | Native segmented control on iOS (`UISegmentedControl`) and Material 3 `SingleChoiceSegmentedButtonRow` on Android; filters are words in one line, with no capsule, on both                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              | `src/ui/SegmentedControl.ios.tsx`, `SegmentedControl.android.tsx`, `FilterWord.tsx`, `FilterChips.tsx`                                                                               |
| Rows           | Swipe actions for settle, wake and pin, with the way back, and a full swipe that does the outermost one; Material ripple and 48dp touch targets on Android                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              | `src/inbox/ThreadRowSwipe.native.tsx`, `src/ui/NativeChrome.tsx`                                                                                                                     |
| Icons          | SF Symbols on iOS through one name table, and Ionicons on Android and wherever the table names no symbol. A state is its mark of nine dots, drawn as the desktop draws it, with the desktop's word beside it; the word takes the mark's colour where something waits for the person or failed, and on a thread's row while it works. A file has its type's mark in its own hue, and a provider its logo in its owner's colour, as on the desktop. A type whose desktop drawing carries a notice the app does not ship takes the icon family's nearest                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   | `src/ui/symbols.ts`, `Icon.ios.tsx`, `Icon.tsx`, `statusPresentation.ts`, `FileMark.tsx`, `ProviderMark.tsx`                                                                         |
| Haptics        | On send, success, failure and selection                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | `src/ui/haptics.native.ts`                                                                                                                                                           |
| Composer       | Liquid Glass where the system has it, riding the keyboard; hardware Return-to-send and Shift-Return newline, `/` provider commands, `@` file mentions, read-only `#` tracker mentions, explicit clipboard image paste, camera/library/file attach, voice, and offline queue; the controls stand under the text when its hint would not fit beside them                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  | `src/ui/ComposerSurface.ios.tsx`, `FloatingComposer.tsx`, `FileMentionSuggestions.tsx`, `TrackerMentionSuggestions.tsx`, `NativeKeyboardScope.native.tsx`, `KeyboardRoom.native.tsx` |
| Ask cards      | One neutral card above the composer (`DESIGN.md#cards-above-the-composer`): a solid fill with no frame, what it asks for after the mark of what waits, flat wells, and the answers on a bar under one hairline. The way out comes first in words alone; the answer that lets the work go on comes last in `askFill` / `askInk`. Used for folder and checkout approvals, Browser prompts, questionnaires, waiting Playbook steps, proposed workers and Thread Plans                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      | `src/surfaces/AskCard.tsx`, `src/surfaces/WaitingAsks.tsx`, `src/surfaces/CodeApprovalCards.tsx`, `src/surfaces/WorkRequestCards.tsx`, `src/surfaces/InlineThreadPlan.tsx`           |
| Device panes   | Apple Simulator, Android Emulator, and Disposable Desktop stages framed on `colors.instrumentWell` with live frame streams, direct tap/swipe gestures, hardware buttons, and biometric `open-input` confirmation below Full access                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      | `src/surfaces/SimulatorSurfacePanel.tsx`, `src/surfaces/AndroidEmulatorSurfacePanel.tsx`, `src/surfaces/DisposableDesktopSurfacePanel.tsx`, `src/surfaces/confirmOnPhone.ts`         |
| Keyboard       | Hardware keyboard shortcuts exposed in the iPadOS system shortcut list via `UIKeyCommand` and handled on Android tablets/foldables via `KeyEvent`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       | `src/navigation/keyboardShortcuts.tsx`, `modules/octant-native-ui/`                                                                                                                  |
| Previews       | Native iOS Quick Look (`QLPreviewController`), Android system file viewer (`Intent.ACTION_VIEW` through a private `FileProvider`), and full-screen pinch/double-tap image preview for cached thread files and image artifacts                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           | `src/surfaces/filePreviewCache.ts`, `src/ui/ImagePreviewModal.native.tsx`, `src/surfaces/ThreadImageArtifacts.tsx`, `modules/octant-native-ui/`                                      |
| Text           | Every style follows the system text size (iOS Dynamic Type and Android font scale) and fits at the largest accessibility size                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           | each screen                                                                                                                                                                          |

The web build that runs the development mock draws JavaScript stand-ins for
these parts. It is a layout check, not a fidelity check; it shows no system
alert.

Physical-device verification on iPhone, iPad, and Android (including foldables,
hardware keyboards, Quick Look, and Material 3 surfaces) remains on the
maintainer's device acceptance pass.

## Layering (do not invert)

1. **Tokens** — a theme as the desktop paints it, from `@octant/theme`
   (`paintTheme` in `tokens.ts`): the page, sidebar, cards, composer, popups,
   inks and states are the desktop's own values, and `theme.test.ts` holds
   every preset to them. Mix a colour here only for what the window does not
   have ([Design tokens](../../../docs/design/design-tokens.md#theme-roles-and-painted-roles)).
   Draw navigation, selected controls and primary actions in ink. Work in
   progress has the desktop's calm blue (`colors.progress`). Ember says that
   something waits for the person and nothing else. Colour gives links the
   theme's own hue where it has one; Mono keeps them in ink.
   `colors.field` is what a person types in. `colors.edge` is the line round a
   field, a button or a row: it draws only when the system asks for more
   contrast, and a fill sets them off otherwise.
   A component that is a whole sheet calls `useTheme("sheet")`, and what has a
   ground of its own over the page stands in `OwnGround`, so neither takes a
   landscape's tones.
   Code, a diff and a terminal take their colours from the same theme
   (`colors.code*`, `diffColors.ts`, `useTerminalColors`). A Home Screen widget
   has no theme to read, so its sources carry the default one's, and
   `widgetColours.test.ts` holds them to it.
   Keep text and status marks readable on a selected row.
   The row a wide list is showing takes the desktop's wash of the strong ink
   (`openRowColors`) wherever that stands off the list more than the theme's
   own selection does.
   Radii are one scale, a
   step of six apart, with one role each (`tokens.ts`): a mark 4, a control or
   row 10, a container 16, a person's message or anything that floats 22, a
   sheet 30, and a pill for what is round. It is larger than the desktop's
   (DESIGN.md › Radii) because a touch control is: at 8 and 12 a phone's cards
   read as square beside the system's own. No file writes a radius as a number
   (maintainer request, 2026-11-30: the app had drawn 5, 7, 9, 10, 11, 12, 14
   and 18 for the same three roles). Type is one scale of nine sizes, each
   with its line height (`tokens.ts`): 11, 12, 13, 14, 16, 18, 21, 26 and 30.
   Reading text is 16 on 23, a row's name 16 at weight 500, a row's second
   line 14 on 19, and a group heading 13 at weight 600 in sentence case. The
   face is the system's on iOS and DM Sans on Android, where a phone's default differs by maker, with
   JetBrains Mono for code as on the desktop. Android has no app-wide default
   for React Native text, so the app's own `Text` and `TextInput`
   (`src/ui/Text.tsx`) name the family and every file draws text with them; a
   check refuses the system's own anywhere else. The font plugin bundles the
   four weights of the scale under one family name (`app.config.ts`). No file
   writes a text size as a number (maintainer request, 2026-11-30: at the
   desktop's 15 and 13 a transcript read as fine print beside the system's own
   apps). The person's own text sizes (Settings › Appearance) multiply this
   scale inside `Text`, so a style always names the usual size.
2. **Platform parts** — the table above. Screens compose these and
   `ListSection`, `ListRow` and `ListNote` (`src/ui/NativeChrome.tsx`) rather
   than drawing page headings, chip rows, or free-floating text.
3. **Overview** — the workbench's stage once the person asks for it or nothing
   waits, and the phone's first place before a computer is paired:
   one row of three flat count tiles, each with its state's mark of dots (only
   Needs you is in ember), then threads, then Computers. A phone lists the
   threads that need the person first and goes on under Recent. Beside the sidebar, which holds
   every thread, the Overview lists only the ones that need the person.
4. **Surfaces** — the desktop's landscape by default. A page's own background
   is its tones (`sheetGround`), and the picture stands where nothing is
   written (`src/navigation/pageScenery.tsx`): give a list that fills a page
   `PageScroll` or `useListScenery`, and a stage with nothing open
   `EmptyStage`. Another background and glass or flat panels are Appearance
   choices. All of it is drawn behind content only and never in bars, the tab
   bar, sheets, menus or alerts. In a wide window any other background runs
   behind the sidebar and the stage alike (`ShellGround`), and it stays
   mounted when the window turns narrow, so a thread and its draft do too.
5. **Conversation-first thread** — bare prose replies, a person's message in
   the control fill, reasoning and tool calls as compact rows, plain glyph
   message actions (also in the long-press menu), and a floating composer
   with arrow-up send.

### Controls and materials

- Keep a 44pt target on iOS and a 48dp target on Android around short
  actions. Size the visible face to the label, starting at 32pt or 36dp
  respectively. Wrap the label or row as text grows. Keep a dismiss action
  at the leading edge, with step and decision actions together at the end.
  Buttons and fields are filled and have no frame; a dismiss action is words
  alone, and one action at most is loud.
- On iOS 26+ group the status, queue and composer in a native Liquid Glass
  container. The status is passive. Flat panels, Reduce Transparency and
  earlier systems keep their fallbacks. Questions and decisions stay opaque.
- Android uses Material 3 tonal surfaces for floating controls and the
  composer, a neutral indicator for the current place and selection, and a
  ripple on actions. Glass panels can still show a background picture.

## Thread behavior

The thread is conversation-first, following docs/design/thread-view.md:

- `ThreadScreen` and `FloatingComposer` keep the transcript and composer clear.
- `MessageBubble`, `MessageActions` and `MessageMenu` make copy, retry, fork
  and rewind available under a message and on a long press.
- A reply is bare prose with no card; only a person's message is boxed, in the
  control fill with no accent. Markdown headings in a reply are labels (18 and
  16, weight 600), not page titles, with 24pt above and 12pt below. Code in a
  reply is mono at 14/22 on a flat fill. Links carry an underline only
  under Mono or when the system asks for more contrast.
- The first glyph under a reply starts where its prose does, inside a full
  touch target.
- A thread row stands 5, 7 or 13pt inside its edges (compact, comfortable,
  spacious) and is never lower than 52pt. It has no chevron and no line under
  it; its details are in its menu. A Project is its picture, or its small
  landscape where it has none. At large text a pull request's chips stand
  under its title.
- Row density changes the gaps between messages and their supporting details.
  A new question stands 20, 28 or 36pt below the turn above it (compact,
  comfortable, spacious), more than any gap inside a turn.
  Keep body type at 16/23 before system scaling. Thinking and tool summaries
  share a wrapping line. Passive rows start at 24pt. Tappable rows and
  wrapping message actions keep the platform touch targets above.
- In a focused, empty follow-up field, show the current prediction in muted
  ink behind the caret. Keep it out of the value until accepted. Leave room
  for cycling and dismissal without moving focus out of the text input.
- A newly visible request rises 4pt and fades in over 200ms. Steps within
  one question set stay still. A swipe grows the outer action as the finger
  approaches a full swipe. Reduce Motion removes both effects. The keyboard
  still tracks system frames, including interactive dismissal.
- `ThemeProvider` supplies the Octant light and dark tokens and follows the
  person's scheme.

## Cross-surface adoption (web / desktop later)

Shared, client-agnostic pieces already land in:

- `@octant/contracts` — optional `FolderlessContentBody.parts`
- `@octant/domain/folderless-message-parts` — resolve / parse helpers

Mobile renders them first. **Web and desktop should reuse those contracts and
domain helpers** when their Distilled UI track starts; do not fork a second
message-part dialect. App shells (React web vs Expo) stay separate.

## Layout

```text
design-system/
  tokens.ts / materials.ts / theme.tsx / pageGrounds.ts / themeAtmospheres.ts
  landscape.ts / dotPicture.ts
  ScreenCanvas.tsx / PrintedGround.tsx / groundPrint.ts / groundPictures.ts
  groundLegibility.ts
  GlassSurface.tsx / GlassCard.tsx / GlassChip.tsx
src/navigation/
  places.ts / PlaceTabs.native.tsx / RootNavigator.tsx / ScreenHeader.tsx / NewButton.tsx
  pageScenery.tsx / sceneryPlan.ts / scene.tsx
src/ui/
  BottomSheet.tsx / sheetsClosing.ts / MessageMenu.ios.tsx / SegmentedControl.ios.tsx
  MessageBubble.tsx / MessageActions.tsx / MessageBlocks.tsx
  ReasoningPart.tsx / ToolActivity.tsx / ThreadFollowUpNotice.tsx
  FloatingComposer.tsx / ComposerSurface.ios.tsx / CountTile.tsx / NativeChrome.tsx
  StateDots.tsx / dotMarks.ts / DotMeter.tsx / GroupHeading.tsx / ToolButton.tsx
  FileMark.tsx / ProviderMark.tsx / FootCard.tsx
  symbols.ts / haptics.native.ts / messageDocument.ts
```

## Appearance

Settings, in the order the page has them:

- **Theme:** Octant's own by default, then themes in three groups: Neutral,
  Colour, and Signature, which bring a background. The page shows four of each
  and See all shows the rest. The person's own themes stand first. Create a
  theme opens the editor on the look the phone has now, with a true preview
  that stays in sight. The editor asks before it drops changes or deletes a
  theme. A phone keeps up to 24 themes and says so when it is full.
- **Colours** can follow one pairing. Use its built-in or custom preset and
  accent for the phone's scheme. Keep the phone's own colours as the fallback.
- **Accent:** Colour (default) / Mono when using this phone's colours
- **Background:** one of the desktop's twelve landscapes (Ridges by default),
  Plain or the person's photo; and under More backgrounds a pattern in the
  theme's colours or a bundled picture (Soft glow, Graphite, Sunset, Signal or
  Atmosphere)
- **Dots**, for a landscape: Fine, Medium (default) or Coarse
- **Effect**, for the others: Off, Pixelate, Dither, Halftone, Scanlines or
  ASCII, with their size and tones
- **Light and dark:** System (default) / Light / Dark
- **Surfaces:** Glass or Flat panels over a background

A theme changes the look and never takes anything away. The background, effect
and surfaces the person chose come back with Default, and their photo stays on
the phone until they remove or replace it.

### Reading over a background

Under a landscape the page has the tones the picture gives it out of focus
(`landscapeSheet` in `landscape.ts`), as strong as the quietest ink allows. Fills
are then mixed past the tone nearest the ink, and every ink is chosen to read at
4.5:1 on all of it (`pageGrounds.ts`). `landscape.test.ts` runs every theme over
every landscape.

For the other backgrounds contrast is held by how one is drawn, not checked
afterwards (`groundLegibility.ts`). `stageLit` and `sidebarLit` are the lightest ground
(darkest in light mode) a background may leave behind words, and the token
resolver gives text, status marks and links 4.5:1 on both. The shader holds
each pixel of a pattern, or of anything drawn with an effect, inside that
limit. A picture without an effect is drawn at the opacity its strongest colour
allows. A photo's colours are not known, so it gets the opacity that would be
safe for pure white, or black in light mode. Tests run every theme, every
combination in the editor and the whole colour range through it.

## Principles

1. **System first** — the platform's own bars, sheets, menus, alerts, controls
   and type, on the workspace; a picture ground is the person's choice and
   stays behind content.
2. **Soft idle** — danger color only after a failed mutation.
3. **One radius scale** — mark 4, control 10, container 16, message 22, sheet
   30; pills only for round controls, never round a word or a list's filters.
4. **Counts in three tiles** — never a grid of cards.
5. **Rows, not cards** — a list that is the page stands straight on it, with a
   slim heading over each group. A hairline parts a bar from what it stands on
   and never one row from the next.
6. **Octant-owned** — tokens, copy, assets stay `@octant/*`.
