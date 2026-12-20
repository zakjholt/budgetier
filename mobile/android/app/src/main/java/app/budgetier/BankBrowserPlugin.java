package app.budgetier;

import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.net.Uri;
import androidx.browser.customtabs.CustomTabsIntent;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

// Web pages the app sends people to (a bank's sign-in, SimpleFIN Bridge) open
// in a Chrome Custom Tab over the app, which keeps the browser's saved
// passwords. A bank sign-in ends on the sync server's page that opens
// actualbudget://localhost: that intent brings MainActivity (singleTask) back
// to the front, which closes the tab above it. Without a browser that does
// Custom Tabs, the page opens in the system browser instead.
@CapacitorPlugin(name = "BankBrowser")
public class BankBrowserPlugin extends Plugin {

    @PluginMethod
    public void open(PluginCall call) {
        String url = call.getString("url");
        if (url == null || !(url.startsWith("https://") || url.startsWith("http://"))) {
            call.reject("Only web addresses can be opened.");
            return;
        }
        Uri uri = Uri.parse(url);
        try {
            CustomTabsIntent tab = new CustomTabsIntent.Builder().setShowTitle(true).build();
            tab.launchUrl(getActivity(), uri);
        } catch (ActivityNotFoundException e) {
            try {
                getActivity().startActivity(new Intent(Intent.ACTION_VIEW, uri));
            } catch (ActivityNotFoundException none) {
                call.reject("No browser on this phone can open the page.");
                return;
            }
        }
        call.resolve();
    }

    // A Custom Tab can't be closed from the app. Coming back through
    // actualbudget:// already closes it, and the back arrow closes it too.
    @PluginMethod
    public void close(PluginCall call) {
        call.resolve();
    }
}
