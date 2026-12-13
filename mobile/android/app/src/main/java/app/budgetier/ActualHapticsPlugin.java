package app.budgetier;

import androidx.core.view.HapticFeedbackConstantsCompat;
import androidx.core.view.ViewCompat;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

@CapacitorPlugin(name = "ActualHaptics")
public class ActualHapticsPlugin extends Plugin {
    @PluginMethod
    public void keyPress(PluginCall call) {
        performFeedback(call, HapticFeedbackConstantsCompat.KEYBOARD_PRESS);
    }

    @PluginMethod
    public void thresholdCrossed(PluginCall call) {
        performFeedback(call, HapticFeedbackConstantsCompat.GESTURE_THRESHOLD_ACTIVATE);
    }

    @PluginMethod
    public void thresholdDeactivated(PluginCall call) {
        performFeedback(call, HapticFeedbackConstantsCompat.GESTURE_THRESHOLD_DEACTIVATE);
    }

    // Budgetier's own taps; see app/src/ui/haptics.ts.
    @PluginMethod
    public void tap(PluginCall call) {
        performFeedback(call, HapticFeedbackConstantsCompat.VIRTUAL_KEY);
    }

    @PluginMethod
    public void tick(PluginCall call) {
        performFeedback(call, HapticFeedbackConstantsCompat.CLOCK_TICK);
    }

    @PluginMethod
    public void confirm(PluginCall call) {
        performFeedback(call, HapticFeedbackConstantsCompat.CONFIRM);
    }

    @PluginMethod
    public void reject(PluginCall call) {
        performFeedback(call, HapticFeedbackConstantsCompat.REJECT);
    }

    @PluginMethod
    public void longPress(PluginCall call) {
        performFeedback(call, HapticFeedbackConstantsCompat.LONG_PRESS);
    }

    private void performFeedback(PluginCall call, int feedbackConstant) {
        getActivity().runOnUiThread(() -> {
            try {
                ViewCompat.performHapticFeedback(getBridge().getWebView(), feedbackConstant);
                call.resolve();
            } catch (Exception exception) {
                call.reject("Haptic feedback unavailable", exception);
            }
        });
    }
}
