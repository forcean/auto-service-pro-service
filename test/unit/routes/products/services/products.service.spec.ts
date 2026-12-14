import { Types } from 'mongoose';
import { ProductsService } from 'src/routes/products/services/products.service';
import { EUserRole } from 'src/common/dto/roles.enum';
import { AuthUser } from 'src/types/user.type';

describe('ProductsService.deleteProduct (F-043)', () => {
  const productId = new Types.ObjectId().toString();
  const admin = { publicId: 'u1', role: EUserRole.Admin } as AuthUser;

  const build = (opts: {
    stock?: { quantity: number; reserved: number } | null;
    quotedOn?: Types.ObjectId[];
    openWorkOrder?: boolean;
    openIssue?: boolean;
  }) => {
    const productsRepository = {
      getProductBySku: jest.fn().mockResolvedValue({ id: productId }),
      deleteProductBySku: jest.fn().mockResolvedValue(true),
    };
    const stocksRepository = {
      getByProductId: jest.fn().mockResolvedValue(opts.stock ?? null),
    };
    const quotationRepository = {
      findWorkOrderIdsQuotingProduct: jest
        .fn()
        .mockResolvedValue(opts.quotedOn ?? []),
    };
    const partIssueRepository = {
      hasOpenIssueForProduct: jest
        .fn()
        .mockResolvedValue(opts.openIssue ?? false),
    };
    const workOrderRepository = {
      hasOpenWorkOrder: jest
        .fn()
        .mockResolvedValue(opts.openWorkOrder ?? false),
    };
    const unused = {} as never;
    const service = new ProductsService(
      productsRepository as never,
      unused,
      unused,
      unused,
      unused,
      unused,
      unused,
      unused,
      stocksRepository as never,
      quotationRepository as never,
      partIssueRepository as never,
      workOrderRepository as never,
    );
    return { service, productsRepository };
  };

  it('refuses a product that still has stock', async () => {
    const { service, productsRepository } = build({
      stock: { quantity: 5, reserved: 0 },
    });
    await expect(service.deleteProduct('SKU1', admin)).rejects.toMatchObject({
      status: 409,
    });
    expect(productsRepository.deleteProductBySku).not.toHaveBeenCalled();
  });

  it('refuses a product with reserved stock', async () => {
    const { service } = build({ stock: { quantity: 0, reserved: 2 } });
    await expect(service.deleteProduct('SKU1', admin)).rejects.toMatchObject({
      status: 409,
    });
  });

  it('refuses a product on a quotation of an open work order', async () => {
    const { service } = build({
      quotedOn: [new Types.ObjectId()],
      openWorkOrder: true,
    });
    await expect(service.deleteProduct('SKU1', admin)).rejects.toMatchObject({
      status: 409,
      response: {
        developerMessage:
          'Product is on an open quotation and cannot be deleted',
      },
    });
  });

  it('refuses a product on an open part issue', async () => {
    const { service } = build({ openIssue: true });
    await expect(service.deleteProduct('SKU1', admin)).rejects.toMatchObject({
      status: 409,
      response: {
        developerMessage:
          'Product is on an open part issue and cannot be deleted',
      },
    });
  });

  it('deletes a product with no stock and no open documents', async () => {
    const { service, productsRepository } = build({
      stock: { quantity: 0, reserved: 0 },
      quotedOn: [new Types.ObjectId()],
      openWorkOrder: false,
    });
    await service.deleteProduct('SKU1', admin);
    expect(productsRepository.deleteProductBySku).toHaveBeenCalledWith(
      'SKU1',
      admin,
    );
  });
});
