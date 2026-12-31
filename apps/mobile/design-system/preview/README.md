# Mobile design preview

A standalone, clickable browser mockup of the mobile app's current layout. It
uses fictional data, Octant's existing mobile assets, and local SVG icons. It
does not start the Expo app, pair with a computer, call a provider, send
notifications, or upload files.

From the repository root:

```sh
python3 -m http.server 8080 --bind 127.0.0.1 --directory apps/mobile
```

Open <http://127.0.0.1:8080/design-system/preview/>. No install or build is
required. Stop the server with Ctrl-C.

- Use the panel beside the device to switch theme, screen, device, and posture:
  iPhone, iPad (landscape and portrait), Android, iPhone Duo (folded, unfolded,
  and unfolded upright) and an Android foldable. The frame sizes illustrate
  layouts; they are not device specifications.
- **Wide windows:** on iPad and an unfolded foldable, the list and the thread
  start their headers on one line and end on one line. In the app a thread's bar
  also folds to its title while you scroll back; here it stays open. Hide the
  list with the button at the head of the thread, or drag the line beside it to
  resize. The side panes open beside a thread where there is room, and over it
  otherwise.
- **Folding:** type a draft, choose **Simulate share from Photos**, scroll, then
  change posture. The open thread, place, draft, staged items and side pane
  stay.
- **Counts:** Working, Snoozed and Settled stand at the foot of the thread list
  and leave when they hold nothing. Overview's counts open exactly the threads
  they count. **Nothing waiting** in the panel shows the empty lists.
- **Composer:** tick **On-screen keyboard while typing** and focus a composer.
- **Bots** are planned and not in the app. The switch in the panel adds them, and
  they are off to begin with.
- Some actions are placeholders. A successful preview interaction is not
  evidence of a native integration, host capability, or security check.

The preview is drawn by hand and follows the app only when someone updates it.
`src/navigation` in the mobile app decides the real layout; go by that where the
two differ.

It has no automated tests. Its browser checks (each device and posture, header
alignment, folding, counts, side panes, and the keyboard) were run in Chromium
and are not committed. Recheck the affected flows after a change.

Finished is an unread finished turn. In review is a pull request's review
status. Settled means out of the active list, not approved or Done, and whether
finished threads settle on their own is each computer's setting.

`index.html` defines the frame and controls. `panes.js` and `panes.css` hold the
window sizes, columns, folding and the controls beside them. `app.js` holds the
fixtures, thread state, screens, and interactions. `styles.css` and
`settings-review.css` style the rest. `icons.js` contains SVG data from Lucide;
its notice is in `LICENSE-lucide.txt`. Nothing here is imported by the mobile
runtime.
