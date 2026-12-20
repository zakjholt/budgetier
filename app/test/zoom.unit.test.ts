// Pinch to zoom on a receipt photo: the spot under the fingers stays put, the
// photo never slides off the screen's edges, and double tap toggles.
import { clampView, FIT, MAX_SCALE, panBy, toggleZoom, zoomTo } from '../src/ui/zoom';

const size = { width: 400, height: 800 };

describe('zooming a photo', () => {
  it('keeps the point under the fingers in place', () => {
    const point = { x: 100, y: 200 };
    const view = zoomTo(FIT, 2, point, size);
    expect(view.scale).toBe(2);
    // The photo's spot that was under (100, 200) is still there.
    expect((point.x - view.x) / view.scale).toBeCloseTo(100);
    expect((point.y - view.y) / view.scale).toBeCloseTo(200);
  });

  it('stays between fitting the screen and the most it zooms', () => {
    expect(zoomTo(FIT, 0.3, { x: 10, y: 10 }, size)).toEqual(FIT);
    expect(zoomTo(FIT, 50, { x: 10, y: 10 }, size).scale).toBe(MAX_SCALE);
  });

  it('can’t be dragged past its edges', () => {
    const zoomed = zoomTo(FIT, 2, { x: 0, y: 0 }, size);
    expect(panBy(zoomed, 500, 500, size)).toEqual({ scale: 2, x: 0, y: 0 });
    expect(panBy(zoomed, -5000, -5000, size)).toEqual({ scale: 2, x: -400, y: -800 });
    // At its fitted size there's nowhere to move.
    expect(panBy(FIT, 30, 30, size)).toEqual(FIT);
    expect(clampView({ x: 12, y: -3, scale: 1 }, size)).toEqual(FIT);
  });

  it('zooms in on a double tap, and back out on the next', () => {
    const in3 = toggleZoom(FIT, { x: 200, y: 400 }, size);
    expect(in3.scale).toBe(3);
    expect(in3).toEqual({ scale: 3, x: -400, y: -800 });
    expect(toggleZoom(in3, { x: 5, y: 5 }, size)).toEqual(FIT);
  });
});
