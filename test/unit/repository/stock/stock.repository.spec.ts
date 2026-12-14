import { StocksRepository } from 'src/repository/stock/stock.repository';

describe('StocksRepository guarded primitives (F-013)', () => {
  const user = { publicId: 'staff-1' } as never;
  const productId = '507f1f77bcf86cd799439011';

  function repositoryWith(result: unknown) {
    const lean = jest.fn().mockResolvedValue(result);
    const findOneAndUpdate = jest.fn().mockReturnValue({ lean });
    const repository = new StocksRepository({ findOneAndUpdate } as never);
    return { repository, findOneAndUpdate };
  }

  const availableGuard = (quantity: number) => ({
    $expr: {
      $gte: [
        { $subtract: ['$quantity', { $ifNull: ['$reserved', 0] }] },
        quantity,
      ],
    },
  });

  it('reserves only when enough stock is unreserved, in the same update', async () => {
    const { repository, findOneAndUpdate } = repositoryWith({
      quantity: 5,
      reserved: 5,
    });

    await expect(
      repository.increaseReserved(productId, 2, user),
    ).resolves.toEqual({ quantity: 5, reserved: 5 });

    const [filter, update, options] = findOneAndUpdate.mock.calls[0];
    expect(filter).toMatchObject(availableGuard(2));
    expect(update).toMatchObject({ $inc: { reserved: 2 } });
    expect(options).toMatchObject({ new: true });
  });

  it('reports a refused reservation as null', async () => {
    const { repository } = repositoryWith(null);
    await expect(
      repository.increaseReserved(productId, 2, user),
    ).resolves.toBeNull();
  });

  it('never lets a direct issue eat into reservations', async () => {
    const { repository, findOneAndUpdate } = repositoryWith(null);

    await repository.decreaseStock(productId, 3, user);

    expect(findOneAndUpdate.mock.calls[0][0]).toMatchObject(availableGuard(3));
  });

  it('releases and consumes only what is reserved', async () => {
    const { repository, findOneAndUpdate } = repositoryWith(null);

    await repository.decreaseReserved(productId, 2, user);
    await repository.consumeReservedStock(productId, 2, user);

    expect(findOneAndUpdate.mock.calls[0][0]).toMatchObject({
      reserved: { $gte: 2 },
    });
    expect(findOneAndUpdate.mock.calls[1][0]).toMatchObject({
      quantity: { $gte: 2 },
      reserved: { $gte: 2 },
    });
    expect(findOneAndUpdate.mock.calls[1][1]).toMatchObject({
      $inc: { quantity: -2, reserved: -2 },
    });
  });

  it('keeps a counted quantity at or above the reservations', async () => {
    const { repository, findOneAndUpdate } = repositoryWith(null);

    await repository.setCountedQuantity(productId, 4, user);

    const [filter, , options] = findOneAndUpdate.mock.calls[0];
    expect(filter).toMatchObject({
      $expr: { $lte: [{ $ifNull: ['$reserved', 0] }, 4] },
    });
    expect(options).toMatchObject({ new: false });
  });
});
