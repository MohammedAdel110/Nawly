import { Routes } from '@angular/router';
import { guestOnlyGuard, unsavedChangesGuard } from './core/guards/auth.guard';
import { adminRoleGuard, courierRoleGuard, storeRoleGuard } from './core/guards/role.guard';

export const routes: Routes = [
  // A-01: Customer Sign-in / Verified Registration
  {
    path: 'signin',
    canActivate: [guestOnlyGuard],
    loadComponent: () =>
      import('./features/public/pages/customer-signin/customer-signin.component').then(
        (m) => m.CustomerSigninComponent,
      ),
    title: 'دخول العملاء — نوى | NAWA Customer Sign in',
  },
  {
    path: 'register',
    canActivate: [guestOnlyGuard],
    data: { initialMode: 'register' },
    loadComponent: () =>
      import('./features/public/pages/customer-signin/customer-signin.component').then(
        (m) => m.CustomerSigninComponent,
      ),
    title: 'إنشاء حساب عميل — نوى | NAWA Create Account',
  },
  // Dedicated Partners & Delivery Hub (Store Owners + Couriers)
  {
    path: 'partners',
    loadComponent: () =>
      import('./features/public/pages/partners-hub/partners-hub.component').then(
        (m) => m.PartnersHubComponent,
      ),
    title: 'بوابة الشركاء والتوصيل — نوى | NAWA Partners & Delivery',
  },
  // A-02: Store, Courier & Admin Password + MFA Sign-in
  {
    path: 'staff/signin',
    canActivate: [guestOnlyGuard],
    loadComponent: () =>
      import('./features/public/pages/staff-signin/staff-signin.component').then(
        (m) => m.StaffSigninComponent,
      ),
    title: 'بوابة الشركاء والإدارة — نوى | NAWA Partner Sign in',
  },
  // A-03: Join as a Store (4-step wizard)
  {
    path: 'join/store',
    canDeactivate: [unsavedChangesGuard],
    loadComponent: () =>
      import('./features/public/pages/join-store/join-store.component').then(
        (m) => m.JoinStoreComponent,
      ),
    title: 'سجّل محلك — نوى | Join NAWA as a Store',
  },
  // A-04: Join as a Courier
  {
    path: 'join/courier',
    loadComponent: () =>
      import('./features/public/pages/join-courier/join-courier.component').then(
        (m) => m.JoinCourierComponent,
      ),
    title: 'انضم كمندوب توصيل — نوى | Join NAWA as a Courier',
  },
  // A-05: Legal, Help & System Pages
  {
    path: 'terms',
    loadComponent: () =>
      import('./features/public/pages/legal-page/legal-page.component').then(
        (m) => m.LegalPageComponent,
      ),
    data: { legalType: 'terms' },
    title: 'الشروط والأحكام — نوى | NAWA Terms of Service',
  },
  {
    path: 'privacy',
    loadComponent: () =>
      import('./features/public/pages/legal-page/legal-page.component').then(
        (m) => m.LegalPageComponent,
      ),
    data: { legalType: 'privacy' },
    title: 'سياسة الخصوصية — نوى | NAWA Privacy Policy',
  },
  {
    path: 'help',
    loadComponent: () =>
      import('./features/public/pages/help-page/help-page.component').then(
        (m) => m.HelpPageComponent,
      ),
    title: 'المساعدة والدعم — نوى | NAWA Help & Support',
  },
  {
    path: '404',
    loadComponent: () =>
      import('./features/public/pages/system-status-page/system-status-page.component').then(
        (m) => m.SystemStatusPageComponent,
      ),
    data: { kind: 'not-found' },
    title: 'الصفحة غير موجودة — نوى | NAWA',
  },
  {
    path: 'forbidden',
    loadComponent: () =>
      import('./features/public/pages/system-status-page/system-status-page.component').then(
        (m) => m.SystemStatusPageComponent,
      ),
    data: { kind: 'forbidden' },
    title: 'غير مصرح — نوى | NAWA',
  },
  {
    path: 'error',
    loadComponent: () =>
      import('./features/public/pages/system-status-page/system-status-page.component').then(
        (m) => m.SystemStatusPageComponent,
      ),
    data: { kind: 'error' },
    title: 'خطأ في النظام — نوى | NAWA',
  },
  {
    path: 'offline',
    loadComponent: () =>
      import('./features/public/pages/system-status-page/system-status-page.component').then(
        (m) => m.SystemStatusPageComponent,
      ),
    data: { kind: 'offline' },
    title: 'لا يوجد اتصال — نوى | NAWA',
  },
  {
    path: 'maintenance',
    loadComponent: () =>
      import('./features/public/pages/system-status-page/system-status-page.component').then(
        (m) => m.SystemStatusPageComponent,
      ),
    data: { kind: 'maintenance' },
    title: 'صيانة النظام — نوى | NAWA',
  },

  // Lazy-loaded Role Portals (S-01..S-14, K-01..K-07, M-01..M-20)
  {
    path: 'store',
    canActivate: [storeRoleGuard],
    loadChildren: () => import('./features/store/store.routes').then((m) => m.STORE_ROUTES),
  },
  {
    path: 'courier',
    canActivate: [courierRoleGuard],
    loadChildren: () => import('./features/courier/courier.routes').then((m) => m.COURIER_ROUTES),
  },
  {
    path: 'admin',
    canActivate: [adminRoleGuard()],
    loadChildren: () => import('./features/admin/admin.routes').then((m) => m.ADMIN_ROUTES),
  },

  // Lazy-loaded Customer App (C-01..C-20, root discovery + protected checkout/account)
  {
    path: '',
    loadChildren: () => import('./features/customer/customer.routes').then((m) => m.CUSTOMER_ROUTES),
  },

  // Catch-all -> 404
  {
    path: '**',
    loadComponent: () =>
      import('./features/public/pages/system-status-page/system-status-page.component').then(
        (m) => m.SystemStatusPageComponent,
      ),
    data: { kind: 'not-found' },
  },
];
