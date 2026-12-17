/** Compile-time browser capability boundary. The Telegram SDK is absent from Web chunks. */
const unavailable = Object.assign(() => {}, { isAvailable: () => false });
export const isTMA = () => false;
export const init = () => {};
export const retrieveRawInitData = () => undefined;
export const retrieveLaunchParams = () => ({});
export const miniApp = {
  ready: unavailable,
  setHeaderColor: unavailable,
  setBackgroundColor: unavailable,
  setBottomBarColor: unavailable,
  close: unavailable,
};
export const viewport = {
  mount: Object.assign(async () => {}, { isAvailable: () => false }),
  bindCssVars: unavailable,
  isCssVarsBound: () => false,
};
export const backButton = {
  mount: unavailable,
  show: unavailable,
  hide: unavailable,
  isMounted: () => false,
  onClick: () => () => {},
};
export const swipeBehavior = {
  mount: unavailable,
  unmount: unavailable,
  disableVertical: unavailable,
  enableVertical: unavailable,
  isMounted: () => false,
  isVerticalEnabled: () => true,
};
export const hapticFeedback = {
  impactOccurred: unavailable,
  selectionChanged: unavailable,
  notificationOccurred: unavailable,
};
export const openLink = unavailable;
export const openTelegramLink = unavailable;
export const downloadFile = unavailable;
export const initDataUser = () => undefined;
export const requestWriteAccess = Object.assign(async () => 'cancelled' as const, {
  isAvailable: () => false,
});
export const useSignal = () => undefined;
export const useLaunchParams = () => ({});
export const useRawInitData = () => undefined;
export const useRawLaunchParams = () => undefined;
