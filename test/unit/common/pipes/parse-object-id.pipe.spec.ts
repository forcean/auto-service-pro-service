import { Types } from 'mongoose';
import {
  isInvalidIdError,
  ParseObjectIdPipe,
} from 'src/common/pipes/parse-object-id.pipe';

describe('ParseObjectIdPipe (F-047)', () => {
  const pipe = new ParseObjectIdPipe();

  it('passes a valid ObjectId through', () => {
    const id = new Types.ObjectId().toString();
    expect(pipe.transform(id)).toBe(id);
  });

  it.each(['abc', '123456789012', 'zzzzzzzzzzzzzzzzzzzzzzzz', undefined])(
    'answers 400 for %s',
    (value) => {
      expect(() => pipe.transform(value)).toThrow(
        expect.objectContaining({ resultCode: '4000', status: 400 }),
      );
    },
  );

  it('recognises id-cast failures from the BSON library', () => {
    let error: unknown;
    try {
      new Types.ObjectId('abc');
    } catch (caught) {
      error = caught;
    }
    expect(isInvalidIdError(error)).toBe(true);
    expect(isInvalidIdError(new Error('other'))).toBe(false);
  });
});
