import { Component, Input } from '@angular/core';
import { TranslatePipe } from '../../core/pipes/translate.pipe';
import type { RecipeStepImageAttribution } from '../models/recipe-instructions';

/** Who made a photo. One without an author was made by the AI, and says so. */
@Component({
  selector: 'app-photo-credit',
  standalone: true,
  imports: [TranslatePipe],
  template: `
    @if (credit.author) {
      <span>{{ 'recipes.step_photo_credit' | t: { author: credit.author } }}</span>
      <a [href]="credit.licenseUrl" target="_blank" rel="noopener noreferrer">{{
        credit.licenseName
      }}</a>
      <a [href]="credit.sourceUrl" target="_blank" rel="noopener noreferrer">{{
        'recipes.step_photo_source' | t
      }}</a>
    } @else {
      <span data-test="ai-photo-label">{{ 'ui.ai_photo_label' | t }}</span>
    }
  `,
  styles: [
    `
      :host {
        display: contents;
      }
      a {
        color: var(--primary-dark);
        text-decoration: underline;
        text-underline-offset: 0.15em;
      }
      a:focus-visible {
        outline: 2px solid var(--primary);
        outline-offset: 2px;
      }
    `
  ]
})
export class PhotoCreditComponent {
  @Input({ required: true }) credit!: RecipeStepImageAttribution;
}
