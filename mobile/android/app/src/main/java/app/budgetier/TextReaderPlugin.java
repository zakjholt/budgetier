package app.budgetier;

import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.Rect;
import android.os.Environment;
import android.util.Base64;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.google.mlkit.vision.common.InputImage;
import com.google.mlkit.vision.text.Text;
import com.google.mlkit.vision.text.TextRecognition;
import com.google.mlkit.vision.text.TextRecognizer;
import com.google.mlkit.vision.text.latin.TextRecognizerOptions;
import java.io.File;

// Reads the text on a receipt photo with Google's ML Kit, on the phone: the
// model is part of the app, so nothing is sent anywhere and it works offline.
// Each line comes back with its place on the photo (as fractions of its width
// and height), so the app can put a label and its amount back on one row. It
// lives in the app rather than in a package, so it is registered by hand in
// MainActivity.
@CapacitorPlugin(name = "TextReader")
public class TextReaderPlugin extends Plugin {

    @PluginMethod
    public void read(PluginCall call) {
        String data = call.getString("image");
        if (data == null || data.isEmpty()) {
            call.reject("\"image\" is required");
            return;
        }
        Bitmap bitmap;
        try {
            byte[] bytes = Base64.decode(data, Base64.DEFAULT);
            bitmap = BitmapFactory.decodeByteArray(bytes, 0, bytes.length);
        } catch (IllegalArgumentException e) {
            bitmap = null;
        }
        if (bitmap == null) {
            call.reject("The photo couldn't be opened");
            return;
        }
        final float width = bitmap.getWidth();
        final float height = bitmap.getHeight();
        // The app turns the photo upright before sending it.
        InputImage image = InputImage.fromBitmap(bitmap, 0);
        final TextRecognizer recognizer = TextRecognition.getClient(TextRecognizerOptions.DEFAULT_OPTIONS);
        recognizer
            .process(image)
            .addOnSuccessListener(text -> {
                JSArray lines = new JSArray();
                for (Text.TextBlock block : text.getTextBlocks()) {
                    for (Text.Line line : block.getLines()) {
                        JSObject item = new JSObject();
                        item.put("text", line.getText());
                        Rect box = line.getBoundingBox();
                        if (box != null) {
                            item.put("x", box.left / width);
                            item.put("y", box.top / height);
                            item.put("w", box.width() / width);
                            item.put("h", box.height() / height);
                        } else {
                            item.put("x", 0);
                            item.put("y", 0);
                            item.put("w", 0);
                            item.put("h", 0);
                        }
                        lines.put(item);
                    }
                }
                JSObject result = new JSObject();
                result.put("lines", lines);
                recognizer.close();
                call.resolve(result);
            })
            .addOnFailureListener(e -> {
                recognizer.close();
                call.reject(e.getMessage() != null ? e.getMessage() : "The text couldn't be read", e);
            });
    }

    // The camera saves each photo taken for the web view in the app's own
    // Pictures folder. The app keeps its own smaller copy, so the camera's
    // copies are deleted once they are a few minutes old.
    @PluginMethod
    public void cleanup(PluginCall call) {
        File dir = getContext().getExternalFilesDir(Environment.DIRECTORY_PICTURES);
        File[] files = dir != null ? dir.listFiles() : null;
        long before = System.currentTimeMillis() - 2 * 60 * 1000;
        if (files != null) {
            for (File file : files) {
                if (file.getName().startsWith("JPEG_") && file.lastModified() < before) {
                    //noinspection ResultOfMethodCallIgnored
                    file.delete();
                }
            }
        }
        call.resolve();
    }
}
