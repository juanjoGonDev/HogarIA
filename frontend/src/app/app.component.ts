import { Component, OnInit, inject } from '@angular/core';
import { RouterOutlet } from '@angular/router';
import { AppUpdateNoticeComponent } from './shared/components/app-update-notice.component';
import { OutboxService } from './core/services/outbox.service';
import { STORAGE_KEYS } from './core/services/storage.service';

@Component({
  selector: 'app-root',
  standalone: true,
  imports: [RouterOutlet, AppUpdateNoticeComponent],
  template: `
    <app-update-notice />
    <router-outlet></router-outlet>
  `,
  styles: [
    `
      :host {
        display: block;
        min-height: 100vh;
      }
    `
  ]
})
export class AppComponent implements OnInit {
  /** Created at start-up so changes left from the last visit go out from any screen. */
  protected readonly outbox = inject(OutboxService);

  ngOnInit(): void {
    // Initialize theme from localStorage
    const theme = localStorage.getItem(STORAGE_KEYS.theme) || 'light';
    document.documentElement.setAttribute('data-theme', theme);
  }
}
