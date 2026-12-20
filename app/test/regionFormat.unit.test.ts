import { dateFormatFor, firstDayFor, numberFormatFor, regionPrefs } from '../src/screens/onboarding/regionFormat';

test('amounts follow the region', () => {
  expect(numberFormatFor('en-US')).toBe('comma-dot');
  expect(numberFormatFor('de-DE')).toBe('dot-comma');
  expect(numberFormatFor('fr-FR')).toBe('space-comma');
  expect(numberFormatFor('de-CH')).toBe('apostrophe-dot');
  expect(numberFormatFor('en-IN')).toBe('comma-dot-in');
});

test('dates follow the region', () => {
  expect(dateFormatFor('en-US')).toBe('MM/dd/yyyy');
  expect(dateFormatFor('en-GB')).toBe('dd/MM/yyyy');
  expect(dateFormatFor('de-DE')).toBe('dd.MM.yyyy');
  expect(dateFormatFor('nl-NL')).toBe('dd-MM-yyyy');
  expect(dateFormatFor('sv-SE')).toBe('yyyy-MM-dd');
  expect(dateFormatFor('ja-JP')).toBe('yyyy-MM-dd');
});

test('the week starts on the region’s first day', () => {
  expect(firstDayFor('en-US')).toBe('0');
  expect(firstDayFor('en-GB')).toBe('1');
  expect(firstDayFor('de-DE')).toBe('1');
});

test('only what differs from Actual’s defaults is saved', () => {
  expect(regionPrefs('en-US')).toEqual({});
  expect(regionPrefs('en-GB')).toEqual({ dateFormat: 'dd/MM/yyyy', firstDayOfWeekIdx: '1' });
  expect(regionPrefs('de-DE')).toEqual({ numberFormat: 'dot-comma', dateFormat: 'dd.MM.yyyy', firstDayOfWeekIdx: '1' });
  expect(regionPrefs('not a locale')).toEqual({});
});
