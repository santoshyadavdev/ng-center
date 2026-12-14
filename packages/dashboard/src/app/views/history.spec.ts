import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { ApiPrompt, PromptPage } from '../api.types';
import { TOKEN_HEADER } from '../core/api.service';
import { ConfigService } from '../core/config.service';
import { EXPIRED_MESSAGE } from '../core/format';
import { HistoryView } from './history';

function prompt(id: string): ApiPrompt {
  return {
    id, shortId: id.slice(0, 8), agent: 'cursor', sessionId: 's', timestamp: '2026-12-09T10:00:00Z', repo: null,
    text: `prompt ${id}`, followUps: [], outcome: 'accepted', score: 0, findings: [],
  };
}

describe('HistoryView', () => {
  let http: HttpTestingController;

  beforeEach(() => {
    TestBed.configureTestingModule({ providers: [provideRouter([]), provideHttpClient(), provideHttpClientTesting()] });
    TestBed.inject(ConfigService).config.set({ mode: 'local', apiBase: 'http://api', token: 'tok' });
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => http.verify());

  async function setup() {
    const fixture = TestBed.createComponent(HistoryView);
    // Not whenStable(): pending requests keep the app unstable until flushed.
    TestBed.tick();
    return { fixture, el: fixture.nativeElement as HTMLElement };
  }

  it('loads a page of prompts, then refetches when the filter changes', async () => {
    const { fixture, el } = await setup();
    expect(el.textContent).toContain('Loading');

    const req = http.expectOne((r) => r.url === 'http://api/api/prompts');
    expect(req.request.headers.get(TOKEN_HEADER)).toBe('tok');
    expect(req.request.params.get('sort')).toBe('recent');
    expect(req.request.params.get('offset')).toBe('0');
    req.flush({ total: 2, items: [prompt('aaaaaaaa1'), prompt('bbbbbbbb2')] } satisfies PromptPage);
    await fixture.whenStable();
    expect(el.querySelectorAll('app-prompt-card').length).toBe(2);
    expect(el.textContent).toContain('prompt aaaaaaaa1');

    fixture.componentInstance.sort.set('score');
    fixture.componentInstance.agent.set('cursor');
    TestBed.tick();
    const next = http.expectOne((r) => r.url === 'http://api/api/prompts');
    expect(next.request.params.get('sort')).toBe('score');
    expect(next.request.params.get('agent')).toBe('cursor');
    next.flush({ total: 0, items: [] });
    await fixture.whenStable();
    expect(el.textContent).toContain('No prompts match these filters');
  });

  it('filters to prompts to improve, and opens with that filter from the URL', async () => {
    await TestBed.inject(Router).navigateByUrl('/?improve=1&sort=score');
    const { fixture, el } = await setup();
    const req = http.expectOne((r) => r.url === 'http://api/api/prompts');
    expect(req.request.params.get('improve')).toBe('1');
    expect(req.request.params.get('sort')).toBe('score');
    req.flush({ total: 0, items: [] });
    await fixture.whenStable();
    expect(el.querySelector('button[aria-pressed="true"]')?.textContent).toBe('To improve');

    ([...el.querySelectorAll('button')].find((b) => b.textContent === 'All prompts') as HTMLButtonElement).click();
    TestBed.tick();
    expect(http.expectOne((r) => r.url === 'http://api/api/prompts').request.params.has('improve')).toBe(false);
  });

  it('shows the expired-link message on 401', async () => {
    const { fixture, el } = await setup();
    http.expectOne((r) => r.url === 'http://api/api/prompts').flush({ error: 'bad token' }, { status: 401, statusText: 'Unauthorized' });
    await fixture.whenStable();
    const alert = el.querySelector('[role="alert"]')!;
    expect(alert.textContent?.replace(/\s+/g, ' ').trim()).toBe(EXPIRED_MESSAGE.replace(/`/g, ''));
    expect(alert.querySelector('code')?.textContent).toBe('askright dashboard');
  });

  it('deletes a prompt and reloads the page', async () => {
    const { fixture, el } = await setup();
    http.expectOne((r) => r.url === 'http://api/api/prompts').flush({ total: 1, items: [prompt('aaaaaaaa1')] });
    await fixture.whenStable();

    (el.querySelector('.prompt-actions button') as HTMLButtonElement).click();
    await fixture.whenStable();
    ([...el.querySelectorAll('.prompt-actions button')].find((b) => b.textContent?.includes('Yes')) as HTMLButtonElement).click();

    const del = http.expectOne('http://api/api/prompts/aaaaaaaa1');
    expect(del.request.method).toBe('DELETE');
    del.flush({ deleted: 1 });
    TestBed.tick();
    http.expectOne((r) => r.url === 'http://api/api/prompts').flush({ total: 0, items: [] });
    await fixture.whenStable();
    expect(el.textContent).toContain('Prompt deleted.');
  });

  it('moves back to the last page with prompts when a later page comes back empty', async () => {
    const { fixture, el } = await setup();
    http.expectOne((r) => r.url === 'http://api/api/prompts').flush({ total: 45, items: [prompt('aaaaaaaa1')] } satisfies PromptPage);
    await fixture.whenStable();
    fixture.componentInstance.offset.set(40);
    TestBed.tick();
    // Meanwhile prompts were deleted elsewhere: only 25 are left, so offset 40 is past the end.
    http.expectOne((r) => r.params.get('offset') === '40').flush({ total: 25, items: [] } satisfies PromptPage);
    // Not whenStable(): the effect immediately starts the next request, which stays pending until flushed.
    await Promise.resolve();
    TestBed.tick();
    expect(fixture.componentInstance.offset()).toBe(20);
    http.expectOne((r) => r.params.get('offset') === '20').flush({ total: 25, items: [prompt('bbbbbbbb2')] } satisfies PromptPage);
    await fixture.whenStable();
    expect(el.textContent).toContain('Page 2 of 2');
  });
});
