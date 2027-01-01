import { z } from 'zod';
import { formDefault, formField, formPartial } from './form.js';
import { aiProductSchema } from './product-catalog.schema.js';

/**
 * Los esquemas de la lectura de tickets por IA (HOGARIA-SPEC ## 12aj).
 *
 * La respuesta del modelo es la hermana de `photoLinesSchema` con dos cosas que la foto de la
 * estanteria no tiene: la TIENDA (el ticket la dice en su cabecera) y el TOTAL (el dato que
 * permite que la revision ensene si la suma de lineas cuadra). Y el `category` de cada linea es
 * una clave del catalogo de la DESPENSA —no la seccion del carrito— porque lo que se clasifica
 * aqui es a donde va a parar la compra dentro del inventario de la casa.
 */

const offerTicket = formField(
  z
    .object({
      buy: z.coerce.number().int().min(2).max(20),
      take: z.coerce.number().int().min(1).max(19)
    })
    .refine((offer) => offer.take < offer.buy, {
      message: 'La oferta tiene que regalar algo (take < buy)'
    })
);

const unitsDiscounted = formField(z.coerce.number().positive().max(10000));
const receiptDiscount = z.discriminatedUnion('kind', [
  z
    .object({
      kind: z.literal('amount'),
      /** Descuento total en céntimos para las unidades afectadas, no importe por unidad. */
      valueMinor: z.coerce.number().int().min(1).max(100_000_000),
      percentBps: z.never().optional(),
      units: unitsDiscounted
    })
    .strict(),
  z
    .object({
      kind: z.literal('percent'),
      valueMinor: z.never().optional(),
      /** 1250 = 12,5 %; evitar floats en el contrato. */
      percentBps: z.coerce.number().int().min(1).max(9999),
      units: unitsDiscounted
    })
    .strict()
]);

function validateLinePromotion(
  line: { offer?: { buy: number; take: number } | null; discount?: unknown; quantity?: number },
  context: z.RefinementCtx
): void {
  if (line.offer && line.discount) {
    context.addIssue({
      code: 'custom',
      path: ['discount'],
      message: 'Elige una oferta por cantidad o un descuento directo, no ambos'
    });
  }
  const discount = line.discount as { units?: number | null } | null | undefined;
  if (discount?.units != null && line.quantity !== undefined && discount.units > line.quantity) {
    context.addIssue({
      code: 'custom',
      path: ['discount', 'units'],
      message: 'La cantidad con descuento no puede superar la cantidad de la línea'
    });
  }
}

const purchaseDateValueSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Fecha de compra: usa AAAA-MM-DD')
  .refine((value) => {
    const [, yearText, monthText, dayText] = value.match(/^(\d{4})-(\d{2})-(\d{2})$/) ?? [];
    if (!yearText || !monthText || !dayText) return false;

    const year = Number(yearText);
    const month = Number(monthText);
    const day = Number(dayText);
    if (year < 1 || month < 1 || month > 12) return false;

    const leapYear = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
    const daysInMonth = [31, leapYear ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
    return day >= 1 && day <= daysInMonth[month - 1]!;
  }, 'Fecha de compra: el día no existe en ese mes');
const purchaseDateSchema = z.union([purchaseDateValueSchema, z.null()]);

/** Hasta mañana en UTC: en las zonas más adelantadas ya puede ser ese día. */
export function isFuturePurchaseDate(value: string): boolean {
  return value > new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);
}

export const editablePurchaseDateSchema = purchaseDateValueSchema.refine(
  (value) => !isFuturePurchaseDate(value),
  'Fecha de compra: no puede ser futura'
);

/** Lo que el modelo contesta al leer un ticket. */
export const ticketAnswerSchema = z.object({
  lines: z
    .array(
      z
        .object({
          name: z.string().trim().min(2),
          quantity: formDefault(z.coerce.number().positive().max(10000), 1),
          unit: formField(z.string().trim()),
          /** La IA clasifica cada línea legible o propone expresamente una categoría nueva. */
          category: z.string().trim().min(1).max(64),
          createCategory: z.boolean(),
          priceMinor: formField(z.coerce.number().int().min(0).max(100_000_000)),
          offer: offerTicket,
          discount: formField(receiptDiscount),
          confidence: formDefault(z.coerce.number().min(0).max(1), 0.5),
          note: formField(z.string().trim()),
          product: formField(aiProductSchema)
        })
        .refine((line) => line.name.trim().length > 1, { message: 'NombreVacio' })
        .superRefine(validateLinePromotion)
    )
    .max(300),
  store: formField(z.string().trim()),
  storeAddress: formField(z.string().trim().max(500)),
  // Required key with an explicit null when the ticket has no readable purchase date.
  purchaseDate: purchaseDateSchema,
  currency: formField(z.enum(['EUR', 'eur'])),
  totalMinor: formField(z.coerce.number().int().min(0).max(100_000_000)),
  warnings: formField(z.array(z.string().trim()).max(20))
});

/** Una linea escrita o corregida por la persona durante la revision. */
const receiptItemInputObject = z.object({
  name: z.string().trim().min(2, 'Nombre demasiado corto'),
  quantity: formDefault(z.coerce.number().positive().max(10000), 1),
  unit: formField(z.string().trim()),
  category: formField(z.string().trim().max(120)),
  priceMinor: formField(z.coerce.number().int().min(0).max(100_000_000)),
  offer: offerTicket,
  discount: formField(receiptDiscount),
  note: formField(z.string().trim())
});

export const receiptItemInput = receiptItemInputObject.superRefine(validateLinePromotion);

export const createReceiptItemSchema = receiptItemInput;

export const updateReceiptItemSchema =
  formPartial(receiptItemInputObject).superRefine(validateLinePromotion);

/** El encabezado del ticket, corregible durante la revision. */
export const updateReceiptSchema = formPartial(
  z.object({
    store: formField(z.string().trim()),
    storeAddress: formField(z.string().trim().max(500)),
    purchaseDate: z.union([editablePurchaseDateSchema, z.null()]),
    notes: formField(z.string().trim())
  })
);

/** Whether a receipt is the same purchase as the one the server found. */
export const duplicateAnswerSchema = z.object({ same: z.boolean() }).strict();
