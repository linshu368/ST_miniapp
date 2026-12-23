package com.mijing.app;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.app.Dialog;
import android.graphics.Bitmap;
import android.net.Uri;
import android.os.Handler;
import android.os.Looper;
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
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * Android 应用内 Telegram OIDC 授权 WebView 插件：
 * 1. 全屏深色 Dialog 加载 /api/auth/telegram/bridge 与 oauth.telegram.org；
 * 2. 拦截 tg:// 唤起 Telegram 客户端时保持 WebView 存活，确保 /auth/login 轮询在切回后自动完成回调；
 * 3. 主文档遇 ERR_NETWORK_CHANGED 等瞬时波动静默自动重试最多 2 次，失败/超时提供中文兜底页与一键切外部浏览器/邮箱登录；
 * 4. 拉起 Telegram 失败或未安装时展示底部一键「改用邮箱登录」提示条，随时可关闭返回登录页。
 */
@CapacitorPlugin(name = "AndroidTelegramAuth")
public class AndroidTelegramAuthPlugin extends Plugin {

    private static final long PAGE_LOAD_TIMEOUT_MS = 15_000L;
    private static final long[] AUTO_RETRY_DELAYS_MS = new long[] { 900L, 1_800L };

    private final Handler mainHandler = new Handler(Looper.getMainLooper());
    private Dialog activeDialog;
    private WebView activeWebView;
    private PluginCall pendingCall;
    private Runnable timeoutTask;
    private Runnable retryTask;
    private boolean launchedTelegram;
    private boolean mainFrameFailedThisLoad;
    private int autoRetryCount;
    private String initialUrl = "";
    private String initialBridgeHost = "";

    @PluginMethod
    public void openAuth(PluginCall call) {
        String rawUrl = call.getString("url");
        if (!TelegramAuthNavigationHelper.isValidInitialBridgeUrl(rawUrl)) {
            call.reject("INVALID_URL");
            return;
        }
        String host = TelegramAuthNavigationHelper.extractLowerHost(rawUrl);
        if (host == null) {
            call.reject("INVALID_URL");
            return;
        }
        Activity activity = getActivity();
        if (activity == null || activity.isFinishing()) {
            call.reject("ACTIVITY_UNAVAILABLE");
            return;
        }
        String trimmedUrl = rawUrl.trim();
        activity.runOnUiThread(() -> showAuthDialog(activity, trimmedUrl, host, call));
    }

    @PluginMethod
    public void closeAuth(PluginCall call) {
        Activity activity = getActivity();
        if (activity == null || activity.isFinishing()) {
            call.resolve();
            return;
        }
        activity.runOnUiThread(() -> {
            settlePendingCall("closed");
            dismissActiveDialog();
            call.resolve();
        });
    }

    @Override
    protected void handleOnDestroy() {
        settlePendingCall("closed");
        dismissActiveDialog();
        super.handleOnDestroy();
    }

    @SuppressLint("SetJavaScriptEnabled")
    private void showAuthDialog(Activity activity, String url, String bridgeHost, PluginCall call) {
        settlePendingCall("replaced");
        dismissActiveDialog();

        pendingCall = call;
        initialUrl = url;
        initialBridgeHost = bridgeHost;
        launchedTelegram = false;
        mainFrameFailedThisLoad = false;
        autoRetryCount = 0;

        Dialog dialog = new Dialog(activity, android.R.style.Theme_Black_NoTitleBar_Fullscreen);
        dialog.requestWindowFeature(Window.FEATURE_NO_TITLE);
        dialog.setCancelable(true);

        LinearLayout root = new LinearLayout(activity);
        root.setOrientation(LinearLayout.VERTICAL);
        root.setBackgroundColor(TelegramAuthDialogViews.BG_COLOR);

        LinearLayout header = TelegramAuthDialogViews.buildHeader(
            activity,
            () -> closeWithStatus(dialog, "closed"),
            () -> closeWithStatus(dialog, "fallback_browser")
        );
        ProgressBar progressBar = new ProgressBar(
            activity,
            null,
            android.R.attr.progressBarStyleHorizontal
        );
        progressBar.setMax(100);
        progressBar.setLayoutParams(
            new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                TelegramAuthDialogViews.dp(activity, 2)
            )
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

        LinearLayout[] errorOverlayRef = new LinearLayout[1];
        LinearLayout errorOverlay = TelegramAuthDialogViews.buildErrorOverlay(
            activity,
            () -> reloadFromError(webView, errorOverlayRef[0]),
            () -> closeWithStatus(dialog, "fallback_browser"),
            () -> closeWithStatus(dialog, "use_email")
        );
        errorOverlayRef[0] = errorOverlay;
        errorOverlay.setVisibility(View.GONE);

        LinearLayout missingTelegramBar = TelegramAuthDialogViews.buildMissingTelegramBar(
            activity,
            () -> closeWithStatus(dialog, "use_email")
        );
        missingTelegramBar.setVisibility(View.GONE);

        configureAuthWebView(
            activity,
            dialog,
            webView,
            progressBar,
            errorOverlay,
            missingTelegramBar
        );

        contentFrame.addView(webView);
        contentFrame.addView(errorOverlay);
        root.addView(header);
        root.addView(progressBar);
        root.addView(contentFrame);
        root.addView(missingTelegramBar);
        dialog.setContentView(root);

        TelegramAuthDialogViews.applySystemBarInsets(dialog, header, missingTelegramBar);
        bindDialogLifecycle(dialog, webView, errorOverlay);

        activeDialog = dialog;
        activeWebView = webView;
        dialog.show();
        scheduleLoadTimeout(webView, errorOverlay);
        webView.loadUrl(initialUrl);
    }

    private void closeWithStatus(Dialog dialog, String status) {
        settlePendingCall(status);
        dialog.dismiss();
    }

    private void reloadFromError(WebView webView, View errorOverlay) {
        errorOverlay.setVisibility(View.GONE);
        autoRetryCount = 0;
        mainFrameFailedThisLoad = false;
        scheduleLoadTimeout(webView, errorOverlay);
        String current = webView.getUrl();
        if (TelegramAuthNavigationHelper.isAllowedInAppHttpsUrl(current, initialBridgeHost)) {
            webView.reload();
        } else {
            webView.loadUrl(initialUrl);
        }
    }

    private void bindDialogLifecycle(Dialog dialog, WebView webView, View errorOverlay) {
        dialog.setOnKeyListener((d, keyCode, event) -> {
            if (keyCode == KeyEvent.KEYCODE_BACK && event.getAction() == KeyEvent.ACTION_UP) {
                if (errorOverlay.getVisibility() != View.VISIBLE && webView.canGoBack()) {
                    webView.goBack();
                } else {
                    settlePendingCall("closed");
                    dismissActiveDialog();
                }
                return true;
            }
            return false;
        });

        dialog.setOnDismissListener(d -> {
            cancelTimers();
            CookieManager.getInstance().flush();
            settlePendingCall("closed");
            cleanupWebView();
            activeDialog = null;
        });
    }

    @SuppressLint("SetJavaScriptEnabled")
    private void configureAuthWebView(
        Activity activity,
        Dialog dialog,
        WebView webView,
        ProgressBar progressBar,
        View errorOverlay,
        View missingTelegramBar
    ) {
        WebSettings settings = webView.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        settings.setSupportMultipleWindows(false);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);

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

                @Override
                public void onCloseWindow(WebView window) {
                    closeWithStatus(dialog, "closed");
                }
            }
        );

        webView.setWebViewClient(
            new WebViewClient() {
                @Override
                public void onPageStarted(WebView view, String url, Bitmap favicon) {
                    super.onPageStarted(view, url, favicon);
                    mainFrameFailedThisLoad = false;
                    cancelRetryTask();
                    scheduleLoadTimeout(view, errorOverlay);
                }

                @Override
                public void onPageFinished(WebView view, String url) {
                    super.onPageFinished(view, url);
                    cancelLoadTimeout();
                    if (!mainFrameFailedThisLoad && errorOverlay.getVisibility() != View.VISIBLE) {
                        autoRetryCount = 0;
                    }
                }

                @Override
                public void onReceivedError(
                    WebView view,
                    WebResourceRequest request,
                    WebResourceError error
                ) {
                    super.onReceivedError(view, request, error);
                    handleMainFrameError(view, request, error, errorOverlay);
                }

                @Override
                public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                    return handleNavigation(activity, dialog, request, missingTelegramBar);
                }
            }
        );
    }

    private void handleMainFrameError(
        WebView view,
        WebResourceRequest request,
        WebResourceError error,
        View errorOverlay
    ) {
        if (!request.isForMainFrame()) return;
        Uri failingUri = request.getUrl();
        String failingUrl = failingUri == null ? "" : failingUri.toString();
        if (
            TelegramAuthNavigationHelper.isTelegramScheme(failingUrl) ||
            TelegramAuthNavigationHelper.isIntentScheme(failingUrl) ||
            TelegramAuthNavigationHelper.parseAuthReturnStatus(failingUrl) != null
        ) {
            return;
        }
        mainFrameFailedThisLoad = true;
        cancelLoadTimeout();
        if (
            TelegramAuthNavigationHelper.isRetryableNetworkError(
                error.getErrorCode(),
                String.valueOf(error.getDescription())
            ) &&
            autoRetryCount < AUTO_RETRY_DELAYS_MS.length
        ) {
            long delay = AUTO_RETRY_DELAYS_MS[autoRetryCount++];
            String retryUrl = TelegramAuthNavigationHelper.isAllowedInAppHttpsUrl(
                failingUrl,
                initialBridgeHost
            )
                ? failingUrl
                : initialUrl;
            scheduleAutoRetry(view, errorOverlay, retryUrl, delay);
            return;
        }
        errorOverlay.setVisibility(View.VISIBLE);
    }

    private boolean handleNavigation(
        Activity activity,
        Dialog dialog,
        WebResourceRequest request,
        View missingTelegramBar
    ) {
        Uri uri = request.getUrl();
        if (uri == null) return true;
        String rawUrl = uri.toString();

        String authReturnStatus = TelegramAuthNavigationHelper.parseAuthReturnStatus(rawUrl);
        if (authReturnStatus != null) {
            cancelTimers();
            CookieManager.getInstance().flush();
            closeWithStatus(dialog, "ok".equals(authReturnStatus) ? "completed" : "error");
            return true;
        }

        if (
            TelegramAuthNavigationHelper.isTelegramScheme(rawUrl) ||
            TelegramAuthNavigationHelper.isIntentScheme(rawUrl) ||
            TelegramAuthNavigationHelper.isTelegramAppLaunchHttpsUrl(rawUrl)
        ) {
            TelegramAuthNavigationHelper.LaunchOutcome outcome =
                TelegramAuthNavigationHelper.launchTelegramApp(activity, uri);
            if (outcome == TelegramAuthNavigationHelper.LaunchOutcome.LAUNCHED) {
                // 拉起 Telegram 后保持当前 WebView 存活，供切回时完成 /auth/login -> /auth/push -> /callback 闭环。
                launchedTelegram = true;
                cancelLoadTimeout();
                missingTelegramBar.setVisibility(View.GONE);
            } else if (
                outcome == TelegramAuthNavigationHelper.LaunchOutcome.NOT_INSTALLED ||
                outcome == TelegramAuthNavigationHelper.LaunchOutcome.FAILED
            ) {
                missingTelegramBar.setVisibility(View.VISIBLE);
            }
            return true;
        }

        return !TelegramAuthNavigationHelper.isAllowedInAppHttpsUrl(rawUrl, initialBridgeHost);
    }

    private void scheduleLoadTimeout(WebView webView, View errorOverlay) {
        cancelLoadTimeout();
        timeoutTask = () -> {
            if (activeDialog == null || !activeDialog.isShowing()) return;
            if (webView.getProgress() < 100) {
                webView.stopLoading();
                errorOverlay.setVisibility(View.VISIBLE);
            }
        };
        mainHandler.postDelayed(timeoutTask, PAGE_LOAD_TIMEOUT_MS);
    }

    private void scheduleAutoRetry(
        WebView webView,
        View errorOverlay,
        String targetUrl,
        long delayMs
    ) {
        cancelRetryTask();
        retryTask = () -> {
            if (activeDialog == null || !activeDialog.isShowing()) return;
            errorOverlay.setVisibility(View.GONE);
            scheduleLoadTimeout(webView, errorOverlay);
            webView.loadUrl(targetUrl);
        };
        mainHandler.postDelayed(retryTask, delayMs);
    }

    private void cancelLoadTimeout() {
        if (timeoutTask != null) {
            mainHandler.removeCallbacks(timeoutTask);
            timeoutTask = null;
        }
    }

    private void cancelRetryTask() {
        if (retryTask != null) {
            mainHandler.removeCallbacks(retryTask);
            retryTask = null;
        }
    }

    private void cancelTimers() {
        cancelLoadTimeout();
        cancelRetryTask();
    }

    private void settlePendingCall(String status) {
        PluginCall call = pendingCall;
        if (call == null) return;
        pendingCall = null;
        JSObject result = new JSObject();
        result.put("status", status);
        result.put("launchedTelegram", launchedTelegram);
        call.resolve(result);
    }

    private void dismissActiveDialog() {
        cancelTimers();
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
            // 释放授权 WebView 失败不阻塞主界面恢复。
        }
    }
}
