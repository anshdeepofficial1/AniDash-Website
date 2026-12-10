package com.anidash.go.tv;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;
import android.view.View;
import android.view.WindowManager;
import android.webkit.*;
import android.widget.FrameLayout;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;

public class MainActivity extends Activity {
    private static final String HOME = "https://anidashgo.vercel.app/";
    private static final String HOST = "anidashgo.vercel.app";
    private FrameLayout root;
    private WebView web;
    private View full;
    private WebChromeClient.CustomViewCallback fullCallback;
    private String tvScript = "";

    @Override public void onCreate(Bundle state) {
        super.onCreate(state);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        root = new FrameLayout(this);
        root.setBackgroundColor(0xff101713);
        setContentView(root);
        try (InputStream in = getAssets().open("tv.js");
             ByteArrayOutputStream out = new ByteArrayOutputStream()) {
            byte[] b = new byte[4096]; int n;
            while ((n = in.read(b)) != -1) out.write(b, 0, n);
            tvScript = out.toString("UTF-8");
        } catch (Exception ex) { android.util.Log.e("AniDashTV", "TV script load failed", ex); }
        try { web = new WebView(this); } catch (RuntimeException ex) {
            new AlertDialog.Builder(this).setTitle("WebView unavailable")
                .setMessage("This device does not provide a usable Android System WebView. Open AniDash Go in the Jio browser instead.")
                .setPositiveButton("Close", (d,w) -> finish()).setCancelable(false).show();
            return;
        }
        web.setBackgroundColor(0xff101713);
        web.setFocusable(true);
        web.setFocusableInTouchMode(true);
        root.addView(web, new FrameLayout.LayoutParams(-1,-1));
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setMediaPlaybackRequiresUserGesture(false);
        s.setUseWideViewPort(true);
        s.setLoadWithOverviewMode(true);
        s.setSupportZoom(false);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        s.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        s.setJavaScriptCanOpenWindowsAutomatically(false);
        CookieManager.getInstance().setAcceptCookie(true);
        CookieManager.getInstance().setAcceptThirdPartyCookies(web, true);
        web.setWebViewClient(new WebViewClient() {
            @Override public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest req) {
                if (!req.isForMainFrame()) return false;
                Uri u = req.getUrl();
                if (trusted(u)) return false;
                // Keep known OAuth authorization pages in the same session.
                String h = u.getHost();
                if ("https".equals(u.getScheme()) && ("anilist.co".equals(h) ||
                    "myanimelist.net".equals(h) || "www.myanimelist.net".equals(h))) return false;
                // Never expose arbitrary schemes to WebView.
                if ("https".equals(u.getScheme())) {
                    try { startActivity(new Intent(Intent.ACTION_VIEW, u)); } catch (Exception ignored) {}
                }
                return true;
            }
            @Override public void onPageFinished(WebView v, String url) {
                if (trusted(Uri.parse(url))) v.evaluateJavascript(tvScript, null);
                v.requestFocus();
            }
            @Override public boolean onRenderProcessGone(WebView v, RenderProcessGoneDetail detail) {
                if (full != null) exitVideo();
                root.removeView(v); v.destroy(); web = null;
                new AlertDialog.Builder(MainActivity.this).setTitle("WebView stopped")
                    .setMessage("The TV browser engine ran out of resources or stopped. Reopen AniDash to retry.")
                    .setPositiveButton("Reopen", (d,w) -> recreate())
                    .setNegativeButton("Close", (d,w) -> finish()).setCancelable(false).show();
                return true;
            }
            @Override public void onReceivedError(WebView v, WebResourceRequest r, WebResourceError e) {
                if (r.isForMainFrame()) new AlertDialog.Builder(MainActivity.this)
                    .setTitle("AniDash Go unavailable")
                    .setMessage("Check your connection or try again.")
                    .setPositiveButton("Retry", (d,w) -> web.loadUrl(HOME))
                    .setNegativeButton("Close", (d,w) -> finish()).show();
            }
        });
        web.setWebChromeClient(new WebChromeClient() {
            @Override public void onShowCustomView(View view, CustomViewCallback callback) {
                if (full != null) { callback.onCustomViewHidden(); return; }
                full = view; fullCallback = callback;
                web.setVisibility(View.GONE);
                root.addView(view, new FrameLayout.LayoutParams(-1,-1));
                view.requestFocus(); immersive();
            }
            @Override public void onHideCustomView() { exitVideo(); }
        });
        immersive();
        if (state == null || web.restoreState(state) == null) web.loadUrl(HOME);
        web.requestFocus();
    }
    private boolean trusted(Uri u) {
        return "https".equals(u.getScheme()) && HOST.equals(u.getHost()) &&
            (u.getPort() == -1 || u.getPort() == 443);
    }
    private void immersive() {
        getWindow().getDecorView().setSystemUiVisibility(
            View.SYSTEM_UI_FLAG_FULLSCREEN | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION |
            View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN |
            View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION | View.SYSTEM_UI_FLAG_LAYOUT_STABLE);
    }
    private void exitVideo() {
        if (full == null) return;
        root.removeView(full); full = null;
        web.setVisibility(View.VISIBLE); web.requestFocus();
        WebChromeClient.CustomViewCallback cb = fullCallback; fullCallback = null;
        if (cb != null) cb.onCustomViewHidden();
        immersive();
    }
    @Override public void onWindowFocusChanged(boolean hasFocus) {
        super.onWindowFocusChanged(hasFocus); if (hasFocus) immersive();
    }
    @Override public void onBackPressed() {
        if (full != null) { exitVideo(); return; }
        if (web == null) { finish(); return; }
        if (web.canGoBack()) web.goBack();
        else new AlertDialog.Builder(this).setTitle("Exit AniDash Go TV?")
            .setPositiveButton("Exit", (d,w) -> finish())
            .setNegativeButton("Stay", null).show();
    }
    @Override protected void onSaveInstanceState(Bundle b) { if (web != null) web.saveState(b); super.onSaveInstanceState(b); }
    @Override protected void onPause() { if (web != null) web.onPause(); super.onPause(); }
    @Override protected void onResume() { super.onResume(); if (web != null) web.onResume(); }
    @Override protected void onDestroy() { if (full != null) exitVideo(); if (web != null) { root.removeView(web); web.destroy(); } super.onDestroy(); }
}
