import { Injectable, signal } from '@angular/core';

/** Counts the applied assistant actions, so open pages know when to reload. */
@Injectable({ providedIn: 'root' })
export class AssistantChangesService {
  private readonly revisionSignal = signal(0);
  readonly revision = this.revisionSignal.asReadonly();

  notify(): void {
    this.revisionSignal.update((revision) => revision + 1);
  }
}
