package nlt.media.treasure.plus;

import android.app.Activity;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.database.Cursor;
import android.net.Uri;
import android.os.Build;
import android.os.VibrationEffect;
import android.os.Vibrator;
import android.provider.OpenableColumns;
import android.util.Log;
import android.webkit.JavascriptInterface;
import android.webkit.WebView;
import android.widget.Toast;

import org.json.JSONException;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;

/** window.CompanionHost: file save/open through the Storage Access Framework, toasts, vibration. */
final class HostBridge {
    static final String NAME = "CompanionHost";
    private static final String TAG = "NadiaPlus";
    private static final int REQ_SAVE = 41;
    private static final int REQ_OPEN = 42;
    private static final int MAX_OPEN_BYTES = 50 * 1024 * 1024;

    private final Activity activity;
    private final WebView webView;
    private final String gamePackage;
    private String pendingSaveName;
    private String pendingSaveContent;

    HostBridge(Activity activity, WebView webView, String gamePackage) {
        this.activity = activity;
        this.webView = webView;
        this.gamePackage = gamePackage;
    }

    @JavascriptInterface
    public void saveFile(String suggestedName, String mime, String content) {
        activity.runOnUiThread(() -> {
            pendingSaveName = suggestedName;
            pendingSaveContent = content;
            Intent i = new Intent(Intent.ACTION_CREATE_DOCUMENT)
                    .addCategory(Intent.CATEGORY_OPENABLE)
                    .setType(empty(mime) ? "application/octet-stream" : mime)
                    .putExtra(Intent.EXTRA_TITLE, suggestedName);
            activity.startActivityForResult(i, REQ_SAVE);
        });
    }

    @JavascriptInterface
    public void openFile(String mimeFilter) {
        activity.runOnUiThread(() -> {
            Intent i = new Intent(Intent.ACTION_OPEN_DOCUMENT)
                    .addCategory(Intent.CATEGORY_OPENABLE)
                    .setType(empty(mimeFilter) ? "*/*" : mimeFilter);
            activity.startActivityForResult(i, REQ_OPEN);
        });
    }

    @JavascriptInterface
    public void toast(String text) {
        activity.runOnUiThread(() -> Toast.makeText(activity, text, Toast.LENGTH_SHORT).show());
    }

    @JavascriptInterface
    public void vibrate(int ms) {
        Vibrator v = activity.getSystemService(Vibrator.class);
        if (v == null || ms <= 0) return;
        if (Build.VERSION.SDK_INT >= 26) {
            v.vibrate(VibrationEffect.createOneShot(ms, VibrationEffect.DEFAULT_AMPLITUDE));
        } else {
            v.vibrate(ms);
        }
    }

    @JavascriptInterface
    public String hostVersion() {
        return "1";
    }

    @JavascriptInterface
    public String gamePackageVersion() {
        try {
            return activity.getPackageManager().getPackageInfo(gamePackage, 0).versionName;
        } catch (PackageManager.NameNotFoundException e) {
            return "";
        }
    }

    /** Called from Activity.onActivityResult; returns true if the request was ours. */
    boolean onActivityResult(int requestCode, int resultCode, Intent data) {
        if (requestCode != REQ_SAVE && requestCode != REQ_OPEN) return false;
        Uri uri = resultCode == Activity.RESULT_OK && data != null ? data.getData() : null;
        if (requestCode == REQ_SAVE) {
            String content = pendingSaveContent;
            String name = pendingSaveName;
            pendingSaveContent = null;
            pendingSaveName = null;
            new Thread(() -> finishSave(uri, name, content)).start();
        } else {
            new Thread(() -> finishOpen(uri)).start();
        }
        return true;
    }

    private void finishSave(Uri uri, String name, String content) {
        boolean ok = false;
        if (uri != null) {
            try (OutputStream out = activity.getContentResolver().openOutputStream(uri, "wt")) {
                out.write(content.getBytes(StandardCharsets.UTF_8));
                ok = true;
                name = displayName(uri, name);
            } catch (IOException | RuntimeException e) {
                Log.w(TAG, "save failed", e);
            }
        }
        callback(result("save", ok, name, null));
    }

    private void finishOpen(Uri uri) {
        if (uri == null) {
            callback(result("open", false, null, null));
            return;
        }
        String name = displayName(uri, null);
        try (InputStream in = activity.getContentResolver().openInputStream(uri)) {
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            byte[] buf = new byte[64 * 1024];
            for (int n; (n = in.read(buf)) > 0; ) {
                out.write(buf, 0, n);
                if (out.size() > MAX_OPEN_BYTES) throw new IOException("file larger than 50 MB");
            }
            callback(result("open", true, name, out.toString("UTF-8")));
        } catch (IOException | RuntimeException e) {
            Log.w(TAG, "open failed", e);
            callback(result("open", false, name, null));
        }
    }

    private String displayName(Uri uri, String fallback) {
        try (Cursor c = activity.getContentResolver().query(uri,
                new String[] {OpenableColumns.DISPLAY_NAME}, null, null, null)) {
            if (c != null && c.moveToFirst() && !c.isNull(0)) return c.getString(0);
        } catch (RuntimeException ignored) { }
        return fallback;
    }

    private static String result(String op, boolean ok, String name, String content) {
        try {
            JSONObject o = new JSONObject().put("op", op).put("ok", ok);
            if (name != null) o.put("name", name);
            if (content != null) o.put("content", content);
            return o.toString();
        } catch (JSONException e) {
            throw new IllegalStateException(e);
        }
    }

    private void callback(String json) {
        String js = "window.__companionHostCallback&&window.__companionHostCallback(" + json + ")";
        activity.runOnUiThread(() -> webView.evaluateJavascript(js, null));
    }

    private static boolean empty(String s) {
        return s == null || s.trim().isEmpty();
    }
}
