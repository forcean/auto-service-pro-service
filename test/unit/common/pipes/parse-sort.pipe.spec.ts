import {
  ParseSortPipe,
  SORTABLE_FIELDS,
} from 'src/common/pipes/parse-sort.pipe';

describe('ParseSortPipe (F-047)', () => {
  it('parses field.order pairs', () => {
    expect(
      new ParseSortPipe().transform('createdAt.desc,quotationNo.asc'),
    ).toEqual({ createdAt: 'desc', quotationNo: 'asc' });
  });

  it('treats an empty value as no sort', () => {
    expect(new ParseSortPipe().transform('')).toBeNull();
    expect(new ParseSortPipe().transform(undefined)).toBeNull();
  });

  it.each(['createdAt', 'createdAt.up', '$where.asc', 'a.asc;b.desc'])(
    'answers 400 for the malformed sort %s',
    (value) => {
      expect(() => new ParseSortPipe().transform(value)).toThrow(
        expect.objectContaining({ resultCode: '4000', status: 400 }),
      );
    },
  );

  it('answers 400 for a field the list does not allow', () => {
    const pipe = new ParseSortPipe(SORTABLE_FIELDS.quotations);

    expect(pipe.transform('grandTotal.desc')).toEqual({ grandTotal: 'desc' });
    expect(() => pipe.transform('createdBy.asc')).toThrow(
      expect.objectContaining({ resultCode: '4000' }),
    );
  });
});
