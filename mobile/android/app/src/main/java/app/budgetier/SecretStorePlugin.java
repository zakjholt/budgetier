package app.budgetier;

import android.content.Context;
import android.content.SharedPreferences;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Base64;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.nio.charset.StandardCharsets;
import java.security.KeyStore;
import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;

// Keeps small secrets (the assistant's API key) out of the web view's
// storage. Each value is encrypted with an AES key that lives in the Android
// Keystore and never leaves it; only the encrypted value is kept in the app's
// private preferences. It lives in the app rather than in a package, so it is
// registered by hand in MainActivity.
@CapacitorPlugin(name = "SecretStore")
public class SecretStorePlugin extends Plugin {

    private static final String KEY_ALIAS = "budgetier-secrets";
    private static final String PREFS = "budgetier_secrets";
    private static final String TRANSFORMATION = "AES/GCM/NoPadding";

    @PluginMethod
    public void get(PluginCall call) {
        String name = call.getString("key");
        if (name == null || name.isEmpty()) {
            call.reject("\"key\" is required");
            return;
        }
        String stored = prefs().getString(name, null);
        JSObject result = new JSObject();
        if (stored == null) {
            result.put("value", (String) null);
            call.resolve(result);
            return;
        }
        try {
            byte[] raw = Base64.decode(stored, Base64.NO_WRAP);
            byte[] iv = new byte[12];
            System.arraycopy(raw, 0, iv, 0, 12);
            Cipher cipher = Cipher.getInstance(TRANSFORMATION);
            cipher.init(Cipher.DECRYPT_MODE, secretKey(), new GCMParameterSpec(128, iv));
            byte[] plain = cipher.doFinal(raw, 12, raw.length - 12);
            result.put("value", new String(plain, StandardCharsets.UTF_8));
            call.resolve(result);
        } catch (Exception e) {
            // A value that can't be read (for example after the Keystore key
            // was removed) is dropped, so the person is asked to connect again.
            prefs().edit().remove(name).apply();
            result.put("value", (String) null);
            call.resolve(result);
        }
    }

    @PluginMethod
    public void set(PluginCall call) {
        String name = call.getString("key");
        String value = call.getString("value");
        if (name == null || name.isEmpty() || value == null) {
            call.reject("\"key\" and \"value\" are required");
            return;
        }
        try {
            Cipher cipher = Cipher.getInstance(TRANSFORMATION);
            cipher.init(Cipher.ENCRYPT_MODE, secretKey());
            byte[] iv = cipher.getIV();
            byte[] body = cipher.doFinal(value.getBytes(StandardCharsets.UTF_8));
            byte[] raw = new byte[iv.length + body.length];
            System.arraycopy(iv, 0, raw, 0, iv.length);
            System.arraycopy(body, 0, raw, iv.length, body.length);
            prefs().edit().putString(name, Base64.encodeToString(raw, Base64.NO_WRAP)).apply();
            call.resolve();
        } catch (Exception e) {
            call.reject("Couldn't keep the value safely: " + e.getMessage());
        }
    }

    @PluginMethod
    public void remove(PluginCall call) {
        String name = call.getString("key");
        if (name == null || name.isEmpty()) {
            call.reject("\"key\" is required");
            return;
        }
        prefs().edit().remove(name).apply();
        call.resolve();
    }

    private SharedPreferences prefs() {
        return getContext().getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    private SecretKey secretKey() throws Exception {
        KeyStore keyStore = KeyStore.getInstance("AndroidKeyStore");
        keyStore.load(null);
        if (keyStore.containsAlias(KEY_ALIAS)) {
            return ((KeyStore.SecretKeyEntry) keyStore.getEntry(KEY_ALIAS, null)).getSecretKey();
        }
        KeyGenerator generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore");
        generator.init(
            new KeyGenParameterSpec.Builder(KEY_ALIAS, KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setKeySize(256)
                .build()
        );
        return generator.generateKey();
    }
}
