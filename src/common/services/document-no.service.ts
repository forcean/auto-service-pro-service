import { Injectable, Inject } from '@nestjs/common';
import { CounterRepository } from 'src/repository/counters/counter.repository';
import { EDocumentType, ESequenceType } from '../enums/document-type.enum';
import { DOCUMENT_PREFIX } from '../constants/document-prefix.constant';

const BUSINESS_TIME_ZONE = 'Asia/Bangkok';

/** Calendar year in Asia/Bangkok, whatever the server's time zone (F-035). */
export function businessYear(now: Date = new Date()): number {
  return Number(
    new Intl.DateTimeFormat('en-US', {
      timeZone: BUSINESS_TIME_ZONE,
      year: 'numeric',
    }).format(now),
  );
}

@Injectable()
export class DocumentNoService {
  constructor(
    @Inject(CounterRepository)
    private readonly counterRepository: CounterRepository,
  ) {}

  async generate(type: EDocumentType, now: Date = new Date()): Promise<string> {
    const year = businessYear(now);
    const seq = await this.counterRepository.getNextSequence(`${type}_${year}`);
    const prefix = DOCUMENT_PREFIX[type];

    return `${prefix}${year}${seq.toString().padStart(6, '0')}`;
  }

  async generateTaskNo(workOrderNo: string): Promise<string> {
    const seq = await this.counterRepository.getNextSequence(
      `${ESequenceType.WORK_ORDER_TASK}_${workOrderNo}`,
    );

    return `${workOrderNo}-T${seq.toString().padStart(3, '0')}`;
  }
}
