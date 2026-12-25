package app.octant.mobile.rehearsal;

import android.app.Activity;
import android.app.Instrumentation;
import android.content.Intent;
import android.content.res.Configuration;
import android.graphics.Rect;
import android.os.Bundle;
import android.os.SystemClock;
import android.text.Layout;
import android.text.TextUtils;
import android.view.InputDevice;
import android.view.MotionEvent;
import android.view.View;
import android.view.ViewGroup;
import android.view.ViewParent;
import android.widget.ScrollView;
import android.widget.TextView;
import java.util.concurrent.FutureTask;
import java.util.function.BooleanSupplier;
import java.util.function.Predicate;

/** Installed only in the disposable Release APK. All gestures stay inside its window. */
public final class HostUpdatesTest extends Instrumentation {
    private static final String HOST = "11111111-1111-4111-8111-111111111111";
    private static final String CHECK = "mobile-host-updates-check-" + HOST;
    private static final String APPLY = "mobile-host-updates-apply-" + HOST;
    private Activity phone;
    private Intent launch;

    @Override public void onCreate(Bundle arguments) {
        super.onCreate(arguments);
        start();
    }

    @Override public void onStart() {
        Bundle result = new Bundle();
        try {
            launch = getTargetContext().getPackageManager()
                .getLaunchIntentForPackage(getTargetContext().getPackageName());
            phone = startActivitySync(launch);
            Configuration screen = phone.getResources().getConfiguration();
            String size = screen.screenWidthDp + "dp, font scale " + screen.fontScale;
            check(screen.orientation == Configuration.ORIENTATION_PORTRAIT &&
                screen.screenWidthDp > 0 && screen.screenWidthDp <= 412 && screen.fontScale >= 1.5f,
                "Expected a small phone with large text, got " + size);
            tap("mobile-entry-demo");
            await("offline demo", () -> tagged("mobile-mock-banner") != null);
            tap("mobile-tab-settings");
            tap("mobile-host-" + HOST);
            tap("mobile-computer-updates", 1, "Updates for Linux Studio");
            result.putString("rollback", follow("2.0.0", "Rolled back to 1.0.0. Data restored.", "1.0.0"));
            result.putString("success", follow("2.0.1", "Updated to 2.0.1.", "2.0.1"));
            result.putString("screen", size);
            result.putString("octant", "passed");
            finish(Activity.RESULT_OK, result);
        } catch (Exception | AssertionError failure) {
            result.putString("failure", failure.toString());
            finish(Activity.RESULT_CANCELED, result);
        }
    }

    private String follow(String target, String result, String version) throws Exception {
        tap(CHECK);
        await("prepared " + target, () -> {
            View apply = tagged(APPLY);
            return apply != null && TextUtils.equals("Update to " + target + " on Linux Studio",
                apply.getContentDescription());
        });
        // The last policy is read-only here. It must still scroll clear of both overlays.
        await("Pinned above New and the tabs", () -> visible(tagged("mobile-host-updates-mode-pinned"), true));
        // Send both taps before the control can disappear on the next frame.
        tap(APPLY, 2, "Update to " + target + " on Linux Studio");
        String waiting = "Waiting for the computer to confirm this update. Checking again automatically.";
        announcement(waiting);
        // The simulated session change pauses automatic polling. A new
        // inspection from the Retry control must resume it before sleep.
        announcement("The paired session changed. Check update status again.");
        tap("mobile-host-updates-retry-" + HOST);
        announcement(waiting);
        runOnMainSync(() -> phone.moveTaskToBack(true));
        await("background", () -> root().getWindowVisibility() != View.VISIBLE);
        getTargetContext().startActivity(launch);
        announcement("Reconnect to check the update to " + target + ". No new update will start.");
        tap("mobile-host-reconnect-" + HOST, 1, "Reconnect to Linux Studio");
        // Only status reads of the prepared request advance the in-memory host.
        // A slow device can pass through either progress message between frames.
        announcement(result);
        await("running " + version, () -> {
            View running = find(root(), view -> view instanceof TextView &&
                ((TextView) view).getText().toString().startsWith("Octant " + version + " ·"));
            View next = tagged(CHECK);
            return visible(running) && next != null && next.isEnabled();
        });
        return "Linux Studio. " + result;
    }

    private void announcement(String message) throws Exception {
        await(message, () -> {
            TextView text = (TextView) find(root(), view -> view instanceof TextView &&
                message.contentEquals(((TextView) view).getText()));
            if (!visible(text) || text.getLayout() == null) return false;
            check(tagged(APPLY) == null, "Unexpected update action during " + message);
            check(text.getAccessibilityLiveRegion() == View.ACCESSIBILITY_LIVE_REGION_POLITE &&
                TextUtils.equals("Linux Studio. " + message, text.getContentDescription()),
                "Missing named polite live region for " + message);
            Layout layout = text.getLayout();
            int last = layout.getLineCount() - 1;
            check(last >= 0 && layout.getEllipsisCount(last) == 0 &&
                layout.getLineEnd(last) == message.length() && layout.getHeight() <= text.getHeight() + 1,
                "Clipped large text for " + message);
            return true;
        });
    }

    private View root() {
        return phone.getWindow().getDecorView();
    }

    private View tagged(String id) {
        return find(root(), view -> id.equals(view.getTag()));
    }

    private View find(View view, Predicate<View> matches) {
        if (!view.isShown()) return null;
        if (matches.test(view)) return view;
        if (view instanceof ViewGroup) {
            ViewGroup group = (ViewGroup) view;
            for (int i = 0; i < group.getChildCount(); i++) {
                View found = find(group.getChildAt(i), matches);
                if (found != null) return found;
            }
        }
        return null;
    }

    private boolean visible(View view) {
        return visible(view, false);
    }

    private boolean visible(View view, boolean clearNew) {
        if (view == null || !phone.hasWindowFocus() || !view.isAttachedToWindow()) return false;
        // React Native can leave isLaidOut() false on an already visible row.
        // Require nonempty bounds and the entire rectangle on screen.
        Rect bounds = new Rect(0, 0, view.getWidth(), view.getHeight());
        if (bounds.isEmpty()) return false;
        Rect shown = new Rect();
        if (!view.getLocalVisibleRect(shown) || !shown.contains(bounds)) {
            view.requestRectangleOnScreen(bounds, true);
            return false;
        }
        // The native tab bar overlays the Settings scroll view. Ancestor
        // clipping alone can mark a button underneath a different tab visible.
        View tab = tagged("mobile-tab-settings");
        if (tab == null || tab == view) return !clearNew;
        for (ViewParent parent = view.getParent(); parent instanceof View; parent = parent.getParent()) {
            if (!(parent instanceof ScrollView)) continue;
            // The tagged item belongs to the menu inside BottomNavigationView.
            View bar = (View) tab.getParent().getParent();
            Rect barBounds = new Rect();
            if (!bar.getGlobalVisibleRect(barBounds) || !view.getGlobalVisibleRect(shown)) return false;
            int limit = barBounds.top;
            if (clearNew) {
                View button = tagged("mobile-new-thread");
                Rect buttonBounds = new Rect();
                if (button == null || !button.getGlobalVisibleRect(buttonBounds)) return false;
                limit = Math.min(limit, buttonBounds.top);
            }
            if (shown.bottom > limit) {
                ((ScrollView) parent).scrollBy(0, shown.bottom - limit);
                return false;
            }
            return true;
        }
        return !clearNew;
    }

    private void tap(String id) throws Exception {
        tap(id, 1, null);
    }

    private void tap(String id, int count, String label) throws Exception {
        await(id, () -> {
            View view = tagged(id);
            if (!visible(view) || !view.isEnabled()) return false;
            check(label == null || TextUtils.equals(label, view.getContentDescription()),
                "Incorrect accessible name for " + id);
            int[] point = new int[2];
            view.getLocationInWindow(point);
            for (int tap = 0; tap < count; tap++) {
                long down = SystemClock.uptimeMillis();
                for (int action : new int[]{MotionEvent.ACTION_DOWN, MotionEvent.ACTION_UP}) {
                    MotionEvent event = MotionEvent.obtain(down, SystemClock.uptimeMillis(), action,
                        point[0] + view.getWidth() / 2f, point[1] + view.getHeight() / 2f, 0);
                    event.setSource(InputDevice.SOURCE_TOUCHSCREEN);
                    phone.dispatchTouchEvent(event);
                    event.recycle();
                }
            }
            return true;
        });
    }

    private void await(String step, BooleanSupplier ready) throws Exception {
        long deadline = SystemClock.uptimeMillis() + 30_000;
        do {
            FutureTask<Boolean> sample = new FutureTask<>(ready::getAsBoolean);
            runOnMainSync(sample);
            if (sample.get()) return;
            SystemClock.sleep(100);
        } while (SystemClock.uptimeMillis() < deadline);
        throw new AssertionError("Timed out waiting for " + step);
    }

    private static void check(boolean condition, String message) {
        if (!condition) throw new AssertionError(message);
    }
}
