/** تنبيهات محلية على الجهاز (Notification API): لا خادم ولا دفع. تظهر أثناء فتح التطبيق فقط. */
export type NotifyState = 'unsupported' | 'default' | 'granted' | 'denied';

export function notifyState(): NotifyState {
  return typeof Notification === 'undefined' ? 'unsupported' : (Notification.permission as NotifyState);
}
export async function enableLocalNotifications(): Promise<NotifyState> {
  if (typeof Notification === 'undefined') return 'unsupported';
  return (await Notification.requestPermission()) as NotifyState;
}
export function notifyLocal(title: string, body: string): boolean {
  if (notifyState() !== 'granted') return false;
  new Notification(title, { body, lang: 'ar', dir: 'rtl' });
  return true;
}
