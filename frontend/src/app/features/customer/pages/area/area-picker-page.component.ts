import { Component } from '@angular/core';
import { NawlyAreaPickerModalComponent } from '../../../../shared/components/area-picker-modal/nawly-area-picker-modal.component';

@Component({
  selector: 'nawly-area-picker-page',
  standalone: true,
  imports: [NawlyAreaPickerModalComponent],
  template: `<nawly-area-picker-modal mode="page" />`,
})
export class AreaPickerPageComponent {}
