package nlt.media.treasure.plus;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.Intent;
import android.content.pm.ApplicationInfo;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.os.Build;
import android.os.Bundle;
import android.util.Log;
import android.view.Gravity;
import android.view.KeyEvent;
import android.view.View;
import android.view.WindowInsets;
import android.view.WindowInsetsController;
import android.view.WindowManager;
import android.webkit.ConsoleMessage;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.TextView;

import java.io.IOException;

public class MainActivity extends Activity {
    static final String GAME_PACKAGE = "nlt.media.treasure";
    private static final String TAG = "NadiaPlus";
    private static final long DOUBLE_BACK_MS = 1500;
    private static final String ESCAPE_JS =
        "(function(){function k(t){var e=new KeyboardEvent(t,{key:'Escape',code:'Escape',bubbles:true,cancelable:true});"
        + "Object.defineProperty(e,'keyCode',{get:function(){return 27}});"
        + "Object.defineProperty(e,'which',{get:function(){return 27}});document.dispatchEvent(e);}"
        + "k('keydown');setTimeout(function(){k('keyup')},100);})()";

    private WebView webView;
    private GameAssetServer server;
    private HostBridge bridge;
    private long lastBackAt;
    private AlertDialog exitDialog;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        if (Build.VERSION.SDK_INT >= 28) {
            WindowManager.LayoutParams lp = getWindow().getAttributes();
            lp.layoutInDisplayCutoutMode = WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES;
            getWindow().setAttributes(lp);
        }
        if (Build.VERSION.SDK_INT >= 30) getWindow().setDecorFitsSystemWindows(false);

        String apkPath;
        try {
            ApplicationInfo info = getPackageManager().getApplicationInfo(GAME_PACKAGE, 0);
            apkPath = info.sourceDir;
            server = new GameAssetServer(apkPath, getAssets(), getCacheDir());
        } catch (PackageManager.NameNotFoundException e) {
            showMessage("Treasure of Nadia is not installed.\n\nNadia+ runs the original game ("
                + GAME_PACKAGE + "). Install the original game first, then open Nadia+ again.");
            return;
        } catch (IOException e) {
            Log.e(TAG, "cannot open game APK", e);
            showMessage("Could not read the installed Treasure of Nadia package:\n" + e.getMessage());
            return;
        }
        Log.i(TAG, "serving game from " + apkPath);

        WebView.setWebContentsDebuggingEnabled(true);
        webView = new WebView(this);
        webView.setBackgroundColor(Color.BLACK);
        webView.setLayerType(View.LAYER_TYPE_HARDWARE, null);
        configure(webView.getSettings());
        webView.setWebViewClient(new WebViewClient() {
            @Override
            public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                return server.handle(request);
            }

            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                return !GameAssetServer.HOST.equals(request.getUrl().getHost());
            }
        });
        webView.setWebChromeClient(new WebChromeClient() {
            @Override
            public boolean onConsoleMessage(ConsoleMessage m) {
                Log.i("NadiaConsole", m.messageLevel() + " " + m.message() + " @" + m.sourceId() + ":" + m.lineNumber());
                return true;
            }
        });
        bridge = new HostBridge(this, webView, GAME_PACKAGE);
        webView.addJavascriptInterface(bridge, HostBridge.NAME);
        setContentView(webView);
        webView.loadUrl(GameAssetServer.START_URL);
    }

    @SuppressWarnings("deprecation")
    private static void configure(WebSettings s) {
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setDatabaseEnabled(true);
        s.setAllowFileAccess(true);
        s.setAllowUniversalAccessFromFileURLs(true);
        s.setMediaPlaybackRequiresUserGesture(false);
    }

    private void showMessage(String text) {
        TextView tv = new TextView(this);
        tv.setText(text);
        tv.setTextColor(Color.WHITE);
        tv.setBackgroundColor(Color.rgb(14, 74, 79));
        tv.setTextSize(20);
        tv.setGravity(Gravity.CENTER);
        tv.setPadding(48, 48, 48, 48);
        setContentView(tv);
    }

    @Override
    public void onWindowFocusChanged(boolean hasFocus) {
        super.onWindowFocusChanged(hasFocus);
        if (hasFocus) hideSystemBars();
    }

    @SuppressWarnings("deprecation")
    private void hideSystemBars() {
        if (Build.VERSION.SDK_INT >= 30) {
            WindowInsetsController c = getWindow().getInsetsController();
            if (c == null) return;
            c.hide(WindowInsets.Type.systemBars());
            c.setSystemBarsBehavior(WindowInsetsController.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);
        } else {
            getWindow().getDecorView().setSystemUiVisibility(3332 | View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY);
        }
    }

    @Override
    public boolean onKeyDown(int keyCode, KeyEvent event) {
        if (keyCode == KeyEvent.KEYCODE_BACK) {
            event.startTracking();
            return true;
        }
        return super.onKeyDown(keyCode, event);
    }

    @Override
    public boolean onKeyLongPress(int keyCode, KeyEvent event) {
        if (keyCode == KeyEvent.KEYCODE_BACK) {
            showExitDialog();
            return true;
        }
        return super.onKeyLongPress(keyCode, event);
    }

    @Override
    public boolean onKeyUp(int keyCode, KeyEvent event) {
        if (keyCode == KeyEvent.KEYCODE_BACK) {
            if (event.isTracking() && !event.isCanceled()) onBackShortPress();
            return true;
        }
        return super.onKeyUp(keyCode, event);
    }

    private void onBackShortPress() {
        if (webView == null) {
            finish();
            return;
        }
        long now = System.currentTimeMillis();
        if (now - lastBackAt < DOUBLE_BACK_MS) {
            lastBackAt = 0;
            showExitDialog();
        } else {
            lastBackAt = now;
            webView.evaluateJavascript(ESCAPE_JS, null);
        }
    }

    private void showExitDialog() {
        if (exitDialog != null && exitDialog.isShowing()) return;
        exitDialog = new AlertDialog.Builder(this)
            .setTitle("Exit?")
            .setMessage("Leave Nadia+? Unsaved progress will be lost.")
            .setPositiveButton("Exit", (d, w) -> finish())
            .setNegativeButton("Cancel", null)
            .setOnDismissListener(d -> hideSystemBars())
            .show();
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        if (bridge == null || !bridge.onActivityResult(requestCode, resultCode, data)) {
            super.onActivityResult(requestCode, resultCode, data);
        }
    }

    @Override
    protected void onPause() {
        super.onPause();
        if (webView != null) {
            webView.onPause();
            webView.pauseTimers();
        }
    }

    @Override
    protected void onResume() {
        super.onResume();
        if (webView != null) {
            webView.onResume();
            webView.resumeTimers();
        }
    }

    @Override
    protected void onDestroy() {
        if (webView != null) {
            webView.destroy();
            webView = null;
        }
        if (server != null) server.close();
        super.onDestroy();
    }
}
