import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import { and, asc, count, desc, eq, sql, type SQL } from 'drizzle-orm';

import { DRIZZLE, type Database } from '../../db/client';
import { patients, shopOrderItems, shopOrders, shopProducts, shopReturns } from '../../db/schema';
import { paginate } from '../../common/dto/pagination.dto';
import { AppException, NotFoundAppException } from '../../common/errors/app-exception';
import { assertTransition, type TransitionMap } from '../../common/errors/assert-transition';
import { AuditService } from '../audit/audit.service';
import { PatientNotificationsService } from '../patient-notifications/patient-notifications.service';
import { PatientEmailService } from '../patient-preferences/patient-email.service';
import type {
  CreateShopProductDto,
  ListShopOrdersQueryDto,
  ListShopProductsQueryDto,
  ListShopReturnsQueryDto,
  UpdateShopOrderStatusDto,
  UpdateShopProductDto,
  UpdateShopReturnDto,
} from './dto/shop.dto';
import { returnColumns } from './shop.service';
import { StripeService, stripeIdempotencyKey } from './stripe.service';

const patientName = sql<string>`${patients.firstName} || ' ' || ${patients.lastName}`;

/**
 * Staff move paid orders on. `pending` (awaiting payment) only becomes `processing` when Stripe
 * confirms the payment, so staff can't dispatch an unpaid order.
 */
export const ORDER_TRANSITIONS: TransitionMap = {
  pending: ['cancelled'],
  processing: ['dispatched', 'cancelled'],
  dispatched: ['delivered'],
};

export const RETURN_TRANSITIONS: TransitionMap = {
  submitted: ['approved', 'rejected'],
  approved: ['refunded', 'rejected'],
};


const slugify = (value: string) =>
  value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');

/** `/admin/shop` - Wellbeing Shop catalogue, fulfilment and returns. */
@Injectable()
export class ShopAdminService {
  constructor(
    @Inject(DRIZZLE) private readonly db: Database,
    private readonly audit: AuditService,
    private readonly stripe: StripeService,
    private readonly emails: PatientEmailService,
    private readonly notifications: PatientNotificationsService,
  ) {}

  private orderPath(orderId: string) {
    return `/portal/services/wellbeing/shop/orders/${orderId}`;
  }

  /** Tells the patient about their order in-app and by email, if they leave order updates on. */
  private async tellPatient(
    order: { id: string; patientId: string; orderNumber: string },
    status: 'dispatched' | 'delivered' | 'cancelled' | 'refunded',
    refunded = false,
  ) {
    const number = order.orderNumber;
    const body = {
      dispatched: `Your order ${number} is on its way.`,
      delivered: `Your order ${number} has been delivered.`,
      cancelled: `Your order ${number} has been cancelled.${refunded ? ' Your payment has been refunded to the card you paid with.' : ''}`,
      refunded: `We've refunded your return for order ${number} to the card you paid with.`,
    }[status];
    await this.notifications.notify({
      patientId: order.patientId,
      kind: 'order',
      category: 'orderUpdates',
      body,
      highlights: [number],
      actionLabel: 'View order',
      actionTarget: 'order',
      actionRef: order.id,
    });
    await this.emails.send(order.patientId, {
      template: 'patient.order_update',
      data: { orderNumber: number, status, refunded, path: this.orderPath(order.id) },
    });
  }

  private record(staffId: string, resourceType: string, resourceId: string, metadata: Record<string, unknown>) {
    return this.audit.record({ actorType: 'staff', actorId: staffId, action: 'admin_action', resourceType, resourceId, metadata });
  }

  // --- Orders ---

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

  /** Dispatches (with tracking), delivers or cancels an order. Cancelling a paid order refunds what's left of it. */
  async updateStatus(staffId: string, id: string, input: UpdateShopOrderStatusDto) {
    const [order] = await this.db.select().from(shopOrders).where(eq(shopOrders.id, id));
    if (!order) throw new NotFoundAppException('Order');
    assertTransition(ORDER_TRANSITIONS, order.status, input.status, 'ORDER_STATUS_NOT_ALLOWED');

    const now = new Date();
    const refundPence = input.status === 'cancelled' && order.paymentStatus === 'paid' ? order.totalPence - order.refundedPence : 0;

    const [updated] = await this.db
      .update(shopOrders)
      .set({
        status: input.status,
        ...(input.status === 'dispatched' && {
          dispatchedAt: now,
          trackingCarrier: input.trackingCarrier ?? null,
          trackingNumber: input.trackingNumber ?? null,
        }),
        ...(input.status === 'delivered' && { deliveredAt: now }),
        ...(input.status === 'cancelled' && { cancelledAt: now }),
        // An unpaid order that is cancelled was abandoned at the payment page
        ...(input.status === 'cancelled' && order.paymentStatus === 'pending' && { paymentStatus: 'expired' }),
        updatedAt: now,
      })
      // Conditional on the status read above, so two staff can't move the same order at once
      .where(and(eq(shopOrders.id, id), eq(shopOrders.status, order.status)))
      .returning();
    if (!updated) {
      throw new AppException('ORDER_CHANGED', 'Someone else updated this order. Reload it and try again.', HttpStatus.CONFLICT);
    }

    let result = updated;
    if (refundPence > 0 && order.paymentReference) {
      await this.stripe.refund(order.paymentReference, refundPence, stripeIdempotencyKey('refund', 'shop-order-cancel', order.id));
      [result] = await this.db
        .update(shopOrders)
        .set({ paymentStatus: 'refunded', refundedPence: order.totalPence, updatedAt: new Date() })
        .where(eq(shopOrders.id, id))
        .returning();
    }

    await this.record(staffId, 'shop_order', id, { from: order.status, to: input.status, refundedPence: refundPence });
    // An order abandoned at the payment page was never placed, so there's nothing to tell the patient
    if (input.status !== 'cancelled' || order.paymentStatus !== 'pending') {
      await this.tellPatient(order, input.status, refundPence > 0);
    }
    return result;
  }

  // --- Catalogue ---

  async listProducts(query: ListShopProductsQueryDto) {
    const conditions: SQL[] = [];
    if (query.category) conditions.push(eq(shopProducts.category, query.category));
    if (query.active) conditions.push(eq(shopProducts.isActive, query.active === 'true'));
    const where = conditions.length > 0 ? and(...conditions) : undefined;
    const [items, [{ total }]] = await Promise.all([
      this.db
        .select()
        .from(shopProducts)
        .where(where)
        .orderBy(asc(shopProducts.name))
        .limit(query.pageSize)
        .offset((query.page - 1) * query.pageSize),
      this.db.select({ total: count() }).from(shopProducts).where(where),
    ]);
    return paginate(items, total, query.page, query.pageSize);
  }

  async getProduct(id: string) {
    const [product] = await this.db.select().from(shopProducts).where(eq(shopProducts.id, id));
    if (!product) throw new NotFoundAppException('Product');
    return product;
  }

  private async assertSkuFree(sku: string, exceptId?: string) {
    const [clash] = await this.db.select({ id: shopProducts.id }).from(shopProducts).where(eq(shopProducts.sku, sku));
    if (clash && clash.id !== exceptId) {
      throw new AppException('SKU_TAKEN', `Another product already uses SKU ${sku}.`, HttpStatus.CONFLICT);
    }
  }

  async createProduct(staffId: string, input: CreateShopProductDto) {
    await this.assertSkuFree(input.sku);
    const [product] = await this.db
      .insert(shopProducts)
      .values({ ...input, slug: slugify(`${input.name}-${input.sku}`), isPrescription: false })
      .returning();
    await this.record(staffId, 'shop_product', product.id, { event: 'created', sku: product.sku });
    return product;
  }

  async updateProduct(staffId: string, id: string, input: UpdateShopProductDto) {
    const existing = await this.getProduct(id);
    if (input.sku && input.sku !== existing.sku) await this.assertSkuFree(input.sku, id);
    const name = input.name ?? existing.name;
    const sku = input.sku ?? existing.sku;
    const [product] = await this.db
      .update(shopProducts)
      .set({
        ...input,
        ...((input.name || input.sku) && { slug: slugify(`${name}-${sku}`) }),
        updatedAt: new Date(),
      })
      .where(eq(shopProducts.id, id))
      .returning();
    await this.record(staffId, 'shop_product', id, { event: 'updated', fields: Object.keys(input) });
    return product;
  }

  // --- Returns ---

  /** Waiting returns first, oldest first */
  async listReturns(query: ListShopReturnsQueryDto) {
    const where: SQL | undefined = query.status ? eq(shopReturns.status, query.status) : undefined;
    const [items, [{ total }]] = await Promise.all([
      this.db
        .select({
          ...returnColumns,
          hasPhoto: sql<boolean>`${shopReturns.photo} is not null`,
          orderNumber: shopOrders.orderNumber,
          patientName,
        })
        .from(shopReturns)
        .innerJoin(shopOrders, eq(shopReturns.orderId, shopOrders.id))
        .innerJoin(patients, eq(shopReturns.patientId, patients.id))
        .where(where)
        .orderBy(sql`${shopReturns.status} <> 'submitted'`, asc(shopReturns.createdAt))
        .limit(query.pageSize)
        .offset((query.page - 1) * query.pageSize),
      this.db.select({ total: count() }).from(shopReturns).where(where),
    ]);
    return paginate(items, total, query.page, query.pageSize);
  }

  async getReturn(id: string) {
    const [found] = await this.db
      .select({ ...returnColumns, hasPhoto: sql<boolean>`${shopReturns.photo} is not null`, orderNumber: shopOrders.orderNumber })
      .from(shopReturns)
      .innerJoin(shopOrders, eq(shopReturns.orderId, shopOrders.id))
      .where(eq(shopReturns.id, id));
    if (!found) throw new NotFoundAppException('Return request');
    return found;
  }

  async getReturnPhoto(id: string) {
    const [found] = await this.db
      .select({ photo: shopReturns.photo, contentType: shopReturns.photoContentType })
      .from(shopReturns)
      .where(eq(shopReturns.id, id));
    if (!found?.photo || !found.contentType) throw new NotFoundAppException('Return photo');
    return { image: found.photo, contentType: found.contentType };
  }

  /** Approves or rejects a return, or refunds an approved one to the card through Stripe. */
  async updateReturn(staffId: string, id: string, input: UpdateShopReturnDto) {
    const request = await this.getReturn(id);
    assertTransition(RETURN_TRANSITIONS, request.status, input.status, 'RETURN_STATUS_NOT_ALLOWED');

    let refundPence = 0;
    if (input.status === 'refunded') {
      const [order] = await this.db.select().from(shopOrders).where(eq(shopOrders.id, request.orderId));
      if (!order?.paymentReference) {
        throw new AppException('ORDER_NOT_PAID', 'This order has no card payment to refund.', HttpStatus.CONFLICT);
      }
      const itemsPence = request.items.reduce((sum, item) => sum + item.unitPricePence * item.quantity, 0);
      refundPence = input.refundAmountPence ?? itemsPence;
      const refundable = order.totalPence - order.refundedPence;
      if (refundPence > refundable) {
        throw new AppException('REFUND_TOO_HIGH', `At most £${(refundable / 100).toFixed(2)} can still be refunded.`, HttpStatus.CONFLICT);
      }
      await this.stripe.refund(order.paymentReference, refundPence, stripeIdempotencyKey('refund', 'shop-return', request.id));
      const refundedPence = order.refundedPence + refundPence;
      await this.db
        .update(shopOrders)
        .set({
          refundedPence,
          paymentStatus: refundedPence >= order.totalPence ? 'refunded' : 'partially_refunded',
          updatedAt: new Date(),
        })
        .where(eq(shopOrders.id, order.id));
    }

    const [updated] = await this.db
      .update(shopReturns)
      .set({
        status: input.status,
        ...(refundPence > 0 && { refundedPence: refundPence }),
        ...(input.staffNote !== undefined && { staffNote: input.staffNote }),
        updatedAt: new Date(),
      })
      .where(and(eq(shopReturns.id, id), eq(shopReturns.status, request.status)))
      .returning(returnColumns);
    if (!updated) {
      throw new AppException('RETURN_CHANGED', 'Someone else updated this return. Reload it and try again.', HttpStatus.CONFLICT);
    }

    await this.record(staffId, 'shop_return', id, { from: request.status, to: input.status, refundedPence: refundPence });
    if (refundPence > 0) {
      const [order] = await this.db
        .select({ id: shopOrders.id, patientId: shopOrders.patientId, orderNumber: shopOrders.orderNumber })
        .from(shopOrders)
        .where(eq(shopOrders.id, request.orderId));
      if (order) await this.tellPatient(order, 'refunded');
    }
    return updated;
  }
}
