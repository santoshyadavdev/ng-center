import { HttpErrorResponse, provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { ApiService, TOKEN_HEADER, cleanParams } from './api.service';
import { ConfigService, TOKEN_STORAGE_KEY, parseConfig, takeLinkToken } from './config.service';
import { EXPIRED_MESSAGE, describeError } from './format';

describe('ApiService', () => {
  let api: ApiService;
  let config: ConfigService;
  let http: HttpTestingController;

  beforeEach(() => {
    TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting()] });
    api = TestBed.inject(ApiService);
    config = TestBed.inject(ConfigService);
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => http.verify());

  it('prefixes apiBase and sends the token header', () => {
    config.config.set({ mode: 'local', apiBase: 'http://127.0.0.1:4517/', token: 'secret' });
    api.get('overview').subscribe();
    const req = http.expectOne('http://127.0.0.1:4517/api/overview');
    expect(req.request.headers.get(TOKEN_HEADER)).toBe('secret');
    req.flush({});
  });

  it('uses a same-origin path and no token header when the config has none', () => {
    config.config.set({ mode: 'team', apiBase: '' });
    api.get('prompts', { q: 'signals', agent: '', since: undefined, limit: 50 }).subscribe();
    const req = http.expectOne((r) => r.url === '/api/prompts');
    expect(req.request.headers.has(TOKEN_HEADER)).toBe(false);
    expect(req.request.params.get('q')).toBe('signals');
    expect(req.request.params.get('limit')).toBe('50');
    expect(req.request.params.has('agent')).toBe(false);
    expect(req.request.params.has('since')).toBe(false);
    req.flush({ total: 0, items: [] });
  });

  it('builds httpResource requests with the same url and header', () => {
    config.config.set({ mode: 'local', apiBase: 'http://x', token: 't' });
    expect(api.request('digest', { since: '24h' })).toEqual({
      url: 'http://x/api/digest',
      params: { since: '24h' },
      headers: { [TOKEN_HEADER]: 't' },
    });
  });

  it('deletes one prompt and all prompts', () => {
    config.config.set({ mode: 'local', apiBase: '', token: 't' });
    api.deletePrompt('a/b').subscribe();
    const one = http.expectOne('/api/prompts/a%2Fb');
    expect(one.request.method).toBe('DELETE');
    expect(one.request.headers.get(TOKEN_HEADER)).toBe('t');
    one.flush({ deleted: 1 });

    api.deleteAllPrompts().subscribe();
    const all = http.expectOne((r) => r.url === '/api/prompts' && r.params.get('all') === '1');
    expect(all.request.method).toBe('DELETE');
    all.flush({ deleted: 3 });
  });

  it('cleanParams drops empty values', () => {
    expect(cleanParams({ a: '', b: null, c: undefined, d: 0, e: 'x' })).toEqual({ d: 0, e: 'x' });
  });

  it('maps 401/403 to the expired-link message and reads error bodies', () => {
    expect(describeError(new HttpErrorResponse({ status: 401 }))).toBe(EXPIRED_MESSAGE);
    expect(describeError(new Error('wrapped', { cause: new HttpErrorResponse({ status: 403 }) }))).toBe(EXPIRED_MESSAGE);
    expect(describeError(new HttpErrorResponse({ status: 500, error: { error: 'db locked' } }))).toBe('db locked');
  });

  it('validates config.json', () => {
    expect(parseConfig({ mode: 'local', apiBase: '', token: 'x' })).toEqual({ mode: 'local', apiBase: '', token: 'x' });
    expect(() => parseConfig({ mode: 'cloud', apiBase: '' })).toThrow();
    expect(() => parseConfig(null)).toThrow();
    // The team session token only goes over HTTPS or to this computer.
    expect(parseConfig({ mode: 'team', apiBase: 'https://askright.example.com' }).apiBase).toBe('https://askright.example.com');
    expect(parseConfig({ mode: 'team', apiBase: 'http://127.0.0.1:8080' }).apiBase).toBe('http://127.0.0.1:8080');
    expect(() => parseConfig({ mode: 'team', apiBase: 'http://askright.example.com' })).toThrow(/https/);
    expect(() => parseConfig({ mode: 'team', apiBase: 'not a url' })).toThrow(/https/);
    // Same-origin API: the page itself must be https or local.
    expect(parseConfig({ mode: 'team', apiBase: '' }, 'https://askright.example.com').apiBase).toBe('');
    expect(parseConfig({ mode: 'team', apiBase: '' }, 'http://localhost:4200').apiBase).toBe('');
    expect(() => parseConfig({ mode: 'team', apiBase: '' }, 'http://askright.example.com')).toThrow(/https/);
    expect(parseConfig({ mode: 'local', apiBase: '' }, 'http://127.0.0.1:4517').mode).toBe('local');
  });

  it('loads config.json from a relative URL', async () => {
    const done = config.load();
    http.expectOne('config.json').flush({ mode: 'local', apiBase: 'http://127.0.0.1:4517', token: 'dev' });
    await done;
    expect(config.config()?.token).toBe('dev');
    expect(config.error()).toBeNull();
  });

  it('takes the token from the link, remembers it and removes it from the address', () => {
    const store = new Map<string, string>();
    const storage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) };
    const replaced: string[] = [];
    const history = { state: null, replaceState: (_s: unknown, _t: string, url?: string | URL | null) => void replaced.push(String(url)) };
    expect(takeLinkToken({ hash: '#token=abc_DEF-1', pathname: '/history', search: '?x=1' }, history, storage)).toBe('abc_DEF-1');
    expect(store.get(TOKEN_STORAGE_KEY)).toBe('abc_DEF-1');
    expect(replaced).toEqual(['/history?x=1']);
    // Later loads without the hash use the remembered token.
    expect(takeLinkToken({ hash: '', pathname: '/', search: '' }, history, storage)).toBe('abc_DEF-1');
    expect(takeLinkToken({ hash: '', pathname: '/', search: '' }, history, { getItem: () => null, setItem: () => {} })).toBeNull();
  });
});
