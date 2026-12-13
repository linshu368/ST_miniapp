package com.mijing.app;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.app.Dialog;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.graphics.Color;
import android.net.Uri;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.KeyEvent;
import android.view.View;
import android.view.ViewGroup;
import android.view.Window;
import android.webkit.CookieManager;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.LinearLayout;
import android.widget.ProgressBar;
import android.widget.TextView;
import android.widget.Toast;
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
import java.net.URISyntaxException;
import java.util.Arrays;
import java.util.HashSet;
import java.util.Locale;
import java.util.Set;

/**
 * Android 应用内收银台桥接：在 App 内部弹窗 WebView 加载易支付 HTTPS 收银台，
 * 拦截 alipays:// / alipayqr:// / weixin:// / 支付 intent:// 直接唤起支付宝客户端，
 * 避免跳出系统浏览器；支付完成或关闭后直接回到原先的 App 页面。
 */
@CapacitorPlugin(name = "AndroidPayment")
public class AndroidPaymentPlugin extends Plugin {

    private static final int MAX_URL_LENGTH = 4096;
    private static final int BG_COLOR = Color.parseColor("#1d181c");
    private static final int BAR_COLOR = Color.parseColor("#251f24");
    private static final int TEXT_PRIMARY = Color.parseColor("#f5eff3");
    private static final int TEXT_SECONDARY = Color.parseColor("#c9bfc6");

    private static final Set<String> ALLOWED_PAYMENT_SCHEMES = new HashSet<>(
        Arrays.asList("alipays", "alipayqr", "weixin")
    );
    private static final Set<String> ALLOWED_PAYMENT_PACKAGES = new HashSet<>(
        Arrays.asList("com.eg.android.AlipayGphone", "com.tencent.mm")
    );

    private Dialog activeDialog;
    private WebView activeWebView;
    private PluginCall pendingCall;

    @PluginMethod
    public void openPayment(PluginCall call) {
        String rawUrl = call.getString("url");
        if (!isAllowedHttpsUrl(rawUrl)) {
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
    protected void handleOnDestroy() {
        settlePendingCall("closed", null, null);
        dismissActiveDialog();
        super.handleOnDestroy();
    }

    @SuppressLint("SetJavaScriptEnabled")
    private void showPaymentDialog(Activity activity, String url, PluginCall call) {
        settlePendingCall("replaced", null, null);
        dismissActiveDialog();
        pendingCall = call;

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

        WebView webView = new WebView(activity);
        webView.setLayoutParams(
            new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                0,
                1f
            )
        );
        configurePaymentWebView(activity, dialog, webView, progressBar);

        root.addView(header);
        root.addView(progressBar);
        root.addView(webView);
        dialog.setContentView(root);

        applySystemBarInsets(dialog, header);

        dialog.setOnKeyListener((d, keyCode, event) -> {
            if (keyCode == KeyEvent.KEYCODE_BACK && event.getAction() == KeyEvent.ACTION_UP) {
                if (webView.canGoBack()) {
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
            settlePendingCall("closed", null, null);
            cleanupWebView();
            activeDialog = null;
        });

        activeDialog = dialog;
        activeWebView = webView;
        dialog.show();
        webView.loadUrl(url);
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
        ProgressBar progressBar
    ) {
        WebSettings settings = webView.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        settings.setSupportMultipleWindows(false);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);

        // 去掉 WebView 特征 "; wv"，让易支付与支付宝 H5 按移动浏览器逻辑直接输出 alipays:// / intent://。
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
                public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                    return handleNavigation(activity, dialog, view, request.getUrl());
                }
            }
        );
    }

    private boolean handleNavigation(Activity activity, Dialog dialog, WebView view, Uri uri) {
        if (uri == null) return true;
        String scheme = uri.getScheme() == null ? "" : uri.getScheme().toLowerCase(Locale.US);

        if (isAppPaymentReturnUri(uri, scheme)) {
            String orderId = uri.getQueryParameter("order_id");
            if (orderId == null || orderId.isEmpty()) {
                orderId = uri.getQueryParameter("out_trade_no");
            }
            settlePendingCall("returned", scheme, orderId);
            dialog.dismiss();
            return true;
        }

        if (ALLOWED_PAYMENT_SCHEMES.contains(scheme)) {
            launchPaymentApp(activity, dialog, new Intent(Intent.ACTION_VIEW, uri), scheme);
            // 无论本机是否装有支付宝/微信，都必须拦截自定义协议，避免 WebView 报 ERR_UNKNOWN_URL_SCHEME。
            return true;
        }

        if ("intent".equals(scheme)) {
            return handleIntentUri(activity, dialog, view, uri.toString());
        }

        // 收银台中间跳转仅放行 HTTPS；禁止明文 HTTP、file://、javascript: 或未知自定义协议。
        return !"https".equals(scheme);
    }

    private boolean handleIntentUri(Activity activity, Dialog dialog, WebView view, String rawUrl) {
        Intent intent;
        try {
            intent = Intent.parseUri(rawUrl, Intent.URI_INTENT_SCHEME);
        } catch (URISyntaxException ignored) {
            return true;
        }
        // 清除显式组件与 selector，防止第三方页面利用 intent:// 越权唤起任意组件。
        intent.setComponent(null);
        intent.setSelector(null);

        if (!isAllowedPaymentIntent(intent)) {
            return true;
        }

        String fallbackUrl = intent.getStringExtra("browser_fallback_url");
        if (launchPaymentApp(activity, dialog, intent, "intent")) {
            return true;
        }
        if (isAllowedHttpsUrl(fallbackUrl)) {
            view.loadUrl(fallbackUrl);
        }
        return true;
    }

    private boolean launchPaymentApp(
        Activity activity,
        Dialog dialog,
        Intent intent,
        String scheme
    ) {
        try {
            // 不加 FLAG_ACTIVITY_NEW_TASK：让支付宝压在当前任务栈顶，支付结束返回时直接回到原 MainActivity 页面。
            activity.startActivity(intent);
            settlePendingCall("launched_app", scheme, null);
            dialog.dismiss();
            return true;
        } catch (ActivityNotFoundException ignored) {
            Toast.makeText(
                activity,
                "weixin".equals(scheme)
                    ? "未检测到微信，请在当前页面继续支付"
                    : "未检测到支付宝，请在当前页面继续支付",
                Toast.LENGTH_SHORT
            ).show();
            return false;
        }
    }

    private boolean isAllowedPaymentIntent(Intent intent) {
        String pkg = intent.getPackage();
        if (pkg != null && ALLOWED_PAYMENT_PACKAGES.contains(pkg)) {
            return true;
        }
        Uri data = intent.getData();
        if (data != null && data.getScheme() != null) {
            return ALLOWED_PAYMENT_SCHEMES.contains(data.getScheme().toLowerCase(Locale.US));
        }
        return false;
    }

    private boolean isAppPaymentReturnUri(Uri uri, String scheme) {
        if ("mijing".equals(scheme) && "payment-return".equalsIgnoreCase(uri.getHost())) {
            return true;
        }
        return "https".equals(scheme) && "/api/payment/return/android".equals(uri.getPath());
    }

    private boolean isAllowedHttpsUrl(String value) {
        if (value == null) return false;
        String trimmed = value.trim();
        if (trimmed.isEmpty() || trimmed.length() > MAX_URL_LENGTH) return false;
        Uri uri = Uri.parse(trimmed);
        return (
            "https".equalsIgnoreCase(uri.getScheme()) &&
            uri.getHost() != null &&
            !uri.getHost().isEmpty() &&
            uri.getUserInfo() == null
        );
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
