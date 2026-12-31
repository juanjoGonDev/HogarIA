import { ComponentFixture, TestBed, fakeAsync, flushMicrotasks, tick } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { AiPhotoService, type AiPhotoView } from '../../core/services/ai-photo.service';
import { I18nService } from '../../core/services/i18n.service';
import { AiPhotoButtonComponent } from './ai-photo-button.component';

const IDLE: AiPhotoView = {
  available: true,
  status: 'none',
  image: null,
  photoId: null,
  currentIsGenerated: false
};
const PENDING: AiPhotoView = { ...IDLE, status: 'pending' };
const READY: AiPhotoView = {
  ...IDLE,
  status: 'ready',
  image: '/api/recipe-images/new',
  photoId: 'new'
};

describe('AiPhotoButtonComponent', () => {
  let fixture: ComponentFixture<AiPhotoButtonComponent>;
  let photos: jasmine.SpyObj<AiPhotoService>;
  let created: { photoId: string; image: string }[];

  function setup(view: AiPhotoView, name = 'Tomate'): void {
    photos.read.and.resolveTo(view);
    fixture.componentRef.setInput('kind', 'product');
    fixture.componentRef.setInput('name', name);
    fixture.detectChanges();
    flushMicrotasks();
    fixture.detectChanges();
  }

  const text = () => (fixture.nativeElement as HTMLElement).textContent ?? '';
  const button = () =>
    (fixture.nativeElement as HTMLElement).querySelector<HTMLButtonElement>('button');

  beforeEach(async () => {
    photos = jasmine.createSpyObj<AiPhotoService>('AiPhotoService', ['read', 'create']);
    await TestBed.configureTestingModule({
      imports: [AiPhotoButtonComponent],
      providers: [
        { provide: AiPhotoService, useValue: photos },
        { provide: I18nService, useValue: { t: (key: string) => key, changeTick: () => 0 } }
      ]
    }).compileComponents();
    fixture = TestBed.createComponent(AiPhotoButtonComponent);
    created = [];
    fixture.componentInstance.created.subscribe((photo) => created.push(photo));
  });

  it('waits for the reviewed photo and hands it over once', fakeAsync(() => {
    setup(IDLE);
    photos.create.and.resolveTo(PENDING);
    button()!.click();
    flushMicrotasks();
    fixture.detectChanges();
    expect(text()).toContain('ui.ai_photo_pending');
    expect(button()!.disabled).toBeTrue();
    void fixture.componentInstance.create();
    expect(photos.create).toHaveBeenCalledTimes(1);

    photos.read.and.resolveTo(READY);
    tick(4000);
    fixture.detectChanges();
    expect(created).toEqual([{ photoId: 'new', image: '/api/recipe-images/new' }]);
    tick(8000);
    expect(created.length).toBe(1);
  }));

  it('does not choose a photo nobody asked for here', fakeAsync(() => {
    setup(PENDING);
    photos.read.and.resolveTo(READY);
    tick(4000);
    fixture.detectChanges();
    expect(created).toEqual([]);
    expect(button()!.disabled).toBeFalse();
  }));

  it('reports a rejected photo and a request that failed', fakeAsync(() => {
    setup(IDLE);
    photos.create.and.resolveTo({ ...IDLE, status: 'failed' });
    void fixture.componentInstance.create();
    flushMicrotasks();
    fixture.detectChanges();
    expect(text()).toContain('ui.ai_photo_failed');

    photos.create.and.rejectWith(new Error('offline'));
    void fixture.componentInstance.create();
    flushMicrotasks();
    fixture.detectChanges();
    expect(text()).toContain('ui.ai_photo_failed');
    expect(created).toEqual([]);
  }));

  it('explains when the AI cannot draw and labels a photo it made', fakeAsync(() => {
    setup({ ...IDLE, available: false, currentIsGenerated: true });
    expect(text()).toContain('ui.ai_photo_unavailable');
    expect(text()).toContain('ui.ai_photo_label');
    expect(button()).toBeNull();
  }));

  it('stays hidden without a name or permission and stops asking when closed', fakeAsync(() => {
    setup(IDLE, ' ');
    expect(photos.read).not.toHaveBeenCalled();
    photos.read.and.rejectWith(new Error('forbidden'));
    fixture.componentRef.setInput('name', 'Pan');
    fixture.detectChanges();
    flushMicrotasks();
    fixture.detectChanges();
    expect(text().trim()).toBe('');

    setup(PENDING, 'Leche');
    const calls = photos.read.calls.count();
    fixture.destroy();
    tick(8000);
    expect(photos.read.calls.count()).toBe(calls);
  }));
});

describe('AiPhotoService', () => {
  it('sends the photo on screen only when there is one', async () => {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting()]
    });
    const http = TestBed.inject(HttpTestingController);
    const service = TestBed.inject(AiPhotoService);
    const request = { kind: 'dish' as const, name: 'Paella', current: null };

    const read = service.read(request);
    http
      .expectOne((call) => call.method === 'GET' && !call.params.has('current'))
      .flush({ data: IDLE });
    expect(await read).toEqual(IDLE);
    const withPhoto = service.read({ ...request, current: '/a.webp' });
    http.expectOne((call) => call.params.get('current') === '/a.webp').flush({ data: IDLE });
    await withPhoto;
    const create = service.create(request);
    const post = http.expectOne((call) => call.method === 'POST');
    expect(post.request.body).toEqual(request);
    post.flush({ data: PENDING });
    expect(await create).toEqual(PENDING);
    http.verify();
  });
});
