import { Inject, Injectable } from '@nestjs/common';
import { Types } from 'mongoose';

import { BusinessException } from 'src/common/exceptions/business.exception';
import { CustomerCrmRepository } from 'src/repository/customer-crm/customer-crm.repository';
import { CustomerCrmListQueryDto } from '../dtos/customer-crm.dto';
import { canSearchCustomersByPhone } from 'src/common/privacy/customer-data.util';

@Injectable()
export class CustomerCrmService {
  constructor(
    @Inject(CustomerCrmRepository)
    private readonly customerCrmRepository: CustomerCrmRepository,
  ) {}

  findCustomers(query: CustomerCrmListQueryDto, role: string) {
    return this.customerCrmRepository.findCustomers({
      ...query,
      allowPhoneSearch: canSearchCustomersByPhone(role),
    });
  }

  async findCustomerDetail(customerId: string) {
    if (!Types.ObjectId.isValid(customerId)) {
      throw new BusinessException('4001', 'Invalid customer id');
    }
    const detail =
      await this.customerCrmRepository.findCustomerDetail(customerId);
    if (!detail) {
      throw new BusinessException('4040', 'Customer not found');
    }
    return detail;
  }
}
