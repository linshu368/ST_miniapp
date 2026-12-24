package com.mijing.app;

import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.net.Uri;
import java.net.URI;
import java.net.URISyntaxException;
import java.util.Arrays;
import java.util.HashSet;
import java.util.Locale;
import java.util.Set;

/**
 * Android 应用内 Telegram OIDC 授权导航安全辅助类。
 * 纯 URI 校验与重试判定不依赖 Android Framework，便于 JVM 单元测试直接覆盖边界与失败路径。
 */
final class TelegramAuthNavigationHelper {

    enum LaunchOutcome {
        LAUNCHED,
        NOT_INSTALLED,
        FAILED,
        BLOCKED,
    }

    static final int MAX_URL_LENGTH = 4096;
    static final int ERROR_UNKNOWN = -1;
    static final int ERROR_HOST_LOOKUP = -2;
    static final int ERROR_CONNECT = -6;
    static final int ERROR_IO = -7;
    static final int ERROR_TIMEOUT = -8;

    private static final String BRIDGE_PATH = "/api/auth/telegram/bridge";
    private static final Set<String> ALLOWED_TELEGRAM_PACKAGES = new HashSet<>(
        Arrays.asList(
            "org.telegram.messenger",
            "org.telegram.messenger.web",
            "org.telegram.plus",
            "org.thunderdog.challegram",
            "tw.nekomimi.nekogram",
            "nekox.messenger",
            "app.nicegram",
            "com.exteragram.messenger"
        )
    );
    private static final Set<Integer> RETRYABLE_ERROR_CODES = new HashSet<>(
        Arrays.asList(ERROR_HOST_LOOKUP, ERROR_CONNECT, ERROR_IO, ERROR_TIMEOUT)
    );
    private static final String[] RETRYABLE_DESCRIPTIONS = new String[] {
        "ERR_NETWORK_CHANGED",
        "ERR_CONNECTION_RESET",
        "ERR_CONNECTION_ABORTED",
        "ERR_CONNECTION_CLOSED",
        "ERR_TIMED_OUT",
        "ERR_NAME_NOT_RESOLVED",
        "ERR_INTERNET_DISCONNECTED",
    };

    private TelegramAuthNavigationHelper() {}

    static boolean isValidInitialBridgeUrl(String rawUrl) {
        URI uri = parseHttpsUri(rawUrl);
        if (uri == null) return false;
        String path = uri.getPath();
        String query = uri.getRawQuery();
        return BRIDGE_PATH.equals(path) && query != null && !query.isEmpty();
    }

    static String extractLowerHost(String rawUrl) {
        URI uri = parseHttpsUri(rawUrl);
        if (uri == null || uri.getHost() == null) return null;
        return uri.getHost().toLowerCase(Locale.US);
    }

    /** 仅放行初始 bridge 同域与 Telegram 官方 OAuth 域在应用内 WebView 加载，杜绝任意外站导航。 */
    static boolean isAllowedInAppHttpsUrl(String rawUrl, String initialBridgeHost) {
        String host = extractLowerHost(rawUrl);
        if (host == null) return false;
        if (initialBridgeHost != null && !initialBridgeHost.isEmpty()) {
            if (host.equals(initialBridgeHost.toLowerCase(Locale.US))) {
                return true;
            }
        }
        return (
            "oauth.telegram.org".equals(host) ||
            "telegram.org".equals(host) ||
            host.endsWith(".telegram.org")
        );
    }

    /** 解析 mijing://auth-return?status=ok|error，非回跳链接返回 null。 */
    static String parseAuthReturnStatus(String rawUrl) {
        if (rawUrl == null) return null;
        String trimmed = rawUrl.trim();
        if (trimmed.isEmpty() || trimmed.length() > MAX_URL_LENGTH) return null;
        URI uri;
        try {
            uri = new URI(trimmed);
        } catch (URISyntaxException ignored) {
            return null;
        }
        if (
            !"mijing".equalsIgnoreCase(uri.getScheme()) ||
            !"auth-return".equalsIgnoreCase(uri.getHost())
        ) {
            return null;
        }
        String query = uri.getRawQuery();
        if (query != null) {
            for (String pair : query.split("&")) {
                if ("status=error".equalsIgnoreCase(pair)) {
                    return "error";
                }
            }
        }
        return "ok";
    }

    static boolean isTelegramScheme(String rawUrl) {
        return rawUrl != null && rawUrl.trim().toLowerCase(Locale.US).startsWith("tg:");
    }

    static boolean isIntentScheme(String rawUrl) {
        return rawUrl != null && rawUrl.trim().toLowerCase(Locale.US).startsWith("intent:");
    }

    static boolean isTelegramAppLaunchHttpsUrl(String rawUrl) {
        URI uri = parseHttpsUri(rawUrl);
        if (uri == null || uri.getHost() == null) return false;
        String host = uri.getHost().toLowerCase(Locale.US);
        String path = uri.getPath() == null ? "" : uri.getPath().toLowerCase(Locale.US);
        return "t.me".equals(host) && path.startsWith("/oauth");
    }

    static boolean isAllowedTelegramPackage(String pkg) {
        return pkg != null && ALLOWED_TELEGRAM_PACKAGES.contains(pkg);
    }

    static boolean isRetryableNetworkError(int errorCode, String description) {
        if (RETRYABLE_ERROR_CODES.contains(errorCode)) {
            return true;
        }
        if (description == null || description.isEmpty()) {
            return false;
        }
        String upper = description.toUpperCase(Locale.US);
        for (String marker : RETRYABLE_DESCRIPTIONS) {
            if (upper.contains(marker)) {
                return true;
            }
        }
        return false;
    }

    static LaunchOutcome launchTelegramApp(Activity activity, Uri uri) {
        if (activity == null || uri == null) {
            return LaunchOutcome.BLOCKED;
        }
        String rawUrl = uri.toString();
        if (isIntentScheme(rawUrl)) {
            return launchTelegramIntentUri(activity, rawUrl);
        }
        if (!isTelegramScheme(rawUrl) && !isTelegramAppLaunchHttpsUrl(rawUrl)) {
            return LaunchOutcome.BLOCKED;
        }
        Intent intent = new Intent(Intent.ACTION_VIEW, uri);
        intent.addCategory(Intent.CATEGORY_BROWSABLE);
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        return startTelegramIntent(activity, intent);
    }

    private static LaunchOutcome launchTelegramIntentUri(Activity activity, String rawUrl) {
        Intent intent;
        try {
            intent = Intent.parseUri(rawUrl, Intent.URI_INTENT_SCHEME);
        } catch (URISyntaxException ignored) {
            return LaunchOutcome.BLOCKED;
        }
        // 清除显式组件与 selector，防止恶意 intent:// 越权唤起任意应用组件。
        intent.addCategory(Intent.CATEGORY_BROWSABLE);
        intent.setComponent(null);
        intent.setSelector(null);
        if (!isAllowedTelegramIntent(intent)) {
            return LaunchOutcome.BLOCKED;
        }
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        return startTelegramIntent(activity, intent);
    }

    private static boolean isAllowedTelegramIntent(Intent intent) {
        String pkg = intent.getPackage();
        if (isAllowedTelegramPackage(pkg)) {
            return true;
        }
        Uri data = intent.getData();
        return data != null && isTelegramScheme(data.toString());
    }

    private static LaunchOutcome startTelegramIntent(Activity activity, Intent intent) {
        try {
            activity.startActivity(intent);
            return LaunchOutcome.LAUNCHED;
        } catch (ActivityNotFoundException ignored) {
            return LaunchOutcome.NOT_INSTALLED;
        } catch (Exception ignored) {
            return LaunchOutcome.FAILED;
        }
    }

    private static URI parseHttpsUri(String rawUrl) {
        if (rawUrl == null) return null;
        String trimmed = rawUrl.trim();
        if (trimmed.isEmpty() || trimmed.length() > MAX_URL_LENGTH) return null;
        try {
            URI uri = new URI(trimmed);
            if (
                !"https".equalsIgnoreCase(uri.getScheme()) ||
                uri.getHost() == null ||
                uri.getHost().isEmpty() ||
                uri.getRawUserInfo() != null
            ) {
                return null;
            }
            return uri;
        } catch (URISyntaxException ignored) {
            return null;
        }
    }
}
