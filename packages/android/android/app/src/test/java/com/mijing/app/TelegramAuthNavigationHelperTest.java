package com.mijing.app;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

public class TelegramAuthNavigationHelperTest {

    @Test
    public void validatesInitialBridgeUrlStrictly() {
        assertTrue(
            TelegramAuthNavigationHelper.isValidInitialBridgeUrl(
                "https://api.stmini.new.tg/api/auth/telegram/bridge?t=abc123"
            )
        );
        assertFalse(
            TelegramAuthNavigationHelper.isValidInitialBridgeUrl(
                "http://api.stmini.new.tg/api/auth/telegram/bridge?t=abc123"
            )
        );
        assertFalse(
            TelegramAuthNavigationHelper.isValidInitialBridgeUrl(
                "https://api.stmini.new.tg/api/auth/telegram/bridge"
            )
        );
        assertFalse(
            TelegramAuthNavigationHelper.isValidInitialBridgeUrl(
                "https://user:pass@api.stmini.new.tg/api/auth/telegram/bridge?t=abc123"
            )
        );
        assertFalse(
            TelegramAuthNavigationHelper.isValidInitialBridgeUrl("https://evil.example/phish?t=1")
        );
    }

    @Test
    public void allowsOnlyBridgeAndTelegramHostsInsideWebView() {
        String bridgeHost = "api.stmini.new.tg";
        assertTrue(
            TelegramAuthNavigationHelper.isAllowedInAppHttpsUrl(
                "https://api.stmini.new.tg/api/auth/telegram/callback?code=1&state=2",
                bridgeHost
            )
        );
        assertTrue(
            TelegramAuthNavigationHelper.isAllowedInAppHttpsUrl(
                "https://oauth.telegram.org/auth?client_id=123",
                bridgeHost
            )
        );
        assertTrue(
            TelegramAuthNavigationHelper.isAllowedInAppHttpsUrl(
                "https://core.telegram.org/bots/telegram-login",
                bridgeHost
            )
        );
        assertFalse(
            TelegramAuthNavigationHelper.isAllowedInAppHttpsUrl(
                "https://evil.telegram.org.attacker.com/auth",
                bridgeHost
            )
        );
        assertFalse(
            TelegramAuthNavigationHelper.isAllowedInAppHttpsUrl(
                "https://t.me/MIJINGAI_bot",
                bridgeHost
            )
        );
        assertFalse(
            TelegramAuthNavigationHelper.isAllowedInAppHttpsUrl(
                "javascript:alert(1)",
                bridgeHost
            )
        );
    }

    @Test
    public void parsesAuthReturnDeepLink() {
        assertEquals(
            "ok",
            TelegramAuthNavigationHelper.parseAuthReturnStatus("mijing://auth-return?status=ok")
        );
        assertEquals(
            "error",
            TelegramAuthNavigationHelper.parseAuthReturnStatus("mijing://auth-return?status=error")
        );
        assertNull(
            TelegramAuthNavigationHelper.parseAuthReturnStatus("mijing://payment-return?order_id=1")
        );
        assertNull(
            TelegramAuthNavigationHelper.parseAuthReturnStatus("https://evil.example/auth-return")
        );
    }

    @Test
    public void identifiesTelegramLaunchLinksAndRetryableErrors() {
        assertTrue(
            TelegramAuthNavigationHelper.isTelegramScheme(
                "tg://resolve?domain=oauth&startapp=token123"
            )
        );
        assertTrue(
            TelegramAuthNavigationHelper.isTelegramAppLaunchHttpsUrl(
                "https://t.me/oauth?startapp=token123"
            )
        );
        assertFalse(
            TelegramAuthNavigationHelper.isTelegramAppLaunchHttpsUrl("https://t.me/MIJINGAI_bot")
        );
        assertTrue(TelegramAuthNavigationHelper.isAllowedTelegramPackage("org.telegram.messenger"));
        assertFalse(TelegramAuthNavigationHelper.isAllowedTelegramPackage("com.evil.fakeapp"));

        assertTrue(
            TelegramAuthNavigationHelper.isRetryableNetworkError(
                TelegramAuthNavigationHelper.ERROR_UNKNOWN,
                "net::ERR_NETWORK_CHANGED"
            )
        );
        assertTrue(
            TelegramAuthNavigationHelper.isRetryableNetworkError(
                TelegramAuthNavigationHelper.ERROR_CONNECT,
                "net::ERR_CONNECTION_REFUSED"
            )
        );
        assertFalse(
            TelegramAuthNavigationHelper.isRetryableNetworkError(
                -11,
                "net::ERR_SSL_PROTOCOL_ERROR"
            )
        );
    }
}
