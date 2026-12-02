import { Routes } from '@angular/router';
import { storeOwnerGuard } from '../../core/guards/role.guard';
import { storeStatusGateGuard } from '../../core/guards/status-gate.guard';
import { StoreStatusGateComponent } from './pages/store-status-gate/store-status-gate.component';

export const STORE_ROUTES: Routes = [
  {
    path: 'status',
    component: StoreStatusGateComponent,
    title: 'حالة حساب المتجر — نوى | Store Status',
  },
  {
    path: '',
    canActivate: [storeStatusGateGuard],
    children: [
      {
        path: '',
        pathMatch: 'full',
        loadComponent: () =>
          import('./pages/store-dashboard/store-dashboard.component').then(
            (m) => m.StoreDashboardComponent,
          ),
        title: 'لوحة متابعة المتجر — نوى | NAWA Store Dashboard',
      },
      {
        path: 'orders',
        loadComponent: () =>
          import('./pages/orders/store-orders.component').then((m) => m.StoreOrdersComponent),
        title: 'طابور الطلبات — لوحة المتجر | NAWA Orders',
      },
      {
        path: 'orders/history',
        loadComponent: () =>
          import('./pages/orders/store-orders.component').then((m) => m.StoreOrdersComponent),
        data: { history: true },
        title: 'سجل الطلبات — لوحة المتجر | NAWA Order History',
      },
      {
        path: 'orders/:id',
        loadComponent: () =>
          import('./pages/order-detail/store-order-detail.component').then(
            (m) => m.StoreOrderDetailComponent,
          ),
        title: 'تفاصيل الطلب — لوحة المتجر | NAWA Order Detail',
      },
      {
        path: 'menu',
        loadComponent: () =>
          import('./pages/menu/store-menu-manager.component').then(
            (m) => m.StoreMenuManagerComponent,
          ),
        title: 'إدارة المنيو — لوحة المتجر | NAWA Store Menu',
      },
      {
        path: 'menu/products/new',
        canActivate: [storeOwnerGuard],
        loadComponent: () =>
          import('./pages/product-editor/store-product-editor.component').then(
            (m) => m.StoreProductEditorComponent,
          ),
        title: 'إضافة منتج — لوحة المتجر | NAWA New Product',
      },
      {
        path: 'menu/products/:id/options',
        canActivate: [storeOwnerGuard],
        loadComponent: () =>
          import('./pages/product-options/store-product-options.component').then(
            (m) => m.StoreProductOptionsComponent,
          ),
        title: 'خيارات المنتج — لوحة المتجر | NAWA Product Options',
      },
      {
        path: 'menu/products/:id',
        canActivate: [storeOwnerGuard],
        loadComponent: () =>
          import('./pages/product-editor/store-product-editor.component').then(
            (m) => m.StoreProductEditorComponent,
          ),
        title: 'تعديل المنتج — لوحة المتجر | NAWA Edit Product',
      },
      {
        path: 'hours',
        canActivate: [storeOwnerGuard],
        loadComponent: () =>
          import('./pages/opening-hours/store-opening-hours.component').then(
            (m) => m.StoreOpeningHoursComponent,
          ),
        title: 'مواعيد العمل — لوحة المتجر | NAWA Opening Hours',
      },
      {
        path: 'settings',
        canActivate: [storeOwnerGuard],
        loadComponent: () =>
          import('./pages/settings/store-settings.component').then(
            (m) => m.StoreSettingsComponent,
          ),
        title: 'إعدادات المتجر — لوحة المتجر | NAWA Store Settings',
      },
      {
        path: 'staff',
        canActivate: [storeOwnerGuard],
        loadComponent: () =>
          import('./pages/staff/store-staff.component').then((m) => m.StoreStaffComponent),
        title: 'فريق المتجر — لوحة المتجر | NAWA Store Staff',
      },
      {
        path: 'reviews',
        loadComponent: () =>
          import('./pages/reviews/store-reviews.component').then((m) => m.StoreReviewsComponent),
        title: 'تقييمات العملاء — لوحة المتجر | NAWA Store Reviews',
      },
      {
        path: 'finance',
        canActivate: [storeOwnerGuard],
        loadComponent: () =>
          import('./pages/finance/store-finance.component').then((m) => m.StoreFinanceComponent),
        title: 'المالية وكشف الحساب — لوحة المتجر | NAWA Store Finance',
      },
      {
        path: 'finance/settlements/:id',
        canActivate: [storeOwnerGuard],
        loadComponent: () =>
          import('./pages/settlement-detail/store-settlement-detail.component').then(
            (m) => m.StoreSettlementDetailComponent,
          ),
        title: 'تفاصيل التسوية — لوحة المتجر | NAWA Settlement Detail',
      },
    ],
  },
];
