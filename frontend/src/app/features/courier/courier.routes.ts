import { Routes } from '@angular/router';
import { courierStatusGateGuard } from '../../core/guards/status-gate.guard';
import { CourierStatusGateComponent } from './pages/courier-status-gate/courier-status-gate.component';

export const COURIER_ROUTES: Routes = [
  {
    path: 'status',
    component: CourierStatusGateComponent,
    title: 'حالة حساب المندوب — نوى | Courier Status',
  },
  {
    path: '',
    canActivate: [courierStatusGateGuard],
    children: [
      {
        path: '',
        pathMatch: 'full',
        loadComponent: () =>
          import('./pages/duty-board/courier-duty-board.component').then(
            (m) => m.CourierDutyBoardComponent,
          ),
        title: 'لوحة الكابتن — نوى | NAWA Courier Duty Board',
      },
      {
        path: 'deliveries/:id',
        loadComponent: () =>
          import('./pages/delivery-stepper/courier-delivery-stepper.component').then(
            (m) => m.CourierDeliveryStepperComponent,
          ),
        title: 'تفاصيل وخطوات التوصيل — نوى | NAWA Delivery Stepper',
      },
      {
        path: 'earnings',
        loadComponent: () =>
          import('./pages/earnings/courier-earnings.component').then(
            (m) => m.CourierEarningsComponent,
          ),
        title: 'أرباح الكابتن والتسويات — نوى | NAWA Courier Earnings',
      },
      {
        path: 'profile',
        loadComponent: () =>
          import('./pages/profile/courier-profile.component').then(
            (m) => m.CourierProfileComponent,
          ),
        title: 'ملف المندوب والمركبة — نوى | NAWA Courier Profile',
      },
    ],
  },
];
