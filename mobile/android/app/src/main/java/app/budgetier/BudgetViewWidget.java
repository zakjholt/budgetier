package app.budgetier;

import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.Paint;
import android.graphics.RectF;
import android.net.Uri;
import android.os.Bundle;
import android.text.format.DateFormat;
import android.text.format.DateUtils;
import android.view.View;
import android.widget.RemoteViews;
import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.Locale;
import org.json.JSONArray;
import org.json.JSONObject;

// A saved budget view on the home screen. The budget itself only runs inside
// the app, so the widget draws the last snapshot the app wrote (see
// BudgetWidgetsPlugin) and says when that was. Tapping it opens the app on the
// view, which refreshes the numbers.
public class BudgetViewWidget extends AppWidgetProvider {

    static final String PREFS = "budgetier_widgets";
    static final String SNAPSHOT = "snapshot";
    static final String PENDING_VIEW = "pending_view";
    static final String ACTION_PINNED = "app.budgetier.widget.PINNED";
    static final String EXTRA_VIEW_ID = "view_id";

    private static final String HIDDEN = "•••";
    // Rows are drawn until the widget is full; this only keeps the update
    // well under Android's size limit for a widget.
    private static final int MAX_ROWS = 40;
    // Room taken by the padding, caption and total, by the note under the
    // total, by one row and by the "more" line, in dp (see widget_list and
    // widget_row).
    private static final int HEADER_DP = 102;
    private static final int NOTE_DP = 16;
    private static final int ROW_DP = 31;
    private static final int MORE_DP = 22;

    static SharedPreferences prefs(Context context) {
        return context.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    static String viewKey(int widgetId) {
        return "widget_" + widgetId + "_view";
    }

    static String hideKey(int widgetId) {
        return "widget_" + widgetId + "_hide";
    }

    static void updateAll(Context context) {
        AppWidgetManager manager = AppWidgetManager.getInstance(context);
        int[] ids = manager.getAppWidgetIds(new ComponentName(context, BudgetViewWidget.class));
        for (int id : ids) {
            render(context, manager, id);
        }
    }

    @Override
    public void onReceive(Context context, Intent intent) {
        if (ACTION_PINNED.equals(intent.getAction())) {
            int widgetId = intent.getIntExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, AppWidgetManager.INVALID_APPWIDGET_ID);
            String viewId = intent.getStringExtra(EXTRA_VIEW_ID);
            if (widgetId != AppWidgetManager.INVALID_APPWIDGET_ID && viewId != null) {
                SharedPreferences prefs = prefs(context);
                SharedPreferences.Editor edit = prefs.edit().putString(viewKey(widgetId), viewId);
                if (viewId.equals(prefs.getString(PENDING_VIEW, null))) {
                    edit.remove(PENDING_VIEW);
                }
                edit.apply();
                render(context, AppWidgetManager.getInstance(context), widgetId);
            }
            return;
        }
        super.onReceive(context, intent);
    }

    @Override
    public void onUpdate(Context context, AppWidgetManager manager, int[] widgetIds) {
        for (int id : widgetIds) {
            render(context, manager, id);
        }
    }

    @Override
    public void onAppWidgetOptionsChanged(Context context, AppWidgetManager manager, int widgetId, Bundle options) {
        render(context, manager, widgetId);
    }

    @Override
    public void onDeleted(Context context, int[] widgetIds) {
        SharedPreferences.Editor edit = prefs(context).edit();
        for (int id : widgetIds) {
            edit.remove(viewKey(id)).remove(hideKey(id));
        }
        edit.apply();
    }

    static void render(Context context, AppWidgetManager manager, int widgetId) {
        try {
            manager.updateAppWidget(widgetId, build(context, manager, widgetId));
        } catch (Exception e) {
            // A snapshot that can't be read leaves the widget as it was.
        }
    }

    private static int color(JSONObject colors, String name, int fallback) {
        if (colors == null) return fallback;
        try {
            return Color.parseColor(colors.optString(name, ""));
        } catch (IllegalArgumentException e) {
            return fallback;
        }
    }

    private static String text(JSONObject strings, String name, String fallback) {
        if (strings == null) return fallback;
        String value = strings.optString(name, "");
        return value.isEmpty() ? fallback : value;
    }

    private static PendingIntent openApp(Context context, int widgetId, String viewId) {
        Uri uri = Uri.parse(viewId == null ? "actualbudget://view" : "actualbudget://view?id=" + Uri.encode(viewId));
        Intent intent = new Intent(Intent.ACTION_VIEW, uri, context, MainActivity.class);
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        return PendingIntent.getActivity(
            context,
            widgetId,
            intent,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );
    }

    private static PendingIntent pickView(Context context, int widgetId) {
        Intent intent = new Intent(context, BudgetWidgetConfigActivity.class)
            .setAction(AppWidgetManager.ACTION_APPWIDGET_CONFIGURE)
            .putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, widgetId)
            .setData(Uri.parse("budgetier-widget://" + widgetId));
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        return PendingIntent.getActivity(
            context,
            widgetId,
            intent,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );
    }

    static JSONObject snapshot(Context context) {
        String raw = prefs(context).getString(SNAPSHOT, null);
        if (raw == null) return null;
        try {
            return new JSONObject(raw);
        } catch (Exception e) {
            return null;
        }
    }

    static JSONObject findView(JSONObject snapshot, String viewId) {
        if (snapshot == null || viewId == null) return null;
        JSONArray views = snapshot.optJSONArray("views");
        if (views == null) return null;
        for (int i = 0; i < views.length(); i++) {
            JSONObject view = views.optJSONObject(i);
            if (view != null && viewId.equals(view.optString("id"))) return view;
        }
        return null;
    }

    static RemoteViews build(Context context, AppWidgetManager manager, int widgetId) {
        SharedPreferences prefs = prefs(context);
        JSONObject snapshot = snapshot(context);
        JSONObject colors = snapshot == null ? null : snapshot.optJSONObject("colors");
        JSONObject strings = snapshot == null ? null : snapshot.optJSONObject("strings");
        JSONArray views = snapshot == null ? null : snapshot.optJSONArray("views");

        String viewId = prefs.getString(viewKey(widgetId), null);
        if (viewId == null && views != null && views.length() > 0) {
            // A widget placed without picking a view (some launchers skip the
            // setup screen) takes the one asked for last, or the first.
            String pending = prefs.getString(PENDING_VIEW, null);
            viewId = findView(snapshot, pending) != null ? pending : views.optJSONObject(0).optString("id");
            prefs.edit().putString(viewKey(widgetId), viewId).remove(PENDING_VIEW).apply();
        }
        JSONObject view = findView(snapshot, viewId);

        int bg = color(colors, "bg", 0xFF15181C);
        int textColor = color(colors, "text", Color.WHITE);
        int dim = color(colors, "dim", 0xFF8A9199);
        int good = color(colors, "good", 0xFF9BE15D);
        int over = color(colors, "over", 0xFFFF9548);
        int track = color(colors, "track", 0x33FFFFFF);
        double round = snapshot == null ? 1 : snapshot.optDouble("round", 1);

        Bundle options = manager.getAppWidgetOptions(widgetId);
        int width = options.getInt(AppWidgetManager.OPTION_APPWIDGET_MIN_WIDTH, 250);
        int height = options.getInt(AppWidgetManager.OPTION_APPWIDGET_MAX_HEIGHT, 110);
        int layout;
        if (height < 100) {
            layout = R.layout.widget_strip;
        } else if (width < 200) {
            layout = R.layout.widget_small;
        } else {
            layout = R.layout.widget_list;
        }

        RemoteViews rv = new RemoteViews(context.getPackageName(), layout);
        rv.setImageViewResource(R.id.widget_bg, round > 1.3 ? R.drawable.widget_bg_round : R.drawable.widget_bg);
        rv.setInt(R.id.widget_bg, "setColorFilter", bg);

        if (view == null) {
            boolean noViews = views == null || views.length() == 0;
            String message = noViews
                ? text(strings, "empty", context.getString(R.string.widget_empty))
                : text(strings, "removed", context.getString(R.string.widget_removed));
            rv.setViewVisibility(R.id.widget_content, View.GONE);
            rv.setViewVisibility(R.id.widget_message, View.VISIBLE);
            rv.setTextViewText(R.id.widget_message, message);
            rv.setTextColor(R.id.widget_message, dim);
            rv.setOnClickPendingIntent(R.id.widget_root, noViews ? openApp(context, widgetId, null) : pickView(context, widgetId));
            return rv;
        }

        boolean hide = prefs.getBoolean(hideKey(widgetId), false) || snapshot.optBoolean("privacy", false);
        boolean stale = !snapshot.optString("month").equals(new SimpleDateFormat("yyyy-MM", Locale.US).format(new Date()));

        rv.setViewVisibility(R.id.widget_content, View.VISIBLE);
        rv.setViewVisibility(R.id.widget_message, View.GONE);
        rv.setTextViewText(R.id.widget_caption, view.optString("caption", view.optString("name")));
        rv.setTextColor(R.id.widget_caption, dim);
        rv.setTextViewText(R.id.widget_total, hide ? HIDDEN : view.optString("total"));
        rv.setTextColor(R.id.widget_total, stale ? dim : view.optBoolean("over") ? over : good);

        String note = view.optString("note", "");
        rv.setTextViewText(R.id.widget_note, note);
        rv.setTextColor(R.id.widget_note, view.optBoolean("over") ? over : dim);
        rv.setViewVisibility(R.id.widget_note, note.isEmpty() || hide ? View.GONE : View.VISIBLE);

        String updated;
        if (stale) {
            updated = text(strings, "stale", context.getString(R.string.widget_stale));
        } else {
            long at = snapshot.optLong("updatedAt", 0);
            String time = at <= 0
                ? ""
                : DateUtils.isToday(at)
                    ? DateFormat.getTimeFormat(context).format(new Date(at))
                    : DateFormat.getMediumDateFormat(context).format(new Date(at));
            updated = String.format(text(strings, "updated", context.getString(R.string.widget_updated)), time);
        }
        rv.setTextViewText(R.id.widget_updated, updated);
        rv.setTextColor(R.id.widget_updated, stale ? over : dim);

        if (layout == R.layout.widget_list) {
            JSONArray rows = view.optJSONArray("rows");
            int count = rows == null ? 0 : rows.length();
            int space = height - HEADER_DP - (note.isEmpty() || hide ? 0 : NOTE_DP);
            int room = Math.max(1, Math.min(MAX_ROWS, space / ROW_DP));
            int shown = count;
            if (count > room) {
                shown = Math.max(1, Math.min(MAX_ROWS, (space - MORE_DP) / ROW_DP));
            }
            rv.removeAllViews(R.id.widget_rows);
            float density = context.getResources().getDisplayMetrics().density;
            int barWidth = Math.max(40, Math.round((width - 32) * density));
            int barHeight = Math.max(4, Math.round(4 * density));
            for (int i = 0; i < shown; i++) {
                JSONObject row = rows.optJSONObject(i);
                if (row == null) continue;
                RemoteViews item = new RemoteViews(context.getPackageName(), R.layout.widget_row);
                boolean rowOver = row.optBoolean("over");
                item.setTextViewText(R.id.widget_row_name, row.optString("name"));
                item.setTextColor(R.id.widget_row_name, textColor);
                item.setTextViewText(R.id.widget_row_amount, hide ? HIDDEN : row.optString("amount"));
                item.setTextColor(R.id.widget_row_amount, stale ? dim : rowOver ? over : textColor);
                item.setImageViewBitmap(
                    R.id.widget_row_bar,
                    bar(barWidth, barHeight, row.optInt("pct", 0), rowOver ? over : good, track)
                );
                rv.addView(R.id.widget_rows, item);
            }
            if (count > shown) {
                String more = text(strings, "more", context.getString(R.string.widget_more));
                rv.setTextViewText(R.id.widget_more, String.format(Locale.getDefault(), more, count - shown));
                rv.setTextColor(R.id.widget_more, dim);
                rv.setViewVisibility(R.id.widget_more, View.VISIBLE);
            } else {
                rv.setViewVisibility(R.id.widget_more, View.GONE);
            }
        }

        rv.setOnClickPendingIntent(R.id.widget_root, openApp(context, widgetId, viewId));
        return rv;
    }

    private static Bitmap bar(int width, int height, int percent, int fill, int track) {
        Bitmap bitmap = Bitmap.createBitmap(width, height, Bitmap.Config.ARGB_8888);
        Canvas canvas = new Canvas(bitmap);
        Paint paint = new Paint(Paint.ANTI_ALIAS_FLAG);
        float r = height / 2f;
        paint.setColor(track);
        canvas.drawRoundRect(new RectF(0, 0, width, height), r, r, paint);
        int p = Math.max(0, Math.min(100, percent));
        if (p > 0) {
            paint.setColor(fill);
            float w = Math.max(height, width * p / 100f);
            canvas.drawRoundRect(new RectF(0, 0, w, height), r, r, paint);
        }
        return bitmap;
    }
}
