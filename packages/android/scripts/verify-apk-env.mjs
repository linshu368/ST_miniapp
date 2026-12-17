#!/usr/bin/env node
const versionName = (process.env.ANDROID_VERSION_NAME || '').trim();
const versionCodeRaw = (process.env.ANDROID_VERSION_CODE || '').trim();
const hostname = (process.env.ANDROID_WEBVIEW_HOSTNAME || 'android.themijing.com').trim();

const semverRe = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/;
const hostRe = /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+$/i;

const errors = [];
if (!semverRe.test(versionName)) {
  errors.push(`ANDROID_VERSION_NAME must be valid semver (got "${versionName}")`);
}
const versionCode = Number(versionCodeRaw);
if (!Number.isInteger(versionCode) || versionCode < 1 || versionCode > 2100000000) {
  errors.push(`ANDROID_VERSION_CODE must be positive integer (got "${versionCodeRaw}")`);
}
if (!hostRe.test(hostname) || hostname === 'localhost') {
  errors.push(
    `ANDROID_WEBVIEW_HOSTNAME must be a valid non-localhost hostname (got "${hostname}")`
  );
}

if (errors.length > 0) {
  console.error('[android:verify-env] Invalid APK build environment:\n - ' + errors.join('\n - '));
  process.exit(1);
}

console.log(
  `[android:verify-env] OK: versionName=${versionName}, versionCode=${versionCode}, hostname=${hostname}`
);
