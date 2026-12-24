package com.mijing.app;

import android.net.Uri;
import android.os.Bundle;
import android.webkit.CookieManager;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsControllerCompat;
import com.getcapacitor.BridgeActivity;
import com.getcapacitor.BridgeWebViewClient;

public class MainActivity extends BridgeActivity {

    private String lastCashierRefererOrigin = PaymentNavigationHelper.DEFAULT_WECHAT_REFERER;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        registerPlugin(AndroidPaymentPlugin.class);
        registerPlugin(AndroidTelegramAuthPlugin.class);
        super.onCreate(savedInstanceState);
        // 统一深色系统栏背景下的浅色图标，避免手机浅色模式时状态栏/导航栏图标与深底色撞色。
        WindowInsetsControllerCompat insetsController =
            WindowCompat.getInsetsController(getWindow(), getWindow().getDecorView());
        if (insetsController != null) {
            insetsController.setAppearanceLightStatusBars(false);
            insetsController.setAppearanceLightNavigationBars(false);
        }

        if (this.bridge != null && this.bridge.getWebView() != null) {
            WebView webView = this.bridge.getWebView();
            WebSettings settings = webView.getSettings();
            settings.setDomStorageEnabled(true);
            settings.setMediaPlaybackRequiresUserGesture(false);
            settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);

            CookieManager cookieManager = CookieManager.getInstance();
            cookieManager.setAcceptCookie(true);
            cookieManager.setAcceptThirdPartyCookies(webView, true);

            // 主 WebView 兜底拦截支付深链与降级微信 checkmweb Referer（方案 A 双保险）。
            webView.setWebViewClient(
                new BridgeWebViewClient(this.bridge) {
                    @Override
                    public boolean shouldOverrideUrlLoading(
                        WebView view,
                        WebResourceRequest request
                    ) {
                        if (handleMainWebViewPaymentNavigation(view, request)) {
                            return true;
                        }
                        return super.shouldOverrideUrlLoading(view, request);
                    }
                }
            );
        }
    }

    private boolean handleMainWebViewPaymentNavigation(WebView view, WebResourceRequest request) {
        Uri uri = request.getUrl();
        if (uri == null) return false;
        String scheme = uri.getScheme();

        if (
            PaymentNavigationHelper.isPaymentScheme(scheme) ||
            PaymentNavigationHelper.isIntentScheme(scheme)
        ) {
            PaymentNavigationHelper.LaunchOutcome outcome =
                PaymentNavigationHelper.launchExternalPayment(this, view, uri);
            if (outcome == PaymentNavigationHelper.LaunchOutcome.LAUNCHED) {
                // 若主 WebView 停留在桥接页，拉起支付 App 后自动退回提前 pushState 的订单等待页。
                view.postDelayed(
                    () -> {
                        if (
                            PaymentNavigationHelper.isPaymentBridgeUrl(view.getUrl()) &&
                            view.canGoBack()
                        ) {
                            view.goBack();
                        }
                    },
                    300
                );
            }
            return true;
        }

        if (
            PaymentNavigationHelper.maybeInjectWechatCheckmwebReferer(
                view,
                request,
                lastCashierRefererOrigin
            )
        ) {
            return true;
        }

        String origin = PaymentNavigationHelper.extractOriginWithSlash(uri.toString());
        if (origin != null && !PaymentNavigationHelper.isPaymentBridgeUrl(uri.toString())) {
            lastCashierRefererOrigin = origin;
        }
        return false;
    }

    @Override
    public void onPause() {
        // 退后台/杀进程前立即刷盘，防止刚登录的 __Host-st_session Cookie 丢失。
        CookieManager.getInstance().flush();
        super.onPause();
    }
}
