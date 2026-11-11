import { boolean, integer, jsonb, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';
import { bytea } from './columns';
import { patients } from './patient.schema';

/** Wellbeing Shop products catalogue. Food supplements and herbal remedies; NOT prescription medicines! */
export const shopProducts = pgTable('shop_products', {
  id: uuid('id').primaryKey().defaultRandom(),
  sku: text('sku').notNull().unique(),
  name: text('name').notNull(),
  slug: text('slug').notNull().unique(),
  category: text('category').notNull(), // 'supplements' | 'everyday_wellbeing'
  description: text('description').notNull(),
  /** "30 tablets", "500 ml" */
  packSize: text('pack_size'),
  /** "Food supplement", "Journal" */
  productType: text('product_type'),
  pricePence: integer('price_pence').notNull(),
  stockQuantity: integer('stock_quantity').notNull().default(100),
  ingredients: text('ingredients'),
  usageInstructions: text('usage_instructions'),
  warnings: text('warnings'),
  productAdviceLink: text('product_advice_link'),
  imageUrl: text('image_url'),
  isPrescription: boolean('is_prescription').notNull().default(false),
  isActive: boolean('is_active').notNull().default(true),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

/** Persistent shopping basket per patient. Survives navigation between service hubs. */
export const shopBaskets = pgTable('shop_baskets', {
  id: uuid('id').primaryKey().defaultRandom(),
  patientId: uuid('patient_id')
    .notNull()
    .unique()
    .references(() => patients.id, { onDelete: 'cascade' }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export const shopBasketItems = pgTable('shop_basket_items', {
  id: uuid('id').primaryKey().defaultRandom(),
  basketId: uuid('basket_id')
    .notNull()
    .references(() => shopBaskets.id, { onDelete: 'cascade' }),
  productId: uuid('product_id')
    .notNull()
    .references(() => shopProducts.id, { onDelete: 'cascade' }),
  quantity: integer('quantity').notNull().default(1),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export interface ShippingAddress {
  recipientName: string;
  addressLine1: string;
  addressLine2?: string;
  city: string;
  postcode: string;
  country: string;
  phone?: string;
  deliveryInstructions?: string;
}

/** Retail orders from the Wellbeing Shop ("My shop orders"). */
export const shopOrders = pgTable('shop_orders', {
  id: uuid('id').primaryKey().defaultRandom(),
  orderNumber: text('order_number').notNull().unique(),
  patientId: uuid('patient_id')
    .notNull()
    .references(() => patients.id, { onDelete: 'cascade' }),
  subtotalPence: integer('subtotal_pence').notNull(),
  deliveryPence: integer('delivery_pence').notNull().default(0),
  totalPence: integer('total_pence').notNull(),
  currency: text('currency').notNull().default('GBP'),
  // 'pending' (awaiting payment) | 'processing' (paid) | 'dispatched' | 'delivered' | 'cancelled'
  status: text('status').notNull().default('pending'),
  // 'pending' | 'paid' | 'expired' (checkout abandoned) | 'refunded' | 'partially_refunded' |
  // 'unpaid' (orders placed before card payments existed, which were never paid)
  paymentStatus: text('payment_status').notNull().default('pending'),
  /** Stripe PaymentIntent id once paid */
  paymentReference: text('payment_reference'),
  stripeCheckoutSessionId: text('stripe_checkout_session_id').unique(),
  receiptUrl: text('receipt_url'),
  refundedPence: integer('refunded_pence').notNull().default(0),
  contactEmail: text('contact_email'),
  shippingAddress: jsonb('shipping_address').$type<ShippingAddress>().notNull(),
  trackingCarrier: text('tracking_carrier'),
  trackingNumber: text('tracking_number'),
  paidAt: timestamp('paid_at', { withTimezone: true }),
  dispatchedAt: timestamp('dispatched_at', { withTimezone: true }),
  deliveredAt: timestamp('delivered_at', { withTimezone: true }),
  cancelledAt: timestamp('cancelled_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export const shopOrderItems = pgTable('shop_order_items', {
  id: uuid('id').primaryKey().defaultRandom(),
  orderId: uuid('order_id')
    .notNull()
    .references(() => shopOrders.id, { onDelete: 'cascade' }),
  productId: uuid('product_id')
    .notNull()
    .references(() => shopProducts.id, { onDelete: 'restrict' }),
  productName: text('product_name').notNull(),
  quantity: integer('quantity').notNull(),
  unitPricePence: integer('unit_price_pence').notNull(),
  totalPricePence: integer('total_price_pence').notNull(),
});

export interface ShopReturnItem {
  orderItemId: string;
  productName: string;
  quantity: number;
  unitPricePence: number;
}

/**
 * Return requests for delivered shop orders, reviewed by staff under the shop terms.
 * Status: 'submitted' | 'approved' | 'rejected' | 'refunded'
 */
export const shopReturns = pgTable('shop_returns', {
  id: uuid('id').primaryKey().defaultRandom(),
  reference: text('reference').notNull().unique(),
  orderId: uuid('order_id')
    .notNull()
    .references(() => shopOrders.id, { onDelete: 'cascade' }),
  patientId: uuid('patient_id')
    .notNull()
    .references(() => patients.id, { onDelete: 'cascade' }),
  items: jsonb('items').$type<ShopReturnItem[]>().notNull(),
  reason: text('reason').notNull(), // 'arrived_damaged' | 'wrong_item' | 'not_as_described' | 'changed_mind' | 'other'
  details: text('details'),
  photo: bytea('photo'),
  photoContentType: text('photo_content_type'),
  status: text('status').notNull().default('submitted'),
  refundedPence: integer('refunded_pence').notNull().default(0),
  staffNote: text('staff_note'),
  termsAcceptedAt: timestamp('terms_accepted_at', { withTimezone: true }).notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});
