import {
  activePoints as pointsOf,
  type AutoclickerConfig,
  type ClickPoint,
  type PositionMode,
} from '../../autoclicker';
import { openScreenPicker, makePickButtons } from '../screenPicker';
import { hideClickOverlay } from '../clickOverlay';
import { virtualBounds, listScreens, screenLabel, type ScreenInfo } from '../../screens';
import { bindCheck, bindNumber } from '../bind';
import { t } from '../../i18n';
import { getPlatformCapabilities } from '../../platformInfo';

export function reveal(el: Element, delay = 0) {
  if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
  el.animate?.(
    [
      { opacity: 0, transform: 'translateY(-6px)' },
      { opacity: 1, transform: 'none' },
    ],
    { duration: 220, delay, easing: 'ease-out', fill: 'backwards' },
  );
}

type PositionDeps = {
  persist: () => void;
  refreshOverlay: () => Promise<void>;
};

export function renderPositionCard(
  c: AutoclickerConfig,
  { persist, refreshOverlay }: PositionDeps,
) {
  const byId = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

  const pointList = byId('acPointList');
  const pointCount = byId('acPointCount');
  const mapEl = byId('acMap');
  const mapScreenEl = byId<HTMLSelectElement>('acMapScreen');
  const markersEl = byId<HTMLInputElement>('acShowMarkers');
  const modeButtons = Array.from(
    document.querySelectorAll<HTMLButtonElement>('#acPositionMode .seg-btn'),
  );
  let allScreens = { x: 0, y: 0, w: 1920, h: 1080 };
  let screens: ScreenInfo[] = [];

  const screenOf = (p?: ClickPoint) =>
    (p && screens.find(s => p.x >= s.x && p.x < s.x + s.w && p.y >= s.y && p.y < s.y + s.h)) ||
    screens.find(s => s.is_primary) ||
    screens[0];

  const activePoints = () => pointsOf(c);

  const markerKey = () => (c.positionMode === 'fixed' ? 'showMarkers' : 'showPointMarkers');

  const paintMode = () => {
    byId('acPosCard')
      .querySelectorAll<HTMLElement>('[data-modes]')
      .forEach(el => {
        const show = el.dataset.modes!.split(' ').includes(c.positionMode);
        if (show && el.hidden) reveal(el);
        el.hidden = !show;
      });
    modeButtons.forEach(b => b.classList.toggle('selected', b.dataset.val === c.positionMode));
    markersEl.checked = c[markerKey()];
  };

  const mapScreen = () =>
    c.mapScreen === 'all'
      ? null
      : screens.find(x => String(x.index) === c.mapScreen) || screenOf(activePoints()[0]);

  const renderMap = () => {
    const s = screens.length ? mapScreen() : null;
    mapScreenEl.value = s ? String(s.index) : 'all';
    const screen = s ? { x: s.x, y: s.y, w: s.w, h: s.h } : allScreens;
    mapEl.style.aspectRatio = `${screen.w} / ${screen.h}`;
    mapEl.innerHTML = '';
    const points = activePoints();
    if (points.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'ac-map-empty';
      empty.textContent = c.positionMode === 'cursor' ? t('ac.mapCursor') : t('ac.mapEmpty');
      mapEl.appendChild(empty);
      return;
    }
    points.forEach((p, i) => {
      const left = ((p.x - screen.x) / screen.w) * 100;
      const top = ((p.y - screen.y) / screen.h) * 100;
      const dot = document.createElement('span');
      const off = left < 0 || left > 100 || top < 0 || top > 100;
      dot.className = off ? 'ac-map-dot ac-map-dot-off' : 'ac-map-dot';
      dot.style.left = `${Math.min(100, Math.max(0, left))}%`;
      dot.style.top = `${Math.min(100, Math.max(0, top))}%`;
      dot.textContent = c.positionMode === 'sequence' ? String(i + 1) : '';
      dot.title = `${p.x}, ${p.y}`;
      mapEl.appendChild(dot);
    });
  };

  const persistMap = () => {
    renderMap();
    persist();
  };

  listScreens()
    .then(async list => {
      screens = list;
      const b = await virtualBounds(list);
      if (b.w > 0 && b.h > 0) allScreens = b;
      renderMap();
      if (screens.length < 2) return;
      byId('acMapScreenRow').classList.remove('hidden');
      mapScreenEl.replaceChildren();
      const options: [string, string][] = [
        ...screens.map(s => [String(s.index), screenLabel(s)] as [string, string]),
        ['all', t('ac.mapScreenAll')],
      ];
      for (const [value, label] of options) {
        const opt = document.createElement('option');
        opt.value = value;
        opt.textContent = label;
        mapScreenEl.appendChild(opt);
      }
      renderMap();
    })
    .catch(() => {});
  mapScreenEl.addEventListener('change', () => {
    c.mapScreen = mapScreenEl.value;
    persistMap();
  });

  const renderPoints = () => {
    renderMap();
    pointCount.textContent = t('ac.pointsCount', { count: c.points.length });
    pointList.innerHTML = '';
    if (c.points.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'ac-points-empty';
      empty.textContent = t('ac.noPoints');
      pointList.appendChild(empty);
      return;
    }
    c.points.forEach((p, i) => {
      const row = document.createElement('div');
      row.className = 'ac-point-row';
      row.innerHTML = `
        <span class="ac-point-index">${i + 1}</span>
        <input type="number" class="prop-input num" data-axis="x" value="${p.x}">
        <input type="number" class="prop-input num" data-axis="y" value="${p.y}">
        <button class="gui-btn ac-point-btn" data-act="up" title="${t('ac.movePointUp')}">&#8593;</button>
        <button class="gui-btn ac-point-btn" data-act="down" title="${t('ac.movePointDown')}">&#8595;</button>
        <button class="gui-btn ac-point-btn" data-act="del" title="${t('ac.removePoint')}">&#10005;</button>
      `;
      row.querySelectorAll<HTMLInputElement>('input[data-axis]').forEach(input => {
        input.addEventListener('change', () => {
          const v = Math.round(Number(input.value));
          if (!Number.isFinite(v)) return;
          if (input.dataset.axis === 'x') p.x = v;
          else p.y = v;
          persistMap();
        });
      });
      row.querySelectorAll<HTMLButtonElement>('button[data-act]').forEach(btn => {
        btn.addEventListener('click', () => {
          const act = btn.dataset.act;
          if (act === 'del') c.points.splice(i, 1);
          else if (act === 'up' && i > 0) c.points.splice(i - 1, 0, c.points.splice(i, 1)[0]!);
          else if (act === 'down' && i < c.points.length - 1)
            c.points.splice(i + 1, 0, c.points.splice(i, 1)[0]!);
          else return;
          renderPoints();
          persist();
        });
      });
      pointList.appendChild(row);
    });
  };

  const addPoint = (p: ClickPoint) => {
    c.points.push(p);
    renderPoints();
    persist();
  };

  const setFixed = (p: ClickPoint) => {
    c.posX = p.x;
    c.posY = p.y;
    byId<HTMLInputElement>('acPosX').value = String(p.x);
    byId<HTMLInputElement>('acPosY').value = String(p.y);
    persistMap();
  };

  paintMode();
  renderPoints();
  void getPlatformCapabilities().then(caps => {
    if (!caps.markers) markersEl.closest('.ac-markers-row')?.remove();
  });

  modeButtons.forEach(btn =>
    btn.addEventListener('click', () => {
      const mode = btn.dataset.val as PositionMode;
      if (mode === c.positionMode) return;
      c.positionMode = mode;
      paintMode();
      persistMap();
    }),
  );

  bindCheck('acShowMarkers', v => (c[markerKey()] = v), persist);
  bindNumber('acPosX', v => (c.posX = Math.round(v)), persistMap);
  bindNumber('acPosY', v => (c.posY = Math.round(v)), persistMap);
  byId('acClearPoints').addEventListener('click', () => {
    c.points = [];
    renderPoints();
    persist();
  });
  const pickModeButtons = Array.from(
    document.querySelectorAll<HTMLButtonElement>('#acPickMode .seg-btn'),
  );
  pickModeButtons.forEach(btn =>
    btn.addEventListener('click', () => {
      c.pickMulti = btn.dataset.val === 'multi';
      pickModeButtons.forEach(b => b.classList.toggle('selected', b === btn));
      persist();
    }),
  );

  byId('acPointPick').appendChild(
    makePickButtons(t('ac.point'), async () => {
      if (c.positionMode === 'cursor') return;
      const fixed = c.positionMode === 'fixed';
      const multi = !fixed && c.pickMulti;
      await hideClickOverlay();
      await openScreenPicker({
        mode: 'point',
        showZoom: true,
        multi,
        infoText: fixed
          ? t('ac.pickFixedInfo')
          : multi
            ? t('ac.pickPointsInfo')
            : t('ac.pickPointInfo'),
        onPoint: (imgX, imgY, res) => {
          const p = {
            x: Math.round(imgX + (res.display_x || 0)),
            y: Math.round(imgY + (res.display_y || 0)),
          };
          if (fixed) setFixed(p);
          else addPoint(p);
        },
        onDone: () => {
          void refreshOverlay();
        },
      });
    }),
  );

  bindCheck('acSequenceLoop', v => (c.sequenceLoop = v), persist);
  bindCheck('acSequenceRandom', v => (c.sequenceRandom = v), persist);
  bindNumber('acClicksPerPoint', v => (c.clicksPerPoint = Math.max(1, Math.round(v))), persist);
}
