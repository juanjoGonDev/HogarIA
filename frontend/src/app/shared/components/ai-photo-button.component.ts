import {
  Component,
  EventEmitter,
  Input,
  OnChanges,
  OnDestroy,
  Output,
  inject,
  signal
} from '@angular/core';
import { TranslatePipe } from '../../core/pipes/translate.pipe';
import {
  AiPhotoService,
  type AiPhotoKind,
  type AiPhotoView
} from '../../core/services/ai-photo.service';
import { ButtonComponent } from './ui/button/button.component';

const POLL_MS = 4000;

/** Asks the AI for the shared photo of a product or dish and hands it over once it is reviewed. */
@Component({
  selector: 'app-ai-photo-button',
  standalone: true,
  imports: [TranslatePipe, ButtonComponent],
  template: `
    @if (view(); as photo) {
      @if (showLabel && photo.currentIsGenerated) {
        <p class="ai-photo__text" data-test="ai-photo-label">{{ 'ui.ai_photo_label' | t }}</p>
      }
      @if (!photo.available) {
        <p class="ai-photo__text" data-test="ai-photo-unavailable">
          {{ 'ui.ai_photo_unavailable' | t }}
        </p>
      } @else {
        <app-button
          size="sm"
          variant="outline"
          data-test="ai-photo-create"
          [disabled]="photo.status === 'pending' || !name.trim()"
          (onClick)="create()"
        >
          {{ (photo.currentIsGenerated ? 'ui.ai_photo_another' : 'ui.ai_photo_create') | t }}
        </app-button>
      }
      <p class="ai-photo__text" role="status" data-test="ai-photo-status">
        @if (photo.status === 'pending') {
          {{ 'ui.ai_photo_pending' | t }}
        } @else if (failed()) {
          {{ 'ui.ai_photo_failed' | t }}
        }
      </p>
    }
  `,
  styles: [
    `
      :host {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        gap: var(--space-2);
      }
      .ai-photo__text {
        margin: 0;
        color: var(--text-secondary);
        font-size: var(--text-sm);
      }
      .ai-photo__text:empty {
        display: none;
      }
    `
  ]
})
export class AiPhotoButtonComponent implements OnChanges, OnDestroy {
  @Input({ required: true }) kind!: AiPhotoKind;
  @Input({ required: true }) name = '';
  @Input() current: string | null = null;
  /** Off where the photo already carries its own credit. */
  @Input() showLabel = true;
  @Output() readonly created = new EventEmitter<{ photoId: string; image: string }>();

  private readonly photos = inject(AiPhotoService);
  readonly view = signal<AiPhotoView | null>(null);
  readonly failed = signal(false);

  private requested = false;
  private destroyed = false;
  private timer?: ReturnType<typeof setTimeout>;

  ngOnChanges(): void {
    if (this.requested) return;
    void this.refresh();
  }

  ngOnDestroy(): void {
    this.destroyed = true;
    clearTimeout(this.timer);
  }

  async create(): Promise<void> {
    if (this.requested) return;
    this.requested = true;
    this.failed.set(false);
    try {
      this.show(await this.photos.create(this.request()));
    } catch {
      this.requested = false;
      this.failed.set(true);
    }
  }

  private request() {
    return { kind: this.kind, name: this.name.trim(), current: this.current };
  }

  /** Leaving the screen does not stop the photo: the server finishes it and this reads it later. */
  private async refresh(): Promise<void> {
    clearTimeout(this.timer);
    if (!this.name.trim()) return;
    const request = this.request();
    try {
      const view = await this.photos.read(request);
      if (request.name === this.name.trim() && request.current === this.current) this.show(view);
    } catch {
      this.view.set(null);
      this.requested = false;
    }
  }

  private show(view: AiPhotoView): void {
    if (this.destroyed) return;
    this.view.set(view);
    if (view.status === 'pending') {
      clearTimeout(this.timer);
      this.timer = setTimeout(() => void this.refresh(), POLL_MS);
      return;
    }
    if (!this.requested) return;
    this.requested = false;
    if (view.status === 'ready' && view.photoId && view.image && view.image !== this.current) {
      this.created.emit({ photoId: view.photoId, image: view.image });
    } else {
      this.failed.set(true);
    }
  }
}
