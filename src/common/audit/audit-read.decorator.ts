import { SetMetadata } from '@nestjs/common';

export const AUDIT_READ_KEY = 'auditRead';

/**
 * Records successful and failed reads of this route in the audit log. Used
 * for full customer records and vehicle documents (owner decision D8); other
 * reads are not logged.
 */
export const AuditRead = () => SetMetadata(AUDIT_READ_KEY, true);
