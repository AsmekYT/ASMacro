import { describe, it, expect, beforeEach, vi } from 'vitest';
import type * as Blockly from 'blockly';

const invokeMock = vi.fn();
vi.mock('@tauri-apps/api/core', () => ({ invoke: (...args: any[]) => invokeMock(...args) }));

import { evaluateNode, interpreterState } from '../src/interpreter';

const ws = {
  highlightBlock: () => {},
  getAllVariables: () => [],
} as unknown as Blockly.WorkspaceSvg;

const block = (type: string, data: Record<string, unknown> = {}) =>
  ({ type, id: `${type}-1`, data: JSON.stringify(data) }) as unknown as Blockly.Block;

beforeEach(() => {
  invokeMock.mockReset();
  interpreterState.globalFoundX = 0;
  interpreterState.globalFoundY = 0;
});

describe('sensor_find_all_color', () => {
  it('passes the settings and returns objects', async () => {
    invokeMock.mockResolvedValue([
      { x: 10, y: 20, w: 4, h: 30, count: 90 },
      { x: 50, y: 5, w: 2, h: 2, count: 4 },
    ]);
    const region = { x: 1, y: 2, w: 300, h: 200 };
    const res = await evaluateNode(
      block('sensor_find_all_color', {
        hex: '#DBF393',
        tolerance: 41,
        region,
        merge_gap: 3,
        min_pixels: 15,
        max_objects: 40,
      }),
      ws,
    );
    expect(invokeMock).toHaveBeenCalledWith('find_all_color', {
      hex: '#DBF393',
      tolerance: 41,
      region,
      mergeGap: 3,
      minPixels: 15,
      maxObjects: 40,
    });
    expect(res).toEqual([
      { x: 10, y: 20, w: 4, h: 30, count: 90 },
      { x: 50, y: 5, w: 2, h: 2, count: 4 },
    ]);
    expect(interpreterState.globalFoundX).toBe(12);
    expect(interpreterState.globalFoundY).toBe(35);
  });

  it('uses defaults and the whole screen without a region', async () => {
    invokeMock.mockResolvedValue([]);
    const res = await evaluateNode(block('sensor_find_all_color'), ws);
    expect(invokeMock).toHaveBeenCalledWith('find_all_color', {
      hex: '#FFFFFF',
      tolerance: 10,
      region: null,
      mergeGap: 2,
      minPixels: 5,
      maxObjects: 50,
    });
    expect(res).toEqual([]);
  });

  it('returns an empty list when the capture fails', async () => {
    invokeMock.mockRejectedValue('no screen');
    vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(await evaluateNode(block('sensor_find_all_color'), ws)).toEqual([]);
  });
});

describe('sensor_time_ms', () => {
  it('returns increasing whole milliseconds', async () => {
    const a = await evaluateNode(block('sensor_time_ms'), ws);
    await new Promise(r => setTimeout(r, 15));
    const b = await evaluateNode(block('sensor_time_ms'), ws);
    expect(Number.isInteger(a)).toBe(true);
    expect(b - a).toBeGreaterThanOrEqual(10);
  });
});
