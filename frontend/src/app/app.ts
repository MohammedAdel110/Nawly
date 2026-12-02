import { Component, inject } from '@angular/core';
import { RouterOutlet } from '@angular/router';
import { I18nService } from './core/i18n/i18n.service';
import { NawlyAreaPickerModalComponent } from './shared/components/area-picker-modal/nawly-area-picker-modal.component';
import { NawlyToastHostComponent } from './shared/components/toast-host/nawly-toast-host.component';

@Component({
  selector: 'app-root',
  imports: [RouterOutlet, NawlyToastHostComponent, NawlyAreaPickerModalComponent],
  templateUrl: './app.html',
  styleUrl: './app.css',
})
export class App {
  protected readonly i18n = inject(I18nService);
}
