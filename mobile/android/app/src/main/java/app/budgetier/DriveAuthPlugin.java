package app.budgetier;

import android.accounts.Account;
import android.app.Activity;
import androidx.activity.result.ActivityResultLauncher;
import androidx.activity.result.IntentSenderRequest;
import androidx.activity.result.contract.ActivityResultContracts;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.google.android.gms.auth.api.identity.AuthorizationRequest;
import com.google.android.gms.auth.api.identity.AuthorizationResult;
import com.google.android.gms.auth.api.identity.ClearTokenRequest;
import com.google.android.gms.auth.api.identity.Identity;
import com.google.android.gms.common.api.ApiException;
import com.google.android.gms.common.api.Scope;
import java.util.Collections;

// Google Drive access for keeping budgets in Drive, with the drive.file
// scope: the app can open only the files it made in the person's Drive.
// Google's own sign-in on the phone (Google Identity Services) shows the
// account picker and the consent screen; this app only ever sees a
// short-lived access token, which it doesn't store.
//
// Google checks the app against an Android OAuth client in Budgetier's
// Google Cloud project: the app's package and the SHA-1 of the key the APK
// is signed with.
@CapacitorPlugin(name = "DriveAuth")
public class DriveAuthPlugin extends Plugin {

    private static final String SCOPE = "https://www.googleapis.com/auth/drive.file";

    private ActivityResultLauncher<IntentSenderRequest> consent;
    private PluginCall pending;

    @Override
    public void load() {
        // Registered while the activity is being created, as Android requires.
        consent = getActivity()
            .registerForActivityResult(new ActivityResultContracts.StartIntentSenderForResult(), result -> {
                PluginCall call = pending;
                pending = null;
                if (call == null) {
                    return;
                }
                // Google also closes its screen this way when it refuses the
                // app, so ask it why before calling it a cancel.
                try {
                    AuthorizationResult auth = Identity.getAuthorizationClient(getActivity()).getAuthorizationResultFromIntent(
                        result.getData()
                    );
                    if (result.getResultCode() == Activity.RESULT_OK) {
                        resolve(call, auth);
                    } else {
                        call.reject("Google Drive access was not allowed", "CANCELLED");
                    }
                } catch (ApiException e) {
                    call.reject(explain(e), String.valueOf(e.getStatusCode()));
                } catch (RuntimeException e) {
                    call.reject("Google Drive access was not allowed", "CANCELLED");
                }
            });
    }

    @PluginMethod
    public void authorize(PluginCall call) {
        boolean interactive = Boolean.TRUE.equals(call.getBoolean("interactive", false));
        // The Google account Drive was connected with, so the budget stays
        // in the same Drive.
        String account = call.getString("account");
        AuthorizationRequest.Builder builder = AuthorizationRequest.builder()
            .setRequestedScopes(Collections.singletonList(new Scope(SCOPE)));
        if (account != null && !account.isEmpty()) {
            builder.setAccount(new Account(account, "com.google"));
        }
        AuthorizationRequest request = builder.build();
        Identity.getAuthorizationClient(getActivity())
            .authorize(request)
            .addOnSuccessListener(auth -> {
                if (!auth.hasResolution()) {
                    resolve(call, auth);
                    return;
                }
                if (!interactive || auth.getPendingIntent() == null) {
                    call.reject("Google Drive needs to be connected again", "NEEDS_CONSENT");
                    return;
                }
                if (pending != null) {
                    pending.reject("Replaced by a newer request", "REPLACED");
                }
                pending = call;
                consent.launch(new IntentSenderRequest.Builder(auth.getPendingIntent().getIntentSender()).build());
            })
            .addOnFailureListener(e ->
                call.reject(e instanceof ApiException ? explain((ApiException) e) : e.getMessage(), "FAILED")
            );
    }

    // Turn Google's status codes into what to check in the setup.
    private String explain(ApiException e) {
        switch (e.getStatusCode()) {
            case 10: // DEVELOPER_ERROR
                return "Google doesn't recognise this app. In Google Cloud, check there's an Android OAuth client for " + getContext().getPackageName() + " with the SHA-1 of the key this app is signed with.";
            case 16: // CANCELED
            case 12501: // SIGN_IN_CANCELLED
                return "Google Drive access was not allowed";
            case 7: // NETWORK_ERROR
                return "Couldn't reach Google. Check the connection and try again.";
            default:
                return "Google refused Google Drive access (code " + e.getStatusCode() + "): " + e.getMessage();
        }
    }

    @PluginMethod
    public void clearToken(PluginCall call) {
        String token = call.getString("token");
        if (token == null || token.isEmpty()) {
            call.resolve();
            return;
        }
        Identity.getAuthorizationClient(getActivity())
            .clearToken(ClearTokenRequest.builder().setToken(token).build())
            .addOnSuccessListener(ignored -> call.resolve())
            .addOnFailureListener(e -> call.resolve());
    }

    private void resolve(PluginCall call, AuthorizationResult auth) {
        String token = auth.getAccessToken();
        if (token == null) {
            call.reject("Google gave no access token", "NO_TOKEN");
            return;
        }
        JSObject result = new JSObject();
        result.put("accessToken", token);
        call.resolve(result);
    }
}
