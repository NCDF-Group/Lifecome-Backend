import { HttpStatus, Inject, Injectable, Logger } from '@nestjs/common';
import { and, desc, eq, getTableColumns, ilike, inArray, ne, notInArray, sql, type SQL } from 'drizzle-orm';
import { customAlphabet } from 'nanoid';
import type Stripe from 'stripe';

import { AppConfigService } from '../../common/config/configuration';
import { AppException, NotFoundAppException } from '../../common/errors/app-exception';
import { matchesImageType } from '../../common/images/image-type';
import { MAX_AVATAR_BYTES } from '../../common/dto/avatar.dto';
import { DRIZZLE, type Database } from '../../db/client';
import { shopBasketItems, shopBaskets, shopOrderItems, shopOrders, shopProducts, shopReturns } from '../../db/schema';
import { PatientService } from '../patient/patient.service';
import { PaymentMethodsService } from '../payment-methods/payment-methods.service';
import {
  SHOP_CATEGORIES,
  type AddBasketItemDto,
  type CheckoutOrderDto,
  type CreateShopReturnDto,
  type ListProductsQueryDto,
} from './dto/shop.dto';
import { StripeService, paymentIntentIdOf, receiptUrlOf } from './stripe.service';

const nanoidRef = customAlphabet('0123456789ABCDEFGHJKLMNPQRSTUVWXYZ', 6);

/** Where the shop lives in the patient web app; Stripe returns the patient here */
export const SHOP_APP_PATH = '/portal/services/wellbeing/shop';

/** Free delivery on orders of £40 or more, otherwise £3.95 standard delivery */
const FREE_DELIVERY_FROM_PENCE = 4000;
const STANDARD_DELIVERY_PENCE = 395;

/** Orders still being paid for, or abandoned at the payment page, aren't shown in "My orders" */
const UNPLACED_PAYMENT_STATUSES = ['pending', 'expired'];
/** Payment states an order can be returned from */
const RETURNABLE_PAYMENT_STATUSES = ['paid', 'partially_refunded'];

const pounds = (pence: number) => `£${(pence / 100).toFixed(2)}`;

const allReturnColumns = getTableColumns(shopReturns);
/** Every return column except the photo bytes, which are only served to staff on their own */
export const returnColumns = Object.fromEntries(
  Object.entries(allReturnColumns).filter(([key]) => key !== 'photo'),
) as Omit<typeof allReturnColumns, 'photo'>;

export type ShopReturnView = Omit<typeof shopReturns.$inferSelect, 'photo'> & { hasPhoto: boolean };

@Injectable()
export class ShopService {
  private readonly logger = new Logger(ShopService.name);

  constructor(
    @Inject(DRIZZLE) private readonly db: Database,
    private readonly patients: PatientService,
    private readonly stripe: StripeService,
    private readonly config: AppConfigService,
    private readonly paymentMethods: PaymentMethodsService,
  ) {}

  // --- Catalogue ---

  /** Products staff have added and made active. Prescription medicines never go through the shop. */
  async listProducts(query: ListProductsQueryDto) {
    const conditions = [eq(shopProducts.isActive, true), eq(shopProducts.isPrescription, false)];
    if (query.category) conditions.push(eq(shopProducts.category, query.category));
    if (query.search) conditions.push(ilike(shopProducts.name, `%${query.search.replace(/[%_\\]/g, '\\$&')}%`));

    return this.db
      .select()
      .from(shopProducts)
      .where(and(...conditions))
      .orderBy(shopProducts.name);
  }

  async getProductById(id: string) {
    const [product] = await this.db.select().from(shopProducts).where(eq(shopProducts.id, id));
    if (!product || !product.isActive || product.isPrescription) {
      throw new NotFoundAppException('Product');
    }
    return product;
  }

  listCategories() {
    return SHOP_CATEGORIES;
  }

  // --- Persistent basket ---

  async getOrCreateBasket(patientId: string) {
    const [existing] = await this.db.select().from(shopBaskets).where(eq(shopBaskets.patientId, patientId));
    if (existing) return existing;

    const [created] = await this.db.insert(shopBaskets).values({ patientId }).returning();
    return created;
  }

  async getBasket(accountId: string) {
    const patient = await this.patients.requireProfile(accountId);
    const basket = await this.getOrCreateBasket(patient.id);

    const items = await this.db
      .select({
        id: shopBasketItems.id,
        productId: shopProducts.id,
        name: shopProducts.name,
        sku: shopProducts.sku,
        packSize: shopProducts.packSize,
        productType: shopProducts.productType,
        pricePence: shopProducts.pricePence,
        imageUrl: shopProducts.imageUrl,
        stockQuantity: shopProducts.stockQuantity,
        isActive: shopProducts.isActive,
        quantity: shopBasketItems.quantity,
      })
      .from(shopBasketItems)
      .innerJoin(shopProducts, eq(shopBasketItems.productId, shopProducts.id))
      .where(eq(shopBasketItems.basketId, basket.id))
      .orderBy(shopProducts.name);

    const subtotalPence = items.reduce((sum, item) => sum + item.pricePence * item.quantity, 0);
    const deliveryPence = subtotalPence === 0 || subtotalPence >= FREE_DELIVERY_FROM_PENCE ? 0 : STANDARD_DELIVERY_PENCE;
    const totalPence = subtotalPence + deliveryPence;

    return {
      basketId: basket.id,
      items: items.map((item) => ({ ...item, available: item.isActive && item.stockQuantity >= item.quantity })),
      itemCount: items.reduce((count, item) => count + item.quantity, 0),
      subtotalPence,
      subtotalFormatted: pounds(subtotalPence),
      deliveryPence,
      deliveryFormatted: deliveryPence === 0 ? 'Free' : pounds(deliveryPence),
      freeDeliveryFromPence: FREE_DELIVERY_FROM_PENCE,
      totalPence,
      totalFormatted: pounds(totalPence),
      currency: 'GBP',
    };
  }

  private assertInStock(product: { name: string; stockQuantity: number }, quantity: number) {
    if (product.stockQuantity <= 0) {
      throw new AppException('OUT_OF_STOCK', `${product.name} is out of stock.`, HttpStatus.CONFLICT);
    }
    if (quantity > product.stockQuantity) {
      throw new AppException(
        'NOT_ENOUGH_STOCK',
        `Only ${product.stockQuantity} of ${product.name} ${product.stockQuantity === 1 ? 'is' : 'are'} available.`,
        HttpStatus.CONFLICT,
      );
    }
  }

  async addItemToBasket(accountId: string, input: AddBasketItemDto) {
    const patient = await this.patients.requireProfile(accountId);
    const basket = await this.getOrCreateBasket(patient.id);
    const product = await this.getProductById(input.productId);

    const [existingItem] = await this.db
      .select()
      .from(shopBasketItems)
      .where(and(eq(shopBasketItems.basketId, basket.id), eq(shopBasketItems.productId, product.id)));

    const quantity = (existingItem?.quantity ?? 0) + input.quantity;
    this.assertInStock(product, quantity);

    if (existingItem) {
      await this.db
        .update(shopBasketItems)
        .set({ quantity, updatedAt: new Date() })
        .where(eq(shopBasketItems.id, existingItem.id));
    } else {
      await this.db.insert(shopBasketItems).values({ basketId: basket.id, productId: product.id, quantity });
    }

    return this.getBasket(accountId);
  }

  async updateItemQuantity(accountId: string, productId: string, quantity: number) {
    if (quantity <= 0) return this.removeItemFromBasket(accountId, productId);

    const patient = await this.patients.requireProfile(accountId);
    const basket = await this.getOrCreateBasket(patient.id);
    this.assertInStock(await this.getProductById(productId), quantity);

    await this.db
      .update(shopBasketItems)
      .set({ quantity, updatedAt: new Date() })
      .where(and(eq(shopBasketItems.basketId, basket.id), eq(shopBasketItems.productId, productId)));

    return this.getBasket(accountId);
  }

  async removeItemFromBasket(accountId: string, productId: string) {
    const patient = await this.patients.requireProfile(accountId);
    const basket = await this.getOrCreateBasket(patient.id);

    await this.db
      .delete(shopBasketItems)
      .where(and(eq(shopBasketItems.basketId, basket.id), eq(shopBasketItems.productId, productId)));

    return this.getBasket(accountId);
  }

  async clearBasket(accountId: string) {
    const patient = await this.patients.requireProfile(accountId);
    const basket = await this.getOrCreateBasket(patient.id);

    await this.db.delete(shopBasketItems).where(eq(shopBasketItems.basketId, basket.id));
    return this.getBasket(accountId);
  }

  // --- Checkout and payment ---

  /**
   * Saves the order as awaiting payment and opens a Stripe Checkout page for it. The order is only
   * paid, and the basket emptied, once Stripe confirms the payment (webhook or `confirmPayment`).
   */
  async checkout(accountId: string, input: CheckoutOrderDto) {
    if (!this.stripe.isConfigured) {
      throw new AppException(
        'PAYMENTS_UNAVAILABLE',
        "Card payments aren't available yet, so your order hasn't been placed.",
        HttpStatus.SERVICE_UNAVAILABLE,
      );
    }
    const patient = await this.patients.requireProfile(accountId);
    const basket = await this.getBasket(accountId);

    if (basket.items.length === 0) {
      throw new AppException('BASKET_EMPTY', 'Your basket is empty. Add products before checking out.', HttpStatus.BAD_REQUEST);
    }
    for (const item of basket.items) {
      if (!item.isActive) {
        throw new AppException('PRODUCT_UNAVAILABLE', `${item.name} is no longer available. Remove it to continue.`, HttpStatus.CONFLICT);
      }
      this.assertInStock(item, item.quantity);
    }

    await this.abandonUnpaidOrders(patient.id);

    const order = await this.db.transaction(async (tx) => {
      const [created] = await tx
        .insert(shopOrders)
        .values({
          orderNumber: `LC-SHOP-${nanoidRef()}`,
          patientId: patient.id,
          subtotalPence: basket.subtotalPence,
          deliveryPence: basket.deliveryPence,
          totalPence: basket.totalPence,
          currency: 'GBP',
          status: 'pending',
          paymentStatus: 'pending',
          contactEmail: input.contactEmail,
          shippingAddress: input.shippingAddress,
        })
        .returning();
      await tx.insert(shopOrderItems).values(
        basket.items.map((item) => ({
          orderId: created.id,
          productId: item.productId,
          productName: item.name,
          quantity: item.quantity,
          unitPricePence: item.pricePence,
          totalPricePence: item.pricePence * item.quantity,
        })),
      );
      return created;
    });

    const appUrl = this.config.patientAppUrl;
    // Lets Stripe's page offer the patient's saved cards, and save this one if they choose
    const customerId = await this.paymentMethods.checkoutCustomerFor(patient, input.contactEmail);
    let session: Stripe.Checkout.Session;
    try {
      session = await this.stripe.createCheckoutSession({
        orderId: order.id,
        orderNumber: order.orderNumber,
        lines: [
          ...basket.items.map((item) => ({ name: item.name, unitAmountPence: item.pricePence, quantity: item.quantity })),
          ...(basket.deliveryPence > 0 ? [{ name: 'Standard delivery', unitAmountPence: basket.deliveryPence, quantity: 1 }] : []),
        ],
        customerEmail: input.contactEmail,
        customerId,
        successUrl: `${appUrl}${SHOP_APP_PATH}/orders/${order.id}/confirmed?session_id={CHECKOUT_SESSION_ID}`,
        cancelUrl: `${appUrl}${SHOP_APP_PATH}/checkout?step=3&payment=cancelled`,
      });
    } catch (cause) {
      this.logger.error({ err: cause, orderId: order.id }, 'Could not start Stripe Checkout');
      await this.db
        .update(shopOrders)
        .set({ status: 'cancelled', paymentStatus: 'expired', cancelledAt: new Date(), updatedAt: new Date() })
        .where(eq(shopOrders.id, order.id));
      throw new AppException('PAYMENT_START_FAILED', "We couldn't open the payment page. Please try again.", HttpStatus.BAD_GATEWAY);
    }

    await this.db
      .update(shopOrders)
      .set({ stripeCheckoutSessionId: session.id, updatedAt: new Date() })
      .where(eq(shopOrders.id, order.id));

    return {
      order: { id: order.id, orderNumber: order.orderNumber, totalPence: order.totalPence },
      checkoutUrl: session.url,
    };
  }

  /** Earlier checkouts the patient left at the payment page; their pages are closed so only one can be paid */
  private async abandonUnpaidOrders(patientId: string) {
    const unpaid = await this.db
      .update(shopOrders)
      .set({ status: 'cancelled', paymentStatus: 'expired', cancelledAt: new Date(), updatedAt: new Date() })
      .where(and(eq(shopOrders.patientId, patientId), eq(shopOrders.paymentStatus, 'pending')))
      .returning({ sessionId: shopOrders.stripeCheckoutSessionId });
    for (const { sessionId } of unpaid) {
      if (!sessionId) continue;
      // Already expired or paid sessions can't be expired; a late payment is still honoured by markPaid
      await this.stripe.expireSession(sessionId).catch(() => undefined);
    }
  }

  /** Called when the patient comes back from Stripe, in case the webhook hasn't arrived yet. */
  async confirmPayment(accountId: string, orderId: string) {
    const order = await this.getOwnOrder(accountId, orderId);
    if (UNPLACED_PAYMENT_STATUSES.includes(order.paymentStatus) && order.stripeCheckoutSessionId) {
      const session = await this.stripe.retrieveSession(order.stripeCheckoutSessionId);
      if (session.payment_status === 'paid') await this.markPaid(session);
    }
    return this.getOrderById(accountId, orderId);
  }

  async handleWebhookEvent(event: Stripe.Event) {
    switch (event.type) {
      case 'checkout.session.completed':
      case 'checkout.session.async_payment_succeeded': {
        const session = event.data.object;
        if (session.payment_status !== 'paid') return;
        // Re-read with the charge expanded, for the receipt link
        await this.markPaid(await this.stripe.retrieveSession(session.id));
        return;
      }
      case 'checkout.session.expired':
      case 'checkout.session.async_payment_failed':
        await this.markExpired(event.data.object);
        return;
      default:
        return;
    }
  }

  /** Marks the order paid and ready to dispatch, takes the items out of stock and empties the basket. Safe to repeat. */
  async markPaid(session: Stripe.Checkout.Session) {
    const orderId = session.metadata?.orderId ?? session.client_reference_id;
    if (!orderId) return;
    const [order] = await this.db.select().from(shopOrders).where(eq(shopOrders.id, orderId));
    if (!order) return;
    if (session.amount_total !== order.totalPence || session.currency !== 'gbp') {
      this.logger.error({ orderId, paid: session.amount_total, expected: order.totalPence }, 'Stripe amount does not match the order');
      return;
    }

    await this.db.transaction(async (tx) => {
      const now = new Date();
      // A payment made on a page we had already closed is still honoured
      const [paid] = await tx
        .update(shopOrders)
        .set({
          status: 'processing',
          paymentStatus: 'paid',
          paymentReference: paymentIntentIdOf(session),
          receiptUrl: receiptUrlOf(session),
          paidAt: now,
          cancelledAt: null,
          updatedAt: now,
        })
        .where(and(eq(shopOrders.id, orderId), inArray(shopOrders.paymentStatus, UNPLACED_PAYMENT_STATUSES)))
        .returning();
      if (!paid) return;

      const items = await tx.select().from(shopOrderItems).where(eq(shopOrderItems.orderId, orderId));
      for (const item of items) {
        await tx
          .update(shopProducts)
          .set({ stockQuantity: sql`greatest(${shopProducts.stockQuantity} - ${item.quantity}, 0)`, updatedAt: now })
          .where(eq(shopProducts.id, item.productId));
      }
      const [basket] = await tx.select().from(shopBaskets).where(eq(shopBaskets.patientId, paid.patientId));
      if (basket && items.length > 0) {
        await tx.delete(shopBasketItems).where(
          and(
            eq(shopBasketItems.basketId, basket.id),
            inArray(
              shopBasketItems.productId,
              items.map((item) => item.productId),
            ),
          ),
        );
      }
    });
  }

  private async markExpired(session: Stripe.Checkout.Session) {
    const orderId = session.metadata?.orderId ?? session.client_reference_id;
    if (!orderId) return;
    await this.db
      .update(shopOrders)
      .set({ status: 'cancelled', paymentStatus: 'expired', cancelledAt: new Date(), updatedAt: new Date() })
      .where(and(eq(shopOrders.id, orderId), eq(shopOrders.paymentStatus, 'pending')));
  }

  // --- Orders ---

  private async getOwnOrder(accountId: string, id: string) {
    const patient = await this.patients.requireProfile(accountId);
    const [order] = await this.db
      .select()
      .from(shopOrders)
      .where(and(eq(shopOrders.id, id), eq(shopOrders.patientId, patient.id)));
    if (!order) throw new NotFoundAppException('Order');
    return order;
  }

  /** Placed orders, newest first, each with its items */
  async listOrders(accountId: string) {
    const patient = await this.patients.getByUserAccountId(accountId);
    if (!patient) return [];
    const orders = await this.db
      .select()
      .from(shopOrders)
      .where(and(eq(shopOrders.patientId, patient.id), notInArray(shopOrders.paymentStatus, UNPLACED_PAYMENT_STATUSES)))
      .orderBy(desc(shopOrders.createdAt));
    if (orders.length === 0) return [];

    const items = await this.db
      .select()
      .from(shopOrderItems)
      .where(
        inArray(
          shopOrderItems.orderId,
          orders.map((order) => order.id),
        ),
      );
    return orders.map((order) => ({ ...order, items: items.filter((item) => item.orderId === order.id) }));
  }

  /** The order, its items with product images, and any return requests made for it */
  async getOrderById(accountId: string, id: string) {
    const order = await this.getOwnOrder(accountId, id);
    const [items, returns] = await Promise.all([
      this.db
        .select({ ...getTableColumns(shopOrderItems), imageUrl: shopProducts.imageUrl, packSize: shopProducts.packSize })
        .from(shopOrderItems)
        .innerJoin(shopProducts, eq(shopOrderItems.productId, shopProducts.id))
        .where(eq(shopOrderItems.orderId, order.id)),
      this.listReturnsFor(eq(shopReturns.orderId, order.id)),
    ]);
    return { ...order, items, returns };
  }

  // --- Returns ---

  private async listReturnsFor(where: SQL | undefined): Promise<ShopReturnView[]> {
    const rows = await this.db
      .select({ ...returnColumns, hasPhoto: sql<boolean>`${shopReturns.photo} is not null` })
      .from(shopReturns)
      .where(where)
      .orderBy(desc(shopReturns.createdAt));
    return rows;
  }

  /** Asks to return items from a dispatched or delivered order. Staff review it under the shop terms. */
  async createReturn(accountId: string, orderId: string, input: CreateShopReturnDto) {
    const order = await this.getOwnOrder(accountId, orderId);
    if (!RETURNABLE_PAYMENT_STATUSES.includes(order.paymentStatus) || !['dispatched', 'delivered'].includes(order.status)) {
      throw new AppException(
        'ORDER_NOT_RETURNABLE',
        'Items can be returned once your order has been dispatched.',
        HttpStatus.CONFLICT,
      );
    }

    const [orderItems, earlier] = await Promise.all([
      this.db.select().from(shopOrderItems).where(eq(shopOrderItems.orderId, order.id)),
      this.db
        .select({ items: shopReturns.items })
        .from(shopReturns)
        .where(and(eq(shopReturns.orderId, order.id), ne(shopReturns.status, 'rejected'))),
    ]);
    const alreadyReturned = new Map<string, number>();
    for (const row of earlier) {
      for (const item of row.items) alreadyReturned.set(item.orderItemId, (alreadyReturned.get(item.orderItemId) ?? 0) + item.quantity);
    }

    const seen = new Set<string>();
    const items = input.items.map((requested) => {
      const orderItem = orderItems.find((item) => item.id === requested.orderItemId);
      if (!orderItem || seen.has(requested.orderItemId)) {
        throw new AppException('RETURN_ITEM_INVALID', 'Choose items from this order to return.', HttpStatus.BAD_REQUEST);
      }
      seen.add(requested.orderItemId);
      const remaining = orderItem.quantity - (alreadyReturned.get(orderItem.id) ?? 0);
      if (requested.quantity > remaining) {
        throw new AppException(
          'RETURN_QUANTITY_TOO_HIGH',
          remaining > 0
            ? `You can return up to ${remaining} of ${orderItem.productName}.`
            : `${orderItem.productName} is already in a return request.`,
          HttpStatus.CONFLICT,
        );
      }
      return {
        orderItemId: orderItem.id,
        productName: orderItem.productName,
        quantity: requested.quantity,
        unitPricePence: orderItem.unitPricePence,
      };
    });

    let photo: Buffer | null = null;
    if (input.photo) {
      photo = Buffer.from(input.photo.data, 'base64');
      if (photo.length === 0 || photo.length > MAX_AVATAR_BYTES) {
        throw new AppException('RETURN_PHOTO_TOO_LARGE', 'Photos must be under 512 KB.', HttpStatus.BAD_REQUEST);
      }
      if (!matchesImageType(photo, input.photo.contentType)) {
        throw new AppException('RETURN_PHOTO_INVALID', 'That file is not a valid JPEG, PNG or WebP image.', HttpStatus.BAD_REQUEST);
      }
    }

    const [created] = await this.db
      .insert(shopReturns)
      .values({
        reference: `LC-RET-${nanoidRef()}`,
        orderId: order.id,
        patientId: order.patientId,
        items,
        reason: input.reason,
        details: input.details ?? null,
        photo,
        photoContentType: photo ? input.photo!.contentType : null,
        status: 'submitted',
        termsAcceptedAt: new Date(),
      })
      .returning(returnColumns);
    return { ...created, hasPhoto: photo !== null };
  }

  async listMyReturns(accountId: string) {
    const patient = await this.patients.getByUserAccountId(accountId);
    if (!patient) return [];
    return this.listReturnsFor(eq(shopReturns.patientId, patient.id));
  }

  async getReturn(accountId: string, id: string) {
    const patient = await this.patients.requireProfile(accountId);
    const [found] = await this.listReturnsFor(and(eq(shopReturns.id, id), eq(shopReturns.patientId, patient.id)));
    if (!found) throw new NotFoundAppException('Return request');
    return found;
  }
}
