package app.chatnow.mobile;

import android.app.Activity;
import android.os.Bundle;
import android.content.Intent;
import android.net.Uri;
import android.graphics.Color;
import android.graphics.Typeface;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.webkit.CookieManager;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.FrameLayout;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.ProgressBar;
import android.widget.TextView;

public final class MainActivity extends Activity {
    private static final String HOME = "https://chatnow-in.netlify.app/";
    private static final String HOST = "chatnow-in.netlify.app";
    private static final int BG = Color.rgb(16, 19, 26);
    private static final int MINT = Color.rgb(164, 239, 173);
    private WebView web;
    private FrameLayout root;
    private LinearLayout offline;
    private ProgressBar progress;
    private boolean failed = false;
    private boolean backPending = false;
    private final android.os.Handler pushHandler = new android.os.Handler(android.os.Looper.getMainLooper());
    private final Runnable pushSync = new Runnable() {
        @Override public void run() {
            PushRegistration.sync(MainActivity.this);
            pushHandler.postDelayed(this, 5000);
        }
    };

    private int dp(float value) {
        return (int)(value * getResources().getDisplayMetrics().density + .5f);
    }

    private static boolean trusted(Uri uri) {
        return uri != null && "https".equalsIgnoreCase(uri.getScheme())
                && HOST.equalsIgnoreCase(uri.getHost())
                && (uri.getPort() == -1 || uri.getPort() == 443)
                && uri.getUserInfo() == null;
    }

    @Override public void onCreate(Bundle saved) {
        super.onCreate(saved);
        root = new FrameLayout(this);
        root.setBackgroundColor(BG);
        setContentView(root);

        web = new WebView(this);
        web.setBackgroundColor(BG);
        root.addView(web, new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));

        WebSettings settings = web.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        settings.setSupportMultipleWindows(false);
        settings.setJavaScriptCanOpenWindowsAutomatically(false);
        settings.setMediaPlaybackRequiresUserGesture(true);
        settings.setUseWideViewPort(true);
        settings.setLoadWithOverviewMode(false);
        settings.setSafeBrowsingEnabled(true);
        WebView.setWebContentsDebuggingEnabled(false);

        CookieManager cookies = CookieManager.getInstance();
        cookies.setAcceptCookie(true);
        cookies.setAcceptThirdPartyCookies(web, false);

        progress = new ProgressBar(this, null, android.R.attr.progressBarStyleHorizontal);
        progress.setMax(100);
        progress.setIndeterminate(false);
        FrameLayout.LayoutParams progressParams = new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, dp(3), Gravity.TOP);
        root.addView(progress, progressParams);

        buildOfflineView();

        web.setWebViewClient(new WebViewClient() {
            @Override public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest req) {
                Uri uri = req.getUrl();
                if (trusted(uri)) return false;
                if (req.isForMainFrame() && req.hasGesture()
                        && ("https".equalsIgnoreCase(uri.getScheme()) ||
                        "http".equalsIgnoreCase(uri.getScheme()))) {
                    try { startActivity(new Intent(Intent.ACTION_VIEW, uri)); }
                    catch (Exception ignored) {}
                }
                // No untrusted page, redirect, or custom scheme runs in this WebView.
                return true;
            }
            @Override public void onPageStarted(WebView view, String url, android.graphics.Bitmap icon) {
                if (!trusted(Uri.parse(url))) {
                    view.stopLoading();
                    showOffline();
                    return;
                }
                failed = false;
                web.setVisibility(View.VISIBLE);
                offline.setVisibility(View.GONE);
                progress.setProgress(0);
                progress.setVisibility(View.VISIBLE);
            }
            @Override public void onPageFinished(WebView view, String url) {
                CookieManager.getInstance().flush();
                progress.setVisibility(View.GONE);
                if (failed) return;
                offline.setVisibility(View.GONE);
                web.setVisibility(View.VISIBLE);
            }
            @Override public void onReceivedError(WebView view, WebResourceRequest req, WebResourceError error) {
                if (req.isForMainFrame()) showOffline();
            }
            @Override public void onReceivedHttpError(WebView view, WebResourceRequest req, WebResourceResponse error) {
                if (req.isForMainFrame() && error.getStatusCode() >= 400) showOffline();
            }
            @Override public void onReceivedSslError(WebView view,
                    android.webkit.SslErrorHandler handler, android.net.http.SslError error) {
                handler.cancel();
                showOffline();
            }
        });
        web.setWebChromeClient(new WebChromeClient() {
            @Override public void onProgressChanged(WebView view, int value) {
                if (!failed && value < 100) {
                    progress.setVisibility(View.VISIBLE);
                    progress.setProgress(value);
                } else progress.setVisibility(View.GONE);
            }
        });

        // The same HTTPS origin serves all UI, authentication and message API requests.
        // Reload on process recreation; the server session cookie is persisted by WebView.
        web.loadUrl(HOME);
        PushRegistration.createChannel(this);
        if (android.os.Build.VERSION.SDK_INT >= 33 &&
                checkSelfPermission(android.Manifest.permission.POST_NOTIFICATIONS)
                    != android.content.pm.PackageManager.PERMISSION_GRANTED &&
                !getPreferences(MODE_PRIVATE).getBoolean("asked_push", false)) {
            getPreferences(MODE_PRIVATE).edit().putBoolean("asked_push", true).apply();
            requestPermissions(new String[]{android.Manifest.permission.POST_NOTIFICATIONS}, 5);
        }
    }

    private void buildOfflineView() {
        offline = new LinearLayout(this);
        offline.setOrientation(LinearLayout.VERTICAL);
        offline.setGravity(Gravity.CENTER);
        offline.setPadding(dp(30), dp(35), dp(30), dp(35));
        offline.setBackgroundColor(BG);
        ImageView icon = new ImageView(this);
        icon.setImageResource(R.drawable.chatnow_mark);
        offline.addView(icon, new LinearLayout.LayoutParams(dp(112), dp(112)));
        TextView title = new TextView(this);
        title.setText("You're offline");
        title.setTextColor(Color.WHITE);
        title.setTextSize(24);
        title.setTypeface(Typeface.DEFAULT, Typeface.BOLD);
        title.setGravity(Gravity.CENTER);
        offline.addView(title);
        TextView message = new TextView(this);
        message.setText("Check your connection and try again. Your conversations will be here when you reconnect.");
        message.setTextColor(Color.rgb(152,164,185));
        message.setTextSize(16);
        message.setGravity(Gravity.CENTER);
        LinearLayout.LayoutParams messageParams = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        messageParams.topMargin = dp(12);
        messageParams.bottomMargin = dp(22);
        offline.addView(message, messageParams);
        Button retry = new Button(this);
        retry.setText("Try again");
        retry.setAllCaps(false);
        retry.setTextColor(Color.rgb(23,53,33));
        android.graphics.drawable.GradientDrawable background = new android.graphics.drawable.GradientDrawable();
        background.setColor(MINT);
        background.setCornerRadius(dp(12));
        retry.setBackground(background);
        retry.setPadding(dp(24),dp(12),dp(24),dp(12));
        retry.setOnClickListener(v -> {
            failed = false;
            offline.setVisibility(View.GONE);
            web.setVisibility(View.VISIBLE);
            progress.setVisibility(View.VISIBLE);
            web.loadUrl(HOME);
        });
        offline.addView(retry, new LinearLayout.LayoutParams(dp(170),dp(50)));
        offline.setVisibility(View.GONE);
        root.addView(offline,new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,ViewGroup.LayoutParams.MATCH_PARENT));
    }

    private void showOffline() {
        failed = true;
        progress.setVisibility(View.GONE);
        web.setVisibility(View.INVISIBLE);
        offline.setVisibility(View.VISIBLE);
    }

    @Override protected void onPause() {
        super.onPause();
        pushHandler.removeCallbacks(pushSync);
        web.onPause();
        CookieManager.getInstance().flush();
    }
    @Override protected void onResume() {
        super.onResume();
        if (web != null) web.onResume();
        pushHandler.removeCallbacks(pushSync);
        pushHandler.post(pushSync);
    }
    @Override public void onRequestPermissionsResult(int requestCode, String[] permissions, int[] grantResults) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults);
        if (requestCode == 5) PushRegistration.sync(this);
    }
    @Override protected void onStop() {
        CookieManager.getInstance().flush();
        super.onStop();
    }

    @Override public void onBackPressed() {
        if (failed || !trusted(Uri.parse(web.getUrl() == null ? "" : web.getUrl()))) {
            finish();
            return;
        }
        if (backPending) return;
        backPending = true;
        // Native Android Back closes a mobile conversation before exiting the app.
        web.evaluateJavascript("(function(){var m=document.getElementById('messenger');"
                + "var b=document.getElementById('back');"
                + "if(m&&b&&!m.hidden&&m.classList.contains('chat-open')"
                + "&&getComputedStyle(b).display!=='none'){b.click();return true;}return false;})()",
                handled -> {
                    backPending = false;
                    if (!"true".equals(handled)) finish();
                });
    }
    @Override protected void onDestroy() {
        pushHandler.removeCallbacks(pushSync);
        if (web != null) {
            web.stopLoading();
            root.removeView(web);
            web.destroy();
        }
        super.onDestroy();
    }
}
