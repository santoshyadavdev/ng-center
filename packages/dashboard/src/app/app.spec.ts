import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { App } from './app';
import { ConfigService } from './core/config.service';

describe('App shell', () => {
  beforeEach(() => {
    TestBed.configureTestingModule({
      imports: [App],
      providers: [provideRouter([]), provideHttpClient(), provideHttpClientTesting()],
    });
  });

  it('renders the sidebar nav with every view', async () => {
    TestBed.inject(ConfigService).config.set({ mode: 'local', apiBase: '' });
    const fixture = TestBed.createComponent(App);
    await fixture.whenStable();
    const links = [...(fixture.nativeElement as HTMLElement).querySelectorAll('nav[aria-label="Main"] a')].map((a) => a.textContent?.trim());
    expect(links).toEqual(['Overview', 'History', 'Score over time', 'Recurring mistakes', 'Repos', 'Search', 'Digest', 'Suggestions']);
  });

  it('shows the config error instead of the shell', async () => {
    TestBed.inject(ConfigService).error.set('Could not load config.json.');
    const fixture = TestBed.createComponent(App);
    await fixture.whenStable();
    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelector('[role="alert"]')?.textContent).toContain('Could not load config.json.');
    expect(el.querySelector('nav')).toBeNull();
  });
});
