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
export default defineConfig({
  ...base,
  grep:
    process.env.ST_WEB_REGRESSION === 'true'
      ? /@web-auth|@roleplay|@chat|@profile|@recharge|@image|@navigation|@creator|@onboarding|@advanced/
      : /@web-auth/,
  // Next's no-JS document shell and the native TG bridge have separate Mini App coverage.
  grepInvert: /Telegram原生返回|@startup/,
  use: { ...base.use, storageState: ageGateConfirmed },
  projects: [
    { name: 'web-android', use: { viewport: { width: 390, height: 844 } } },
    { name: 'web-narrow', use: { viewport: { width: 320, height: 568 } } },
    {
      name: 'web-desktop',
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
