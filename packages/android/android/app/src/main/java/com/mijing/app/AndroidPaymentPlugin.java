package com.mijing.app;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.app.Dialog;
import android.graphics.Bitmap;
import android.graphics.Color;
import android.net.Uri;
import android.os.Handler;
import android.os.Looper;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.KeyEvent;
import android.view.View;
import android.view.ViewGroup;
import android.view.Window;
import android.webkit.CookieManager;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.ProgressBar;
import android.widget.TextView;
import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.util.Locale;

/**
 * Android 应用内收银台桥接：在 App 内部弹窗 WebView 加载自有域名支付桥接页（或降级收银台），
 * 拦截 alipays:// / alipay:// / alipayqr:// / weixin:// / 支付 intent:// 直接唤起支付宝或微信客户端，
 * 避免跳出系统浏览器；并在跨区弱网加载失败或超时时提供深色重试兜底页。
 */
@CapacitorPlugin(name = "AndroidPayment")
public class AndroidPaymentPlugin extends Plugin {

    private static final long PAGE_LOAD_TIMEOUT_MS = 15_000L;
    private static final int BG_COLOR = Color.parseColor("#1d181c");
    private static final int BAR_COLOR = Color.parseColor("#251f24");
    private static final int ACCENT_COLOR = Color.parseColor("#e55a8f");
    private static final int TEXT_PRIMARY = Color.parseColor("#f5eff3");
    private static final int TEXT_SECONDARY = Color.parseColor("#c9bfc6");

    private final Handler mainHandler = new Handler(Looper.getMainLooper());
    private Dialog activeDialog;
    private WebView activeWebView;
    private PluginCall pendingCall;
    private Runnable timeoutTask;
    private boolean launchedPaymentApp;
    private boolean leftAppAfterLaunch;
    private String launchedPaymentScheme;
    private String lastUpstreamRefererOrigin = PaymentNavigationHelper.DEFAULT_WECHAT_REFERER;

    @PluginMethod
    public void openPayment(PluginCall call) {
        String rawUrl = call.getString("url");
        if (!PaymentNavigationHelper.isAllowedHttpsUrl(rawUrl)) {
            call.reject("INVALID_URL");
            return;
        }
        Activity activity = getActivity();
        if (activity == null || activity.isFinishing()) {
            call.reject("ACTIVITY_UNAVAILABLE");
            return;
        }
        activity.runOnUiThread(() -> showPaymentDialog(activity, rawUrl.trim(), call));
    }

    @PluginMethod
    public void closePayment(PluginCall call) {
        Activity activity = getActivity();
        if (activity == null || activity.isFinishing()) {
            call.resolve();
            return;
        }
        activity.runOnUiThread(() -> {
            settlePendingCall("closed", null, null);
            dismissActiveDialog();
            call.resolve();
        });
    }

    @Override
    protected void handleOnPause() {
        if (launchedPaymentApp && activeDialog != null && activeDialog.isShowing()) {
            leftAppAfterLaunch = true;
        }
        super.handleOnPause();
    }

    @Override
    protected void handleOnResume() {
        super.handleOnResume();
        if (
            launchedPaymentApp &&
            leftAppAfterLaunch &&
            activeDialog != null &&
            activeDialog.isShowing()
        ) {
            Activity activity = getActivity();
            if (activity != null && !activity.isFinishing()) {
                String scheme = launchedPaymentScheme;
                activity.runOnUiThread(() -> {
                    if (activeDialog != null && activeDialog.isShowing()) {
                        settlePendingCall("returned", scheme, null);
                        dismissActiveDialog();
                    }
                });
            }
        }
    }

    @Override
    protected void handleOnDestroy() {
        settlePendingCall("closed", null, null);
        dismissActiveDialog();
        super.handleOnDestroy();
    }

    @SuppressLint("SetJavaScriptEnabled")
    private void showPaymentDialog(Activity activity, String initialUrl, PluginCall call) {
        settlePendingCall("replaced", null, null);
        dismissActiveDialog();
        pendingCall = call;
        launchedPaymentApp = false;
        leftAppAfterLaunch = false;
        launchedPaymentScheme = null;
        lastUpstreamRefererOrigin = PaymentNavigationHelper.DEFAULT_WECHAT_REFERER;

        Dialog dialog = new Dialog(activity, android.R.style.Theme_Black_NoTitleBar_Fullscreen);
        dialog.requestWindowFeature(Window.FEATURE_NO_TITLE);
        dialog.setCancelable(true);

        LinearLayout root = new LinearLayout(activity);
        root.setOrientation(LinearLayout.VERTICAL);
        root.setBackgroundColor(BG_COLOR);

        LinearLayout header = buildHeader(activity, dialog);
        ProgressBar progressBar = new ProgressBar(
            activity,
            null,
            android.R.attr.progressBarStyleHorizontal
        );
        progressBar.setMax(100);
        progressBar.setLayoutParams(
            new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(activity, 2))
        );

        FrameLayout contentFrame = new FrameLayout(activity);
        contentFrame.setLayoutParams(
            new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f)
        );

        WebView webView = new WebView(activity);
        webView.setLayoutParams(
            new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT
            )
        );

        LinearLayout errorOverlay = buildErrorOverlay(activity, dialog, webView, initialUrl);
        errorOverlay.setVisibility(View.GONE);

        configurePaymentWebView(activity, dialog, webView, progressBar, errorOverlay);

        contentFrame.addView(webView);
        contentFrame.addView(errorOverlay);
        root.addView(header);
        root.addView(progressBar);
        root.addView(contentFrame);
        dialog.setContentView(root);

        applySystemBarInsets(dialog, header);

        dialog.setOnKeyListener((d, keyCode, event) -> {
            if (keyCode == KeyEvent.KEYCODE_BACK && event.getAction() == KeyEvent.ACTION_UP) {
                if (errorOverlay.getVisibility() != View.VISIBLE && webView.canGoBack()) {
                    webView.goBack();
                } else {
                    settlePendingCall("closed", null, null);
                    dismissActiveDialog();
                }
                return true;
            }
            return false;
        });

        dialog.setOnDismissListener(d -> {
            cancelLoadTimeout();
            launchedPaymentApp = false;
            leftAppAfterLaunch = false;
            launchedPaymentScheme = null;
            settlePendingCall("closed", null, null);
            cleanupWebView();
            activeDialog = null;
        });

        activeDialog = dialog;
        activeWebView = webView;
        dialog.show();
        scheduleLoadTimeout(webView, errorOverlay);
        webView.loadUrl(initialUrl);
    }

    private LinearLayout buildHeader(Activity activity, Dialog dialog) {
        LinearLayout header = new LinearLayout(activity);
        header.setOrientation(LinearLayout.HORIZONTAL);
        header.setGravity(Gravity.CENTER_VERTICAL);
        header.setBackgroundColor(BAR_COLOR);
        int padH = dp(activity, 16);
        int padV = dp(activity, 12);
        header.setPadding(padH, padV, padH, padV);

        TextView closeBtn = new TextView(activity);
        closeBtn.setText("关闭");
        closeBtn.setTextColor(TEXT_SECONDARY);
        closeBtn.setTextSize(TypedValue.COMPLEX_UNIT_SP, 15);
        closeBtn.setPadding(0, dp(activity, 4), dp(activity, 16), dp(activity, 4));
        closeBtn.setOnClickListener(v -> {
            settlePendingCall("closed", null, null);
            dialog.dismiss();
        });

        TextView title = new TextView(activity);
        title.setText("安全支付");
        title.setTextColor(TEXT_PRIMARY);
        title.setTextSize(TypedValue.COMPLEX_UNIT_SP, 16);
        title.setGravity(Gravity.CENTER);
        title.setLayoutParams(
            new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f)
        );

        TextView spacer = new TextView(activity);
        spacer.setText("关闭");
        spacer.setVisibility(View.INVISIBLE);
        spacer.setPadding(dp(activity, 16), dp(activity, 4), 0, dp(activity, 4));

        header.addView(closeBtn);
        header.addView(title);
        header.addView(spacer);
        return header;
    }

    private LinearLayout buildErrorOverlay(
        Activity activity,
        Dialog dialog,
        WebView webView,
        String initialUrl
    ) {
        LinearLayout overlay = new LinearLayout(activity);
        overlay.setOrientation(LinearLayout.VERTICAL);
        overlay.setGravity(Gravity.CENTER);
        overlay.setBackgroundColor(BG_COLOR);
        int pad = dp(activity, 28);
        overlay.setPadding(pad, pad, pad, pad);

        TextView heading = new TextView(activity);
        heading.setText("支付页加载较慢或网络波动");
        heading.setTextColor(TEXT_PRIMARY);
        heading.setTextSize(TypedValue.COMPLEX_UNIT_SP, 17);
        heading.setGravity(Gravity.CENTER);

        TextView desc = new TextView(activity);
        desc.setText("请检查当前网络连接后点击重试，或返回订单页重新拉起支付。");
        desc.setTextColor(TEXT_SECONDARY);
        desc.setTextSize(TypedValue.COMPLEX_UNIT_SP, 13);
        desc.setGravity(Gravity.CENTER);
        desc.setPadding(0, dp(activity, 10), 0, dp(activity, 24));

        TextView retryBtn = new TextView(activity);
        retryBtn.setText("重新加载");
        retryBtn.setTextColor(Color.WHITE);
        retryBtn.setBackgroundColor(ACCENT_COLOR);
        retryBtn.setTextSize(TypedValue.COMPLEX_UNIT_SP, 15);
        retryBtn.setGravity(Gravity.CENTER);
        retryBtn.setPadding(dp(activity, 28), dp(activity, 12), dp(activity, 28), dp(activity, 12));
        retryBtn.setOnClickListener(v -> {
            overlay.setVisibility(View.GONE);
            scheduleLoadTimeout(webView, overlay);
            String current = webView.getUrl();
            if (PaymentNavigationHelper.isAllowedHttpsUrl(current)) {
                webView.reload();
            } else {
                webView.loadUrl(initialUrl);
            }
        });

        TextView backBtn = new TextView(activity);
        backBtn.setText("返回订单页");
        backBtn.setTextColor(TEXT_SECONDARY);
        backBtn.setTextSize(TypedValue.COMPLEX_UNIT_SP, 14);
        backBtn.setGravity(Gravity.CENTER);
        backBtn.setPadding(dp(activity, 20), dp(activity, 16), dp(activity, 20), dp(activity, 8));
        backBtn.setOnClickListener(v -> {
            settlePendingCall("closed", null, null);
            dialog.dismiss();
        });

        overlay.addView(heading);
        overlay.addView(desc);
        overlay.addView(retryBtn);
        overlay.addView(backBtn);
        return overlay;
    }

    private void applySystemBarInsets(Dialog dialog, View header) {
        Window window = dialog.getWindow();
        if (window == null) return;
        WindowCompat.setDecorFitsSystemWindows(window, false);
        WindowInsetsControllerCompat controller = WindowCompat.getInsetsController(
            window,
            window.getDecorView()
        );
        if (controller != null) {
            controller.setAppearanceLightStatusBars(false);
            controller.setAppearanceLightNavigationBars(false);
        }
        int baseLeft = header.getPaddingLeft();
        int baseTop = header.getPaddingTop();
        int baseRight = header.getPaddingRight();
        int baseBottom = header.getPaddingBottom();
        ViewCompat.setOnApplyWindowInsetsListener(header, (v, insets) -> {
            Insets bars = insets.getInsets(
                WindowInsetsCompat.Type.statusBars() | WindowInsetsCompat.Type.displayCutout()
            );
            v.setPadding(baseLeft, baseTop + bars.top, baseRight, baseBottom);
            return insets;
        });
    }

    @SuppressLint("SetJavaScriptEnabled")
    private void configurePaymentWebView(
        Activity activity,
        Dialog dialog,
        WebView webView,
        ProgressBar progressBar,
        View errorOverlay
    ) {
        WebSettings settings = webView.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        settings.setSupportMultipleWindows(false);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);

        // 去掉 WebView 特征 "; wv" 且保留 Android / Mobile 标识，让桥接页与支付宝 H5 识别为移动端直接拉起 App。
        String ua = settings.getUserAgentString();
        if (ua != null) {
            settings.setUserAgentString(ua.replace("; wv", ""));
        }

        CookieManager cookieManager = CookieManager.getInstance();
        cookieManager.setAcceptCookie(true);
        cookieManager.setAcceptThirdPartyCookies(webView, true);

        webView.setWebChromeClient(
            new WebChromeClient() {
                @Override
                public void onProgressChanged(WebView view, int newProgress) {
                    progressBar.setProgress(newProgress);
                    progressBar.setVisibility(newProgress >= 100 ? View.GONE : View.VISIBLE);
                }
            }
        );

        webView.setWebViewClient(
            new WebViewClient() {
                @Override
                public void onPageStarted(WebView view, String url, Bitmap favicon) {
                    super.onPageStarted(view, url, favicon);
                    if (
                        url != null &&
                        !PaymentNavigationHelper.isPaymentBridgeUrl(url) &&
                        !url.toLowerCase(Locale.US).startsWith(
                            PaymentNavigationHelper.WECHAT_CHECKMWEB_PREFIX
                        )
                    ) {
                        String origin = PaymentNavigationHelper.extractOriginWithSlash(url);
                        if (origin != null) lastUpstreamRefererOrigin = origin;
                    }
                    scheduleLoadTimeout(view, errorOverlay);
                }

                @Override
                public void onPageFinished(WebView view, String url) {
                    super.onPageFinished(view, url);
                    cancelLoadTimeout();
                }

                @Override
                public void onReceivedError(
                    WebView view,
                    WebResourceRequest request,
                    WebResourceError error
                ) {
                    super.onReceivedError(view, request, error);
                    if (!request.isForMainFrame() || launchedPaymentApp) return;
                    Uri failingUri = request.getUrl();
                    if (
                        failingUri != null &&
                        (PaymentNavigationHelper.isPaymentScheme(failingUri.getScheme()) ||
                            PaymentNavigationHelper.isIntentScheme(failingUri.getScheme()))
                    ) {
                        return;
                    }
                    cancelLoadTimeout();
                    errorOverlay.setVisibility(View.VISIBLE);
                }

                @Override
                public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                    return handleNavigation(activity, dialog, view, request);
                }
            }
        );
    }

    private boolean handleNavigation(
        Activity activity,
        Dialog dialog,
        WebView view,
        WebResourceRequest request
    ) {
        Uri uri = request.getUrl();
        if (uri == null) return true;
        String scheme = uri.getScheme() == null ? "" : uri.getScheme().toLowerCase(Locale.US);

        if (PaymentNavigationHelper.isAppPaymentReturnUri(uri)) {
            cancelLoadTimeout();
            String orderId = uri.getQueryParameter("order_id");
            if (orderId == null || orderId.isEmpty()) {
                orderId = uri.getQueryParameter("out_trade_no");
            }
            settlePendingCall("returned", scheme, orderId);
            dialog.dismiss();
            return true;
        }

        if (
            PaymentNavigationHelper.isPaymentScheme(scheme) ||
            PaymentNavigationHelper.isIntentScheme(scheme)
        ) {
            PaymentNavigationHelper.LaunchOutcome outcome =
                PaymentNavigationHelper.launchExternalPayment(activity, view, uri);
            if (outcome == PaymentNavigationHelper.LaunchOutcome.LAUNCHED) {
                // 不再拉起后 200ms 强关弹窗（避免打断国产 ROM 的「允许打开支付宝/微信」确认框），
                // 改为等用户离开应用再切回前台 handleOnResume() 或收到回跳 Deep Link 时自动关窗并刷新订单。
                launchedPaymentApp = true;
                leftAppAfterLaunch = false;
                launchedPaymentScheme = scheme;
                cancelLoadTimeout();
            }
            // 无论本机是否装有支付宝/微信，都拦截自定义协议，杜绝 WebView 报 ERR_UNKNOWN_URL_SCHEME。
            return true;
        }

        if (
            PaymentNavigationHelper.maybeInjectWechatCheckmwebReferer(
                view,
                request,
                lastUpstreamRefererOrigin
            )
        ) {
            return true;
        }

        // 收银台中间跳转仅放行 HTTPS；禁止明文 HTTP、file://、javascript: 或未知自定义协议。
        return !"https".equals(scheme);
    }

    private void scheduleLoadTimeout(WebView webView, View errorOverlay) {
        cancelLoadTimeout();
        timeoutTask = () -> {
            if (activeDialog == null || !activeDialog.isShowing() || launchedPaymentApp) return;
            if (webView.getProgress() < 100) {
                webView.stopLoading();
                errorOverlay.setVisibility(View.VISIBLE);
            }
        };
        mainHandler.postDelayed(timeoutTask, PAGE_LOAD_TIMEOUT_MS);
    }

    private void cancelLoadTimeout() {
        if (timeoutTask != null) {
            mainHandler.removeCallbacks(timeoutTask);
            timeoutTask = null;
        }
    }

    private void settlePendingCall(String status, String scheme, String orderId) {
        PluginCall call = pendingCall;
        if (call == null) return;
        pendingCall = null;
        JSObject result = new JSObject();
        result.put("status", status);
        if (scheme != null) result.put("scheme", scheme);
        if (orderId != null && !orderId.isEmpty()) result.put("orderId", orderId);
        call.resolve(result);
    }

    private void dismissActiveDialog() {
        cancelLoadTimeout();
        Dialog dialog = activeDialog;
        activeDialog = null;
        if (dialog != null && dialog.isShowing()) {
            dialog.dismiss();
        }
        cleanupWebView();
    }

    private void cleanupWebView() {
        WebView webView = activeWebView;
        activeWebView = null;
        if (webView == null) return;
        try {
            webView.stopLoading();
            webView.loadUrl("about:blank");
            webView.removeAllViews();
            webView.destroy();
        } catch (Exception ignored) {
            // 释放子 WebView 失败不阻塞主界面恢复。
        }
    }

    private static int dp(Activity activity, int value) {
        return Math.round(
            TypedValue.applyDimension(
                TypedValue.COMPLEX_UNIT_DIP,
                value,
                activity.getResources().getDisplayMetrics()
            )
        );
    }
}
