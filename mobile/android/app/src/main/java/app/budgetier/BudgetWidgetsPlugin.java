package app.budgetier;

import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.os.Build;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

// The app's side of the home screen widget. The web app hands over a snapshot
// of every saved view (already formatted) whenever its numbers change, and asks
// Android to pin a widget for one view. It lives in the app rather than in a
// package, so it is registered by hand in MainActivity.
@CapacitorPlugin(name = "BudgetWidgets")
public class BudgetWidgetsPlugin extends Plugin {

    @PluginMethod
    public void setSnapshot(PluginCall call) {
        String json = call.getString("json");
        if (json == null) {
            call.reject("\"json\" is required");
            return;
        }
        Context context = getContext();
        BudgetViewWidget.prefs(context).edit().putString(BudgetViewWidget.SNAPSHOT, json).apply();
        BudgetViewWidget.updateAll(context);
        call.resolve();
    }

    @PluginMethod
    public void requestPin(PluginCall call) {
        String viewId = call.getString("viewId");
        JSObject result = new JSObject();
        Context context = getContext();
        if (viewId == null || Build.VERSION.SDK_INT < Build.VERSION_CODES.O) {
            result.put("supported", false);
            call.resolve(result);
            return;
        }
        AppWidgetManager manager = AppWidgetManager.getInstance(context);
        if (!manager.isRequestPinAppWidgetSupported()) {
            result.put("supported", false);
            call.resolve(result);
            return;
        }
        // Android adds the new widget's id to this intent once it is placed,
        // so it has to stay mutable.
        Intent placed = new Intent(context, BudgetViewWidget.class)
            .setAction(BudgetViewWidget.ACTION_PINNED)
            .putExtra(BudgetViewWidget.EXTRA_VIEW_ID, viewId);
        int flags = PendingIntent.FLAG_UPDATE_CURRENT;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            flags |= PendingIntent.FLAG_MUTABLE;
        }
        PendingIntent callback = PendingIntent.getBroadcast(context, viewId.hashCode(), placed, flags);
        // Some launchers don't call back, so the next widget without a view
        // takes this one.
        BudgetViewWidget.prefs(context).edit().putString(BudgetViewWidget.PENDING_VIEW, viewId).apply();
        boolean asked = manager.requestPinAppWidget(new ComponentName(context, BudgetViewWidget.class), null, callback);
        result.put("supported", asked);
        call.resolve(result);
    }
}
