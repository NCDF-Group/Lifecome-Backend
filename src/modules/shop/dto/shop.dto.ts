import { createZodDto } from '../../../common/validation/zod-dto';
import { z } from 'zod';

import { PaginationQuerySchema } from '../../../common/dto/pagination.dto';
import { UploadAvatarSchema } from '../../../common/dto/avatar.dto';

export const SHOP_CATEGORIES = [
  { id: 'supplements', name: 'Supplements' },
  { id: 'everyday_wellbeing', name: 'Everyday wellbeing' },
] as const;
const CATEGORY_IDS = ['supplements', 'everyday_wellbeing'] as const;

export const ListProductsQuerySchema = z.object({
  category: z.enum(CATEGORY_IDS).optional(),
  search: z.string().trim().max(100).optional(),
});
export class ListProductsQueryDto extends createZodDto(ListProductsQuerySchema) {}

export const AddBasketItemSchema = z.object({
  productId: z.string().uuid(),
  quantity: z.number().int().min(1).max(99).default(1),
});
export class AddBasketItemDto extends createZodDto(AddBasketItemSchema) {}

export const UpdateBasketItemQuantitySchema = z.object({
  quantity: z.number().int().min(0).max(99),
});
export class UpdateBasketItemQuantityDto extends createZodDto(UpdateBasketItemQuantitySchema) {}

// Full UK postcode, e.g. "SW1A 1AA" or "M1 1AE"
const UK_POSTCODE = /^[A-Z]{1,2}\d[A-Z\d]?\s*\d[A-Z]{2}$/i;
/** "sw1a1aa" -> "SW1A 1AA" */
const formatPostcode = (value: string) => {
  const compact = value.replace(/\s+/g, '').toUpperCase();
  return `${compact.slice(0, -3)} ${compact.slice(-3)}`;
};

/** UK delivery address. The shop only delivers in the UK. */
export const ShippingAddressSchema = z.object({
  recipientName: z.string().trim().min(2).max(100),
  addressLine1: z.string().trim().min(3).max(200),
  addressLine2: z.string().trim().max(200).optional(),
  city: z.string().trim().min(2).max(100),
  postcode: z
    .string()
    .trim()
    .regex(UK_POSTCODE, 'Enter a full UK postcode, like SW1A 1AA.')
    .transform(formatPostcode),
  country: z.literal('GB').default('GB'),
  phone: z.string().trim().max(30).optional(),
  deliveryInstructions: z.string().trim().max(300).optional(),
});
export class ShippingAddressDto extends createZodDto(ShippingAddressSchema) {}

/** Places the order and starts a Stripe Checkout payment for it. */
export const CheckoutOrderSchema = z.object({
  shippingAddress: ShippingAddressSchema,
  /** Where the receipt and order updates go */
  contactEmail: z.email().max(200),
  acceptTerms: z.literal(true, { error: 'Agree to the shop terms to place your order.' }),
});
export class CheckoutOrderDto extends createZodDto(CheckoutOrderSchema) {}

// --- Returns ---

export const RETURN_REASONS = ['arrived_damaged', 'wrong_item', 'not_as_described', 'changed_mind', 'other'] as const;

export const CreateShopReturnSchema = z.object({
  items: z
    .array(z.object({ orderItemId: z.uuid(), quantity: z.number().int().min(1).max(99) }))
    .min(1, 'Choose at least one item to return.')
    .max(50),
  reason: z.enum(RETURN_REASONS),
  details: z.string().trim().max(1000).optional(),
  /** An optional photo of the item, sent the same way as profile photos */
  photo: UploadAvatarSchema.optional(),
  acceptTerms: z.literal(true, { error: 'Agree to the return terms to send your request.' }),
});
export class CreateShopReturnDto extends createZodDto(CreateShopReturnSchema) {}

// --- Staff (admin/shop) ---

export const SHOP_ORDER_STATUSES = ['pending', 'processing', 'dispatched', 'delivered', 'cancelled'] as const;

export const ListShopOrdersQuerySchema = PaginationQuerySchema.extend({
  status: z.enum(SHOP_ORDER_STATUSES).optional(),
});
export class ListShopOrdersQueryDto extends createZodDto(ListShopOrdersQuerySchema) {}

/**
 * Staff move a paid order on. An order only becomes `processing` when its payment is confirmed,
 * and cancelling a paid order refunds it in full.
 */
export const UpdateShopOrderStatusSchema = z.object({
  status: z.enum(['dispatched', 'delivered', 'cancelled']),
  trackingCarrier: z.string().trim().min(2).max(100).optional(),
  trackingNumber: z.string().trim().min(3).max(100).optional(),
});
export class UpdateShopOrderStatusDto extends createZodDto(UpdateShopOrderStatusSchema) {}

const optionalText = (max: number) => z.string().trim().min(1).max(max);
/** A full https URL, or a path on the patient web app such as /images/shop/vitamin-d3.svg */
const ImageUrlSchema = z
  .string()
  .trim()
  .max(500)
  .refine((value) => value.startsWith('https://') || /^\/[\w\-./]+$/.test(value), 'Use an https URL or a /path on the web app.');

export const CreateShopProductSchema = z.object({
  sku: z.string().trim().min(2).max(60),
  name: z.string().trim().min(2).max(150),
  category: z.enum(CATEGORY_IDS),
  description: z.string().trim().min(2).max(2000),
  packSize: optionalText(60).optional(),
  productType: optionalText(60).optional(),
  pricePence: z.number().int().min(1).max(1_000_000),
  stockQuantity: z.number().int().min(0).max(1_000_000),
  ingredients: optionalText(4000).optional(),
  usageInstructions: optionalText(4000).optional(),
  warnings: optionalText(4000).optional(),
  imageUrl: ImageUrlSchema.optional(),
  isActive: z.boolean().default(true),
});
export class CreateShopProductDto extends createZodDto(CreateShopProductSchema) {}

/** Any subset of the product fields. Send null to clear an optional field. */
export const UpdateShopProductSchema = z
  .object({
    sku: z.string().trim().min(2).max(60),
    name: z.string().trim().min(2).max(150),
    category: z.enum(CATEGORY_IDS),
    description: z.string().trim().min(2).max(2000),
    packSize: optionalText(60).nullable(),
    productType: optionalText(60).nullable(),
    pricePence: z.number().int().min(1).max(1_000_000),
    stockQuantity: z.number().int().min(0).max(1_000_000),
    ingredients: optionalText(4000).nullable(),
    usageInstructions: optionalText(4000).nullable(),
    warnings: optionalText(4000).nullable(),
    imageUrl: ImageUrlSchema.nullable(),
    isActive: z.boolean(),
  })
  .partial();
export class UpdateShopProductDto extends createZodDto(UpdateShopProductSchema) {}

export const ListShopProductsQuerySchema = PaginationQuerySchema.extend({
  category: z.enum(CATEGORY_IDS).optional(),
  active: z.enum(['true', 'false']).optional(),
});
export class ListShopProductsQueryDto extends createZodDto(ListShopProductsQuerySchema) {}

export const SHOP_RETURN_STATUSES = ['submitted', 'approved', 'rejected', 'refunded'] as const;

export const ListShopReturnsQuerySchema = PaginationQuerySchema.extend({
  status: z.enum(SHOP_RETURN_STATUSES).optional(),
});
export class ListShopReturnsQueryDto extends createZodDto(ListShopReturnsQuerySchema) {}

/** submitted -> approved | rejected; approved -> refunded (refunds the card through Stripe). */
export const UpdateShopReturnSchema = z.object({
  status: z.enum(['approved', 'rejected', 'refunded']),
  /** Defaults to the price of the returned items */
  refundAmountPence: z.number().int().min(1).optional(),
  staffNote: z.string().trim().max(1000).optional(),
});
export class UpdateShopReturnDto extends createZodDto(UpdateShopReturnSchema) {}
