import { PendingActionsService } from '../../core/services/pending-actions.service';
import { Component, computed, effect, inject, OnDestroy, OnInit, signal } from '@angular/core';
import { CommonModule, DatePipe, DecimalPipe } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { interval } from 'rxjs';
import { switchMap, takeWhile } from 'rxjs/operators';
import { ReceiptsService } from '../../core/services/receipts.service';
import { PantryService } from '../../core/services/pantry.service';
import { ToastService } from '../../core/services/toast.service';
import { ConfirmService } from '../../core/services/confirm.service';
import { I18nService } from '../../core/services/i18n.service';
import { ClipboardService } from '../../core/services/clipboard.service';
import { dateLocale, toDayKey } from '../../core/time';
import { IconComponent } from '../../shared/components/ui/icon/icon.component';
import { safeAiJobDiagnosticTrace } from '../../shared/utils/ai-job-diagnostic';
import { ButtonComponent } from '../../shared/components/ui/button/button.component';
import { BadgeComponent } from '../../shared/components/ui/badge/badge.component';
import { InputComponent } from '../../shared/components/ui/input/input.component';
import { PickerComponent } from '../../shared/components/ui/picker/picker.component';
import { LoadingComponent } from '../../shared/components/ui/loading/loading.component';
import { LoadErrorComponent } from '../../shared/components/ui/load-error/load-error.component';
import { ModalComponent } from '../../shared/components/ui/modal/modal.component';
import { TranslatePipe } from '../../core/pipes/translate.pipe';
import type { TranslationKey } from '../../core/i18n';
import type {
  DuplicateReceipt,
  ReceiptItem,
  ReceiptJob,
  ReceiptStatus
} from '../../shared/models/receipt.model';
import { describeReceipt } from './receipt-row.component';
import type { LineDiscount } from '../../shared/models/shopping.model';
import { revisable, sumaDeLineas } from '../../shared/models/receipt.model';

/**
 * La ficha del ticket (HOGARIA-SPEC ## 12aj): donde la lectura de la IA se vuelve compra de
 * verdad, en tres actos.
 *
 *  1. **En marcha** (queued/analyzing): el detalle se refresca cada segundo y las líneas se
 *     ven LLEGAR —lo que el modelo va soltando, no un circulo mudo—. Un anillo gira en la
 *     cabecera del bloque y «parar» corta la lectura.
 *  2. **Revisión** (review, o failed/stopped rescatado a mano): CADA línea es editable en
 *     todas sus propiedades —nombre, cantidad, unidad, categoría de la despensa, precio,
 *     oferta, nota— con guardado por línea al cambiar. Se pueden añadir y quitar líneas.
 *  3. **Confirmar**: tienda registrada si no existía, precios apuntados con su tienda y la
 *     compra subida al inventario con la categoría revisada (no la de la reserva).
 */

const ESTADO_VARIANTE: Record<
  ReceiptStatus,
  'primary' | 'secondary' | 'success' | 'warning' | 'error' | 'neutral'
> = {
  queued: 'primary',
  analyzing: 'primary',
  review: 'warning',
  confirmed: 'success',
  failed: 'error',
  stopped: 'neutral'
};

interface LineaEnPantalla extends ReceiptItem {
  /** Borrador de edición: lo que el input enseña hasta que se guarda. */
  precioTexto: string;
  cantidadTexto: string;
}

type ModoEditorPromocion = 'none' | 'percent' | 'amount' | 'offer';

const SAFE_DIAGNOSTIC_ERRORS = new Set([
  'NO_CONFIG',
  'BAD_JSON',
  'TIMEOUT',
  'PROVIDER',
  'FILE_MISSING',
  'CANCELLED',
  'INPUT_EXPIRED',
  'JOB_SCOPE_MISMATCH',
  'CONFIG_DISABLED',
  'CONFIG_UNAVAILABLE',
  'WORKER_STALLED',
  'WORKER_EXCEPTION',
  'RECEIPT_NOT_FOUND'
]);
const SAFE_DIAGNOSTIC_STAGES = new Set([
  'submitting',
  'queued',
  'polling',
  'completed',
  'failed',
  'timed_out',
  'cancelled',
  'fallback'
]);
const SAFE_DIAGNOSTIC_TRANSPORTS = new Set(['responses_background', 'chat_completions']);
const SAFE_JOB_STATUSES = new Set(['queued', 'running', 'done', 'failed', 'stopped']);
const SAFE_PROVIDER_ERROR_TYPES = new Set([
  'api_error',
  'invalid_request_error',
  'authentication_error',
  'permission_error',
  'rate_limit_error',
  'server_error',
  'insufficient_quota'
]);
const SAFE_PROVIDER_ERROR_CODES = new Set([
  'unsupported_parameter',
  'unsupported_value',
  'invalid_value',
  'invalid_type',
  'model_not_found',
  'context_length_exceeded',
  'insufficient_quota',
  'rate_limit_exceeded',
  'invalid_api_key',
  'invalid_prompt',
  'responses_not_supported',
  'responses_endpoint_not_supported',
  'background_not_supported',
  'responses_input_unsupported',
  'bad_request',
  'idempotency_conflict',
  'idempotency_key_invalid',
  'internal_error',
  'payload_too_large',
  'response_cancelled',
  'response_not_cancellable',
  'response_not_found',
  'response_store_unavailable',
  'responses_attachment_reference_unsupported',
  'responses_text_format_required',
  'responses_background_required',
  'responses_field_unsupported',
  'responses_runtime_unavailable',
  'responses_storage_unavailable',
  'responses_tool_choice_unsupported',
  'responses_tools_unsupported',
  'responses_store_required',
  'responses_streaming_unsupported',
  'responses_unexpected_tool_output'
]);
const SAFE_PROVIDER_ERROR_PARAMS = new Set([
  'model',
  'temperature',
  'top_p',
  'max_output_tokens',
  'input',
  'input_image',
  'input_file',
  'text.format',
  'text.format.type',
  'background',
  'store',
  'reasoning.effort'
]);

@Component({
  selector: 'app-receipt-detail',
  standalone: true,
  imports: [
    CommonModule,
    FormsModule,
    RouterLink,
    DatePipe,
    DecimalPipe,
    IconComponent,
    ButtonComponent,
    BadgeComponent,
    InputComponent,
    PickerComponent,
    LoadingComponent,
    LoadErrorComponent,
    ModalComponent,
    TranslatePipe
  ],
  template: `
    <div class="ficha">
      @if (ticket(); as t) {
        <header class="ficha__head">
          <a class="ficha__volver" data-app-bar="back" [routerLink]="volver">
            <app-icon name="chevron_left" [size]="18" [label]="null" />
            <span>{{ 'receipts.volver_a_tickets' | t }}</span>
          </a>
          <div class="ficha__titular">
            <h1 class="ficha__titulo">
              {{ t.store || t.fileName || ('receipts.abrir_ticket' | t) }}
            </h1>
            <div class="ficha__meta">
              <app-badge [variant]="t.archivedAsDuplicate ? 'neutral' : variante(t.status)">{{
                (t.archivedAsDuplicate ? 'receipts.duplicado' : estado(t.status)) | t
              }}</app-badge>
              <span class="ficha__fecha">
                {{ 'receipts.fecha_compra' | t }}:
                {{ t.purchaseDate || ('receipts.fecha_no_detectada' | t) }}
              </span>
              <span class="ficha__fecha"
                >{{ 'receipts.subido' | t }}: {{ t.createdAt | date: 'short' }}</span
              >
              @for (fichero of t.files; track fichero.url) {
                <a class="ficha__fichero" [href]="fichero.url" target="_blank" rel="noopener">
                  <app-icon
                    [name]="fichero.kind === 'pdf' ? 'description' : 'receipt_long'"
                    [size]="14"
                    [label]="null"
                  />
                  {{
                    t.files.length === 1
                      ? ('receipts.ver_el_fichero' | t)
                      : ('receipts.ver_foto' | t: { n: $index + 1 })
                  }}
                </a>
              }
            </div>
          </div>

          <div class="ficha__acciones">
            @if (enMarcha()) {
              <app-button variant="outline" size="sm" type="button" (onClick)="parar()">
                {{ 'receipts.parar' | t }}
              </app-button>
            }
            @if ((t.status === 'failed' || t.status === 'stopped') && !t.archivedAsDuplicate) {
              <app-button variant="outline" size="sm" type="button" (onClick)="reintentar()">
                {{ 'receipts.reintentar' | t }}
              </app-button>
            }
            @if (t.status !== 'confirmed') {
              <app-button variant="ghost" size="sm" type="button" (onClick)="borrar()">
                {{ 'receipts.borrar' | t }}
              </app-button>
            }
          </div>
        </header>

        @if (t.duplicate || t.archivedAsDuplicate) {
          <section class="ficha__duplicado" role="status" data-test="ticket-duplicate">
            <app-icon name="content_copy" [size]="20" [label]="null" />
            <div class="ficha__duplicado-texto">
              <strong>{{
                t.archivedAsDuplicate
                  ? ('receipts.duplicado_archivado' | t)
                  : ('receipts.duplicado_aviso' | t: { n: t.duplicate!.similarity })
              }}</strong>
              @if (t.duplicate; as anterior) {
                <a [href]="'/receipts/' + anterior.id">{{ describir(anterior) }}</a>
              }
            </div>
            <div class="ficha__duplicado-acciones">
              @if (!t.archivedAsDuplicate) {
                <app-button
                  variant="primary"
                  size="sm"
                  type="button"
                  [touchTarget]="true"
                  [disabled]="respondiendoDuplicado()"
                  (onClick)="responderDuplicado(true)"
                  >{{ 'receipts.duplicado_es_el_mismo' | t }}</app-button
                >
              }
              <app-button
                variant="outline"
                size="sm"
                type="button"
                [touchTarget]="true"
                [disabled]="respondiendoDuplicado()"
                (onClick)="responderDuplicado(false)"
                >{{
                  (t.archivedAsDuplicate
                    ? 'receipts.duplicado_recuperar'
                    : 'receipts.duplicado_es_otro'
                  ) | t
                }}</app-button
              >
            </div>
          </section>
        }

        @if (t.error || t.job?.error_code) {
          <div class="ficha__error" data-test="ticket-error">
            <app-icon name="error_outline" [size]="18" [label]="null" />
            <div class="ficha__error-content">
              <p class="ficha__error-message">
                {{ textoDeError(t.job?.error_code || t.error, t.job) }}
              </p>
              @if (t.status === 'failed' && t.job) {
                <app-button
                  variant="outline"
                  size="sm"
                  [touchTarget]="true"
                  type="button"
                  data-test="receipt-copy-diagnostic"
                  (onClick)="copyDiagnostic(t.job)"
                >
                  <app-icon name="content_copy" [size]="16" [label]="null" />
                  {{ 'receipts.copy_diagnostic' | t }}
                </app-button>
                <span
                  class="ficha__error-feedback"
                  role="status"
                  aria-live="polite"
                  aria-atomic="true"
                >
                  @if (diagnosticCopyStatus()) {
                    {{ diagnosticCopyFeedback() | t }}
                  }
                </span>
              }
            </div>
          </div>
        }

        @if (t.warnings.length > 0) {
          <details class="ficha__avisos">
            <summary>{{ 'receipts.avisos' | t }}</summary>
            <ul>
              @for (aviso of t.warnings; track aviso) {
                <li>{{ aviso }}</li>
              }
            </ul>
          </details>
        }

        <!-- Acto 1: la lectura en directo. -->
        @if (enMarcha()) {
          <section class="ficha__lectura" data-test="ticket-reading">
            <span class="ficha__anillo" aria-hidden="true"></span>
            <div class="ficha__lectura-texto">
              <span class="ficha__lectura-titulo">{{ 'receipts.leyendo_el_ticket' | t }}</span>
              <span class="ficha__lectura-hint">{{ 'receipts.leyendo_hint' | t }}</span>
            </div>
            <span class="ficha__lectura-lineas">
              {{
                t.lines.length === 1
                  ? ('receipts.una_linea' | t)
                  : ('receipts.lineas' | t: { n: t.lines.length })
              }}
            </span>
          </section>
        }

        <!-- Tienda y fecha siguen corregibles en el historial; las notas solo en revisión. -->
        @if (metadatosEditables(t.status)) {
          <section class="ficha__cabecera">
            <div class="ficha__campo">
              <app-input
                id="ticket-tienda"
                name="store"
                type="text"
                [label]="'receipts.tienda' | t"
                [placeholder]="'receipts.tienda_no_detectada' | t"
                [ngModel]="tiendaDraft()"
                (ngModelChange)="cambiarTienda($event)"
              />
            </div>
            <div class="ficha__campo">
              <app-input
                id="ticket-store-address"
                name="storeAddress"
                type="text"
                [label]="'receipts.direccion_tienda' | t"
                [placeholder]="'receipts.direccion_tienda' | t"
                [ngModel]="direccionTiendaDraft()"
                (ngModelChange)="cambiarDireccionTienda($event)"
              />
              @if (t.storeAttribution && t.storeAttributionUrl) {
                <a
                  class="ficha__atribucion"
                  [href]="t.storeAttributionUrl"
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  {{ t.storeAttribution }}
                </a>
              }
            </div>
            <div class="ficha__campo">
              <app-input
                id="ticket-fecha-compra"
                name="purchaseDate"
                type="date"
                [label]="'receipts.fecha_compra' | t"
                [max]="hoy"
                [error]="fechaFutura() ? ('receipts.fecha_futura' | t) : ''"
                [helper]="ayudaFecha()"
                [ngModel]="fechaCompraDraft()"
                (ngModelChange)="cambiarFechaCompra($event)"
              />
            </div>
            @if (revisable(t.status)) {
              <div class="ficha__campo">
                <app-input
                  id="ticket-notas"
                  name="notes"
                  type="text"
                  [label]="'receipts.notas' | t"
                  [ngModel]="notasDraft()"
                  (ngModelChange)="cambiarNotas($event)"
                />
              </div>
            }
            <div class="ficha__metadatos-acciones">
              <app-button
                variant="outline"
                type="button"
                [disabled]="!metadatosCambiados() || fechaFutura() || metadatosGuardando()"
                [loading]="metadatosGuardando()"
                (onClick)="guardarMetadatos()"
                data-test="save-receipt-metadata"
              >
                {{ 'receipts.guardar_metadatos' | t }}
              </app-button>
              @if (metadatosGuardados()) {
                <span role="status" class="ficha__metadatos-estado">
                  {{ 'receipts.metadatos_guardados' | t }}
                </span>
              }
              @if (errorMetadatos()) {
                <span role="alert" class="ficha__metadatos-error">
                  {{ 'receipts.metadatos_error' | t }}
                </span>
              }
            </div>
          </section>
        } @else if (t.store) {
          <p class="ficha__tienda-fija">
            {{ 'receipts.tienda' | t }}: <strong>{{ t.store }}</strong>
          </p>
        }

        <!-- Acto 2: las líneas. -->
        @if (t.lines.length > 0 || revisable(t.status)) {
          <section class="ficha__lineas">
            @if (revisable(t.status)) {
              <p class="ficha__hint">{{ 'receipts.lineas_editables_hint' | t }}</p>
            }
            <div class="tabla" role="table">
              <div class="tabla__head" role="row">
                <span class="tabla__celda tabla__celda--nombre" role="columnheader">{{
                  'receipts.nombre' | t
                }}</span>
                <span class="tabla__celda tabla__celda--num" role="columnheader">{{
                  'receipts.cantidad' | t
                }}</span>
                <span class="tabla__celda tabla__celda--unidad" role="columnheader">{{
                  'receipts.unidad' | t
                }}</span>
                <span class="tabla__celda tabla__celda--categoria" role="columnheader">{{
                  'receipts.categoria' | t
                }}</span>
                <span class="tabla__celda tabla__celda--num" role="columnheader">{{
                  'receipts.precio' | t
                }}</span>
                <span class="tabla__celda tabla__celda--oferta" role="columnheader">{{
                  'receipts.oferta' | t
                }}</span>
                @if (revisable(t.status)) {
                  <span class="tabla__celda tabla__celda--quitar" role="columnheader"></span>
                }
              </div>
              @for (linea of lineas(); track linea.id) {
                <div
                  class="tabla__fila"
                  role="row"
                  [class.tabla__fila--nueva]="linea.id === ultimaNueva()"
                >
                  <span class="tabla__celda tabla__celda--nombre" role="cell">
                    @if (revisable(t.status)) {
                      <input
                        class="linea__input"
                        type="text"
                        [attr.id]="'linea-' + linea.id + '-nombre'"
                        [attr.aria-label]="'receipts.nombre' | t"
                        [value]="linea.name"
                        (change)="editarLinea(linea, { name: $any($event.target).value })"
                      />
                    } @else {
                      <span class="linea__nombre">{{ linea.name }}</span>
                    }
                    @if (revisable(t.status)) {
                      <input
                        class="linea__input linea__input--nota"
                        type="text"
                        [attr.id]="'linea-' + linea.id + '-nota'"
                        [attr.aria-label]="('receipts.nota_linea' | t) + ' ' + linea.name"
                        [value]="linea.note ?? ''"
                        [placeholder]="'receipts.nota_vacia' | t"
                        (change)="
                          editarLinea(linea, { note: $any($event.target).value.trim() || null })
                        "
                      />
                    } @else if (linea.note) {
                      <span class="linea__nota">{{ linea.note }}</span>
                    }
                  </span>
                  <span
                    class="tabla__celda tabla__celda--num"
                    role="cell"
                    [attr.data-label]="'receipts.cantidad' | t"
                  >
                    @if (revisable(t.status)) {
                      <input
                        class="linea__input linea__input--num"
                        type="number"
                        min="0.01"
                        step="any"
                        inputmode="decimal"
                        [attr.id]="'linea-' + linea.id + '-cantidad'"
                        [attr.aria-label]="('receipts.cantidad_accesible' | t) + ': ' + linea.name"
                        [value]="linea.cantidadTexto"
                        (change)="
                          editarLinea(linea, { quantity: numeroDe($any($event.target).value) })
                        "
                      />
                    } @else {
                      {{ linea.quantity | number: '1.0-2' }}
                    }
                  </span>
                  <span
                    class="tabla__celda tabla__celda--unidad"
                    role="cell"
                    [attr.data-label]="'receipts.unidad' | t"
                  >
                    @if (revisable(t.status)) {
                      <input
                        class="linea__input"
                        type="text"
                        [attr.id]="'linea-' + linea.id + '-unidad'"
                        [attr.aria-label]="('receipts.unidad' | t) + ': ' + linea.name"
                        [value]="linea.unit ?? ''"
                        (change)="editarLinea(linea, { unit: $any($event.target).value || null })"
                      />
                    } @else {
                      {{ linea.unit || '—' }}
                    }
                  </span>
                  <span class="tabla__celda tabla__celda--categoria" role="cell">
                    @if (revisable(t.status)) {
                      <app-picker
                        #categoria
                        [label]="'receipts.categoria' | t"
                        [options]="opcionesCategoria()"
                        [value]="linea.category"
                        [floatingPanel]="true"
                        [allowCustom]="true"
                        [filterFrom]="0"
                        [customLabel]="'receipts.crear_categoria' | t"
                        [searchPlaceholder]="'receipts.buscar_o_crear_categoria' | t"
                        (valueChange)="elegirCategoria(linea, $event ?? 'other', categoria)"
                      />
                    } @else {
                      {{ nombreCategoria(linea.category) }}
                    }
                  </span>
                  <span
                    class="tabla__celda tabla__celda--num"
                    role="cell"
                    [attr.data-label]="'receipts.precio' | t"
                  >
                    @if (revisable(t.status)) {
                      <input
                        class="linea__input linea__input--num"
                        type="number"
                        min="0"
                        step="0.01"
                        inputmode="decimal"
                        [attr.id]="'linea-' + linea.id + '-precio'"
                        [attr.aria-label]="('receipts.precio' | t) + ': ' + linea.name"
                        [value]="linea.precioTexto"
                        (change)="
                          editarLinea(linea, { priceMinor: centimosDe($any($event.target).value) })
                        "
                      />
                    } @else if (linea.priceMinor !== null) {
                      {{ linea.priceMinor / 100 | number: '1.2-2' }} €
                    } @else {
                      —
                    }
                  </span>
                  <span
                    class="tabla__celda tabla__celda--oferta"
                    role="cell"
                    [attr.data-label]="'receipts.oferta' | t"
                  >
                    @if (revisable(t.status)) {
                      <button
                        type="button"
                        class="linea__promo-boton"
                        [attr.id]="'linea-' + linea.id + '-oferta'"
                        [attr.aria-label]="etiquetaBotonPromocion(linea)"
                        data-test="receipt-promotion-open"
                        (click)="abrirEditorPromocion(linea)"
                      >
                        {{ resumenPromocion(linea) }}
                      </button>
                    } @else {
                      {{ resumenPromocion(linea) }}
                    }
                  </span>
                  @if (revisable(t.status)) {
                    <span class="tabla__celda tabla__celda--quitar" role="cell">
                      <button
                        type="button"
                        class="linea__quitar"
                        [attr.aria-label]="'receipts.borrar_linea' | t"
                        [attr.data-test]="'quitar-linea'"
                        (click)="quitarLinea(linea)"
                      >
                        <app-icon name="close" [size]="14" [label]="null" />
                      </button>
                    </span>
                  }
                </div>
              }
            </div>

            @if (revisable(t.status)) {
              <app-button
                variant="ghost"
                size="sm"
                type="button"
                (onClick)="anadirLinea()"
                data-test="anadir-linea"
              >
                <app-icon name="add" [size]="16" [label]="null" />
                {{ 'receipts.anadir_linea' | t }}
              </app-button>
            }

            <div class="ficha__totales">
              <div class="ficha__total">
                <span class="ficha__total-etiqueta">{{ 'receipts.suma_de_lineas' | t }}</span>
                <span class="ficha__total-importe">{{ suma() / 100 | number: '1.2-2' }} €</span>
              </div>
              @if (t.totalMinor !== null) {
                <div class="ficha__total">
                  <span class="ficha__total-etiqueta">{{ 'receipts.total_del_ticket' | t }}</span>
                  <span class="ficha__total-importe" [class.ficha__total-importe--mal]="!cuadra()"
                    >{{ t.totalMinor / 100 | number: '1.2-2' }} €</span
                  >
                  @if (!cuadra()) {
                    <span class="ficha__no-cuadra">{{ 'receipts.no_cuadra' | t }}</span>
                  }
                </div>
              }
            </div>
          </section>
        }

        <!-- Acto 3: confirmar. -->
        @if (t.status === 'confirmed') {
          <section class="ficha__confirmada" data-test="ticket-confirmed">
            <app-icon name="check_circle" [size]="22" [label]="null" />
            <div>
              <span class="ficha__confirmada-titulo">{{ 'receipts.confirmado' | t }}</span>
              @if (resultado(); as resumen) {
                <span class="ficha__confirmada-detalle">
                  {{
                    'receipts.confirmado_detalle'
                      | t
                        : {
                            precios: resumen.pricesRecorded,
                            nuevas: resumen.pantryMoved,
                            sumadas: resumen.pantryMerged
                          }
                  }}
                </span>
              }
            </div>
            <app-button variant="outline" size="sm" type="button" routerLink="/pantry">
              {{ 'receipts.ver_inventario' | t }}
            </app-button>
          </section>
        } @else if (revisable(t.status) && !t.archivedAsDuplicate) {
          <footer class="ficha__pie">
            <app-button
              variant="primary"
              type="button"
              [disabled]="t.lines.length === 0"
              [loading]="confirmando()"
              (onClick)="confirmar()"
              data-test="confirmar-ticket"
            >
              {{ 'receipts.confirmar' | t }}
            </app-button>
          </footer>
        }
      } @else if (errorCarga()) {
        <app-load-error [message]="'receipts.no_se_pudo_cargar' | t" (retry)="reintentarCarga()" />
      } @else {
        <app-loading />
      }
    </div>

    <app-modal
      [isOpen]="promocionEditorOpen()"
      [title]="tituloEditorPromocion()"
      size="sm"
      [adaptToVisualViewport]="true"
      [safeAreaAware]="true"
      [showFooter]="true"
      [closable]="!promocionGuardando()"
      [closeOnOverlay]="!promocionGuardando()"
      (onClose)="cerrarEditorPromocion()"
    >
      @if (lineaPromocionSeleccionada(); as lineaOferta) {
        <div class="ficha__promo-editor" data-test="receipt-promotion-editor">
          <fieldset class="ficha__promo-modos" [disabled]="promocionGuardando()">
            <legend>{{ 'receipts.tipo_de_oferta' | t }}</legend>
            <div
              class="ficha__promo-opciones"
              role="group"
              [attr.aria-label]="'receipts.tipo_de_oferta' | t"
            >
              <button
                type="button"
                class="ficha__promo-opcion"
                [class.ficha__promo-opcion--activa]="promocionModo() === 'none'"
                [attr.aria-pressed]="promocionModo() === 'none'"
                data-test="receipt-promotion-mode-none"
                (click)="seleccionarModoPromocion('none')"
              >
                {{ 'receipts.sin_descuento' | t }}
              </button>
              <button
                type="button"
                class="ficha__promo-opcion"
                [class.ficha__promo-opcion--activa]="promocionModo() === 'percent'"
                [attr.aria-pressed]="promocionModo() === 'percent'"
                data-test="receipt-promotion-mode-percent"
                (click)="seleccionarModoPromocion('percent')"
              >
                {{ 'receipts.porcentaje' | t }}
              </button>
              <button
                type="button"
                class="ficha__promo-opcion"
                [class.ficha__promo-opcion--activa]="promocionModo() === 'amount'"
                [attr.aria-pressed]="promocionModo() === 'amount'"
                data-test="receipt-promotion-mode-amount"
                (click)="seleccionarModoPromocion('amount')"
              >
                {{ 'receipts.importe_euros' | t }}
              </button>
              <button
                type="button"
                class="ficha__promo-opcion"
                [class.ficha__promo-opcion--activa]="promocionModo() === 'offer'"
                [attr.aria-pressed]="promocionModo() === 'offer'"
                data-test="receipt-promotion-mode-custom"
                (click)="seleccionarModoPromocion('offer')"
              >
                {{ 'receipts.personalizada' | t }}
              </button>
            </div>
          </fieldset>

          <fieldset class="ficha__promo-rapidas" [disabled]="promocionGuardando()">
            <legend>{{ 'receipts.ofertas_rapidas' | t }}</legend>
            <div
              class="ficha__promo-opciones"
              role="group"
              [attr.aria-label]="'receipts.ofertas_rapidas' | t"
            >
              <button
                type="button"
                class="ficha__promo-opcion"
                data-test="receipt-offer-preset-3x2"
                (click)="aplicarOfertaRapida(lineaOferta, { buy: 3, take: 2 })"
              >
                3x2
              </button>
              <button
                type="button"
                class="ficha__promo-opcion"
                data-test="receipt-offer-preset-2x1"
                (click)="aplicarOfertaRapida(lineaOferta, { buy: 2, take: 1 })"
              >
                2x1
              </button>
              <button
                type="button"
                class="ficha__promo-opcion"
                data-test="receipt-offer-preset-4x3"
                (click)="aplicarOfertaRapida(lineaOferta, { buy: 4, take: 3 })"
              >
                4x3
              </button>
              <button
                type="button"
                class="ficha__promo-opcion"
                data-test="receipt-offer-preset-5x4"
                (click)="aplicarOfertaRapida(lineaOferta, { buy: 5, take: 4 })"
              >
                5x4
              </button>
            </div>
          </fieldset>

          @if (promocionModo() === 'percent' || promocionModo() === 'amount') {
            <label class="ficha__promo-campo" for="receipt-promotion-value">
              {{
                (promocionModo() === 'percent'
                  ? 'receipts.descuento_porcentaje'
                  : 'receipts.descuento_importe'
                ) | t
              }}
              <input
                id="receipt-promotion-value"
                class="linea__input"
                type="number"
                min="0.01"
                step="0.01"
                [attr.max]="promocionModo() === 'percent' ? '99.99' : null"
                inputmode="decimal"
                [value]="valorPromocionDraft()"
                (input)="valorPromocionDraft.set($any($event.target).value)"
                [attr.aria-describedby]="
                  promocionModo() === 'percent'
                    ? 'receipt-promotion-percent-hint'
                    : 'receipt-promotion-amount-hint'
                "
                data-test="receipt-promotion-value"
              />
            </label>
            <p
              class="ficha__promo-ayuda"
              [id]="
                promocionModo() === 'percent'
                  ? 'receipt-promotion-percent-hint'
                  : 'receipt-promotion-amount-hint'
              "
            >
              {{
                (promocionModo() === 'percent'
                  ? 'receipts.descuento_porcentaje_hint'
                  : 'receipts.descuento_importe_total_hint'
                ) | t
              }}
            </p>
            @if (lineaOferta.quantity > 1) {
              <label class="ficha__promo-campo" for="receipt-promotion-units">
                {{ 'receipts.unidades_afectadas' | t }}
                <input
                  id="receipt-promotion-units"
                  class="linea__input"
                  type="text"
                  inputmode="decimal"
                  maxlength="12"
                  [value]="unidadesPromocionDraft()"
                  (input)="unidadesPromocionDraft.set($any($event.target).value)"
                  [attr.aria-describedby]="'receipt-promotion-units-hint'"
                  data-test="receipt-promotion-units"
                />
              </label>
              <p id="receipt-promotion-units-hint" class="ficha__promo-ayuda">
                {{ 'receipts.unidades_afectadas_hint' | t: { quantity: lineaOferta.quantity } }}
              </p>
            }
          }

          @if (promocionModo() === 'offer') {
            <div class="ficha__promo-personalizada">
              <label class="ficha__promo-campo" for="receipt-promotion-buy">
                {{ 'receipts.unidades_compradas' | t }}
                <input
                  id="receipt-promotion-buy"
                  class="linea__input"
                  type="number"
                  inputmode="numeric"
                  min="2"
                  max="20"
                  step="1"
                  [value]="compraPromocionDraft()"
                  (input)="compraPromocionDraft.set($any($event.target).value)"
                  data-test="receipt-promotion-buy"
                />
              </label>
              <label class="ficha__promo-campo" for="receipt-promotion-take">
                {{ 'receipts.unidades_pagadas' | t }}
                <input
                  id="receipt-promotion-take"
                  class="linea__input"
                  type="number"
                  inputmode="numeric"
                  min="1"
                  max="19"
                  step="1"
                  [value]="pagaPromocionDraft()"
                  (input)="pagaPromocionDraft.set($any($event.target).value)"
                  data-test="receipt-promotion-take"
                />
              </label>
              <p class="ficha__promo-ayuda">{{ 'receipts.oferta_personalizada_hint' | t }}</p>
            </div>
          }

          @if (previsualizacionPromocion(); as previsualizacion) {
            <p
              class="ficha__promo-ayuda ficha__promo-ayuda--total"
              aria-live="polite"
              data-test="receipt-promotion-preview"
            >
              {{ previsualizacion }}
            </p>
          }

          <p class="ficha__promo-ayuda ficha__promo-ayuda--total">
            {{ 'receipts.promocion_informativa_hint' | t }}
          </p>

          @if (promocionError(); as error) {
            <p class="ficha__promo-error" role="alert">{{ error | t }}</p>
          }
        </div>
      }
      <div footer class="ficha__promo-footer">
        <app-button
          variant="ghost"
          size="sm"
          type="button"
          [disabled]="promocionGuardando()"
          (onClick)="cerrarEditorPromocion()"
          data-test="receipt-promotion-cancel"
        >
          {{ 'common.cancel' | t }}
        </app-button>
        <app-button
          variant="primary"
          size="sm"
          type="button"
          [loading]="promocionGuardando()"
          [disabled]="promocionGuardando()"
          (onClick)="guardarPromocion()"
          data-test="receipt-promotion-save"
        >
          {{ 'receipts.guardar_oferta' | t }}
        </app-button>
      </div>
    </app-modal>
  `,
  styles: [
    `
      .ficha {
        display: grid;
        gap: var(--space-4, 16px);
        max-width: 860px;
        margin: 0 auto;
        padding-block: var(--container-padding);
      }

      .ficha__head {
        display: grid;
        gap: var(--space-2, 8px);
      }

      .ficha__volver {
        display: inline-flex;
        align-items: center;
        gap: 6px;
        font-size: var(--text-sm, 14px);
        color: var(--text-secondary);
        text-decoration: none;
        width: fit-content;
      }

      .ficha__volver:hover {
        color: var(--text-primary);
      }

      .ficha__titular {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        justify-content: space-between;
        gap: var(--space-2, 8px);
      }

      .ficha__titulo {
        margin: 0;
        font-size: var(--text-2xl, 24px);
        font-weight: var(--font-bold, 700);
        color: var(--text-primary);
      }

      .ficha__acciones {
        display: flex;
        gap: var(--space-2, 8px);
      }

      .ficha__meta {
        display: flex;
        align-items: center;
        gap: var(--space-2, 8px);
        flex-wrap: wrap;
      }

      .ficha__fecha,
      .ficha__fichero {
        font-size: var(--text-xs, 12px);
        color: var(--text-secondary);
      }

      .ficha__metadatos-acciones {
        grid-column: 1 / -1;
        display: flex;
        align-items: center;
        flex-wrap: wrap;
        gap: var(--space-2, 8px);
      }

      .ficha__metadatos-estado,
      .ficha__metadatos-error {
        font-size: var(--text-sm, 14px);
      }

      .ficha__metadatos-estado {
        color: var(--color-success-700);
      }

      .ficha__metadatos-error {
        color: var(--danger, #d64545);
      }

      .ficha__atribucion {
        display: inline-flex;
        margin-top: var(--space-1, 4px);
        color: var(--text-secondary);
        font-size: var(--text-xs, 12px);
        text-decoration: underline;
        text-underline-offset: 2px;
      }

      .ficha__fichero {
        display: inline-flex;
        align-items: center;
        gap: 4px;
        color: var(--primary-dark);
        text-decoration: none;
      }

      .ficha__fichero:hover {
        text-decoration: underline;
      }

      .ficha__error {
        display: flex;
        align-items: flex-start;
        gap: var(--space-2, 8px);
        padding: var(--space-3, 12px);
        border-radius: var(--radius-md, 10px);
        background: color-mix(in srgb, var(--danger, #d64545) 10%, transparent);
        color: var(--danger, #d64545);
        font-size: var(--text-sm, 14px);
      }

      .ficha__error-content {
        display: flex;
        flex: 1;
        flex-wrap: wrap;
        align-items: center;
        gap: var(--space-2, 8px) var(--space-3, 12px);
        min-width: 0;
      }

      .ficha__error-message {
        flex: 1 1 220px;
        min-width: 0;
        margin: 0;
      }

      .ficha__error-content app-button {
        display: inline-flex;
        flex: 0 0 auto;
      }

      .ficha__error-feedback {
        flex: 1 0 100%;
        color: var(--text-secondary, #5b6470);
        font-size: var(--text-xs, 12px);
      }

      .ficha__duplicado {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        gap: var(--space-3);
        padding: var(--space-3);
        border: 1px solid var(--warning);
        border-radius: var(--radius-lg);
        background: var(--warning-subtle);
        color: var(--text-primary);
        font-size: var(--text-sm);
      }

      .ficha__duplicado-texto {
        display: grid;
        flex: 1 1 200px;
        gap: var(--space-1);
        min-width: 0;
      }

      .ficha__duplicado-texto a {
        color: inherit;
      }

      .ficha__duplicado-acciones {
        display: flex;
        gap: var(--space-2);
      }

      .ficha__avisos {
        padding: var(--space-2, 8px) var(--space-3, 12px);
        border: 1px solid var(--border-default, #e2e5ea);
        border-radius: var(--radius-md, 10px);
        font-size: var(--text-sm, 14px);
        color: var(--text-secondary);
      }

      .ficha__avisos summary {
        cursor: pointer;
        font-weight: var(--font-medium, 500);
        color: var(--text-primary);
      }

      .ficha__lectura {
        display: flex;
        align-items: center;
        gap: var(--space-3, 12px);
        padding: var(--space-4, 16px);
        border: 1px solid color-mix(in srgb, var(--primary, #4f7df9) 30%, transparent);
        border-radius: var(--radius-lg, 12px);
        background: color-mix(in srgb, var(--primary, #4f7df9) 6%, var(--bg-primary, #fff));
      }

      .ficha__anillo {
        width: 22px;
        height: 22px;
        flex: none;
        border-radius: 999px;
        border: 3px solid color-mix(in srgb, var(--primary, #4f7df9) 25%, transparent);
        border-top-color: var(--primary, #4f7df9);
        animation: ficha-girar 0.9s linear infinite;
      }

      @keyframes ficha-girar {
        to {
          transform: rotate(360deg);
        }
      }

      .ficha__lectura-texto {
        flex: 1;
        display: grid;
        gap: 2px;
      }

      .ficha__lectura-titulo {
        font-size: var(--text-base, 16px);
        font-weight: var(--font-medium, 500);
        color: var(--text-primary);
      }

      .ficha__lectura-hint {
        font-size: var(--text-xs, 12px);
        color: var(--text-secondary);
      }

      .ficha__lectura-lineas {
        font-size: var(--text-sm, 14px);
        font-weight: var(--font-semibold, 600);
        color: var(--primary-dark);
      }

      .ficha__cabecera {
        display: grid;
        grid-template-columns: repeat(auto-fit, minmax(220px, 1fr));
        gap: var(--space-3, 12px);
      }

      .ficha__tienda-fija {
        margin: 0;
        font-size: var(--text-sm, 14px);
        color: var(--text-secondary);
      }

      .ficha__lineas {
        display: grid;
        gap: var(--space-2, 8px);
      }

      .ficha__hint {
        margin: 0;
        font-size: var(--text-xs, 12px);
        color: var(--text-tertiary, #9aa1ab);
      }

      .tabla {
        border: 1px solid var(--border-default, #e2e5ea);
        border-radius: var(--radius-lg, 12px);
        overflow: hidden;
      }

      .tabla__head,
      .tabla__fila {
        display: grid;
        grid-template-columns: minmax(140px, 2fr) 64px 72px minmax(130px, 1.4fr) 84px 104px 36px;
        gap: var(--space-2, 8px);
        align-items: center;
        padding: var(--space-2, 8px) var(--space-3, 12px);
      }

      .tabla__head {
        background: var(--bg-tertiary, #eef0f3);
        font-size: var(--text-xs, 12px);
        font-weight: var(--font-semibold, 600);
        text-transform: uppercase;
        letter-spacing: 0.03em;
        color: var(--text-secondary);
      }

      .tabla__fila {
        border-top: 1px solid var(--border-default, #eef0f3);
        background: var(--bg-primary, #fff);
      }

      /* La linea recien llegada por el stream entra deslizandose: es lo que hace visible
         el «poco a poco» de la lectura. */
      .tabla__fila--nueva {
        animation: ficha-entrar 0.35s ease;
      }

      @keyframes ficha-entrar {
        from {
          opacity: 0;
          transform: translateY(-4px);
        }
      }

      .tabla__celda {
        min-width: 0;
        display: grid;
        gap: 2px;
        font-size: var(--text-sm, 14px);
        color: var(--text-primary);
      }

      .tabla__celda--num {
        text-align: right;
        justify-items: end;
      }

      .linea__nombre {
        font-weight: var(--font-medium, 500);
        overflow-wrap: anywhere;
      }

      .linea__nota {
        font-size: var(--text-xs, 12px);
        color: var(--text-tertiary, #9aa1ab);
      }

      .linea__input {
        width: 100%;
        padding: 5px 8px;
        border: 1px solid transparent;
        border-radius: 6px;
        background: transparent;
        font: inherit;
        font-size: var(--text-sm, 14px);
        color: var(--text-primary);
      }

      .linea__input:hover {
        border-color: var(--border-default, #e2e5ea);
      }

      .linea__input:focus {
        outline: none;
        border-color: var(--primary, #4f7df9);
        background: var(--bg-primary, #fff);
      }

      .linea__input--nota {
        font-size: var(--text-xs, 12px);
        color: var(--text-secondary);
      }

      .linea__input--nota::placeholder {
        color: var(--text-secondary);
        opacity: 1;
      }

      .linea__input--nota:focus {
        color: var(--text-primary);
      }

      .linea__input--num {
        text-align: right;
      }

      .linea__promo-boton {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        width: 100%;
        min-height: 40px;
        padding: 4px 8px;
        border: 1px solid var(--border-default, #e2e5ea);
        border-radius: var(--radius-sm, 6px);
        background: var(--bg-primary, #fff);
        color: var(--text-primary);
        font: inherit;
        text-align: center;
        cursor: pointer;
      }

      .linea__promo-boton:hover {
        border-color: var(--primary, #f97316);
      }

      .linea__promo-boton:focus-visible,
      .ficha__promo-opcion:focus-visible {
        outline: 2px solid var(--primary, #f97316);
        outline-offset: 2px;
      }

      .ficha__promo-editor {
        display: grid;
        gap: var(--space-4, 16px);
      }

      .ficha__promo-modos,
      .ficha__promo-rapidas {
        display: grid;
        gap: var(--space-2, 8px);
        min-width: 0;
        margin: 0;
        padding: 0;
        border: 0;
      }

      .ficha__promo-modos legend,
      .ficha__promo-rapidas legend {
        margin-bottom: var(--space-2, 8px);
        font-size: var(--text-sm, 14px);
        font-weight: var(--font-medium, 500);
        color: var(--text-primary);
      }

      .ficha__promo-opciones {
        display: flex;
        flex-wrap: wrap;
        gap: var(--space-2, 8px);
      }

      .ficha__promo-opcion {
        min-width: 44px;
        min-height: 44px;
        padding: 6px 10px;
        border: 1px solid var(--border-default, #e2e5ea);
        border-radius: var(--radius-md, 8px);
        background: var(--bg-primary, #fff);
        color: var(--text-primary);
        font: inherit;
        cursor: pointer;
      }

      .ficha__promo-opcion:hover {
        border-color: var(--primary, #f97316);
      }

      .ficha__promo-opcion--activa {
        border-color: var(--primary, #f97316);
        background: color-mix(in srgb, var(--primary, #f97316) 10%, var(--bg-primary, #fff));
        font-weight: var(--font-semibold, 600);
      }

      .ficha__promo-campo {
        display: grid;
        gap: var(--space-1, 4px);
        font-size: var(--text-sm, 14px);
        color: var(--text-primary);
      }

      .ficha__promo-campo .linea__input {
        min-height: 44px;
        border-color: var(--border-default, #e2e5ea);
        background: var(--bg-primary, #fff);
      }

      .ficha__promo-personalizada {
        display: grid;
        grid-template-columns: repeat(2, minmax(0, 1fr));
        gap: var(--space-3, 12px);
      }

      .ficha__promo-personalizada .ficha__promo-ayuda {
        grid-column: 1 / -1;
      }

      .ficha__promo-ayuda {
        margin: calc(-1 * var(--space-2, 8px)) 0 0;
        font-size: var(--text-xs, 12px);
        color: var(--text-secondary);
      }

      .ficha__promo-ayuda--total {
        margin: 0;
        padding-top: var(--space-2, 8px);
        border-top: 1px solid var(--border-default, #e2e5ea);
      }

      .ficha__promo-error {
        margin: 0;
        color: var(--danger, #d64545);
        font-size: var(--text-sm, 14px);
      }

      .ficha__promo-footer {
        display: flex;
        flex-wrap: wrap;
        justify-content: flex-end;
        gap: var(--space-2, 8px);
      }

      .linea__quitar {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        width: 28px;
        height: 28px;
        border: none;
        border-radius: 999px;
        background: transparent;
        color: var(--text-tertiary, #9aa1ab);
        cursor: pointer;
      }

      .linea__quitar:hover {
        background: color-mix(in srgb, var(--danger, #d64545) 12%, transparent);
        color: var(--danger, #d64545);
      }

      .ficha__totales {
        display: flex;
        flex-wrap: wrap;
        gap: var(--space-4, 16px);
        justify-content: flex-end;
        padding-top: var(--space-2, 8px);
      }

      .ficha__total {
        display: grid;
        gap: 2px;
        justify-items: end;
      }

      .ficha__total-etiqueta {
        font-size: var(--text-xs, 12px);
        color: var(--text-secondary);
      }

      .ficha__total-importe {
        font-size: var(--text-lg, 18px);
        font-weight: var(--font-bold, 700);
        color: var(--text-primary);
      }

      .ficha__total-importe--mal {
        color: var(--danger, #d64545);
      }

      .ficha__no-cuadra {
        font-size: var(--text-xs, 12px);
        color: var(--danger, #d64545);
      }

      .ficha__confirmada {
        display: flex;
        align-items: center;
        gap: var(--space-3, 12px);
        padding: var(--space-4, 16px);
        border-radius: var(--radius-lg, 12px);
        background: color-mix(in srgb, var(--success, #3e9e5b) 10%, transparent);
        color: var(--color-success-700);
      }

      .ficha__confirmada > div {
        flex: 1;
        display: grid;
        gap: 2px;
      }

      .ficha__confirmada-titulo {
        font-size: var(--text-base, 16px);
        font-weight: var(--font-semibold, 600);
        color: var(--text-primary);
      }

      .ficha__confirmada-detalle {
        font-size: var(--text-xs, 12px);
        color: var(--text-secondary);
      }

      .ficha__pie {
        display: flex;
        justify-content: flex-end;
        padding-bottom: var(--space-4, 16px);
      }

      .ficha__vacio {
        padding: var(--space-8, 40px) 0;
        text-align: center;
        color: var(--text-secondary);
      }

      /* Movil: la tabla se vuelve una tarjeta por linea —siete columnas no caben en 380px
         ni de broma. Las celdas se colocan por posicion (nth-child) porque «cantidad» y
         «precio» comparten clase y el area es lo unico que las distingue. */
      @media (max-width: 640px) {
        .tabla__head {
          display: none;
        }

        .tabla__fila {
          grid-template-columns: repeat(3, minmax(0, 1fr));
          grid-template-areas:
            'nombre nombre precio'
            'nombre nombre quitar'
            'cantidad unidad oferta'
            'categoria categoria categoria';
          row-gap: var(--space-2, 8px);
          padding: var(--space-3, 12px);
        }

        .tabla__celda[data-label]::before {
          content: attr(data-label);
          display: block;
          font-size: var(--text-xs);
          color: var(--text-secondary);
        }

        .tabla__fila > :nth-child(1) {
          grid-area: nombre;
        }

        .tabla__fila > :nth-child(2) {
          grid-area: cantidad;
          justify-self: start;
        }

        .tabla__fila > :nth-child(3) {
          grid-area: unidad;
        }

        .tabla__fila > :nth-child(4) {
          grid-area: categoria;
        }

        .tabla__fila > :nth-child(5) {
          grid-area: precio;
          justify-self: end;
        }

        .tabla__fila > :nth-child(6) {
          grid-area: oferta;
          justify-self: end;
        }

        .tabla__fila > :nth-child(7) {
          grid-area: quitar;
          justify-self: end;
          align-self: end;
        }

        .tabla__celda--num {
          text-align: left;
        }

        .linea__input {
          min-height: 44px;
          min-width: 44px;
        }

        .linea__promo-boton {
          min-height: 44px;
        }

        .linea__quitar {
          width: 44px;
          height: 44px;
        }
      }
    `
  ]
})
export class ReceiptDetailComponent implements OnInit, OnDestroy {
  readonly service = inject(ReceiptsService);
  private readonly pantry = inject(PantryService);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly toast = inject(ToastService);
  private readonly pendingActions = inject(PendingActionsService);
  private readonly confirm = inject(ConfirmService);
  private readonly i18n = inject(I18nService);
  readonly volver = history.state?.fromHistory ? '/receipts/history' : '/receipts';
  private readonly clipboard = inject(ClipboardService);

  readonly confirmando = signal(false);
  readonly respondiendoDuplicado = signal(false);
  readonly tiendaDraft = signal('');
  readonly direccionTiendaDraft = signal('');
  readonly fechaCompraDraft = signal('');
  readonly notasDraft = signal('');
  readonly metadatosGuardando = signal(false);
  readonly metadatosGuardados = signal(false);
  readonly errorMetadatos = signal(false);
  readonly resultado = signal<{
    pricesRecorded: number;
    pantryMoved: number;
    pantryMerged: number;
  } | null>(null);
  readonly ultimaNueva = signal<string | null>(null);
  readonly diagnosticCopyStatus = signal<'copied' | 'failed' | null>(null);
  readonly promocionEditorOpen = signal(false);
  readonly lineaPromocionSeleccionada = signal<LineaEnPantalla | null>(null);
  readonly promocionModo = signal<ModoEditorPromocion>('none');
  readonly valorPromocionDraft = signal('');
  readonly unidadesPromocionDraft = signal('');
  readonly compraPromocionDraft = signal('3');
  readonly pagaPromocionDraft = signal('2');
  readonly promocionError = signal<TranslationKey | null>(null);
  readonly promocionGuardando = signal(false);

  readonly ticket = this.service.receipt;
  readonly errorCarga = this.service.receiptError;
  readonly lineas = computed<LineaEnPantalla[]>(() =>
    (this.service.receipt()?.lines ?? []).map((linea) => ({
      ...linea,
      precioTexto: linea.priceMinor === null ? '' : (linea.priceMinor / 100).toFixed(2),
      cantidadTexto: String(linea.quantity)
    }))
  );
  readonly previsualizacionPromocion = computed(() => {
    this.i18n.changeTick();
    const linea = this.lineaPromocionSeleccionada();
    if (!linea) return null;

    const modo = this.promocionModo();
    if (modo === 'none') return null;
    if (modo === 'offer') {
      const buy = Number(this.compraPromocionDraft());
      const take = Number(this.pagaPromocionDraft());
      if (!this.ofertaValida(buy, take)) return null;
      return this.i18n.t('receipts.preview_promotion_offer', {
        buy,
        take,
        free: buy - take
      });
    }

    const value = this.numeroDecimal(this.valorPromocionDraft());
    if (value === null || value <= 0 || (modo === 'percent' && value >= 100)) return null;
    const units = this.unidadesAfectadas(linea);
    if (units === undefined) return null;
    const affected = units ?? linea.quantity;
    const unitsSummary = `${this.formatearCantidad(affected, 2)}/${this.formatearCantidad(linea.quantity, 2)}`;

    return modo === 'percent'
      ? this.i18n.t('receipts.preview_promotion_percent', {
          percent: this.formatearCantidad(value, 2),
          units: unitsSummary
        })
      : this.i18n.t('receipts.preview_promotion_amount', {
          amount: this.formatearCantidad(value, 2, 2),
          units: unitsSummary
        });
  });
  readonly enMarcha = computed(() => {
    const estado = this.service.receipt()?.status;
    return estado === 'queued' || estado === 'analyzing';
  });
  readonly suma = computed(() => sumaDeLineas(this.service.receipt()?.lines ?? []));
  readonly cuadra = computed(() => {
    const t = this.service.receipt();
    if (!t || t.totalMinor === null) return true;
    return t.totalMinor === this.suma();
  });
  readonly hoy = toDayKey(new Date());
  readonly fechaFutura = computed(() => this.fechaCompraDraft() > this.hoy);
  readonly metadatosCambiados = computed(() => {
    const receipt = this.ticket();
    if (!receipt) return false;
    return (
      (this.tiendaDraft().trim() || null) !== receipt.store ||
      this.normalizarDireccionTienda(this.direccionTiendaDraft()) !==
        (receipt.storeAddress ?? null) ||
      (this.fechaCompraDraft() || null) !== receipt.purchaseDate ||
      (this.notasDraft().trim() || null) !== (receipt.notes ?? null)
    );
  });

  /** Categorias de la despensa: el vocabulario de la revision. */
  readonly opcionesCategoria = computed(() =>
    this.pantry.categories().map((categoria) => ({
      value: categoria.key,
      label: categoria.name,
      color: categoria.color
    }))
  );

  private readonly id: string;
  private pollActivo = false;
  private lineasPrevias = 0;
  private metadatosDelServidor = { tienda: '', direccion: '', fecha: '', notas: '' };

  constructor() {
    this.id = String(this.route.snapshot.paramMap.get('id') ?? '');
    effect(() => {
      const receipt = this.service.receipt();
      if (!receipt || receipt.id !== this.id) return;
      const previos = this.metadatosDelServidor;
      const nuevos = {
        tienda: receipt.store ?? '',
        direccion: receipt.storeAddress ?? '',
        fecha: receipt.purchaseDate ?? '',
        notas: receipt.notes ?? ''
      };
      this.metadatosDelServidor = nuevos;
      // La IA puede terminar con la pantalla abierta: se actualiza solo lo que nadie ha tocado.
      this.tiendaDraft.update((valor) => (valor === previos.tienda ? nuevos.tienda : valor));
      this.direccionTiendaDraft.update((valor) =>
        valor === previos.direccion ? nuevos.direccion : valor
      );
      this.fechaCompraDraft.update((valor) => (valor === previos.fecha ? nuevos.fecha : valor));
      this.notasDraft.update((valor) => (valor === previos.notas ? nuevos.notas : valor));
    });
  }

  ngOnInit(): void {
    this.service.watch();
    this.pantry.loadCategories();
    this.service.loadReceipt(this.id);
    this.arrancarPoll();
  }

  ngOnDestroy(): void {
    this.service.unwatch();
    this.pollActivo = false;
  }

  reintentarCarga(): void {
    this.service.loadReceipt(this.id);
    this.arrancarPoll();
  }

  variante(estado: ReceiptStatus) {
    return ESTADO_VARIANTE[estado];
  }

  estado(estado: ReceiptStatus): TranslationKey {
    const claves: Record<ReceiptStatus, TranslationKey> = {
      queued: 'receipts.estado.queued',
      analyzing: 'receipts.estado.analyzing',
      review: 'receipts.estado.review',
      confirmed: 'receipts.estado.confirmed',
      failed: 'receipts.estado.failed',
      stopped: 'receipts.estado.stopped'
    };
    return claves[estado];
  }

  textoDeError(codigo: string | null | undefined, job?: ReceiptJob | null): string {
    if (codigo === 'FILE_MISSING') return this.i18n.t('receipts.error.FILE_MISSING');
    if (codigo === 'TIMEOUT' || job?.diagnostic_stage === 'timed_out') {
      return this.i18n.t('receipts.error.TIMEOUT');
    }
    if (codigo === 'PROVIDER') {
      const status = job?.provider_http_status;
      if (
        status === 400 &&
        ['input_file', 'input_image'].includes(job?.provider_error_param ?? '')
      ) {
        return this.i18n.t('receipts.error.PROVIDER_FILE_INPUT');
      }
      if (
        status === 400 &&
        job?.provider_error_code === 'unsupported_parameter' &&
        ['temperature', 'top_p'].includes(job.provider_error_param ?? '')
      ) {
        return this.i18n.t('receipts.error.PROVIDER_UNSUPPORTED_PARAMETER');
      }
      if (status === 401 || status === 403) {
        return this.i18n.t('receipts.error.PROVIDER_AUTH');
      }
      if (status === 429) return this.i18n.t('receipts.error.PROVIDER_RATE_LIMIT');
      if (typeof status === 'number' && status >= 500 && status <= 599) {
        return this.i18n.t('receipts.error.PROVIDER_SERVER');
      }
    }
    const claves: Record<string, TranslationKey> = {
      NO_CONFIG: 'receipts.error.NO_CONFIG',
      BAD_JSON: 'receipts.error.BAD_JSON',
      TIMEOUT: 'receipts.error.TIMEOUT',
      PROVIDER: 'receipts.error.PROVIDER',
      WORKER_STALLED: 'receipts.error.WORKER_STALLED',
      WORKER_EXCEPTION: 'receipts.error.WORKER_EXCEPTION'
    };
    return this.i18n.t(claves[codigo ?? ''] ?? 'receipts.error.PROVIDER');
  }

  diagnosticCopyFeedback(): TranslationKey {
    return this.diagnosticCopyStatus() === 'copied'
      ? 'receipts.copy_diagnostic_success'
      : 'receipts.copy_diagnostic_failed';
  }

  async copyDiagnostic(job: ReceiptJob | null | undefined): Promise<void> {
    if (!job) return;
    this.diagnosticCopyStatus.set(null);
    try {
      await this.clipboard.copy(JSON.stringify(this.safeDiagnosticFor(job), null, 2));
      this.diagnosticCopyStatus.set('copied');
    } catch {
      this.diagnosticCopyStatus.set('failed');
    }
  }

  private safeDiagnosticFor(job: ReceiptJob): Record<string, unknown> {
    const diagnostic: Record<string, unknown> = {
      jobId: this.safeIdentifier(job.id),
      kind: 'receipt',
      status: SAFE_JOB_STATUSES.has(job.status) ? job.status : 'unknown',
      attempts: this.safeCount(job.attempts),
      maxAttempts: this.safeCount(job.max_attempts),
      createdAt: this.safeTimestamp(job.created_at),
      error: SAFE_DIAGNOSTIC_ERRORS.has(job.error_code ?? '') ? job.error_code : null
    };

    if (job.diagnostic_stage && SAFE_DIAGNOSTIC_STAGES.has(job.diagnostic_stage)) {
      diagnostic['diagnosticStage'] = job.diagnostic_stage;
    }

    const responseId = this.safeResponseId(job.provider_response_id);
    if (responseId) diagnostic['providerResponseId'] = responseId;

    if (job.provider_transport && SAFE_DIAGNOSTIC_TRANSPORTS.has(job.provider_transport)) {
      diagnostic['providerTransport'] = job.provider_transport;
    }

    if (job.provider_error_type && SAFE_PROVIDER_ERROR_TYPES.has(job.provider_error_type)) {
      diagnostic['providerErrorType'] = job.provider_error_type;
    }

    if (job.provider_error_code && SAFE_PROVIDER_ERROR_CODES.has(job.provider_error_code)) {
      diagnostic['providerErrorCode'] = job.provider_error_code;
    }

    if (job.provider_error_param && SAFE_PROVIDER_ERROR_PARAMS.has(job.provider_error_param)) {
      diagnostic['providerErrorParam'] = job.provider_error_param;
    }

    if (
      Number.isInteger(job.provider_http_status) &&
      Number(job.provider_http_status) >= 100 &&
      Number(job.provider_http_status) <= 599
    ) {
      diagnostic['providerHttpStatus'] = job.provider_http_status;
    }

    if (Number.isSafeInteger(job.elapsed_ms) && Number(job.elapsed_ms) >= 0) {
      diagnostic['elapsedMs'] = job.elapsed_ms;
    }

    const trace = safeAiJobDiagnosticTrace(job.diagnosticTrace);
    if (trace) diagnostic['trace'] = trace;

    return diagnostic;
  }

  private safeIdentifier(value: unknown): string | null {
    return typeof value === 'string' && value.length <= 128 && /^[-A-Za-z0-9._:]+$/.test(value)
      ? value
      : null;
  }

  private safeResponseId(value: unknown): string | null {
    return typeof value === 'string' && /^resp_[A-Za-z0-9_-]{1,128}$/.test(value) ? value : null;
  }

  private safeCount(value: unknown): number | null {
    return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 && value <= 1000
      ? value
      : null;
  }

  private safeTimestamp(value: unknown): string | null {
    return typeof value === 'string' &&
      value.length <= 40 &&
      /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:?\d{2})?$/.test(value) &&
      !Number.isNaN(Date.parse(value))
      ? value
      : null;
  }

  revisable = revisable;

  ayudaFecha(): string {
    if (this.ticket()?.status === 'confirmed') return this.i18n.t('receipts.fecha_historial_ayuda');
    return this.fechaCompraDraft() ? '' : this.i18n.t('receipts.fecha_sin_detectar_ayuda');
  }

  metadatosEditables(status: ReceiptStatus): boolean {
    return (
      status === 'queued' ||
      status === 'analyzing' ||
      status === 'review' ||
      status === 'confirmed' ||
      status === 'failed' ||
      status === 'stopped'
    );
  }

  nombreCategoria(clave: string): string {
    return this.pantry.categories().find((categoria) => categoria.key === clave)?.name ?? clave;
  }

  /** El latido de la ficha: mientras el ticket corre, un refresco por segundo. */
  private arrancarPoll(): void {
    if (this.pollActivo) return;
    this.pollActivo = true;
    this.lineasPrevias = this.service.receipt()?.lines.length ?? 0;
    let ultimoEstado = this.service.receipt()?.status ?? null;
    interval(1000)
      .pipe(
        switchMap(() => this.service.refreshReceipt(this.id)),
        takeWhile(() => this.pollActivo)
      )
      .subscribe({
        next: () => {
          const t = this.service.receipt();
          if (!t && this.service.receiptError()) this.pollActivo = false;
          const ahora = t?.lines.length ?? 0;
          if (ahora > this.lineasPrevias) this.ultimaNueva.set(t!.lines[ahora - 1]?.id ?? null);
          this.lineasPrevias = ahora;
          if (t?.status === 'review' && ultimoEstado !== 'review') this.pantry.loadCategories();
          if (t) ultimoEstado = t.status;
          // Parado el trabajo (review/failed/stopped/confirmed), el latido se apaga solo.
          if (t && t.status !== 'queued' && t.status !== 'analyzing') this.pollActivo = false;
        }
      });
  }

  // ------------------------------------------------------------ ediciones

  private cambiarMetadatos(): void {
    this.metadatosGuardados.set(false);
    this.errorMetadatos.set(false);
  }

  cambiarTienda(valor: string): void {
    this.tiendaDraft.set(valor);
    this.cambiarMetadatos();
  }

  cambiarDireccionTienda(valor: string): void {
    this.direccionTiendaDraft.set(valor);
    this.cambiarMetadatos();
  }

  cambiarFechaCompra(valor: string): void {
    this.fechaCompraDraft.set(valor);
    this.cambiarMetadatos();
  }

  cambiarNotas(valor: string): void {
    this.notasDraft.set(valor);
    this.cambiarMetadatos();
  }

  async guardarMetadatos(): Promise<void> {
    const current = this.ticket();
    if (!current || !this.metadatosCambiados() || this.fechaFutura() || this.metadatosGuardando()) {
      return;
    }
    const input: {
      store?: string | null;
      storeAddress?: string | null;
      purchaseDate?: string | null;
      notes?: string | null;
    } = {};
    const store = this.tiendaDraft().trim() || null;
    const storeAddress = this.normalizarDireccionTienda(this.direccionTiendaDraft());
    const purchaseDate = this.fechaCompraDraft() || null;
    const notes = this.notasDraft().trim() || null;
    if (store !== current.store) input.store = store;
    if (storeAddress !== (current.storeAddress ?? null)) input.storeAddress = storeAddress;
    if (purchaseDate !== current.purchaseDate) input.purchaseDate = purchaseDate;
    if (notes !== (current.notes ?? null)) input.notes = notes;

    this.metadatosGuardando.set(true);
    this.metadatosGuardados.set(false);
    this.errorMetadatos.set(false);
    const updated = await this.service.updateReceipt(this.id, input);
    this.metadatosGuardando.set(false);
    if (!updated) {
      this.errorMetadatos.set(true);
      return;
    }
    this.metadatosGuardados.set(true);
  }

  private normalizarDireccionTienda(value: string): string | null {
    const normalized = value
      .normalize('NFKC')
      // eslint-disable-next-line no-control-regex -- Strip control characters from untrusted receipt text.
      .replace(/[\u0000-\u001f\u007f-\u009f]/gu, ' ')
      .replace(/\s+/gu, ' ')
      .trim();
    return normalized || null;
  }

  async editarLinea(linea: LineaEnPantalla, cambios: Partial<ReceiptItem>): Promise<void> {
    const actualizada = await this.service.updateLine(this.id, linea.id, cambios);
    if (!actualizada) return;
    this.service.loadReceipt(this.id);
  }

  async elegirCategoria(
    linea: LineaEnPantalla,
    valor: string,
    selector: { value: string | null }
  ): Promise<void> {
    let category = this.pantry
      .categories()
      .find(
        (categoria) =>
          categoria.key === valor ||
          categoria.name.localeCompare(valor, 'es', { sensitivity: 'base' }) === 0
      )?.key;
    if (!category) {
      const creada = await this.pantry.createCategory({ name: valor });
      if (!creada.ok) {
        selector.value = linea.category;
        this.toast.error(this.i18n.t('receipts.categoria_error'));
        return;
      }
      category = creada.data.key;
    }
    selector.value = category;
    await this.editarLinea(linea, { category });
  }

  abrirEditorPromocion(linea: LineaEnPantalla): void {
    this.lineaPromocionSeleccionada.set(linea);
    if (linea.discount) {
      this.promocionModo.set(linea.discount.kind);
      this.valorPromocionDraft.set(
        linea.discount.kind === 'amount'
          ? ((linea.discount.valueMinor ?? 0) / 100).toFixed(2)
          : ((linea.discount.percentBps ?? 0) / 100).toFixed(2)
      );
      this.unidadesPromocionDraft.set(
        linea.discount.units === null || linea.discount.units === undefined
          ? ''
          : this.formatearCantidad(linea.discount.units, 2)
      );
    } else if (linea.offer) {
      this.promocionModo.set('offer');
      this.compraPromocionDraft.set(String(linea.offer.buy));
      this.pagaPromocionDraft.set(String(linea.offer.take));
      this.valorPromocionDraft.set('');
      this.unidadesPromocionDraft.set('');
    } else {
      this.promocionModo.set('none');
      this.valorPromocionDraft.set('');
      this.unidadesPromocionDraft.set('');
      this.compraPromocionDraft.set('3');
      this.pagaPromocionDraft.set('2');
    }
    this.promocionError.set(null);
    this.promocionEditorOpen.set(true);
  }

  cerrarEditorPromocion(): void {
    if (this.promocionGuardando()) return;
    this.promocionEditorOpen.set(false);
    this.lineaPromocionSeleccionada.set(null);
    this.promocionError.set(null);
  }

  tituloEditorPromocion(): string {
    const linea = this.lineaPromocionSeleccionada();
    return linea
      ? this.i18n.t('receipts.oferta_de', { name: linea.name })
      : this.i18n.t('receipts.editar_oferta');
  }

  etiquetaBotonPromocion(linea: ReceiptItem): string {
    return this.i18n.t('receipts.editar_oferta_de', {
      name: linea.name,
      summary: this.resumenPromocion(linea)
    });
  }

  resumenPromocion(linea: ReceiptItem): string {
    if (linea.offer) return `${linea.offer.buy}x${linea.offer.take}`;
    const discount = linea.discount;
    if (!discount) {
      return this.ticket() && revisable(this.ticket()!.status)
        ? this.i18n.t('receipts.anadir_oferta')
        : '—';
    }

    const base =
      discount.kind === 'percent'
        ? `${this.formatearCantidad((discount.percentBps ?? 0) / 100, 2)} %`
        : `${this.formatearCantidad((discount.valueMinor ?? 0) / 100, 2, 2)} €`;
    if (discount.units === null || discount.units === undefined) return base;
    return `${base} · ${this.formatearCantidad(discount.units, 2)}/${this.formatearCantidad(linea.quantity, 2)}`;
  }

  seleccionarModoPromocion(mode: ModoEditorPromocion): void {
    if (mode !== this.promocionModo()) {
      this.valorPromocionDraft.set('');
      this.unidadesPromocionDraft.set('');
      if (mode === 'offer') {
        this.compraPromocionDraft.set('3');
        this.pagaPromocionDraft.set('2');
      }
    }
    this.promocionModo.set(mode);
    this.promocionError.set(null);
  }

  async aplicarOfertaRapida(
    linea: LineaEnPantalla,
    offer: { buy: number; take: number }
  ): Promise<void> {
    if (!this.ofertaValida(offer.buy, offer.take)) {
      this.promocionError.set('receipts.oferta_personalizada_invalida');
      return;
    }
    await this.guardarCambiosPromocion(linea, { offer, discount: null });
  }

  async guardarPromocion(): Promise<void> {
    const linea = this.lineaPromocionSeleccionada();
    if (!linea || this.promocionGuardando()) return;
    const mode = this.promocionModo();
    if (mode === 'none') {
      await this.guardarCambiosPromocion(linea, { offer: null, discount: null });
      return;
    }

    if (mode === 'offer') {
      const buy = Number(this.compraPromocionDraft());
      const take = Number(this.pagaPromocionDraft());
      if (!this.ofertaValida(buy, take)) {
        this.promocionError.set('receipts.oferta_personalizada_invalida');
        return;
      }
      await this.guardarCambiosPromocion(linea, {
        offer: { buy, take },
        discount: null
      });
      return;
    }

    const value = this.numeroDecimal(this.valorPromocionDraft());
    if (value === null || value <= 0 || (mode === 'percent' && value >= 100)) {
      this.promocionError.set('receipts.descuento_valor_invalido');
      return;
    }
    const units = this.unidadesAfectadas(linea);
    if (units === undefined) {
      this.promocionError.set('receipts.descuento_unidades_invalidas');
      return;
    }

    const discount: LineDiscount =
      mode === 'percent'
        ? { kind: 'percent', percentBps: Math.round(value * 100), units }
        : { kind: 'amount', valueMinor: Math.round(value * 100), units };
    await this.guardarCambiosPromocion(linea, { offer: null, discount });
  }

  private async guardarCambiosPromocion(
    linea: LineaEnPantalla,
    cambios: Pick<ReceiptItem, 'offer' | 'discount'>
  ): Promise<void> {
    this.promocionGuardando.set(true);
    this.promocionError.set(null);
    const actualizada = await this.service.updateLine(this.id, linea.id, cambios);
    this.promocionGuardando.set(false);
    if (!actualizada) {
      this.promocionError.set('receipts.promocion_guardado_error');
      return;
    }
    this.service.loadReceipt(this.id);
    this.cerrarEditorPromocion();
  }

  private ofertaValida(buy: number, take: number): boolean {
    return (
      Number.isInteger(buy) &&
      buy >= 2 &&
      buy <= 20 &&
      Number.isInteger(take) &&
      take >= 1 &&
      take < buy
    );
  }

  private numeroDecimal(text: string): number | null {
    const normalized = text.trim().replace(',', '.');
    if (!/^\d+(?:\.\d{1,2})?$/.test(normalized)) return null;
    const value = Number(normalized);
    return Number.isFinite(value) ? value : null;
  }

  private unidadesAfectadas(linea: ReceiptItem): number | null | undefined {
    const text = this.unidadesPromocionDraft().trim().replace(',', '.');
    if (!text) return null;
    if (!/^\d+(?:\.\d+)?$/.test(text)) return undefined;
    const units = Number(text);
    return Number.isFinite(units) && units > 0 && units <= linea.quantity ? units : undefined;
  }

  private formatearCantidad(value: number, maxDecimals: number, minDecimals = 0): string {
    return value.toLocaleString(dateLocale(), {
      minimumFractionDigits: minDecimals,
      maximumFractionDigits: maxDecimals
    });
  }

  async quitarLinea(linea: LineItem): Promise<void> {
    // Borrar una linea pasa por el dialogo de la casa (regla de check:ui): un clic en la
    // crucecita no puede perder una lectura de la IA sin pregunta.
    const aceptado = await this.confirm.confirm({
      title: this.i18n.t('receipts.borrar_linea'),
      message: linea.name,
      confirmText: this.i18n.t('common.delete'),
      variant: 'danger'
    });
    if (!aceptado) return;
    await this.service.deleteLine(this.id, linea.id);
    this.service.loadReceipt(this.id);
  }

  async anadirLinea(): Promise<void> {
    const creada = await this.service.addLine(this.id, {
      name: this.i18n.t('receipts.nombre'),
      quantity: 1,
      category: 'other'
    });
    this.service.loadReceipt(this.id);
    if (creada) this.ultimaNueva.set(creada.id);
  }

  // ------------------------------------------------------- parar / borrar

  async parar(): Promise<void> {
    await this.service.stopJob(this.id);
    this.service.loadReceipt(this.id);
  }

  async reintentar(): Promise<void> {
    await this.service.retryJob(this.id);
    this.service.loadReceipt(this.id);
    this.arrancarPoll();
  }

  async borrar(): Promise<void> {
    const aceptado = await this.confirm.confirm({
      title: this.i18n.t('receipts.borrar_el_ticket'),
      message: [
        this.ticket()?.store ?? this.ticket()?.fileName,
        this.ticket()?.status === 'confirmed' && this.i18n.t('receipts.borrar_conserva_datos')
      ]
        .filter(Boolean)
        .join('. '),
      confirmText: this.i18n.t('common.delete'),
      variant: 'danger'
    });
    if (!aceptado) return;
    if ((await this.service.deleteReceipt(this.id)) === null) return;
    this.toast.info(this.i18n.t('receipts.ticket_borrado'));
    void this.router.navigate([this.volver]);
  }

  // ------------------------------------------------------------- confirmar

  describir(anterior: DuplicateReceipt): string {
    return describeReceipt(anterior, this.i18n);
  }

  async responderDuplicado(mismo: boolean): Promise<boolean> {
    this.respondiendoDuplicado.set(true);
    const respondido = (await this.service.answerDuplicate(this.id, mismo)) !== null;
    this.respondiendoDuplicado.set(false);
    if (respondido) {
      if (mismo) this.toast.info(this.i18n.t('receipts.duplicado_archivado'));
      this.service.loadReceipt(this.id);
    }
    return respondido;
  }

  async confirmar(): Promise<void> {
    if (this.confirmando() || this.metadatosGuardando()) return;
    const anterior = this.ticket()?.duplicate;
    if (anterior) {
      const esOtro = await this.confirm.confirm({
        title: this.i18n.t('receipts.duplicado_aviso', { n: anterior.similarity }),
        message: this.describir(anterior),
        confirmText: this.i18n.t('receipts.duplicado_confirmar')
      });
      if (!esOtro || !(await this.responderDuplicado(false))) return;
    }
    this.confirmando.set(true);
    if (this.metadatosCambiados()) {
      await this.guardarMetadatos();
      if (!this.metadatosGuardados()) {
        this.confirmando.set(false);
        this.toast.error(
          this.i18n.t(this.fechaFutura() ? 'receipts.fecha_futura' : 'receipts.metadatos_error')
        );
        return;
      }
    }
    const resultado = await this.service.confirm(this.id);
    this.confirmando.set(false);
    if (resultado) {
      this.resultado.set(resultado);
      void this.pendingActions.refreshCount();
      this.service.loadReceipt(this.id);
      this.toast.success(
        this.i18n.t('receipts.confirmado'),
        this.i18n.t('receipts.ver_inventario')
      );
    }
  }

  // ------------------------------------------------------------------ utils

  centimosDe(texto: string): number | null {
    if (!texto.trim()) return null;
    const valor = Number(texto.replace(',', '.'));
    return Number.isFinite(valor) ? Math.round(valor * 100) : null;
  }

  numeroDe(texto: string): number {
    const valor = Number(texto.replace(',', '.'));
    return Number.isFinite(valor) && valor > 0 ? valor : 1;
  }
}

type LineItem = ReceiptItem;
