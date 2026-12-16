package app.budgetier;

import android.app.Activity;
import android.appwidget.AppWidgetManager;
import android.content.Intent;
import android.content.SharedPreferences;
import android.net.Uri;
import android.os.Bundle;
import android.util.TypedValue;
import android.view.View;
import android.widget.Button;
import android.widget.CheckBox;
import android.widget.LinearLayout;
import android.widget.RadioButton;
import android.widget.RadioGroup;
import android.widget.ScrollView;
import android.widget.TextView;
import org.json.JSONArray;
import org.json.JSONObject;

// Shown when a Budgetier widget is added from the home screen's widget list,
// and again when it is reconfigured: pick which saved view it shows, and
// whether to hide amounts. The views come from the app's last snapshot, so a
// view saved on another device appears once the app has been opened here.
public class BudgetWidgetConfigActivity extends Activity {

    private int widgetId = AppWidgetManager.INVALID_APPWIDGET_ID;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        // Backing out leaves no widget behind.
        setResult(RESULT_CANCELED);

        Intent intent = getIntent();
        Bundle extras = intent == null ? null : intent.getExtras();
        if (extras != null) {
            widgetId = extras.getInt(AppWidgetManager.EXTRA_APPWIDGET_ID, AppWidgetManager.INVALID_APPWIDGET_ID);
        }
        if (widgetId == AppWidgetManager.INVALID_APPWIDGET_ID) {
            finish();
            return;
        }
        SharedPreferences prefs = BudgetViewWidget.prefs(this);
        JSONObject snapshot = BudgetViewWidget.snapshot(this);
        JSONArray views = snapshot == null ? null : snapshot.optJSONArray("views");

        int pad = dp(20);
        LinearLayout root = new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);
        root.setPadding(pad, pad, pad, pad);
        root.setMinimumWidth(dp(280));

        TextView title = new TextView(this);
        title.setText(R.string.widget_config_title);
        title.setTextSize(TypedValue.COMPLEX_UNIT_SP, 20);
        title.setPadding(0, 0, 0, dp(8));
        root.addView(title);

        if (views == null || views.length() == 0) {
            TextView empty = new TextView(this);
            empty.setText(R.string.widget_config_empty);
            empty.setTextSize(TypedValue.COMPLEX_UNIT_SP, 15);
            empty.setPadding(0, dp(8), 0, dp(16));
            root.addView(empty);
            Button open = new Button(this);
            open.setText(R.string.widget_config_open);
            open.setOnClickListener(v -> {
                Intent app = new Intent(Intent.ACTION_VIEW, Uri.parse("actualbudget://view"), this, MainActivity.class);
                app.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                startActivity(app);
                finish();
            });
            root.addView(open);
            setContentView(root);
            return;
        }

        TextView label = new TextView(this);
        label.setText(R.string.widget_config_pick);
        label.setTextSize(TypedValue.COMPLEX_UNIT_SP, 14);
        label.setPadding(0, dp(4), 0, dp(4));
        root.addView(label);

        String current = prefs.getString(BudgetViewWidget.viewKey(widgetId), null);
        RadioGroup group = new RadioGroup(this);
        group.setOrientation(RadioGroup.VERTICAL);
        String[] ids = new String[views.length()];
        int checked = View.NO_ID;
        for (int i = 0; i < views.length(); i++) {
            JSONObject view = views.optJSONObject(i);
            if (view == null) continue;
            ids[i] = view.optString("id");
            RadioButton option = new RadioButton(this);
            option.setId(View.generateViewId());
            option.setText(view.optString("name"));
            option.setTextSize(TypedValue.COMPLEX_UNIT_SP, 16);
            option.setMinHeight(dp(48));
            option.setTag(ids[i]);
            group.addView(option);
            if (checked == View.NO_ID && (current == null || ids[i].equals(current))) {
                checked = option.getId();
            }
        }
        if (checked != View.NO_ID) group.check(checked);
        ScrollView scroll = new ScrollView(this);
        scroll.addView(group);
        root.addView(scroll, new LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, 0, 1f));

        CheckBox hide = new CheckBox(this);
        hide.setText(R.string.widget_config_hide);
        hide.setTextSize(TypedValue.COMPLEX_UNIT_SP, 15);
        hide.setMinHeight(dp(48));
        hide.setChecked(prefs.getBoolean(BudgetViewWidget.hideKey(widgetId), false));
        root.addView(hide);

        Button done = new Button(this);
        done.setText(current == null ? R.string.widget_config_add : R.string.widget_config_save);
        done.setOnClickListener(v -> {
            View picked = group.findViewById(group.getCheckedRadioButtonId());
            if (picked == null) return;
            prefs.edit()
                .putString(BudgetViewWidget.viewKey(widgetId), (String) picked.getTag())
                .putBoolean(BudgetViewWidget.hideKey(widgetId), hide.isChecked())
                .apply();
            BudgetViewWidget.render(this, AppWidgetManager.getInstance(this), widgetId);
            setResult(RESULT_OK, new Intent().putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, widgetId));
            finish();
        });
        root.addView(done);
        setContentView(root);
    }

    private int dp(int value) {
        return Math.round(value * getResources().getDisplayMetrics().density);
    }
}
