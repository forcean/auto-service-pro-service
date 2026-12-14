import {
  DocumentNoService,
  businessYear,
} from 'src/common/services/document-no.service';
import { EDocumentType } from 'src/common/enums/document-type.enum';
import { DOCUMENT_PREFIX } from 'src/common/constants/document-prefix.constant';

describe('document number year (F-035)', () => {
  // 31 Dec 2026 18:30 UTC is 1 Jan 2027 01:30 in Bangkok.
  const newYearInBangkok = new Date('2026-12-31T18:30:00.000Z');

  it('uses the Bangkok calendar year, not the server year', () => {
    expect(businessYear(newYearInBangkok)).toBe(2027);
    expect(businessYear(new Date('2026-12-31T16:59:59.000Z'))).toBe(2026);
  });

  it('puts the Bangkok year in the number and the counter key', async () => {
    const counterRepository = {
      getNextSequence: jest.fn().mockResolvedValue(7),
    };
    const service = new DocumentNoService(counterRepository as never);
    const type = Object.values(EDocumentType)[0] as EDocumentType;

    const no = await service.generate(type, newYearInBangkok);

    expect(counterRepository.getNextSequence).toHaveBeenCalledWith(
      `${type}_2027`,
    );
    expect(no).toBe(`${DOCUMENT_PREFIX[type]}2027000007`);
  });
});
