import { Routes } from '@angular/router';
import { LogsComponent } from './logs.component';

export const LOGS_ROUTES: Routes = [
  { path: '', data: { title: 'nav.logs' }, component: LogsComponent }
];
