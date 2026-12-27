package com.mijing.app;

import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.net.Uri;
import android.webkit.WebResourceRequest;
import android.webkit.WebView;
import android.widget.Toast;
import java.net.URISyntaxException;
import java.util.Arrays;
import java.util.Collections;
import java.util.HashSet;
import java.util.Locale;
import java.util.Map;
import java.util.Set;

/**
 * Android 支付导航共享辅助类：供主 WebView 的 BridgeWebViewClient 与应用内弹窗 AndroidPaymentPlugin 共用。
 * 统一覆盖支付宝/微信 Scheme 拦截、严格白名单 intent:// 唤起，以及降级微信 H5（wx.tenpay.com/checkmweb）的 Referer 兜底。
 */
final class PaymentNavigationHelper {

    enum LaunchOutcome {
        LAUNCHED,
        FALLBACK_LOADED,
        NOT_INSTALLED,
        FAILED,
        BLOCKED,
    }

    static final int MAX_URL_LENGTH = 4096;
    static final String WECHAT_CHECKMWEB_PREFIX =
        "https://wx.tenpay.com/cgi-bin/mmpayweb-bin/checkmweb";
    static final String DEFAULT_WECHAT_REFERER = "https://payment.kyren.io/";

    private static final Set<String> ALLOWED_PAYMENT_SCHEMES = new HashSet<>(
        Arrays.asList("alipays", "alipay", "alipayqr", "weixin")
    );
    private static final Set<String> ALLOWED_PAYMENT_PACKAGES = new HashSet<>(
        Arrays.asList("com.eg.android.AlipayGphone", "com.tencent.mm")
    );

    private PaymentNavigationHelper() {}

    static boolean isPaymentScheme(String scheme) {
        return scheme != null && ALLOWED_PAYMENT_SCHEMES.contains(scheme.toLowerCase(Locale.US));
    }

    static boolean isIntentScheme(String scheme) {
        return "intent".equalsIgnoreCase(scheme);
    }

    static boolean isPaymentBridgeUrl(String url) {
        if (url == null) return false;
        String lower = url.toLowerCase(Locale.US);
        return lower.contains("/pay-bridge") || lower.contains("/api/payment/bridge");
    }

    static boolean isAppPaymentReturnUri(Uri uri) {
        if (uri == null || uri.getScheme() == null) return false;
        String scheme = uri.getScheme().toLowerCase(Locale.US);
        if ("mijing".equals(scheme) && "payment-return".equalsIgnoreCase(uri.getHost())) {
            return true;
        }
        return "https".equals(scheme) && "/api/payment/return/android".equals(uri.getPath());
    }

    static boolean isAllowedHttpsUrl(String value) {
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

    static String extractOriginWithSlash(String url) {
        if (!isAllowedHttpsUrl(url)) return null;
        Uri uri = Uri.parse(url);
        if (uri.getHost() == null || uri.getHost().isEmpty()) return null;
        int port = uri.getPort();
        String hostPart = port > 0 ? uri.getHost() + ":" + port : uri.getHost();
        return "https://" + hostPart + "/";
    }

    /**
     * 服务端触发 payment.bridge.fallback 回退到原始微信 H5 时，主动补齐 Referer 避免微信报「商家参数格式有误」。
     * 已带有效 Referer 时放行，避免循环重定向。
     */
    static boolean maybeInjectWechatCheckmwebReferer(
        WebView view,
        WebResourceRequest request,
        String fallbackRefererOrigin
    ) {
        Uri uri = request.getUrl();
        if (uri == null) return false;
        String url = uri.toString();
        if (!url.toLowerCase(Locale.US).startsWith(WECHAT_CHECKMWEB_PREFIX)) {
            return false;
        }
        Map<String, String> existingHeaders = request.getRequestHeaders();
        if (existingHeaders != null) {
            for (Map.Entry<String, String> entry : existingHeaders.entrySet()) {
                if (
                    "referer".equalsIgnoreCase(entry.getKey()) &&
                    entry.getValue() != null &&
                    !entry.getValue().trim().isEmpty()
                ) {
                    return false;
                }
            }
        }
        String referer = isAllowedHttpsUrl(fallbackRefererOrigin)
            ? fallbackRefererOrigin
            : DEFAULT_WECHAT_REFERER;
        view.loadUrl(url, Collections.singletonMap("Referer", referer));
        return true;
    }

    static LaunchOutcome launchExternalPayment(Activity activity, WebView view, Uri uri) {
        if (activity == null || uri == null || uri.getScheme() == null) {
            return LaunchOutcome.BLOCKED;
        }
        String scheme = uri.getScheme().toLowerCase(Locale.US);
        String rawUrl = uri.toString();

        if (isIntentScheme(scheme)) {
            return launchPaymentIntentUri(activity, view, rawUrl);
        }
        if (!isPaymentScheme(scheme)) {
            return LaunchOutcome.BLOCKED;
        }

        Intent intent = new Intent(Intent.ACTION_VIEW, uri);
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        boolean isWechat = "weixin".equals(scheme);
        String embeddedWapUrl = !isWechat && view != null ? extractAlipayEmbeddedWapUrl(uri) : null;
        LaunchOutcome outcome = startPaymentIntent(
            activity,
            intent,
            isWechat,
            embeddedWapUrl == null
        );
        if (outcome == LaunchOutcome.NOT_INSTALLED && embeddedWapUrl != null) {
            // 未安装支付宝客户端时，直接提取 alipays:// 内嵌的官方 WAP 链接在弹窗 WebView 内完成付款，不跳系统浏览器。
            view.loadUrl(embeddedWapUrl);
            return LaunchOutcome.FALLBACK_LOADED;
        }
        return outcome;
    }

    private static String extractAlipayEmbeddedWapUrl(Uri uri) {
        if (uri == null) return null;
        String candidate = uri.getQueryParameter("url");
        return isAllowedHttpsUrl(candidate) ? candidate.trim() : null;
    }

    private static LaunchOutcome launchPaymentIntentUri(
        Activity activity,
        WebView view,
        String rawUrl
    ) {
        Intent intent;
        try {
            intent = Intent.parseUri(rawUrl, Intent.URI_INTENT_SCHEME);
        } catch (URISyntaxException ignored) {
            return LaunchOutcome.BLOCKED;
        }
        // 清除显式组件与 selector，防止第三方页面利用 intent:// 越权唤起任意组件。
        intent.addCategory(Intent.CATEGORY_BROWSABLE);
        intent.setComponent(null);
        intent.setSelector(null);

        if (!isAllowedPaymentIntent(intent)) {
            return LaunchOutcome.BLOCKED;
        }
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);

        boolean isWechat = isWechatIntent(intent);
        String fallbackUrl = intent.getStringExtra("browser_fallback_url");
        boolean hasFallback = view != null && isAllowedHttpsUrl(fallbackUrl);
        boolean canRelaxRetry =
            intent.getData() != null && isPaymentScheme(intent.getData().getScheme());
        LaunchOutcome outcome = startPaymentIntent(
            activity,
            intent,
            isWechat,
            !canRelaxRetry && !hasFallback
        );
        // 部分国产 ROM 双开或国际版支付宝不匹配硬锁 package + CATEGORY_BROWSABLE，退回纯 scheme ACTION_VIEW 重试一次。
        if (outcome == LaunchOutcome.NOT_INSTALLED && canRelaxRetry) {
            Intent relaxed = new Intent(Intent.ACTION_VIEW, intent.getData());
            relaxed.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            outcome = startPaymentIntent(activity, relaxed, isWechat, !hasFallback);
        }
        if (outcome == LaunchOutcome.NOT_INSTALLED && hasFallback) {
            view.loadUrl(fallbackUrl);
            return LaunchOutcome.FALLBACK_LOADED;
        }
        return outcome;
    }

    private static LaunchOutcome startPaymentIntent(
        Activity activity,
        Intent intent,
        boolean isWechat,
        boolean showNotInstalledToast
    ) {
        try {
            activity.startActivity(intent);
            return LaunchOutcome.LAUNCHED;
        } catch (ActivityNotFoundException ignored) {
            if (showNotInstalledToast) {
                String appName = isWechat ? "微信" : "支付宝";
                Toast.makeText(
                    activity,
                    "未检测到" + appName + "客户端，请安装后重试",
                    Toast.LENGTH_SHORT
                ).show();
            }
            return LaunchOutcome.NOT_INSTALLED;
        } catch (Exception ignored) {
            Toast.makeText(activity, "拉起支付失败，请稍后重试", Toast.LENGTH_SHORT).show();
            return LaunchOutcome.FAILED;
        }
    }

    private static boolean isAllowedPaymentIntent(Intent intent) {
        String pkg = intent.getPackage();
        if (pkg != null && ALLOWED_PAYMENT_PACKAGES.contains(pkg)) {
            return true;
        }
        Uri data = intent.getData();
        return data != null && isPaymentScheme(data.getScheme());
    }

    private static boolean isWechatIntent(Intent intent) {
        if ("com.tencent.mm".equals(intent.getPackage())) return true;
        Uri data = intent.getData();
        return data != null && "weixin".equalsIgnoreCase(data.getScheme());
    }
}
