import { describe, expect, it } from 'vitest';
import { bioHasOwnLink, buildBioLink } from './match.js';

const own = { botUsername: 'MIJINGAI_bot', shortName: 'app', code: 'AB12CD34' };

describe('bioHasOwnLink', () => {
  it.each([
    [
      '复制出去的原文',
      '秘境AI  ——免费高质量的无限制成人AI聊天平台 t.me/MIJINGAI_bot?startapp=inv_AB12CD34',
    ],
    ['带 https', '看这里 https://t.me/MIJINGAI_bot?startapp=inv_AB12CD34 嘿'],
    ['邀请中心的 /app 形态', 'https://t.me/MIJINGAI_bot/app?startapp=inv_AB12CD34'],
    ['大小写不同', 'T.ME/mijingai_BOT?STARTAPP=INV_ab12cd34'],
    ['文字被改掉只剩链接', 't.me/MIJINGAI_bot?startapp=inv_AB12CD34'],
  ])('认：%s', (_label, bio) => {
    expect(bioHasOwnLink(bio, own)).toBe(true);
  });

  it.each([
    ['只有文字', '秘境AI  ——免费高质量的无限制成人AI聊天平台'],
    ['别人的码', 't.me/MIJINGAI_bot?startapp=inv_FFFF0000'],
    ['码后面多一位（别人的码前缀相同）', 't.me/MIJINGAI_bot?startapp=inv_AB12CD345'],
    ['别的 bot', 't.me/OTHER_bot?startapp=inv_AB12CD34'],
    ['别的短名', 't.me/MIJINGAI_bot/other?startapp=inv_AB12CD34'],
    ['空简介', ''],
  ])('不认：%s', (_label, bio) => {
    expect(bioHasOwnLink(bio, own)).toBe(false);
  });

  it('复制出去的链接自己能认出来', () => {
    expect(buildBioLink(own.botUsername, own.code)).toBe('t.me/MIJINGAI_bot?startapp=inv_AB12CD34');
    expect(bioHasOwnLink(`x ${buildBioLink(own.botUsername, own.code)}`, own)).toBe(true);
  });
});
