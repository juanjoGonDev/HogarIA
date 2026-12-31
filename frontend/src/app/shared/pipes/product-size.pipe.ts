import { Pipe, inject, type PipeTransform } from '@angular/core';
import { I18nService } from '../../core/services/i18n.service';
import { dateLocale } from '../../core/time';
import { formatMoney } from '../models/shopping.model';
import {
  readableContent,
  type ContentUnit,
  type ProductOffer
} from '../models/product-catalog.model';

type Size = {
  brand?: string | null;
  packCount: number;
  contentAmount: number | null;
  contentUnit: ContentUnit | null;
};

/** «Font Vella · 6 × 1,5 l». Empty when nothing is known about the package. */
@Pipe({ name: 'packsize', standalone: true, pure: false })
export class ProductSizePipe implements PipeTransform {
  private readonly i18n = inject(I18nService);

  transform(size: Size | null): string {
    if (!size) return '';
    const { amount, unit } = readableContent(size.contentAmount, size.contentUnit);
    const unitName =
      unit === 'unit'
        ? this.i18n.t(amount === 1 ? 'product_catalog.ud' : 'product_catalog.uds')
        : unit;
    const content =
      amount === null
        ? ''
        : `${amount.toLocaleString(dateLocale(), { maximumFractionDigits: 3 })} ${unitName}`;
    const packs = size.packCount > 1 ? `${size.packCount} × ` : '';
    return [size.brand, content && `${packs}${content}`].filter(Boolean).join(' · ');
  }
}

/** «0,30 €/l»: the price that can be compared between sizes. */
@Pipe({ name: 'unitprice', standalone: true, pure: false })
export class ComparablePricePipe implements PipeTransform {
  private readonly i18n = inject(I18nService);

  transform(price: ProductOffer['comparable'] | undefined): string {
    if (!price) return '';
    const unit = price.unit === 'unit' ? this.i18n.t('product_catalog.ud') : price.unit;
    return `${formatMoney(price.minor)}/${unit}`;
  }
}
