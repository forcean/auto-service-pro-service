import {
  MAX_SEARCH_LENGTH,
  escapeRegex,
  searchPattern,
  searchRegExp,
} from 'src/common/utils/regex.util';

describe('regex util (F-018)', () => {
  it('escapes every regular-expression character', () => {
    expect(escapeRegex('a.b*c+?^${}()|[]\\')).toBe(
      'a\\.b\\*c\\+\\?\\^\\$\\{\\}\\(\\)\\|\\[\\]\\\\',
    );
  });

  it('matches user text literally, so "[abc" is a valid search', () => {
    const pattern = searchRegExp(' [abc ');

    expect(pattern.test('x[ABC')).toBe(true);
    expect(pattern.test('abc')).toBe(false);
  });

  it('cannot be turned into a catastrophic pattern', () => {
    expect(searchRegExp('(a+)+$').test('aaaaaaaaaaaaaaaaaaaaaaaa!')).toBe(
      false,
    );
  });

  it('caps the search length', () => {
    expect(searchPattern('x'.repeat(500))).toHaveLength(MAX_SEARCH_LENGTH);
  });
});
