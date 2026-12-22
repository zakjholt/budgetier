package app.budgetier;

import android.app.Activity;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.UriPermission;
import android.net.Uri;
import android.util.Base64;
import androidx.activity.result.ActivityResult;
import androidx.documentfile.provider.DocumentFile;
import java.io.File;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.util.UUID;

// A folder the person picks for their budget files (src/storage/folder.ts).
// The system folder picker gives the app lasting access to that one folder
// and everything in it, which the app keeps across restarts. Files are read
// and written through Android's document API, so the phone's own storage, an
// SD card and any cloud app that offers folders to the picker all work.
// Google Drive doesn't offer folders here; it has its own store.
@CapacitorPlugin(name = "BudgetierFolder")
public class FolderPlugin extends Plugin {

    private static final String PREFS = "budgetier-folders";
    private static final String KEY = "folder";

    private SharedPreferences prefs() {
        return getContext().getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    private Uri savedTree() {
        String text = prefs().getString(KEY, null);
        return text == null ? null : Uri.parse(text);
    }

    private boolean hasAccess(Uri tree) {
        for (UriPermission p : getContext().getContentResolver().getPersistedUriPermissions()) {
            if (p.getUri().equals(tree) && p.isReadPermission() && p.isWritePermission()) return true;
        }
        return false;
    }

    private JSObject describe(Uri tree) {
        JSObject out = new JSObject();
        if (tree == null) {
            out.put("picked", false);
            return out;
        }
        DocumentFile root = DocumentFile.fromTreeUri(getContext(), tree);
        out.put("picked", true);
        out.put("id", tree.toString());
        out.put("name", root != null && root.getName() != null ? root.getName() : "Folder");
        out.put("canUse", hasAccess(tree) && root != null && root.canWrite());
        return out;
    }

    @PluginMethod
    public void pick(PluginCall call) {
        Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT_TREE);
        intent.addFlags(
            Intent.FLAG_GRANT_READ_URI_PERMISSION |
            Intent.FLAG_GRANT_WRITE_URI_PERMISSION |
            Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION
        );
        startActivityForResult(call, intent, "picked");
    }

    @ActivityCallback
    private void picked(PluginCall call, ActivityResult result) {
        if (call == null) return;
        Intent data = result.getData();
        if (result.getResultCode() != Activity.RESULT_OK || data == null || data.getData() == null) {
            JSObject out = new JSObject();
            out.put("picked", false);
            out.put("cancelled", true);
            call.resolve(out);
            return;
        }
        Uri tree = data.getData();
        try {
            getContext().getContentResolver().takePersistableUriPermission(
                tree,
                Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_WRITE_URI_PERMISSION
            );
        } catch (SecurityException e) {
            call.reject("This folder can't be kept. Pick another one.");
            return;
        }
        Uri previous = savedTree();
        if (previous != null && !previous.equals(tree)) release(previous);
        prefs().edit().putString(KEY, tree.toString()).apply();
        call.resolve(describe(tree));
    }

    private void release(Uri tree) {
        try {
            getContext().getContentResolver().releasePersistableUriPermission(
                tree,
                Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_WRITE_URI_PERMISSION
            );
        } catch (SecurityException ignored) {
            // Already gone.
        }
    }

    @PluginMethod
    public void current(PluginCall call) {
        call.resolve(describe(savedTree()));
    }

    @PluginMethod
    public void forget(PluginCall call) {
        Uri tree = savedTree();
        if (tree != null) release(tree);
        prefs().edit().remove(KEY).apply();
        call.resolve();
    }

    private DocumentFile root(PluginCall call) {
        // The app's own folder, which it uses without asking: inside the
        // app's storage, so Android doesn't clear it to free space and it's
        // in the phone's backups, but it goes if the app is removed.
        if ("device".equals(call.getString("where"))) {
            File dir = new File(getContext().getFilesDir(), "budgets");
            if (!dir.isDirectory() && !dir.mkdirs()) {
                call.reject("Couldn't make the app's budget folder.", "no-access");
                return null;
            }
            return DocumentFile.fromFile(dir);
        }
        Uri tree = savedTree();
        if (tree == null || !hasAccess(tree)) {
            call.reject("Pick the folder again.", "no-access");
            return null;
        }
        DocumentFile root = DocumentFile.fromTreeUri(getContext(), tree);
        if (root == null || !root.exists()) {
            call.reject("The folder is gone. Pick it again.", "no-access");
            return null;
        }
        return root;
    }

    /** The folder at `path` under root, or null; makes missing folders when `create`. */
    private static DocumentFile walk(DocumentFile root, String path, boolean create) {
        DocumentFile dir = root;
        if (path == null || path.isEmpty()) return dir;
        for (String part : path.split("/")) {
            if (part.isEmpty()) continue;
            DocumentFile next = dir.findFile(part);
            if (next == null) {
                if (!create) return null;
                next = dir.createDirectory(part);
                if (next == null) return null;
            } else if (!next.isDirectory()) {
                return null;
            }
            dir = next;
        }
        return dir;
    }

    private static String parentOf(String path) {
        int i = path.lastIndexOf('/');
        return i < 0 ? "" : path.substring(0, i);
    }

    private static String nameOf(String path) {
        int i = path.lastIndexOf('/');
        return i < 0 ? path : path.substring(i + 1);
    }

    @PluginMethod
    public void list(PluginCall call) {
        listEntries(call, false);
    }

    @PluginMethod
    public void listDirs(PluginCall call) {
        listEntries(call, true);
    }

    private void listEntries(PluginCall call, boolean dirs) {
        DocumentFile root = root(call);
        if (root == null) return;
        getBridge().execute(() -> {
            JSArray entries = new JSArray();
            DocumentFile dir = walk(root, call.getString("dir", ""), false);
            if (dir != null) {
                for (DocumentFile f : dir.listFiles()) {
                    String name = f.getName();
                    if (name == null || name.startsWith(".")) continue;
                    if (dirs && f.isDirectory()) {
                        entries.put(name);
                    } else if (!dirs && f.isFile()) {
                        JSObject e = new JSObject();
                        e.put("name", name);
                        e.put("size", f.length());
                        entries.put(e);
                    }
                }
            }
            JSObject out = new JSObject();
            out.put("entries", entries);
            call.resolve(out);
        });
    }

    @PluginMethod
    public void read(PluginCall call) {
        DocumentFile root = root(call);
        if (root == null) return;
        String path = call.getString("path", "");
        getBridge().execute(() -> {
            JSObject out = new JSObject();
            DocumentFile dir = walk(root, parentOf(path), false);
            DocumentFile file = dir == null ? null : dir.findFile(nameOf(path));
            if (file == null || !file.isFile()) {
                out.put("found", false);
                call.resolve(out);
                return;
            }
            try (InputStream in = getContext().getContentResolver().openInputStream(file.getUri())) {
                ByteArrayOutputStream buf = new ByteArrayOutputStream();
                byte[] chunk = new byte[64 * 1024];
                int n;
                while ((n = in.read(chunk)) > 0) buf.write(chunk, 0, n);
                out.put("found", true);
                out.put("data", Base64.encodeToString(buf.toByteArray(), Base64.NO_WRAP));
                call.resolve(out);
            } catch (Exception e) {
                call.reject("Couldn't read " + path, "read-failed", e);
            }
        });
    }

    // Writes a hidden temporary file, then swaps it in for the real name, so
    // a device reading the folder never sees half a file. Where the folder's
    // app can't rename, it writes in place.
    @PluginMethod
    public void write(PluginCall call) {
        DocumentFile root = root(call);
        if (root == null) return;
        String path = call.getString("path", "");
        String data = call.getString("data", "");
        getBridge().execute(() -> {
            try {
                byte[] bytes = Base64.decode(data, Base64.DEFAULT);
                DocumentFile dir = walk(root, parentOf(path), true);
                if (dir == null) {
                    call.reject("Couldn't make the folder for " + path, "write-failed");
                    return;
                }
                String name = nameOf(path);
                String tempName = "." + name + "." + UUID.randomUUID() + ".tmp";
                DocumentFile temp = dir.createFile("application/octet-stream", tempName);
                if (temp == null) {
                    call.reject("Couldn't write " + path, "write-failed");
                    return;
                }
                writeAll(temp.getUri(), bytes);
                DocumentFile existing = dir.findFile(name);
                if (existing != null) existing.delete();
                if (!temp.renameTo(name)) {
                    // Some folder apps can't rename: write the real file instead.
                    temp.delete();
                    DocumentFile target = dir.createFile("application/octet-stream", name);
                    if (target == null) {
                        call.reject("Couldn't write " + path, "write-failed");
                        return;
                    }
                    writeAll(target.getUri(), bytes);
                }
                call.resolve();
            } catch (Exception e) {
                call.reject("Couldn't write " + path, "write-failed", e);
            }
        });
    }

    private void writeAll(Uri uri, byte[] bytes) throws Exception {
        try (OutputStream out = getContext().getContentResolver().openOutputStream(uri, "wt")) {
            if (out == null) throw new Exception("No output stream");
            out.write(bytes);
        }
    }
}
