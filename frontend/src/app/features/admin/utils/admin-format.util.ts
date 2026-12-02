import {
  CancelReasonCode,
  CourierStatus,
  DeliveryStatus,
  OrderStatus,
  PaymentStatus,
  ReviewStatus,
  RoleName,
  SettlementStatus,
  StoreStatus,
  TicketCategory,
  TicketStatus,
  UiLocale,
  UserStatus,
} from '../../../core/models/api.models';

export interface BadgeMeta {
  ar: string;
  en: string;
  classes: string;
}

export function formatDateTime(iso: string | null | undefined, locale: UiLocale): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return new Intl.DateTimeFormat(locale === 'ar' ? 'ar-EG-u-nu-latn' : 'en-GB', {
    year: 'numeric',
    month: 'short',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  }).format(d);
}

export function formatDateShort(iso: string | null | undefined, locale: UiLocale): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return new Intl.DateTimeFormat(locale === 'ar' ? 'ar-EG-u-nu-latn' : 'en-GB', {
    year: 'numeric',
    month: 'short',
    day: '2-digit',
  }).format(d);
}

export function toDatetimeLocalValue(iso?: string | null): string {
  const d = iso ? new Date(iso) : new Date();
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function fromDatetimeLocalValue(val: string): string {
  if (!val) return new Date().toISOString();
  const d = new Date(val);
  return Number.isNaN(d.getTime()) ? new Date().toISOString() : d.toISOString();
}

export function orderStatusMeta(status: OrderStatus): BadgeMeta {
  switch (status) {
    case 'PendingPayment':
      return { ar: 'بانتظار الدفع', en: 'Pending Payment', classes: 'bg-amber-50 text-amber-800 border-amber-200' };
    case 'Placed':
      return { ar: 'طلب جديد', en: 'Placed', classes: 'bg-sky-50 text-sky-800 border-sky-200' };
    case 'Accepted':
      return { ar: 'مقبول', en: 'Accepted', classes: 'bg-indigo-50 text-indigo-800 border-indigo-200' };
    case 'Preparing':
      return { ar: 'قيد التجهيز', en: 'Preparing', classes: 'bg-orange-50 text-orange-800 border-orange-200' };
    case 'ReadyForPickup':
      return { ar: 'جاهز للاستلام', en: 'Ready for Pickup', classes: 'bg-purple-50 text-purple-800 border-purple-200' };
    case 'PickedUp':
      return { ar: 'مع المندوب', en: 'Picked Up', classes: 'bg-blue-50 text-blue-800 border-blue-200' };
    case 'Delivered':
      return { ar: 'تم التوصيل', en: 'Delivered', classes: 'bg-emerald-50 text-emerald-800 border-emerald-200' };
    case 'Rejected':
      return { ar: 'مرفوض', en: 'Rejected', classes: 'bg-rose-50 text-rose-800 border-rose-200' };
    case 'Cancelled':
      return { ar: 'ملغي', en: 'Cancelled', classes: 'bg-slate-100 text-slate-700 border-slate-300' };
    case 'Failed':
      return { ar: 'متعثر', en: 'Failed', classes: 'bg-red-50 text-red-800 border-red-200' };
  }
}

export function deliveryStatusMeta(status: DeliveryStatus): BadgeMeta {
  switch (status) {
    case 'Unassigned':
      return { ar: 'غير معيّن', en: 'Unassigned', classes: 'bg-amber-50 text-amber-800 border-amber-200' };
    case 'Offered':
      return { ar: 'جاري العرض (موجة)', en: 'Offered', classes: 'bg-orange-50 text-orange-800 border-orange-200' };
    case 'Assigned':
      return { ar: 'تم التعيين', en: 'Assigned', classes: 'bg-sky-50 text-sky-800 border-sky-200' };
    case 'AtStore':
      return { ar: 'وصل للمتجر', en: 'At Store', classes: 'bg-indigo-50 text-indigo-800 border-indigo-200' };
    case 'PickedUp':
      return { ar: 'في الطريق للعميل', en: 'Picked Up', classes: 'bg-blue-50 text-blue-800 border-blue-200' };
    case 'AtCustomer':
      return { ar: 'عند العميل', en: 'At Customer', classes: 'bg-purple-50 text-purple-800 border-purple-200' };
    case 'Delivered':
      return { ar: 'تم التسليم', en: 'Delivered', classes: 'bg-emerald-50 text-emerald-800 border-emerald-200' };
    case 'Failed':
      return { ar: 'فشل التوصيل', en: 'Failed', classes: 'bg-rose-50 text-rose-800 border-rose-200' };
    case 'Cancelled':
      return { ar: 'ملغى', en: 'Cancelled', classes: 'bg-slate-100 text-slate-700 border-slate-300' };
  }
}

export function storeStatusMeta(status: StoreStatus | undefined): BadgeMeta {
  switch (status) {
    case 'Pending':
      return { ar: 'قيد المراجعة', en: 'Pending', classes: 'bg-amber-50 text-amber-800 border-amber-200' };
    case 'Active':
      return { ar: 'نشط', en: 'Active', classes: 'bg-emerald-50 text-emerald-800 border-emerald-200' };
    case 'Suspended':
      return { ar: 'موقوف', en: 'Suspended', classes: 'bg-rose-50 text-rose-800 border-rose-200' };
    case 'Closed':
      return { ar: 'مغلق', en: 'Closed', classes: 'bg-slate-100 text-slate-700 border-slate-300' };
    case 'Rejected':
      return { ar: 'مرفوض', en: 'Rejected', classes: 'bg-red-50 text-red-800 border-red-200' };
    default:
      return { ar: 'غير محدد', en: 'Unknown', classes: 'bg-slate-100 text-slate-700 border-slate-200' };
  }
}

export function courierStatusMeta(status: CourierStatus): BadgeMeta {
  switch (status) {
    case 'Pending':
      return { ar: 'بانتظار الاعتماد', en: 'Pending', classes: 'bg-amber-50 text-amber-800 border-amber-200' };
    case 'Approved':
      return { ar: 'معتمد', en: 'Approved', classes: 'bg-emerald-50 text-emerald-800 border-emerald-200' };
    case 'Suspended':
      return { ar: 'موقوف', en: 'Suspended', classes: 'bg-rose-50 text-rose-800 border-rose-200' };
    case 'Rejected':
      return { ar: 'مرفوض', en: 'Rejected', classes: 'bg-red-50 text-red-800 border-red-200' };
  }
}

export function userStatusMeta(status: UserStatus): BadgeMeta {
  switch (status) {
    case 'Active':
      return { ar: 'نشط', en: 'Active', classes: 'bg-emerald-50 text-emerald-800 border-emerald-200' };
    case 'Suspended':
      return { ar: 'موقوف', en: 'Suspended', classes: 'bg-rose-50 text-rose-800 border-rose-200' };
    case 'PendingVerification':
      return { ar: 'بانتظار التفعيل', en: 'Pending Verification', classes: 'bg-amber-50 text-amber-800 border-amber-200' };
    case 'PendingDeletion':
      return { ar: 'قيد الحذف', en: 'Pending Deletion', classes: 'bg-orange-50 text-orange-800 border-orange-200' };
    case 'Deleted':
      return { ar: 'محذوف', en: 'Deleted', classes: 'bg-slate-100 text-slate-600 border-slate-300' };
  }
}

export function paymentStatusMeta(status: PaymentStatus): BadgeMeta {
  switch (status) {
    case 'Paid':
    case 'Captured':
      return { ar: 'مدفوع', en: status, classes: 'bg-emerald-50 text-emerald-800 border-emerald-200' };
    case 'Authorized':
    case 'Pending':
      return { ar: 'قيد المعالجة', en: status, classes: 'bg-amber-50 text-amber-800 border-amber-200' };
    case 'Unpaid':
      return { ar: 'غير مدفوع', en: 'Unpaid', classes: 'bg-slate-100 text-slate-700 border-slate-200' };
    case 'Refunded':
      return { ar: 'مسترد بالكامل', en: 'Refunded', classes: 'bg-purple-50 text-purple-800 border-purple-200' };
    case 'PartiallyRefunded':
      return { ar: 'مسترد جزئياً', en: 'Partially Refunded', classes: 'bg-indigo-50 text-indigo-800 border-indigo-200' };
    case 'Failed':
    case 'Cancelled':
      return { ar: status === 'Failed' ? 'فشل الدفع' : 'ملغي', en: status, classes: 'bg-rose-50 text-rose-800 border-rose-200' };
  }
}

export function settlementStatusMeta(status: SettlementStatus): BadgeMeta {
  switch (status) {
    case 'Draft':
      return { ar: 'مسودة', en: 'Draft', classes: 'bg-amber-50 text-amber-800 border-amber-200' };
    case 'Approved':
      return { ar: 'معتمدة للصرف', en: 'Approved', classes: 'bg-sky-50 text-sky-800 border-sky-200' };
    case 'Paid':
      return { ar: 'تم الصرف', en: 'Paid', classes: 'bg-emerald-50 text-emerald-800 border-emerald-200' };
  }
}

export function reviewStatusMeta(status: ReviewStatus): BadgeMeta {
  switch (status) {
    case 'Visible':
      return { ar: 'ظاهر للعملاء', en: 'Visible', classes: 'bg-emerald-50 text-emerald-800 border-emerald-200' };
    case 'Hidden':
      return { ar: 'مخفي', en: 'Hidden', classes: 'bg-slate-100 text-slate-700 border-slate-300' };
    case 'Flagged':
      return { ar: 'مُبلّغ عنه للمراجعة', en: 'Flagged', classes: 'bg-amber-50 text-amber-800 border-amber-200' };
  }
}

export function ticketStatusMeta(status: TicketStatus): BadgeMeta {
  switch (status) {
    case 'Open':
      return { ar: 'مفتوحة', en: 'Open', classes: 'bg-amber-50 text-amber-800 border-amber-200' };
    case 'InProgress':
      return { ar: 'قيد المعالجة', en: 'In Progress', classes: 'bg-sky-50 text-sky-800 border-sky-200' };
    case 'Resolved':
      return { ar: 'تم الحل', en: 'Resolved', classes: 'bg-emerald-50 text-emerald-800 border-emerald-200' };
    case 'Closed':
      return { ar: 'مغلقة', en: 'Closed', classes: 'bg-slate-100 text-slate-700 border-slate-300' };
  }
}

export function ticketCategoryLabel(cat: TicketCategory, locale: UiLocale): string {
  const map: Record<TicketCategory, { ar: string; en: string }> = {
    MissingItem: { ar: 'صنف ناقص', en: 'Missing Item' },
    WrongItem: { ar: 'صنف خاطئ', en: 'Wrong Item' },
    LateDelivery: { ar: 'تأخر التوصيل', en: 'Late Delivery' },
    QualityIssue: { ar: 'مشكلة جودة', en: 'Quality Issue' },
    CourierBehavior: { ar: 'سلوك المندوب', en: 'Courier Behavior' },
    PaymentIssue: { ar: 'مشكلة دفع', en: 'Payment Issue' },
    AccountIssue: { ar: 'مشكلة حساب', en: 'Account Issue' },
    Other: { ar: 'أخرى', en: 'Other' },
  };
  const entry = map[cat] ?? { ar: cat, en: cat };
  return locale === 'ar' ? entry.ar : entry.en;
}

export function roleLabel(role: RoleName, locale: UiLocale): string {
  const map: Record<RoleName, { ar: string; en: string }> = {
    Customer: { ar: 'عميل', en: 'Customer' },
    StoreOwner: { ar: 'مالك متجر', en: 'Store Owner' },
    StoreStaff: { ar: 'موظف متجر', en: 'Store Staff' },
    Courier: { ar: 'مندوب توصيل', en: 'Courier' },
    AdminSuper: { ar: 'مدير عام', en: 'Super Admin' },
    AdminOperations: { ar: 'إدارة العمليات', en: 'Operations Admin' },
    AdminFinance: { ar: 'الإدارة المالية', en: 'Finance Admin' },
    AdminSupport: { ar: 'الدعم الفني', en: 'Support Admin' },
  };
  const entry = map[role] ?? { ar: role, en: role };
  return locale === 'ar' ? entry.ar : entry.en;
}

export const ORDER_STATUS_LIST: readonly OrderStatus[] = [
  'PendingPayment',
  'Placed',
  'Accepted',
  'Preparing',
  'ReadyForPickup',
  'PickedUp',
  'Delivered',
  'Rejected',
  'Cancelled',
  'Failed',
];

export const CANCEL_REASON_CODES: readonly { code: CancelReasonCode; ar: string; en: string }[] = [
  { code: 'AdminIntervention', ar: 'تدخل إداري مباشر', en: 'Admin Intervention' },
  { code: 'CustomerChangedMind', ar: 'تراجع العميل عن الطلب', en: 'Customer Changed Mind' },
  { code: 'StoreTimeout', ar: 'تأخر المتجر في القبول', en: 'Store Timeout' },
  { code: 'StoreRejected', ar: 'رفض المتجر للطلب', en: 'Store Rejected' },
  { code: 'ItemsUnavailable', ar: 'الأصناف غير متوفرة', en: 'Items Unavailable' },
  { code: 'StoreTooBusy', ar: 'انشغال المتجر الشديد', en: 'Store Too Busy' },
  { code: 'AddressOutOfRange', ar: 'العنوان خارج النطاق', en: 'Address Out of Range' },
  { code: 'CustomerUnreachable', ar: 'تعذر الوصول للعميل', en: 'Customer Unreachable' },
  { code: 'CourierFault', ar: 'مشكلة لدى المندوب', en: 'Courier Fault' },
  { code: 'PaymentTimeout', ar: 'انتهاء مهلة الدفع', en: 'Payment Timeout' },
  { code: 'DuplicateOrder', ar: 'طلب مكرر', en: 'Duplicate Order' },
  { code: 'FraudSuspected', ar: 'اشتباه احتيال', en: 'Fraud Suspected' },
  { code: 'Other', ar: 'سبب آخر', en: 'Other' },
];
