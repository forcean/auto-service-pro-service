import { WorkOrderPaymentRepository } from 'src/repository/work-order-payment/work-order-payment.repository';

describe('WorkOrderPaymentRepository.allocateAmount', () => {
  it('uses zero for missing legacy allocation fields and protects the full prepayment balance', async () => {
    const lean = jest.fn().mockResolvedValue({ paymentNo: 'PM-1' });
    const findOneAndUpdate = jest.fn().mockReturnValue({ lean });
    const repository = new WorkOrderPaymentRepository({
      findOneAndUpdate,
    } as any);

    await repository.allocateAmount('507f1f77bcf86cd799439011', 25.5);

    const filter = findOneAndUpdate.mock.calls[0][0];
    expect(filter.$expr).toEqual({
      $gte: [
        {
          $subtract: [
            '$amount',
            {
              $add: [
                { $ifNull: ['$allocatedAmount', 0] },
                { $ifNull: ['$refundedAmount', 0] },
                { $ifNull: ['$creditedAmount', 0] },
              ],
            },
          ],
        },
        25.5,
      ],
    });
  });
});
