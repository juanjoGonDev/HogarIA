import { onHouseholdContextChange } from '../../core/utils/household-context';
import { Component, computed, effect, inject, signal, OnInit, OnDestroy } from '@angular/core';
import { RouterLink } from '@angular/router';
import { ReceiptsService } from '../../core/services/receipts.service';
import { I18nService } from '../../core/services/i18n.service';
import { IconComponent } from '../../shared/components/ui/icon/icon.component';
import { ButtonComponent } from '../../shared/components/ui/button/button.component';
import { LoadingComponent } from '../../shared/components/ui/loading/loading.component';
import { TranslatePipe } from '../../core/pipes/translate.pipe';
import { LoadErrorComponent } from '../../shared/components/ui/load-error/load-error.component';
import { ConfirmService } from '../../core/services/confirm.service';
import { ToastService } from '../../core/services/toast.service';
import { ReceiptRowComponent, describeReceipt } from './receipt-row.component';

/**
 * La bandeja de tickets (HOGARIA-SPEC ## 12aj).
 *
 * Subir es lo primero: un recuadro grande que acepta arrastrar o elegir —imagen o PDF, que
 * la firma la valida el server—. Las fotos de un mismo ticket se juntan y se envían a la vez; la
 * bandeja lo enseña con su estado del pipeline y el icono de la cabecera empieza a girar.
 * El resto (líneas, tienda, confirmar) vive en la ficha.
 */

/** El mismo techo que el server. */
const MAX_PAGINAS = 6;

@Component({
  selector: 'app-receipts',
  standalone: true,
  imports: [
    RouterLink,
    IconComponent,
    ButtonComponent,
    LoadErrorComponent,
    ReceiptRowComponent,
    LoadingComponent,
    TranslatePipe
  ],
  template: `
    <div class="tickets">
      <header class="tickets__head">
        <h1 class="tickets__title app-bar-title">{{ 'receipts.titulo' | t }}</h1>
        <p class="tickets__subtitle">{{ 'receipts.subtitulo' | t }}</p>
      </header>

      <!-- La subida: arrastrar o elegir. La firma del fichero (png/jpg/webp/pdf) la valida el
           server; aqui solo se mira el tamano para no subir diez megas en balde. -->
      <label
        class="tickets__drop"
        [class.tickets__drop--over]="arrastrando()"
        [class.tickets__drop--busy]="subiendo()"
        data-test="ticket-drop"
        (dragover)="alArrastrar($event, true)"
        (dragleave)="alArrastrar($event, false)"
        (drop)="alSoltar($event)"
      >
        <input
          type="file"
          accept="image/png,image/jpeg,image/webp,application/pdf"
          multiple
          name="ticketFile"
          [disabled]="subiendo()"
          (change)="elegir($event)"
        />
        <app-icon name="description" [size]="28" [label]="null" />
        <span class="tickets__drop-title">
          @if (subiendo()) {
            {{ 'receipts.subiendo' | t }}
          } @else {
            @if (paginas().length > 0) {
              {{ 'receipts.anadir_foto' | t }}
            } @else {
              {{ 'receipts.suelta_el_ticket_aqui' | t }} — {{ 'receipts.o_elige_el_fichero' | t }}
            }
          }
        </span>
        <span class="tickets__drop-hint">{{ 'receipts.formatos_y_tamano' | t }}</span>
      </label>

      @if (errorSubida()) {
        <p class="tickets__error" role="alert" data-test="ticket-upload-error">
          {{ errorSubida() }}
        </p>
      }

      @if (paginas().length > 0) {
        <section class="tickets__envio" data-test="ticket-paginas">
          <p class="tickets__subtitle">{{ 'receipts.mismo_ticket' | t }}</p>
          <ol class="tickets__paginas">
            @for (pagina of paginas(); track pagina.url) {
              <li class="tickets__pagina" data-test="ticket-pagina">
                @if (pagina.file.type === 'application/pdf') {
                  <span class="tickets__miniatura">
                    <app-icon name="description" [size]="28" [label]="pagina.file.name" />
                  </span>
                } @else {
                  <img
                    class="tickets__miniatura"
                    [src]="pagina.url"
                    [alt]="'receipts.ver_foto' | t: { n: $index + 1 }"
                  />
                }
                <button
                  type="button"
                  class="tickets__quitar"
                  [disabled]="subiendo()"
                  [attr.aria-label]="'receipts.quitar_foto' | t: { n: $index + 1 }"
                  (click)="quitarPagina(pagina.url)"
                >
                  <app-icon name="close" [size]="18" [label]="null" />
                </button>
              </li>
            }
          </ol>
          <app-button
            variant="primary"
            type="button"
            [touchTarget]="true"
            [loading]="subiendo()"
            (onClick)="enviar()"
            data-test="ticket-enviar"
          >
            {{ 'receipts.leer_ticket' | t }}
          </app-button>
        </section>
      }

      @if (
        !service.loading() &&
        !service.historyLoading() &&
        service.receipts().length === 0 &&
        service.history().length === 0
      ) {
        <div class="tickets__vacio">
          <span class="tickets__vacio-title">{{ 'receipts.sin_tickets' | t }}</span>
          <span class="tickets__vacio-hint">{{ 'receipts.sin_tickets_hint' | t }}</span>
        </div>
      }

      @if (service.receipts().length > 0) {
        <section class="tickets__seccion" aria-labelledby="tickets-active-heading">
          <h2 class="tickets__section-title" id="tickets-active-heading">
            {{ 'receipts.en_curso' | t }}
          </h2>
          <ul class="tickets__lista">
            @for (ticket of service.receipts(); track ticket.id) {
              <li [attr.data-test]="'ticket-' + ticket.status">
                <app-receipt-row [receipt]="ticket" />
              </li>
            }
          </ul>
        </section>
      }

      <section
        class="tickets__seccion"
        aria-labelledby="tickets-history-heading"
        data-test="receipt-history"
      >
        <div class="tickets__section-head">
          <h2 class="tickets__section-title" id="tickets-history-heading">
            {{ 'receipts.historial' | t }}
          </h2>
          <a
            class="tickets__ver-todo"
            routerLink="/receipts/history"
            data-test="receipt-history-link"
          >
            <app-icon name="search" [size]="18" [label]="null" />
            {{ 'receipts.ver_historial' | t }}
          </a>
        </div>
        @if (service.history().length > 0) {
          <ul class="tickets__lista">
            @for (ticket of ultimos(); track ticket.id) {
              <li data-test="ticket-history-item"><app-receipt-row [receipt]="ticket" /></li>
            }
          </ul>
        } @else if (!service.historyLoading() && !service.historyError()) {
          <p class="tickets__history-empty">{{ 'receipts.historial_vacio' | t }}</p>
        }
        @if (service.historyError()) {
          <app-load-error [message]="'history.error' | t" (retry)="service.retryHistory()" />
        }
      </section>

      @if (
        (service.loading() && service.receipts().length === 0) ||
        (service.historyLoading() && service.history().length === 0)
      ) {
        <app-loading />
      }
    </div>
  `,
  styles: [
    `
      .tickets {
        display: grid;
        gap: var(--space-4, 16px);
        max-width: 760px;
        margin: 0 auto;
        padding-block: var(--container-padding);
      }

      .tickets__head {
        display: grid;
        gap: 4px;
      }

      .tickets__seccion {
        display: grid;
        gap: var(--space-3, 12px);
      }

      .tickets__section-title {
        margin: 0;
        font-size: var(--text-lg, 18px);
        font-weight: var(--font-semibold, 600);
        color: var(--text-primary);
      }

      .tickets__title {
        margin: 0;
        font-size: var(--text-2xl, 24px);
        font-weight: var(--font-bold, 700);
        color: var(--text-primary);
      }

      .tickets__subtitle {
        margin: 0;
        font-size: var(--text-sm, 14px);
        color: var(--text-secondary);
      }

      .tickets__drop {
        display: grid;
        justify-items: center;
        gap: 6px;
        padding: var(--space-6, 28px) var(--space-4, 16px);
        border: 2px dashed var(--border-default, #d5d9e0);
        border-radius: var(--radius-lg, 14px);
        background: var(--bg-secondary, #f7f8fa);
        color: var(--text-secondary);
        cursor: pointer;
        text-align: center;
        transition:
          border-color 0.15s ease,
          background 0.15s ease;
      }

      .tickets__drop:hover,
      .tickets__drop--over {
        border-color: var(--primary, #4f7df9);
        background: color-mix(in srgb, var(--primary, #4f7df9) 6%, var(--bg-secondary, #f7f8fa));
      }

      .tickets__drop--busy {
        opacity: 0.7;
        pointer-events: none;
      }

      .tickets__drop input {
        position: absolute;
        width: 1px;
        height: 1px;
        opacity: 0;
        pointer-events: none;
      }

      .tickets__drop-title {
        font-size: var(--text-base, 16px);
        font-weight: var(--font-medium, 500);
        color: var(--text-primary);
      }

      .tickets__drop-hint {
        font-size: var(--text-xs, 12px);
        color: var(--text-tertiary, #9aa1ab);
      }

      .tickets__envio,
      .tickets__paginas {
        display: grid;
        gap: var(--space-3, 12px);
      }

      .tickets__envio app-button {
        justify-self: start;
      }

      .tickets__paginas {
        grid-template-columns: repeat(auto-fill, minmax(96px, 1fr));
        margin: 0;
        padding: 0;
        list-style: none;
      }

      .tickets__pagina {
        position: relative;
      }

      .tickets__miniatura {
        display: grid;
        place-items: center;
        box-sizing: border-box;
        width: 100%;
        aspect-ratio: 3 / 4;
        object-fit: cover;
        border: 1px solid var(--border-default);
        border-radius: var(--radius-md, 10px);
        background: var(--bg-tertiary);
        color: var(--text-secondary);
      }

      .tickets__quitar {
        position: absolute;
        top: 0;
        right: 0;
        display: grid;
        place-items: center;
        width: 44px;
        height: 44px;
        padding: 0;
        border: none;
        border-radius: var(--radius-md, 10px);
        background: var(--color-neutral-800);
        color: var(--text-inverse);
        cursor: pointer;
      }

      .tickets__quitar:hover:not(:disabled) {
        background: var(--color-neutral-700);
      }

      .tickets__quitar:focus-visible {
        outline: 2px solid var(--primary);
        outline-offset: 2px;
      }

      .tickets__error {
        margin: 0;
        padding: var(--space-2, 8px) var(--space-3, 12px);
        border-radius: var(--radius-md, 10px);
        background: color-mix(in srgb, var(--danger, #d64545) 10%, transparent);
        color: var(--danger, #d64545);
        font-size: var(--text-sm, 14px);
      }

      .tickets__vacio {
        display: grid;
        gap: 4px;
        padding: var(--space-6, 28px) 0;
        text-align: center;
      }

      .tickets__vacio-title {
        font-size: var(--text-base, 16px);
        font-weight: var(--font-medium, 500);
        color: var(--text-primary);
      }

      .tickets__vacio-hint {
        font-size: var(--text-sm, 14px);
        color: var(--text-secondary);
      }

      .tickets__history-empty {
        margin: 0;
        font-size: var(--text-sm, 14px);
        color: var(--text-secondary);
      }

      .tickets__section-head {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: var(--space-3);
      }

      .tickets__ver-todo {
        display: inline-flex;
        align-items: center;
        gap: var(--space-2);
        min-height: 44px;
        color: var(--primary-dark, var(--primary));
        font-size: var(--text-sm);
        font-weight: var(--font-medium);
      }

      .tickets__lista {
        list-style: none;
        margin: 0;
        padding: 0;
        display: grid;
        gap: var(--space-2, 8px);
      }
    `
  ]
})
export class ReceiptsComponent implements OnInit, OnDestroy {
  readonly service = inject(ReceiptsService);

  readonly ultimos = computed(() => this.service.history().slice(0, 5));

  /**
   * La bandeja se repinta sola cuando la cola se mueve: al fallar o terminar una lectura, el
   * estado del ticket en la lista cambia («En cola» → «Falló») sin que nadie recargue. La
   * firma (id:estado de cada trabajo) es lo que detecta el movimiento —que haya fallado uno
   * no cambia el numero de trabajos, cambia su estado—. El effect va en el constructor, que
   * es donde vive el contexto de inyeccion.
   */
  private firmaDeCola = '';
  private readonly vigilante = effect(() => {
    const firma = this.service
      .queue()
      .jobs.map((trabajo) => `${trabajo.id}:${trabajo.status}`)
      .join('|');
    if (firma === this.firmaDeCola) return;
    const primera = this.firmaDeCola === '';
    this.firmaDeCola = firma;
    // La primera foto de la cola no dispara una recarga: ambas secciones ya se están cargando.
    if (!primera) {
      this.service.loadReceipts();
      this.service.loadHistory();
    }
  });

  readonly arrastrando = signal(false);
  readonly subiendo = signal(false);
  readonly paginas = signal<{ file: File; url: string }[]>([]);
  readonly errorSubida = signal<string | null>(null);

  constructor() {
    onHouseholdContextChange(() => {
      this.service.loadReceipts();
      this.service.loadHistory();
    });
  }

  ngOnInit(): void {
    this.service.watch();
    this.service.loadReceipts();
    this.service.historyPages.filter({});
  }

  ngOnDestroy(): void {
    this.vaciarPaginas();
    this.service.unwatch();
  }

  alArrastrar(event: DragEvent, encima: boolean): void {
    event.preventDefault();
    this.arrastrando.set(encima);
  }

  alSoltar(event: DragEvent): void {
    event.preventDefault();
    this.arrastrando.set(false);
    this.anadir(event.dataTransfer?.files);
  }

  elegir(event: Event): void {
    const input = event.target as HTMLInputElement;
    this.anadir(input.files);
    input.value = '';
  }

  private anadir(ficheros: ArrayLike<File> | null | undefined): void {
    this.errorSubida.set(null);
    for (const file of Array.from(ficheros ?? [])) {
      if (!/^(image\/(png|jpe?g|webp)|application\/pdf)$/.test(file.type)) {
        this.errorSubida.set(this.i18n.t('receipts.eso_no_es_un_ticket'));
      } else if (file.size > 10 * 1024 * 1024) {
        this.errorSubida.set(this.i18n.t('receipts.pesa_demasiado'));
      } else if (this.paginas().length >= MAX_PAGINAS) {
        this.errorSubida.set(this.i18n.t('receipts.demasiadas_fotos', { n: MAX_PAGINAS }));
      } else {
        const url = URL.createObjectURL(file);
        this.paginas.update((lista) => [...lista, { file, url }]);
      }
    }
  }

  quitarPagina(url: string): void {
    URL.revokeObjectURL(url);
    this.paginas.update((lista) => lista.filter((pagina) => pagina.url !== url));
  }

  private vaciarPaginas(): void {
    for (const { url } of this.paginas()) URL.revokeObjectURL(url);
    this.paginas.set([]);
  }

  async enviar(): Promise<void> {
    if (this.subiendo() || this.paginas().length === 0) return;
    this.errorSubida.set(null);
    this.subiendo.set(true);
    const ficheros = this.paginas().map(({ file }) => file);
    let subido = await this.service.upload(ficheros);
    if (subido && 'alreadyUploaded' in subido) {
      const insistir = await this.confirm.confirm({
        title: this.i18n.t('receipts.duplicado_subido'),
        message: describeReceipt(subido.alreadyUploaded, this.i18n),
        confirmText: this.i18n.t('receipts.duplicado_subir'),
        cancelText: this.i18n.t('receipts.duplicado_no_subir'),
        variant: 'primary'
      });
      if (!insistir) {
        this.subiendo.set(false);
        this.vaciarPaginas();
        this.toast.info(this.i18n.t('receipts.duplicado_descartado'));
        return;
      }
      subido = await this.service.upload(ficheros, true);
    }
    this.subiendo.set(false);
    if (subido) {
      this.vaciarPaginas();
      this.service.loadReceipts();
      // La primera lectura de la cola puede llegar cuando el trabajo ya está creado y no
      // dispara el efecto de cambios; recarga también el historial tras aceptar el fichero.
      this.service.loadHistory();
      void this.service.refreshQueue().subscribe(() => undefined);
    } else {
      this.errorSubida.set(this.i18n.t('receipts.no_se_ha_podido'));
    }
  }

  private readonly i18n = inject(I18nService);
  private readonly confirm = inject(ConfirmService);
  private readonly toast = inject(ToastService);
}
