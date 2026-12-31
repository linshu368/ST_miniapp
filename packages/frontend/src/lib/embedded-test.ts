/** 编辑页右边的试聊是内嵌的真实对话页，靠窗口名认出来：不显示返回键，也不跑弹窗、统计这些外围。 */
export const EMBEDDED_TEST_NAME = 'st-embedded-test';

export function isEmbeddedTest(): boolean {
  return (
    typeof window !== 'undefined' && window.name === EMBEDDED_TEST_NAME && window.parent !== window
  );
}
