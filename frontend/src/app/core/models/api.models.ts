export type Language = 'Ar' | 'En';

export type UiLocale = 'ar' | 'en';

export type OtpPurpose =
  | 'Login'
  | 'PhoneChange'
  | 'SensitiveAction'
  | 'Register'
  | 'PasswordReset';

export type DeliveryMode = 'PlatformCourier' | 'SelfDelivery' | 'PickupOnly';

export type VehicleType = 'Bicycle' | 'Motorcycle' | 'Scooter' | 'Car' | 'OnFoot';

export type StoreStatus = 'Pending' | 'Active' | 'Suspended' | 'Closed' | 'Rejected';

export type CourierStatus = 'Pending' | 'Approved' | 'Suspended' | 'Rejected';

export type UserStatus = 'Active' | 'Suspended' | 'PendingDeletion' | 'Deleted' | 'PendingVerification';

export type BannerTargetType = 'None' | 'Store' | 'Category' | 'Coupon' | 'ExternalUrl';

export type ReviewStatus = 'Visible' | 'Hidden' | 'Flagged';

export type FulfilmentType = 'Delivery' | 'Pickup';

export type PaymentMethod = 'Cash' | 'Card' | 'Wallet';

export type PaymentStatus =
  | 'Unpaid'
  | 'Pending'
  | 'Authorized'
  | 'Captured'
  | 'Paid'
  | 'Failed'
  | 'Cancelled'
  | 'Refunded'
  | 'PartiallyRefunded';

export type OrderStatus =
  | 'PendingPayment'
  | 'Placed'
  | 'Accepted'
  | 'Preparing'
  | 'ReadyForPickup'
  | 'PickedUp'
  | 'Delivered'
  | 'Rejected'
  | 'Cancelled'
  | 'Failed';

export type StoreSortOption = 'rating' | 'delivery_fee' | 'min_order' | 'eta';

export type RoleName =
  | 'Customer'
  | 'StoreOwner'
  | 'StoreStaff'
  | 'Courier'
  | 'AdminSuper'
  | 'AdminOperations'
  | 'AdminFinance'
  | 'AdminSupport';

export const ADMIN_ROLES: readonly RoleName[] = [
  'AdminSuper',
  'AdminOperations',
  'AdminFinance',
  'AdminSupport',
];

export const STORE_ROLES: readonly RoleName[] = ['StoreOwner', 'StoreStaff'];

export interface RequestOtpDto {
  phoneNumber: string;
  purpose: OtpPurpose;
  captchaToken?: string | null;
}

export interface OtpChallengeResponseDto {
  expiresAt: string;
  cooldownSeconds: number;
}

export interface VerifyOtpDto {
  phoneNumber: string;
  code: string;
  purpose: OtpPurpose;
  deviceName?: string | null;
}

export interface LoginRequestDto {
  identifier: string;
  password: string;
  deviceName?: string | null;
}

export interface RegisterCustomerDto {
  fullName: string;
  phoneNumber: string;
  password: string;
  otpCode: string;
  email?: string | null;
  deviceName?: string | null;
}

export interface ResetPasswordWithOtpDto {
  phoneNumber: string;
  otpCode: string;
  newPassword: string;
  deviceName?: string | null;
}

export interface MfaVerifyRequestDto {
  challengeToken: string;
  code: string;
  isRecoveryCode: boolean;
  deviceName?: string | null;
}

export interface RefreshTokenRequestDto {
  refreshToken?: string | null;
}

export interface LogoutRequestDto {
  refreshToken?: string | null;
}

export interface AuthTokenDto {
  accessToken: string;
  accessTokenExpiresAt: string;
  userId: string;
  fullName: string;
  preferredLanguage: Language;
  roles: RoleName[];
  storeId?: string | null;
  refreshToken?: string | null;
  refreshTokenExpiresAt?: string | null;
}

export interface LoginResponseDto {
  requiresMfa: boolean;
  mfaChallengeToken: string | null;
  tokens: AuthTokenDto | null;
}

export interface ProfileDto {
  id: string;
  phoneNumber: string;
  fullName: string;
  email: string | null;
  preferredLanguage: Language;
  status: UserStatus;
  roles: RoleName[];
}

export interface UpdateProfileDto {
  fullName: string;
  email?: string | null;
  preferredLanguage: Language;
}

export interface SessionDto {
  id: string;
  deviceName: string | null;
  userAgent: string | null;
  createdByIp: string | null;
  createdAt: string;
  expiresAt: string;
  isCurrent: boolean;
}

export interface UserDataExportDto {
  profile: ProfileDto;
  addresses: unknown[];
  completedOrdersCount: number;
  exportedAt: string;
}

export interface StoreCategoryDto {
  id: string;
  name: string;
  nameAr: string;
  iconRef: string | null;
  sortOrder: number;
  isActive: boolean;
}

export interface DeliveryZoneDto {
  id: string;
  name: string;
  nameAr: string;
  baseFee: number;
  perKmFee: number;
  minOrderAmount: number;
  freeDeliveryThreshold: number | null;
  estimatedTravelMinutes: number;
  isActive: boolean;
}

export interface AreaDto {
  id: string;
  zoneId: string;
  zoneName: string;
  zoneNameAr: string;
  name: string;
  nameAr: string;
  sortOrder: number;
  isActive: boolean;
}

export interface AddressDto {
  id: string;
  label: string;
  areaId: string;
  areaName: string;
  areaNameAr: string;
  zoneId: string;
  description: string;
  building: string | null;
  floor: string | null;
  apartment: string | null;
  latitude: number | null;
  longitude: number | null;
  contactPhone: string;
  notes: string | null;
  isDefault: boolean;
}

export interface BannerDto {
  id: string;
  title: string;
  titleAr: string;
  imageRef: string;
  targetType: BannerTargetType;
  targetId: string | null;
  targetUrl: string | null;
  startsAt: string;
  endsAt: string;
  sortOrder: number;
  isActive: boolean;
}

export interface ApplyStoreDto {
  ownerFullName: string;
  ownerPhone: string;
  ownerPassword: string;
  storeName: string;
  storeNameAr: string;
  description?: string | null;
  descriptionAr?: string | null;
  categoryId: string;
  areaId: string;
  addressText: string;
  storePhone: string;
  latitude?: number | null;
  longitude?: number | null;
  deliveryMode: DeliveryMode;
  minOrderAmount: number;
  defaultPrepMinutes: number;
  deliveryZoneIds: string[];
}

export interface PaginationResponse<T> {
  pageIndex: number;
  pageSize: number;
  totalCount: number;
  data: T[];
}

export interface StoreSummaryDto {
  id: string;
  slug: string;
  name: string;
  nameAr: string;
  categoryName: string;
  categoryNameAr: string;
  logoRef: string | null;
  coverRef?: string | null;
  deliveryFee: number;
  minOrderAmount: number;
  estimatedMinutes: number;
  ratingAvg: number;
  ratingCount: number;
  reviewCount?: number;
  isOpenNow: boolean;
  deliveryMode: DeliveryMode;
  status?: StoreStatus;
}

export interface StoreOpeningHourDto {
  dayOfWeek: string;
  opensAt: string;
  closesAt: string;
  crossesMidnight: boolean;
}

export interface StoreDashboardDto {
  todayOrdersCount: number;
  todayRevenue: number;
  pendingOrdersCount: number;
  activeOrdersCount: number;
  defaultPrepMinutes: number;
  isAcceptingOrders: boolean;
  pausedUntil: string | null;
}

export interface PauseStoreDto {
  durationMinutes: number | null;
  untilTomorrow?: boolean;
}

export interface ToggleProductAvailabilityDto {
  isAvailable: boolean;
  soldOutUntilNextOpening?: boolean;
}

export interface StoreAvailabilityChangedDto {
  storeId: string;
  slug: string;
  status: StoreStatus;
  isAcceptingOrders: boolean;
  isOpenNow: boolean;
  pausedUntil: string | null;
  defaultPrepMinutes: number;
  busyExtraMinutes: number;
  minOrderAmount: number;
  deliveryMode: DeliveryMode;
  summary: StoreSummaryDto;
  updatedAt: string;
}

export interface ProductAvailabilityChangedDto {
  storeId: string;
  productId: string;
  isAvailable: boolean;
  updatedAt: string;
}

export interface StoreDetailsDto {
  id: string;
  slug: string;
  name: string;
  nameAr: string;
  description: string | null;
  descriptionAr: string | null;
  categoryId: string;
  categoryName: string;
  categoryNameAr: string;
  logoRef: string | null;
  coverRef: string | null;
  phone: string;
  areaId: string;
  addressText: string;
  latitude: number | null;
  longitude: number | null;
  status: StoreStatus;
  isAcceptingOrders: boolean;
  isOpenNow: boolean;
  pausedUntil: string | null;
  deliveryMode: DeliveryMode;
  minOrderAmount: number;
  defaultPrepMinutes: number;
  busyExtraMinutes: number;
  ratingAvg: number;
  ratingCount: number;
  openingHours: StoreOpeningHourDto[];
  deliveryZoneIds?: string[];
  rejectionReason?: string | null;
}

export interface ProductOptionDto {
  id: string;
  name: string;
  nameAr: string;
  priceDelta: number;
  isAvailable: boolean;
  sortOrder: number;
}

export interface ProductOptionGroupDto {
  id: string;
  name: string;
  nameAr: string;
  isRequired: boolean;
  minSelect: number;
  maxSelect: number;
  sortOrder: number;
  options: ProductOptionDto[];
}

export interface ProductDto {
  id: string;
  storeId: string;
  menuCategoryId: string;
  name: string;
  nameAr: string;
  description: string | null;
  descriptionAr: string | null;
  imageRef: string | null;
  price: number;
  compareAtPrice: number | null;
  isAvailable: boolean;
  stockQuantity: number | null;
  sku: string | null;
  barcode: string | null;
  prepMinutes: number | null;
  sortOrder: number;
  optionGroups: ProductOptionGroupDto[];
}

export interface MenuCategoryWithProductsDto {
  id: string;
  name: string;
  nameAr: string;
  sortOrder: number;
  products: ProductDto[];
}

export interface StoreMenuDto {
  storeId: string;
  categories: MenuCategoryWithProductsDto[];
}

export interface ReviewDto {
  id: string;
  orderId: string;
  customerId: string;
  customerFirstName: string;
  storeId: string;
  storeName: string;
  courierId: string | null;
  storeRating: number;
  courierRating: number | null;
  comment: string | null;
  status: ReviewStatus;
  storeReply: string | null;
  storeRepliedAt: string | null;
  createdAt: string;
}

export interface CartItemOptionDto {
  productOptionId: string;
  groupName: string;
  groupNameAr: string;
  optionName: string;
  optionNameAr: string;
  priceDelta: number;
}

export interface CartItemDto {
  id: string;
  productId: string;
  productName: string;
  productNameAr: string;
  imageRef: string | null;
  baseUnitPrice: number;
  quantity: number;
  lineTotal: number;
  note: string | null;
  isAvailable: boolean;
  selectedOptions: CartItemOptionDto[];
}

export interface CartDto {
  id: string;
  storeId: string;
  storeName: string;
  storeNameAr: string;
  itemsSubtotal: number;
  items: CartItemDto[];
}

export interface UpsertCartItemDto {
  productId: string;
  quantity: number;
  note?: string | null;
  selectedOptionIds: string[];
  replaceCartIfDifferentStore?: boolean;
}

export interface OrderSummaryDto {
  id: string;
  orderNumber: string;
  storeId: string;
  storeName: string;
  storeNameAr: string;
  status: OrderStatus;
  paymentMethod: PaymentMethod;
  paymentStatus: PaymentStatus;
  fulfilmentType: FulfilmentType;
  total: number;
  currency: string;
  itemCount: number;
  placedAt: string;
  estimatedDeliveryAt: string | null;
}

export interface ApplyCourierDto {
  fullName: string;
  phoneNumber: string;
  password: string;
  vehicleType: VehicleType;
  nationalIdImageRef: string;
  photoRef?: string | null;
  licensePlate?: string | null;
  areaId?: string | null;
}

export interface UploadedFileDto {
  storageKey: string;
  fileName: string;
  contentType: string;
  sizeBytes: number;
  publicUrl: string | null;
}

export interface CourierProfileDto {
  id: string;
  userId: string;
  fullName: string;
  phoneNumber: string;
  status: CourierStatus;
  vehicleType: VehicleType;
  photoRef: string | null;
  isOnline: boolean;
  lastLat: number | null;
  lastLng: number | null;
  lastLocationAt: string | null;
  maxConcurrentDeliveries: number;
  cashOnHand: number;
  ratingAvg: number;
  ratingCount: number;
  lastDeliveredAt: string | null;
  rejectionReason: string | null;
  licensePlate?: string | null;
  areaId?: string | null;
}

export interface ProblemDetails {
  type?: string;
  title?: string;
  status?: number;
  detail?: string;
  instance?: string;
  traceId?: string;
  errors?: Record<string, string[]>;
  retryAfterSeconds?: number;
  [key: string]: unknown;
}

export type CancelReasonCode =
  | 'CustomerChangedMind'
  | 'StoreTimeout'
  | 'StoreRejected'
  | 'ItemsUnavailable'
  | 'StoreTooBusy'
  | 'AddressOutOfRange'
  | 'CustomerUnreachable'
  | 'CourierFault'
  | 'PaymentTimeout'
  | 'DuplicateOrder'
  | 'FraudSuspected'
  | 'AdminIntervention'
  | 'Other';

export type OrderActorRole = 'Customer' | 'Store' | 'Courier' | 'Admin' | 'System';

export type PaymentProvider = 'Cash' | 'Paymob' | 'Fawry';

export type RefundStatus = 'Pending' | 'Completed' | 'Failed' | 'Rejected';

export type NotificationType =
  | 'OrderPlaced'
  | 'OrderAccepted'
  | 'OrderRejected'
  | 'OrderPreparing'
  | 'OrderReady'
  | 'OrderPickedUp'
  | 'OrderDelivered'
  | 'OrderCancelled'
  | 'DeliveryOffer'
  | 'AccountApproval'
  | 'SettlementReady'
  | 'SupportReply'
  | 'SystemBroadcast';

export type TicketCategory =
  | 'MissingItem'
  | 'WrongItem'
  | 'LateDelivery'
  | 'QualityIssue'
  | 'CourierBehavior'
  | 'PaymentIssue'
  | 'AccountIssue'
  | 'Other';

export type TicketStatus = 'Open' | 'InProgress' | 'Resolved' | 'Closed';

export type StoreRole = 'Owner' | 'Manager' | 'OrderHandler';

export type DeliveryStatus =
  | 'Unassigned'
  | 'Offered'
  | 'Assigned'
  | 'AtStore'
  | 'PickedUp'
  | 'AtCustomer'
  | 'Delivered'
  | 'Failed'
  | 'Cancelled';

export type DeliveryOfferResponse = 'Pending' | 'Accepted' | 'Declined' | 'Expired' | 'Cancelled';

export type DeliveryFailureReason =
  | 'CustomerUnreachable'
  | 'WrongAddress'
  | 'CustomerRefused'
  | 'StoreDelay'
  | 'ItemDamaged'
  | 'VehicleBreakdown'
  | 'Other';

export type LedgerAccountType = 'Store' | 'Courier' | 'Platform' | 'Customer';

export type LedgerEntryKind =
  | 'OrderRevenue'
  | 'Commission'
  | 'CourierPayout'
  | 'CashCollected'
  | 'Refund'
  | 'Adjustment'
  | 'Settlement'
  | 'Discount';

export type LedgerDirection = 'Debit' | 'Credit';

export type SettlementPartyType = 'Store' | 'Courier';

export type SettlementStatus = 'Draft' | 'Approved' | 'Paid';

export type CouponType = 'Percent' | 'Fixed' | 'FreeDelivery';

export type CouponFundingSource = 'Platform' | 'Store';

export interface CreateAddressDto {
  label: string;
  areaId: string;
  description: string;
  building?: string | null;
  floor?: string | null;
  apartment?: string | null;
  latitude?: number | null;
  longitude?: number | null;
  contactPhone: string;
  notes?: string | null;
  isDefault?: boolean;
}

export interface UpdateAddressDto {
  label: string;
  areaId: string;
  description: string;
  building?: string | null;
  floor?: string | null;
  apartment?: string | null;
  latitude?: number | null;
  longitude?: number | null;
  contactPhone: string;
  notes?: string | null;
  isDefault: boolean;
}

export interface CartQuoteRequestDto {
  addressId?: string | null;
  fulfilmentType?: FulfilmentType;
  paymentMethod?: PaymentMethod;
  couponCode?: string | null;
}

export interface QuoteViolationDto {
  code: string;
  message: string;
  productId?: string | null;
}

export interface CartQuoteResponseDto {
  isValid: boolean;
  subtotal: number;
  deliveryFee: number;
  serviceFee: number;
  taxAmount: number;
  discountAmount: number;
  cashRounding: number;
  total: number;
  currency: string;
  estimatedMinutes: number;
  couponApplied: boolean;
  appliedCouponCode: string | null;
  violations: QuoteViolationDto[];
}

export interface ValidateCouponRequestDto {
  storeId: string;
  subtotal: number;
  deliveryFee: number;
  code: string;
}

export interface CouponValidationDto {
  isValid: boolean;
  code: string;
  discountAmount: number;
  failureReason?: string | null;
}

export interface PlaceOrderRequestDto {
  addressId?: string | null;
  fulfilmentType?: FulfilmentType;
  paymentMethod?: PaymentMethod;
  couponCode?: string | null;
  customerNote?: string | null;
  leaveAtDoor?: boolean;
  idempotencyKey?: string | null;
}

export interface OrderItemOptionDto {
  groupName: string;
  groupNameAr: string;
  optionName: string;
  optionNameAr: string;
  priceDelta: number;
}

export interface OrderItemDto {
  id: string;
  productId: string | null;
  productName: string;
  productNameAr: string;
  unitPrice: number;
  quantity: number;
  lineTotal: number;
  note: string | null;
  options: OrderItemOptionDto[];
}

export interface OrderStatusHistoryDto {
  fromStatus: OrderStatus;
  toStatus: OrderStatus;
  actorRole: OrderActorRole;
  reasonCode: CancelReasonCode | null;
  reasonText: string | null;
  at: string;
}

export interface OrderDetailsDto {
  id: string;
  orderNumber: string;
  customerId: string;
  storeId: string;
  storeName: string;
  storeNameAr: string;
  status: OrderStatus;
  paymentMethod: PaymentMethod;
  paymentStatus: PaymentStatus;
  fulfilmentType: FulfilmentType;
  subtotal: number;
  deliveryFee: number;
  serviceFee: number;
  taxAmount: number;
  discountAmount: number;
  cashRounding: number;
  total: number;
  currency: string;
  customerNote: string | null;
  leaveAtDoor: boolean;
  customerName: string;
  customerPhone: string;
  addressLabel: string | null;
  areaName: string | null;
  addressDescription: string | null;
  building: string | null;
  floor: string | null;
  apartment: string | null;
  deliveryNotes: string | null;
  estimatedReadyAt: string | null;
  estimatedDeliveryAt: string | null;
  placedAt: string;
  acceptedAt: string | null;
  deliveredAt: string | null;
  cancelledAt: string | null;
  cancelReasonCode: CancelReasonCode | null;
  cancelReasonText: string | null;
  courierFirstName: string | null;
  courierPhone: string | null;
  deliveryConfirmationCode: string | null;
  items: OrderItemDto[];
  history: OrderStatusHistoryDto[];
}

export interface CancelOrderDto {
  reasonCode: CancelReasonCode;
  reasonText?: string | null;
}

export interface RejectOrderDto {
  reasonCode: CancelReasonCode;
  reasonText?: string | null;
}

export interface AdminChangeOrderStatusDto {
  newStatus: OrderStatus;
  reasonCode?: CancelReasonCode | null;
  reasonText: string;
}

export interface CreateReviewDto {
  storeRating: number;
  courierRating?: number | null;
  comment?: string | null;
}

export interface ReplyReviewDto {
  reply: string;
}

export interface ModerateReviewDto {
  status: ReviewStatus;
  reason?: string | null;
}

export interface InitiatePaymentResponseDto {
  paymentId: string;
  orderId: string;
  provider: PaymentProvider;
  redirectUrl: string;
  clientSecret: string | null;
  expiresAt: string;
}

export interface PaymentDto {
  id: string;
  orderId: string;
  method: PaymentMethod;
  provider: PaymentProvider;
  providerOrderId: string | null;
  providerTransactionId: string | null;
  amount: number;
  currency: string;
  status: PaymentStatus;
  failureCode: string | null;
  initiatedAt: string;
  completedAt: string | null;
  totalRefunded: number;
  remainingRefundable: number;
}

export interface RefundRequestDto {
  amount: number;
  reasonCode: string;
}

export interface RefundDto {
  id: string;
  paymentId: string;
  amount: number;
  reasonCode: string;
  status: RefundStatus;
  providerRefundId: string | null;
  requestedBy: string;
  requestedAt: string;
  completedAt: string | null;
}

export interface NotificationDto {
  id: string;
  type: NotificationType;
  title: string;
  body: string;
  dataJson: string | null;
  channels: string | number;
  isRead: boolean;
  readAt: string | null;
  createdAt: string;
}

export interface SupportMessageDto {
  id: string;
  ticketId: string;
  senderUserId: string;
  senderName: string;
  body: string;
  attachmentRef: string | null;
  createdAt: string;
}

export interface SupportTicketDto {
  id: string;
  userId: string;
  userName: string;
  orderId: string | null;
  category: TicketCategory;
  subject: string;
  status: TicketStatus;
  assignedTo: string | null;
  createdAt: string;
  updatedAt: string | null;
  messages: SupportMessageDto[];
}

export interface CreateSupportTicketDto {
  orderId?: string | null;
  category: TicketCategory;
  subject: string;
  initialMessage: string;
  attachmentRef?: string | null;
}

export interface ReplySupportTicketDto {
  body: string;
  attachmentRef?: string | null;
  newStatus?: TicketStatus | null;
}

export interface UpdateStoreSettingsDto {
  name: string;
  nameAr: string;
  description?: string | null;
  descriptionAr?: string | null;
  phone: string;
  addressText: string;
  latitude?: number | null;
  longitude?: number | null;
  deliveryMode: DeliveryMode;
  minOrderAmount: number;
  defaultPrepMinutes: number;
  busyExtraMinutes: number;
  isAcceptingOrders: boolean;
  logoRef?: string | null;
  coverRef?: string | null;
  deliveryZoneIds?: string[] | null;
}

export interface StoreStaffDto {
  userId: string;
  fullName: string;
  phoneNumber: string;
  storeRole: StoreRole;
  isActive: boolean;
}

export interface AddStoreStaffDto {
  fullName: string;
  phoneNumber: string;
  password: string;
  storeRole: StoreRole;
}

export interface MenuCategoryDto {
  id: string;
  storeId: string;
  name: string;
  nameAr: string;
  sortOrder: number;
}

export interface UpsertMenuCategoryDto {
  name: string;
  nameAr: string;
  sortOrder: number;
}

export interface UpsertProductDto {
  menuCategoryId: string;
  name: string;
  nameAr: string;
  description?: string | null;
  descriptionAr?: string | null;
  imageRef?: string | null;
  price: number;
  compareAtPrice?: number | null;
  isAvailable: boolean;
  stockQuantity?: number | null;
  sku?: string | null;
  barcode?: string | null;
  prepMinutes?: number | null;
  sortOrder: number;
}

export interface UpsertProductOptionDto {
  name: string;
  nameAr: string;
  priceDelta: number;
  isAvailable: boolean;
  sortOrder: number;
}

export interface UpsertProductOptionGroupDto {
  name: string;
  nameAr: string;
  isRequired: boolean;
  minSelect: number;
  maxSelect: number;
  sortOrder: number;
  options: UpsertProductOptionDto[];
}

export interface DeliveryDto {
  id: string;
  orderId: string;
  orderNumber: string;
  courierId: string | null;
  courierName: string | null;
  courierPhone: string | null;
  status: DeliveryStatus;
  distanceKm: number;
  courierPayout: number;
  codAmount: number;
  codCollectedAmount: number | null;
  assignedAt: string | null;
  arrivedStoreAt: string | null;
  pickedUpAt: string | null;
  arrivedCustomerAt: string | null;
  deliveredAt: string | null;
  failedAt: string | null;
  failureReasonCode: DeliveryFailureReason | null;
  failureNote: string | null;
  proofPhotoRef: string | null;
  storeName?: string | null;
  storeNameAr?: string | null;
  storeAddress?: string | null;
  storePhone?: string | null;
  customerName?: string | null;
  customerPhone?: string | null;
  areaName?: string | null;
  deliveryAddress?: string | null;
  storeLatitude?: number | null;
  storeLongitude?: number | null;
  customerLatitude?: number | null;
  customerLongitude?: number | null;
}

export interface DeliveryOfferDto {
  offerId: string;
  deliveryId: string;
  orderId: string;
  orderNumber: string;
  storeId: string;
  storeName: string;
  storeNameAr: string;
  storeAddress: string;
  storeLatitude: number | null;
  storeLongitude: number | null;
  areaName: string;
  deliveryAddressSummary: string;
  estimatedDistanceKm: number;
  courierPayout: number;
  codAmount: number;
  wave: number;
  offeredAt: string;
  expiresAt: string;
  response: DeliveryOfferResponse;
}

export interface ConfirmDeliveryCodeDto {
  code: string;
  codCollectedAmount?: number | null;
  proofPhotoRef?: string | null;
}

export interface FailDeliveryDto {
  reasonCode: DeliveryFailureReason;
  note?: string | null;
}

export interface CourierEarningsDto {
  completedDeliveriesCount: number;
  totalPayouts: number;
  pendingSettlementAmount: number;
  cashOnHand: number;
  periodStart: string;
  periodEnd: string;
}

export interface UpdateCourierProfileDto {
  vehicleType: VehicleType;
  photoRef?: string | null;
  licensePlate?: string | null;
  areaId?: string | null;
}

export interface LedgerEntryDto {
  id: string;
  accountType: LedgerAccountType;
  accountId: string | null;
  orderId: string | null;
  deliveryId: string | null;
  paymentId: string | null;
  kind: LedgerEntryKind;
  direction: LedgerDirection;
  amount: number;
  description: string;
  settlementId: string | null;
  createdAt: string;
}

export interface SettlementLineDto {
  id: string;
  orderId: string | null;
  ledgerEntryId: string;
  amount: number;
}

export interface SettlementDto {
  id: string;
  partyType: SettlementPartyType;
  partyId: string;
  partyName: string;
  periodStart: string;
  periodEnd: string;
  grossAmount: number;
  commissionAmount: number;
  adjustmentsAmount: number;
  netAmount: number;
  status: SettlementStatus;
  paidAt: string | null;
  paymentReference: string | null;
  approvedBy: string | null;
  createdAt: string;
  lines: SettlementLineDto[];
}

export interface GenerateSettlementsRequestDto {
  partyType?: SettlementPartyType | null;
  partyId?: string | null;
  periodStart: string;
  periodEnd: string;
}

export interface CourierCashSummaryDto {
  courierId: string;
  courierName: string;
  cashOnHand: number;
  unreconciledCashOrdersCount: number;
  lastReconciledAt: string | null;
}

export interface ReconcileCourierCashDto {
  courierId: string;
  amountReceived: number;
  receiptReference: string;
  note?: string | null;
}

export interface CouponDto {
  id: string;
  code: string;
  type: CouponType;
  value: number;
  maxDiscount: number | null;
  minOrderAmount: number | null;
  startsAt: string;
  endsAt: string;
  usageLimitTotal: number | null;
  usageLimitPerUser: number | null;
  storeId: string | null;
  storeName: string | null;
  fundedBy: CouponFundingSource;
  isActive: boolean;
}

export interface UpsertCouponDto {
  code: string;
  type: CouponType;
  value: number;
  maxDiscount?: number | null;
  minOrderAmount?: number | null;
  startsAt: string;
  endsAt: string;
  usageLimitTotal?: number | null;
  usageLimitPerUser?: number | null;
  storeId?: string | null;
  fundedBy: CouponFundingSource;
  isActive: boolean;
}

export interface UpsertBannerDto {
  title: string;
  titleAr: string;
  imageRef: string;
  targetType: BannerTargetType;
  targetId?: string | null;
  targetUrl?: string | null;
  startsAt: string;
  endsAt: string;
  sortOrder: number;
  isActive: boolean;
}

export interface UpsertStoreCategoryDto {
  name: string;
  nameAr: string;
  iconRef?: string | null;
  sortOrder: number;
  isActive: boolean;
}

export interface UpsertDeliveryZoneDto {
  name: string;
  nameAr: string;
  baseFee: number;
  perKmFee?: number | null;
  minOrderAmount: number;
  freeDeliveryThreshold?: number | null;
  estimatedTravelMinutes: number;
  isActive: boolean;
  polygonGeoJson?: string | null;
}

export interface UpsertAreaDto {
  zoneId: string;
  name: string;
  nameAr: string;
  sortOrder: number;
  isActive: boolean;
}

export interface AdminUserDto {
  id: string;
  fullName: string;
  phoneNumber: string;
  email: string | null;
  status: UserStatus;
  roles: RoleName[];
  createdAt: string;
  lastLoginAt: string | null;
}

export interface ReviewApplicationDto {
  approved: boolean;
  rejectionReason?: string | null;
  commissionRateOverride?: number | null;
}

export interface AssignCourierRequestDto {
  courierId: string;
  reason: string;
}

export interface SystemSettingDto {
  key: string;
  value: string;
  type: string;
  description?: string | null;
}

export interface AuditLogDto {
  id: string;
  userId: string | null;
  role: string;
  action: string;
  entityType: string;
  entityId: string;
  oldValuesJson: string | null;
  newValuesJson: string | null;
  ipAddress: string | null;
  correlationId: string | null;
  at: string;
}

export interface PlatformDashboardDto {
  todayOrdersCount: number;
  todayGmv: number;
  activeOrdersCount: number;
  delayedOrdersCount: number;
  pendingStoreApplications: number;
  pendingCourierApplications: number;
  onlineCouriersCount: number;
  openSupportTicketsCount: number;
}

export interface BroadcastNotificationDto {
  targetRole?: RoleName | null;
  title: string;
  body: string;
  channels: string | number;
  dataJson?: string | null;
}
