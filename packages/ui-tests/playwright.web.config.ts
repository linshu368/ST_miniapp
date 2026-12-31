import { defineConfig } from '@playwright/test';
import base from './playwright.config';

const port = Number(process.env.ST_UI_TEST_APP_PORT ?? '3130');
// Web 游客没有账号、不问服务端：预先记一份本机年龄确认，别的用例不被确认卡挡住。
const ageGateConfirmed = {
  cookies: [],
  origins: [
    {
      origin: `http://127.0.0.1:${port}`,
      localStorage: [{ name: 'st_age_gate', value: JSON.stringify({ v: 1, user: null }) }],
    },
  ],
};
// Next's no-JS document shell and the native TG bridge have separate Mini App coverage.
// 电脑端排法不同的地方：@phone 只在手机宽度跑，@desktop 只在电脑宽度跑。
const PHONE_SKIP = /Telegram原生返回|@startup|@desktop/;
const DESKTOP_SKIP = /Telegram原生返回|@startup|@phone/;
export default defineConfig({
  ...base,
  grep:
    process.env.ST_WEB_REGRESSION === 'true'
      ? /@web-auth|@roleplay|@chat|@profile|@recharge|@image|@navigation|@creator|@onboarding|@advanced|@lobby-zones|@lobby-paging|@desktop/
      : /@web-auth|@desktop/,
  use: { ...base.use, storageState: ageGateConfirmed },
  projects: [
    { name: 'web-android', grepInvert: PHONE_SKIP, use: { viewport: { width: 390, height: 844 } } },
    { name: 'web-narrow', grepInvert: PHONE_SKIP, use: { viewport: { width: 320, height: 568 } } },
    {
      name: 'web-desktop',
      grepInvert: DESKTOP_SKIP,
      use: { viewport: { width: 1440, height: 900 }, isMobile: false, hasTouch: false },
    },
  ],
  webServer: {
    ...base.webServer,
    command: 'node preview.mjs --test --web',
    url: `http://127.0.0.1:${port}/auth/login`,
    reuseExistingServer: false,
  },
});
