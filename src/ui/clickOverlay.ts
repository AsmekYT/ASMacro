import { emitTo, listen } from '@tauri-apps/api/event';
import { PhysicalPosition, PhysicalSize } from '@tauri-apps/api/dpi';
import { WebviewWindow, getAllWebviewWindows } from '@tauri-apps/api/webviewWindow';
import { listScreens, type ScreenInfo } from '../screens';
import type { OverlayPoint, OverlayPayload } from '../overlay';
import { activePoints, type AutoclickerConfig } from '../autoclicker';
import { app } from '../../src-tauri/tauri.conf.json';
import { reportError } from './toast';
import { t } from '../i18n';
import { getPlatformCapabilities } from '../platformInfo';

const PREFIX = 'ac-overlay-';

let screens: ScreenInfo[] = [];
let creating: Promise<void> | null = null;
let last: Omit<OverlayPayload, 'origin'> | null = null;
let ready: Promise<unknown> | null = null;

const sendLast = async () => {
  if (!last) return;
  const payload = last;
  await Promise.all(
    screens.map(s =>
      emitTo(PREFIX + s.index, 'ac-overlay-points', {
        ...payload,
        origin: { x: s.x, y: s.y },
      }).catch(() => {}),
    ),
  );
};

const overlayWindows = async () =>
  (await getAllWebviewWindows().catch(() => [])).filter(w => w.label.startsWith(PREFIX));

async function createWindow(s: ScreenInfo) {
  const options: ConstructorParameters<typeof WebviewWindow>[1] & {
    additionalBrowserArgs?: string;
  } = {
    url: 'overlay.html',
    additionalBrowserArgs: app.windows[0]?.additionalBrowserArgs,
    transparent: true,
    decorations: false,
    alwaysOnTop: true,
    skipTaskbar: true,
    shadow: false,
    resizable: false,
    focus: false,
    visible: false,
    width: 100,
    height: 100,
  };
  const win = new WebviewWindow(PREFIX + s.index, options);
  await new Promise<void>((resolve, reject) => {
    win.once('tauri://created', () => resolve());
    win.once('tauri://error', e => reject(e));
  });
  await win.setIgnoreCursorEvents(true);
  await win.setPosition(new PhysicalPosition(s.x, s.y));
  await win.setSize(new PhysicalSize(s.w, s.h - 1));
  await win.show();
}

async function ensureWindows() {
  screens = await listScreens();
  const wanted = new Set(screens.map(s => PREFIX + s.index));
  const wins = await overlayWindows();
  await Promise.all(wins.filter(w => !wanted.has(w.label)).map(w => w.destroy().catch(() => {})));
  const open = new Set(wins.map(w => w.label));
  const missing = screens.filter(s => !open.has(PREFIX + s.index));
  if (!missing.length) return;
  creating ??= (async () => {
    ready ??= listen('ac-overlay-ready', () => void sendLast());
    await ready;
    await Promise.all(missing.map(createWindow));
  })()
    .catch(e => reportError(e, t('error.unexpected')))
    .finally(() => {
      creating = null;
    });
  await creating;
}

async function showClickOverlay(points: OverlayPoint[], single = false): Promise<void> {
  if (!points.length || !(await getPlatformCapabilities()).markers) {
    await hideClickOverlay();
    return;
  }
  last = { points, single };
  await ensureWindows().catch(() => {});
  if (last) await sendLast();
  else await hideClickOverlay();
}

export async function hideClickOverlay(): Promise<void> {
  last = null;
  await creating;
  await Promise.all((await overlayWindows()).map(w => w.destroy().catch(() => {})));
}

export function showOverlayFor(c: AutoclickerConfig): Promise<void> {
  const fixed = c.positionMode === 'fixed';
  if (!(fixed ? c.showMarkers : c.showPointMarkers)) return hideClickOverlay();
  return showClickOverlay(activePoints(c), fixed);
}
