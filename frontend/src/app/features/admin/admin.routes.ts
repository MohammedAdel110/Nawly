import { Routes } from '@angular/router';
import { adminRoleGuard } from '../../core/guards/role.guard';

export const ADMIN_ROUTES: Routes = [
  {
    path: '',
    pathMatch: 'full',
    canActivate: [adminRoleGuard(['AdminSuper', 'AdminOperations', 'AdminFinance', 'AdminSupport'])],
    loadComponent: () =>
      import('./pages/admin-dashboard/admin-dashboard.component').then(
        (m) => m.AdminDashboardComponent,
      ),
    title: 'نظرة عامة على التشغيل — إدارة نوى | NAWA Admin',
  },
  {
    path: 'orders',
    canActivate: [adminRoleGuard(['AdminSuper', 'AdminOperations', 'AdminSupport'])],
    loadComponent: () =>
      import('./pages/admin-orders/admin-orders.component').then((m) => m.AdminOrdersComponent),
    title: 'سجل جميع الطلبات — إدارة نوى | NAWA Admin Orders',
  },
  {
    path: 'orders/:id',
    canActivate: [adminRoleGuard(['AdminSuper', 'AdminOperations', 'AdminSupport'])],
    loadComponent: () =>
      import('./pages/admin-order-detail/admin-order-detail.component').then(
        (m) => m.AdminOrderDetailComponent,
      ),
    title: 'تفاصيل الطلب والتدخل الإداري — إدارة نوى | NAWA Admin Order Detail',
  },
  {
    path: 'dispatch',
    canActivate: [adminRoleGuard(['AdminSuper', 'AdminOperations'])],
    loadComponent: () =>
      import('./pages/admin-dispatch/admin-dispatch.component').then(
        (m) => m.AdminDispatchComponent,
      ),
    title: 'مراقبة التوصيل والموجات الحية — إدارة نوى | NAWA Dispatch',
  },
  {
    path: 'stores',
    canActivate: [adminRoleGuard(['AdminSuper', 'AdminOperations'])],
    loadComponent: () =>
      import('./pages/admin-stores/admin-stores.component').then((m) => m.AdminStoresComponent),
    title: 'اعتماد وإدارة المتاجر — إدارة نوى | NAWA Stores',
  },
  {
    path: 'couriers',
    canActivate: [adminRoleGuard(['AdminSuper', 'AdminOperations'])],
    loadComponent: () =>
      import('./pages/admin-couriers/admin-couriers.component').then(
        (m) => m.AdminCouriersComponent,
      ),
    title: 'اعتماد وإدارة المناديب — إدارة نوى | NAWA Couriers',
  },
  {
    path: 'users',
    canActivate: [adminRoleGuard(['AdminSuper', 'AdminOperations', 'AdminSupport'])],
    loadComponent: () =>
      import('./pages/admin-users/admin-users.component').then((m) => m.AdminUsersComponent),
    title: 'دليل المستخدمين والصلاحيات — إدارة نوى | NAWA Users',
  },
  {
    path: 'categories',
    canActivate: [adminRoleGuard(['AdminSuper', 'AdminOperations'])],
    loadComponent: () =>
      import('./pages/admin-categories/admin-categories.component').then(
        (m) => m.AdminCategoriesComponent,
      ),
    title: 'تصنيفات المحلات — إدارة نوى | NAWA Categories',
  },
  {
    path: 'zones',
    canActivate: [adminRoleGuard(['AdminSuper', 'AdminOperations'])],
    loadComponent: () =>
      import('./pages/admin-zones-areas/admin-zones-areas.component').then(
        (m) => m.AdminZonesAreasComponent,
      ),
    title: 'نطاقات التوصيل ومناطق نوى — إدارة نوى | NAWA Zones',
  },
  {
    path: 'coupons',
    canActivate: [adminRoleGuard(['AdminSuper', 'AdminOperations'])],
    loadComponent: () =>
      import('./pages/admin-coupons/admin-coupons.component').then((m) => m.AdminCouponsComponent),
    title: 'الكوبونات والعروض الترويجية — إدارة نوى | NAWA Coupons',
  },
  {
    path: 'banners',
    canActivate: [adminRoleGuard(['AdminSuper', 'AdminOperations'])],
    loadComponent: () =>
      import('./pages/admin-banners/admin-banners.component').then((m) => m.AdminBannersComponent),
    title: 'إدارة البانرات الرئيسية — إدارة نوى | NAWA Banners',
  },
  {
    path: 'payments',
    canActivate: [adminRoleGuard(['AdminSuper', 'AdminFinance'])],
    loadComponent: () =>
      import('./pages/admin-payments/admin-payments.component').then(
        (m) => m.AdminPaymentsComponent,
      ),
    title: 'معاملات الدفع والمبالغ المستردة — إدارة نوى | NAWA Payments',
  },
  {
    path: 'finance/settlements',
    canActivate: [adminRoleGuard(['AdminSuper', 'AdminFinance'])],
    loadComponent: () =>
      import('./pages/admin-settlements/admin-settlements.component').then(
        (m) => m.AdminSettlementsComponent,
      ),
    title: 'تسويات المتاجر والمناديب — إدارة نوى | NAWA Settlements',
  },
  {
    path: 'finance/courier-cash',
    canActivate: [adminRoleGuard(['AdminSuper', 'AdminFinance'])],
    loadComponent: () =>
      import('./pages/admin-courier-cash/admin-courier-cash.component').then(
        (m) => m.AdminCourierCashComponent,
      ),
    title: 'مطابقة تحصيل المناديب النقدي — إدارة نوى | NAWA Courier COD',
  },
  {
    path: 'finance/ledger',
    canActivate: [adminRoleGuard(['AdminSuper', 'AdminFinance'])],
    loadComponent: () =>
      import('./pages/admin-ledger/admin-ledger.component').then((m) => m.AdminLedgerComponent),
    title: 'مستكشف القيود المالية — إدارة نوى | NAWA Ledger',
  },
  {
    path: 'reviews',
    canActivate: [adminRoleGuard(['AdminSuper', 'AdminOperations', 'AdminSupport'])],
    loadComponent: () =>
      import('./pages/admin-reviews/admin-reviews.component').then((m) => m.AdminReviewsComponent),
    title: 'مراجعة وإدارة التقييمات — إدارة نوى | NAWA Reviews',
  },
  {
    path: 'support',
    canActivate: [adminRoleGuard(['AdminSuper', 'AdminOperations', 'AdminSupport'])],
    loadComponent: () =>
      import('./pages/admin-support/admin-support.component').then((m) => m.AdminSupportComponent),
    title: 'طابور تذاكر الدعم الفني — إدارة نوى | NAWA Support Queue',
  },
  {
    path: 'broadcast',
    canActivate: [adminRoleGuard(['AdminSuper', 'AdminOperations'])],
    loadComponent: () =>
      import('./pages/admin-broadcast/admin-broadcast.component').then(
        (m) => m.AdminBroadcastComponent,
      ),
    title: 'الإشعارات الجماعية والتنبيهات — إدارة نوى | NAWA Broadcast',
  },
  {
    path: 'settings',
    canActivate: [adminRoleGuard(['AdminSuper'])],
    loadComponent: () =>
      import('./pages/admin-settings/admin-settings.component').then(
        (m) => m.AdminSettingsComponent,
      ),
    title: 'إعدادات النظام والمميزات — إدارة نوى | NAWA Settings',
  },
  {
    path: 'audit',
    canActivate: [adminRoleGuard(['AdminSuper'])],
    loadComponent: () =>
      import('./pages/admin-audit-logs/admin-audit-logs.component').then(
        (m) => m.AdminAuditLogsComponent,
      ),
    title: 'سجل التدقيق الأمني — إدارة نوى | NAWA Audit Logs',
  },
];
