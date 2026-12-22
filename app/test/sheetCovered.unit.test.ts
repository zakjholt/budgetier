import { coveredBottom } from '../src/ui/Sheet';

describe('coveredBottom', () => {
  test('nothing covers a page that resizes, as in the phone apps', () => {
    expect(coveredBottom(800, { height: 800, offsetTop: 0 })).toBe(0);
  });
  test('the iPhone keyboard covers the bottom of a page that keeps its size', () => {
    expect(coveredBottom(844, { height: 508, offsetTop: 0 })).toBe(336);
  });
  test('a page scrolled up for the keyboard counts what is scrolled off the top', () => {
    expect(coveredBottom(844, { height: 508, offsetTop: 120 })).toBe(216);
  });
  test('rounding noise is not a gap', () => {
    expect(coveredBottom(844, { height: 843.4, offsetTop: 0 })).toBe(0);
  });
});
