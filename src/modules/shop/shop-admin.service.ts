import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import { and, count, desc, eq, sql, type SQL } from 'drizzle-orm';

import { DRIZZLE, type Database } from '../../db/client';
import { patients, shopOrderItems, shopOrders } from '../../db/schema';
import { paginate } from '../../common/dto/pagination.dto';
import { AppException, NotFoundAppException } from '../../common/errors/app-exception';
import { assertTransition, type TransitionMap } from '../../common/errors/assert-transition';
import { AuditService } from '../audit/audit.service';
import type { ListShopOrdersQueryDto, UpdateShopOrderStatusDto } from './dto/shop.dto';

const patientName = sql<string>`${patients.firstName} || ' ' || ${patients.lastName}`;

export const ORDER_TRANSITIONS: TransitionMap = {
  pending: ['processing', 'cancelled'],
  processing: ['dispatched', 'cancelled'],
  dispatched: ['delivered'],
};

/** `/admin/shop/orders` - Wellbeing Shop fulfilment: see orders, then move them through dispatch. */
@Injectable()
export class ShopAdminService {
  constructor(
    @Inject(DRIZZLE) private readonly db: Database,
    private readonly audit: AuditService,
  ) {}

  async listOrders(query: ListShopOrdersQueryDto) {
    const where: SQL | undefined = query.status ? eq(shopOrders.status, query.status) : undefined;
    const [items, [{ total }]] = await Promise.all([
      this.db
        .select({ order: shopOrders, patientName })
        .from(shopOrders)
        .innerJoin(patients, eq(shopOrders.patientId, patients.id))
        .where(where)
        .orderBy(desc(shopOrders.createdAt))
        .limit(query.pageSize)
        .offset((query.page - 1) * query.pageSize),
      this.db.select({ total: count() }).from(shopOrders).where(where),
    ]);
    return paginate(
      items.map(({ order, patientName: name }) => ({ ...order, patientName: name })),
      total,
      query.page,
      query.pageSize,
    );
  }

  async getOrder(id: string) {
    const [row] = await this.db
      .select({ order: shopOrders, patientName })
      .from(shopOrders)
      .innerJoin(patients, eq(shopOrders.patientId, patients.id))
      .where(eq(shopOrders.id, id));
    if (!row) throw new NotFoundAppException('Order');
    const items = await this.db.select().from(shopOrderItems).where(eq(shopOrderItems.orderId, id));
    return { ...row.order, patientName: row.patientName, items };
  }

  async updateStatus(staffId: string, id: string, input: UpdateShopOrderStatusDto) {
    const [order] = await this.db.select().from(shopOrders).where(eq(shopOrders.id, id));
    if (!order) throw new NotFoundAppException('Order');
    assertTransition(ORDER_TRANSITIONS, order.status, input.status, 'ORDER_STATUS_NOT_ALLOWED');

    const [updated] = await this.db
      .update(shopOrders)
      .set({ status: input.status, updatedAt: new Date() })
      // Conditional on the status read above, so two staff can't move the same order at once
      .where(and(eq(shopOrders.id, id), eq(shopOrders.status, order.status)))
      .returning();
    if (!updated) {
      throw new AppException('ORDER_CHANGED', 'Someone else updated this order. Reload it and try again.', HttpStatus.CONFLICT);
    }

    await this.audit.record({
      actorType: 'staff',
      actorId: staffId,
      action: 'admin_action',
      resourceType: 'shop_order',
      resourceId: id,
      metadata: { from: order.status, to: input.status },
    });
    return updated;
  }
}
