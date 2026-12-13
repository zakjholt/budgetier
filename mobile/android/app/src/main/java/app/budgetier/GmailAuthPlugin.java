package app.budgetier;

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

// Read-only Gmail access for matching receipt emails to transactions, through
// Google's own sign-in on the phone (Google Identity Services). Google shows
// the account picker and the consent screen; this app only ever sees a
// short-lived access token, which it doesn't store.
//
// Google checks the app against an Android OAuth client in the person's own
// Google Cloud project: package app.budgetier and the SHA-1 of the key the
// APK is signed with. See README.md.
@CapacitorPlugin(name = "GmailAuth")
public class GmailAuthPlugin extends Plugin {

    private static final String SCOPE = "https://www.googleapis.com/auth/gmail.readonly";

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
                if (result.getResultCode() != Activity.RESULT_OK) {
                    call.reject("Gmail access was not allowed", "CANCELLED");
                    return;
                }
                try {
                    AuthorizationResult auth = Identity.getAuthorizationClient(getActivity()).getAuthorizationResultFromIntent(
                        result.getData()
                    );
                    resolve(call, auth);
                } catch (ApiException e) {
                    call.reject(e.getMessage(), String.valueOf(e.getStatusCode()));
                }
            });
    }

    @PluginMethod
    public void authorize(PluginCall call) {
        boolean interactive = Boolean.TRUE.equals(call.getBoolean("interactive", false));
        AuthorizationRequest request = AuthorizationRequest.builder()
            .setRequestedScopes(Collections.singletonList(new Scope(SCOPE)))
            .build();
        Identity.getAuthorizationClient(getActivity())
            .authorize(request)
            .addOnSuccessListener(auth -> {
                if (!auth.hasResolution()) {
                    resolve(call, auth);
                    return;
                }
                if (!interactive || auth.getPendingIntent() == null) {
                    call.reject("Gmail needs to be connected again", "NEEDS_CONSENT");
                    return;
                }
                if (pending != null) {
                    pending.reject("Replaced by a newer request", "REPLACED");
                }
                pending = call;
                consent.launch(new IntentSenderRequest.Builder(auth.getPendingIntent().getIntentSender()).build());
            })
            .addOnFailureListener(e -> call.reject(e.getMessage(), "FAILED"));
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
