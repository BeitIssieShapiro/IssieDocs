// Steps shared by the e2e tests, written to work on iOS and Android.
import { by, device, element, expect, waitFor } from 'detox';
import { execSync } from 'child_process';

export const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));

export async function exists(id: string) {
  try {
    await expect(element(by.id(id))).toExist();
    return true;
  } catch {
    return false;
  }
}

// A tap as a finger would do it (adb on Android): Detox's tap does not reach the editor's menu
// (it opens over the page), though the element is found where it shows
export async function fingerTap(id: string, byText = false) {
  const el = element(byText ? by.text(id) : by.id(id));
  if (device.getPlatform() !== 'android') {
    await el.tap();
    return;
  }
  const { frame }: any = await el.getAttributes(); // screen pixels
  execSync(`adb -s ${device.id} shell input tap ${Math.round(frame.x + frame.width / 2)} ${Math.round(frame.y + frame.height / 2)}`);
}

// Finger-taps `id` until `targetId` exists (on Android a tap right after a screen change may be
// lost), then waits for the target to settle
export async function tapUntil(id: string, targetId: string, tries = 4, gap = 1200) {
  for (let i = 0; i < tries && !(await exists(targetId)); i++) {
    if (await exists(id)) await fingerTap(id);
    await sleep(gap);
  }
  await waitFor(element(by.id(targetId))).toExist().withTimeout(5000);
  await sleep(700);
}

// Launches the app (fresh) and waits for the home screen. The main run loop stays busy at startup,
// so Detox's idle wait would never end: synchronization is off while waiting.
export async function launchToHome(permissions?: any) {
  await device.launchApp({ newInstance: true, ...(permissions ? { permissions } : {}) });
  await device.disableSynchronization();
  await waitFor(element(by.id('new-page-btn'))).toExist().withTimeout(90000);
  await device.enableSynchronization();
}

// Android: grants a runtime permission ahead, as the system's dialog is not part of the app
// (on iOS, launchApp's `permissions` does it)
export function grantAndroidPermission(permission: string) {
  if (device.getPlatform() !== 'android') return;
  execSync(`adb -s ${device.id} shell pm grant org.issieshapiro.issiedocs android.permission.${permission}`);
}

// In the editor: menu > Add Page: Blank > Save. The new page opens.
// Menus slide in, drawn outside their parent view: on Android Detox's visibility check fails for
// them although they show, so this waits for elements to exist rather than to be visible.
export async function addBlankPageFromEditor() {
  await element(by.id('editor-more-btn')).tap();
  await waitFor(element(by.id('add-page-blank'))).toExist().withTimeout(3000);
  await sleep(700); // the slide
  // on a phone the Add Page group is below the menu's fold
  try { await element(by.id('file-context-menu-scroll')).scrollTo('bottom'); } catch { /* fits */ }
  await sleep(300);
  // (on Android the menu may take a few taps right after it opened)
  await tapUntil('add-page-blank', 'save-photo-save-btn');
  await element(by.id('save-photo-save-btn')).tap();
}
