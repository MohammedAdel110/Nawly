import { Routes } from '@angular/router';
import { authGuard, unsavedChangesGuard } from '../../core/guards/auth.guard';
import { customerGuard } from '../../core/guards/role.guard';

export const CUSTOMER_ROUTES: Routes = [
  // C-01: Customer Home
  {
    path: '',
    pathMatch: 'full',
    loadComponent: () =>
      import('./pages/home/customer-home.component').then((m) => m.CustomerHomeComponent),
    title: 'نوى — كل طلباتك لحد عندك | NAWA Home',
  },
  // C-02: Delivery Area Picker (Standalone Page Route)
  {
    path: 'area',
    loadComponent: () =>
      import('./pages/area/area-picker-page.component').then((m) => m.AreaPickerPageComponent),
    title: 'تحديد منطقة التوصيل — نوى | NAWA Delivery Area',
  },
  // C-03: Store Listing & Directory
  {
    path: 'stores',
    loadComponent: () =>
      import('./pages/store-listing/store-listing.component').then((m) => m.StoreListingComponent),
    title: 'دليل المحلات والمتاجر — نوى | NAWA Stores',
  },
  // C-04: Unified Store & Product Search
  {
    path: 'search',
    loadComponent: () =>
      import('./pages/search/customer-search.component').then((m) => m.CustomerSearchComponent),
    title: 'البحث عن المحلات والأصناف — نوى | NAWA Search',
  },
  // C-05: Store Page & Menu
  {
    path: 'stores/:slug',
    loadComponent: () =>
      import('./pages/store-detail/store-detail.component').then((m) => m.StoreDetailComponent),
    title: 'صفحة المتجر والمنيو — نوى | NAWA Store',
  },
  // C-07: Shopping Cart
  {
    path: 'cart',
    loadComponent: () =>
      import('./pages/cart/customer-cart.component').then((m) => m.CustomerCartComponent),
    title: 'سلة المشتريات — نوى | NAWA Cart',
  },
  // C-08: Checkout
  {
    path: 'checkout',
    canActivate: [customerGuard],
    loadComponent: () =>
      import('./pages/checkout/customer-checkout.component').then(
        (m) => m.CustomerCheckoutComponent,
      ),
    title: 'إتمام الطلب والدفع — نوى | NAWA Checkout',
  },
  // C-11: Order History
  {
    path: 'orders',
    canActivate: [customerGuard],
    loadComponent: () =>
      import('./pages/orders/customer-orders.component').then((m) => m.CustomerOrdersComponent),
    title: 'طلباتي السابقة والحالية — نوى | NAWA Orders',
  },
  // C-09: Online Payment & Retry
  {
    path: 'orders/:id/payment',
    canActivate: [customerGuard],
    loadComponent: () =>
      import('./pages/order-payment/customer-order-payment.component').then(
        (m) => m.CustomerOrderPaymentComponent,
      ),
    title: 'الدفع الإلكتروني وإعادة المحاولة — نوى | NAWA Payment',
  },
  // C-12: Rate Order & Review
  {
    path: 'orders/:id/review',
    canActivate: [customerGuard],
    loadComponent: () =>
      import('./pages/order-review/customer-order-review.component').then(
        (m) => m.CustomerOrderReviewComponent,
      ),
    title: 'تقييم الطلب والمتجر — نوى | NAWA Order Review',
  },
  // C-10: Order Confirmation & Live Tracking
  {
    path: 'orders/:id',
    canActivate: [customerGuard],
    loadComponent: () =>
      import('./pages/order-detail/customer-order-detail.component').then(
        (m) => m.CustomerOrderDetailComponent,
      ),
    title: 'تأكيد الطلب والتتبع المباشر — نوى | NAWA Order Tracking',
  },
  // C-13: Saved Addresses
  {
    path: 'account/addresses',
    canActivate: [customerGuard],
    loadComponent: () =>
      import('./pages/addresses/saved-addresses.component').then((m) => m.SavedAddressesComponent),
    title: 'العناوين المحفوظة — نوى | NAWA Saved Addresses',
  },
  // C-14: Favorite Stores
  {
    path: 'account/favorites',
    canActivate: [customerGuard],
    loadComponent: () =>
      import('./pages/favorites/account-favorites.component').then(
        (m) => m.AccountFavoritesComponent,
      ),
    title: 'المتاجر المفضلة — نوى | NAWA Favorites',
  },
  // C-15: Profile Settings
  {
    path: 'account/profile',
    canActivate: [authGuard],
    canDeactivate: [unsavedChangesGuard],
    loadComponent: () =>
      import('./pages/account-profile/account-profile.component').then(
        (m) => m.AccountProfileComponent,
      ),
    title: 'حسابي والبيانات الشخصية — نوى | NAWA Profile',
  },
  // C-16: Security & Active Sessions
  {
    path: 'account/security',
    canActivate: [authGuard],
    loadComponent: () =>
      import('./pages/account-security/account-security.component').then(
        (m) => m.AccountSecurityComponent,
      ),
    title: 'الأمان والجلسات والخصوصية — نوى | NAWA Security',
  },
  // C-17: Notifications Center
  {
    path: 'notifications',
    canActivate: [authGuard],
    loadComponent: () =>
      import('./pages/notifications/notifications-center.component').then(
        (m) => m.NotificationsCenterComponent,
      ),
    title: 'الإشعارات والتنبيهات — نوى | NAWA Notifications',
  },
  // C-18: My Support Tickets
  {
    path: 'support',
    canActivate: [customerGuard],
    loadComponent: () =>
      import('./pages/support/support-tickets.component').then((m) => m.SupportTicketsComponent),
    title: 'مركز الدعم والتذاكر — نوى | NAWA Support',
  },
  // C-19: New Support Ticket
  {
    path: 'support/new',
    canActivate: [customerGuard],
    loadComponent: () =>
      import('./pages/support/support-new-ticket.component').then(
        (m) => m.SupportNewTicketComponent,
      ),
    title: 'فتح تذكرة دعم جديدة — نوى | NAWA New Ticket',
  },
  // C-20: Support Ticket Thread
  {
    path: 'support/:id',
    canActivate: [customerGuard],
    loadComponent: () =>
      import('./pages/support/support-ticket-detail.component').then(
        (m) => m.SupportTicketDetailComponent,
      ),
    title: 'محادثة تذكرة الدعم — نوى | NAWA Support Ticket',
  },
];
