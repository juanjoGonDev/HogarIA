import { Component, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { SheetDialogDirective } from './sheet-dialog.directive';

@Component({
  standalone: true,
  imports: [SheetDialogDirective],
  template: `
    <button id="opener">open</button>
    @if (open()) {
      <section appSheetDialog (dismissed)="open.set(false)">
        <button id="first">a</button>
        <button id="last">b</button>
      </section>
    }
  `
})
class HostComponent {
  readonly open = signal(false);
}

describe('SheetDialogDirective', () => {
  let fixture: ComponentFixture<HostComponent>;
  const byId = (id: string) => document.getElementById(id) as HTMLElement;
  const press = (key: string, shiftKey = false) => {
    const event = new KeyboardEvent('keydown', { key, shiftKey, bubbles: true, cancelable: true });
    (document.activeElement ?? document.body).dispatchEvent(event);
    fixture.detectChanges();
    return event;
  };

  beforeEach(() => {
    fixture = TestBed.createComponent(HostComponent);
    fixture.detectChanges();
    byId('opener').focus();
    fixture.componentInstance.open.set(true);
    fixture.detectChanges();
  });

  it('announces a dialog, takes the focus and keeps Tab inside', () => {
    const sheet = document.querySelector('[appSheetDialog]');
    expect(sheet?.getAttribute('role')).toBe('dialog');
    expect(document.activeElement).toBe(sheet);
    press('Tab');
    expect(document.activeElement).toBe(byId('first'));
    expect(press('Tab').defaultPrevented).toBeFalse();
    byId('last').focus();
    press('Tab');
    expect(document.activeElement).toBe(byId('first'));
    press('Tab', true);
    expect(document.activeElement).toBe(byId('last'));
  });

  it('closes with Escape and gives the focus back, unless a modal is on top', () => {
    const overlay = document.body.appendChild(document.createElement('div'));
    overlay.className = 'modal-overlay';
    press('Escape');
    expect(fixture.componentInstance.open()).toBeTrue();
    overlay.remove();

    press('Escape');
    expect(fixture.componentInstance.open()).toBeFalse();
    expect(document.activeElement).toBe(byId('opener'));
  });
});
