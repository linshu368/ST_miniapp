package com.mijing.app;

import android.app.Activity;
import android.app.Dialog;
import android.graphics.Color;
import android.graphics.drawable.GradientDrawable;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.view.Window;
import android.widget.LinearLayout;
import android.widget.TextView;
import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;

/** Android 应用内 Telegram 授权弹层的深色原生视图构建器（顶栏、错误兜底页、未安装 TG 提示条与安全区适配）。 */
final class TelegramAuthDialogViews {

    static final int BG_COLOR = Color.parseColor("#1d181c");
    private static final int BAR_COLOR = Color.parseColor("#251f24");
    private static final int CARD_BORDER_COLOR = Color.parseColor("#3a3138");
    private static final int ACCENT_COLOR = Color.parseColor("#e55a8f");
    private static final int TEXT_PRIMARY = Color.parseColor("#f5eff3");
    private static final int TEXT_SECONDARY = Color.parseColor("#c9bfc6");

    private TelegramAuthDialogViews() {}

    static LinearLayout buildHeader(
        Activity activity,
        Runnable onClose,
        Runnable onOpenExternalBrowser
    ) {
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
        closeBtn.setPadding(0, dp(activity, 4), dp(activity, 12), dp(activity, 4));
        closeBtn.setOnClickListener(v -> onClose.run());

        TextView title = new TextView(activity);
        title.setText("Telegram 登录");
        title.setTextColor(TEXT_PRIMARY);
        title.setTextSize(TypedValue.COMPLEX_UNIT_SP, 16);
        title.setGravity(Gravity.CENTER);
        title.setLayoutParams(
            new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f)
        );

        TextView browserBtn = new TextView(activity);
        browserBtn.setText("外部浏览器");
        browserBtn.setTextColor(TEXT_SECONDARY);
        browserBtn.setTextSize(TypedValue.COMPLEX_UNIT_SP, 13);
        browserBtn.setPadding(dp(activity, 12), dp(activity, 4), 0, dp(activity, 4));
        browserBtn.setOnClickListener(v -> onOpenExternalBrowser.run());

        header.addView(closeBtn);
        header.addView(title);
        header.addView(browserBtn);
        return header;
    }

    static LinearLayout buildErrorOverlay(
        Activity activity,
        Runnable onRetry,
        Runnable onOpenExternalBrowser,
        Runnable onUseEmail
    ) {
        LinearLayout overlay = new LinearLayout(activity);
        overlay.setOrientation(LinearLayout.VERTICAL);
        overlay.setGravity(Gravity.CENTER);
        overlay.setBackgroundColor(BG_COLOR);
        int pad = dp(activity, 28);
        overlay.setPadding(pad, pad, pad, pad);

        TextView heading = new TextView(activity);
        heading.setText("Telegram 授权页连接中断");
        heading.setTextColor(TEXT_PRIMARY);
        heading.setTextSize(TypedValue.COMPLEX_UNIT_SP, 18);
        heading.setGravity(Gravity.CENTER);

        TextView desc = new TextView(activity);
        desc.setText(
            "检测到网络波动或 VPN 尚未稳定。请确认 VPN 已连接后点「重新加载」，也可以切换外部浏览器或改用邮箱登录。"
        );
        desc.setTextColor(TEXT_SECONDARY);
        desc.setTextSize(TypedValue.COMPLEX_UNIT_SP, 13);
        desc.setGravity(Gravity.CENTER);
        desc.setPadding(0, dp(activity, 10), 0, dp(activity, 24));

        TextView retryBtn = buildPillButton(activity, "重新加载", ACCENT_COLOR, Color.WHITE);
        retryBtn.setOnClickListener(v -> onRetry.run());

        TextView browserBtn = buildPillButton(activity, "用外部浏览器打开", BAR_COLOR, TEXT_PRIMARY);
        LinearLayout.LayoutParams browserParams = new LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT,
            ViewGroup.LayoutParams.WRAP_CONTENT
        );
        browserParams.topMargin = dp(activity, 12);
        browserBtn.setLayoutParams(browserParams);
        browserBtn.setOnClickListener(v -> onOpenExternalBrowser.run());

        TextView emailBtn = new TextView(activity);
        emailBtn.setText("改用邮箱登录");
        emailBtn.setTextColor(TEXT_SECONDARY);
        emailBtn.setTextSize(TypedValue.COMPLEX_UNIT_SP, 14);
        emailBtn.setGravity(Gravity.CENTER);
        emailBtn.setPadding(dp(activity, 20), dp(activity, 18), dp(activity, 20), dp(activity, 8));
        emailBtn.setOnClickListener(v -> onUseEmail.run());

        overlay.addView(heading);
        overlay.addView(desc);
        overlay.addView(retryBtn);
        overlay.addView(browserBtn);
        overlay.addView(emailBtn);
        return overlay;
    }

    static LinearLayout buildMissingTelegramBar(Activity activity, Runnable onUseEmail) {
        LinearLayout bar = new LinearLayout(activity);
        bar.setOrientation(LinearLayout.HORIZONTAL);
        bar.setGravity(Gravity.CENTER_VERTICAL);
        bar.setBackgroundColor(BAR_COLOR);
        bar.setPadding(dp(activity, 16), dp(activity, 12), dp(activity, 16), dp(activity, 12));

        TextView hint = new TextView(activity);
        hint.setText("未检测到 Telegram 客户端，可在上方用手机号登录，或改用邮箱登录");
        hint.setTextColor(TEXT_SECONDARY);
        hint.setTextSize(TypedValue.COMPLEX_UNIT_SP, 12);
        hint.setLayoutParams(
            new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f)
        );
        hint.setPadding(0, 0, dp(activity, 12), 0);

        TextView emailBtn = new TextView(activity);
        emailBtn.setText("改用邮箱登录");
        emailBtn.setTextColor(Color.WHITE);
        emailBtn.setTextSize(TypedValue.COMPLEX_UNIT_SP, 13);
        emailBtn.setPadding(dp(activity, 14), dp(activity, 8), dp(activity, 14), dp(activity, 8));
        GradientDrawable bg = new GradientDrawable();
        bg.setColor(ACCENT_COLOR);
        bg.setCornerRadius(dp(activity, 999));
        emailBtn.setBackground(bg);
        emailBtn.setOnClickListener(v -> onUseEmail.run());

        bar.addView(hint);
        bar.addView(emailBtn);
        return bar;
    }

    static void applySystemBarInsets(Dialog dialog, View header, View bottomBar) {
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
        int hLeft = header.getPaddingLeft();
        int hTop = header.getPaddingTop();
        int hRight = header.getPaddingRight();
        int hBottom = header.getPaddingBottom();
        ViewCompat.setOnApplyWindowInsetsListener(header, (v, insets) -> {
            Insets bars = insets.getInsets(
                WindowInsetsCompat.Type.statusBars() | WindowInsetsCompat.Type.displayCutout()
            );
            v.setPadding(hLeft, hTop + bars.top, hRight, hBottom);
            return insets;
        });

        int bLeft = bottomBar.getPaddingLeft();
        int bTop = bottomBar.getPaddingTop();
        int bRight = bottomBar.getPaddingRight();
        int bBottom = bottomBar.getPaddingBottom();
        ViewCompat.setOnApplyWindowInsetsListener(bottomBar, (v, insets) -> {
            Insets bars = insets.getInsets(WindowInsetsCompat.Type.navigationBars());
            v.setPadding(bLeft, bTop, bRight, bBottom + bars.bottom);
            return insets;
        });
    }

    static int dp(Activity activity, int value) {
        return Math.round(
            TypedValue.applyDimension(
                TypedValue.COMPLEX_UNIT_DIP,
                value,
                activity.getResources().getDisplayMetrics()
            )
        );
    }

    private static TextView buildPillButton(
        Activity activity,
        String label,
        int fillColor,
        int textColor
    ) {
        TextView btn = new TextView(activity);
        btn.setText(label);
        btn.setTextColor(textColor);
        btn.setTextSize(TypedValue.COMPLEX_UNIT_SP, 15);
        btn.setGravity(Gravity.CENTER);
        btn.setPadding(dp(activity, 24), dp(activity, 12), dp(activity, 24), dp(activity, 12));
        btn.setLayoutParams(
            new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
            )
        );
        GradientDrawable bg = new GradientDrawable();
        bg.setColor(fillColor);
        bg.setCornerRadius(dp(activity, 999));
        if (fillColor == BAR_COLOR) {
            bg.setStroke(dp(activity, 1), CARD_BORDER_COLOR);
        }
        btn.setBackground(bg);
        return btn;
    }
}
