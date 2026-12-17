import type { CapacitorConfig } from '@capacitor/cli';

// App 域名统一面向正式环境：https://android.themijing.com 与 https://api.themijing.com 同站共享 __Host-st_session。
const hostname = process.env.ANDROID_WEBVIEW_HOSTNAME?.trim() || 'android.themijing.com';
const debugEnabled = process.env.ANDROID_WEBVIEW_DEBUG === 'true';

const config: CapacitorConfig = {
  appId: 'com.mijing.app',
  appName: '秘境',
  webDir: '../frontend/dist-android',
  server: {
    androidScheme: 'https',
    hostname,
    // 禁止明文 HTTP，防止国内运营商链路劫持。
    cleartext: false,
    // 放行自有域名支付桥接页、官方支付宝/微信网关及服务端降级兜底域名在 WebView 内导航，不踢出系统浏览器。
    allowNavigation: [
      hostname,
      'api.themijing.com',
      'stmini.new.tg',
      'api.stmini.new.tg',
      '*.alipay.com',
      '*.alipayplus.com',
      '*.antom.com',
      'onlinepay.jkopay.com',
      'wx.tenpay.com',
      'payment.kyren.io',
    ],
  },
  android: {
    backgroundColor: '#1d181c',
    allowMixedContent: false,
    // 必须保持 false：开启 captureInput 会替换为 Capacitor BaseInputConnection，直接改 DOM value 而不触发 input 事件，导致中文输入法/软键盘输入不被 React 识别。
    captureInput: false,
    // Android 15 (targetSdk 35) 强制 Edge-to-Edge，按系统栏与挖孔高度自动给 WebView 留出安全区边距。
    adjustMarginsForEdgeToEdge: 'auto',
    webContentsDebuggingEnabled: debugEnabled,
  },
  plugins: {
    SplashScreen: {
      launchShowDuration: 0,
      launchAutoHide: false,
      backgroundColor: '#1d181c',
      showSpinner: false,
    },
    Keyboard: {
      resize: 'body',
      resizeOnFullScreen: true,
    },
    StatusBar: {
      // @capacitor/status-bar 默认 overlaysWebView=true，会令 WebView 顶到状态栏下方产生重叠；必须显式关闭。
      overlaysWebView: false,
      style: 'DARK',
      backgroundColor: '#1d181c',
    },
    CapacitorUpdater: {
      // 自托管开源免费模式：由前端 ota-updater.ts 控制多源下载与 SHA-256 强校验。
      autoUpdate: false,
      // 切换新 bundle 后若 10s 内未收到 notifyAppReady()，原生层自动回滚至上一可用版本。
      appReadyTimeout: 10000,
      resetWhenUpdate: true,
    },
  },
};

export default config;
