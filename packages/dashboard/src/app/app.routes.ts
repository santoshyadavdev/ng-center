import { inject } from '@angular/core';
import { Routes } from '@angular/router';
import { ConfigService } from './core/config.service';

const t = (view: string) => `${view} · askright dashboard`;

export const routes: Routes = [
  { path: '', pathMatch: 'full', title: t('Overview'), loadComponent: () => import('./views/overview').then((m) => m.OverviewView) },
  { path: 'history', title: t('History'), loadComponent: () => import('./views/history').then((m) => m.HistoryView) },
  { path: 'scores', title: t('Score over time'), loadComponent: () => import('./views/scores').then((m) => m.ScoresView) },
  { path: 'mistakes', title: t('Recurring mistakes'), loadComponent: () => import('./views/mistakes').then((m) => m.MistakesView) },
  { path: 'repos', title: t('Repos'), loadComponent: () => import('./views/repos').then((m) => m.ReposView) },
  { path: 'search', title: t('Search'), loadComponent: () => import('./views/search').then((m) => m.SearchView) },
  { path: 'digest', title: t('Digest'), loadComponent: () => import('./views/digest').then((m) => m.DigestView) },
  { path: 'suggestions', title: t('Suggestions'), loadComponent: () => import('./views/suggestions').then((m) => m.SuggestionsView) },
  // GitHub sends the browser back here after sign-in (team mode only; local mode falls through to '').
  {
    path: 'auth/callback',
    title: t('Signing in'),
    canMatch: [() => inject(ConfigService).isTeam()],
    loadComponent: () => import('./views/auth-callback').then((m) => m.AuthCallbackView),
  },
  { path: '**', redirectTo: '' },
];

/** Sidebar entries. `icon` is the `d` of a 24×24 stroke icon. */
export const NAV = [
  { path: '/', label: 'Overview', exact: true, icon: 'M3 3h7v9H3zM14 3h7v5h-7zM14 12h7v9h-7zM3 16h7v5H3z' },
  { path: '/history', label: 'History', exact: false, icon: 'M12 8v4l3 2M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0' },
  { path: '/scores', label: 'Score over time', exact: false, icon: 'M3 3v18h18M7 15l4-4 3 3 5-6' },
  { path: '/mistakes', label: 'Recurring mistakes', exact: false, icon: 'M12 9v4M12 17h.01M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0Z' },
  { path: '/repos', label: 'Repos', exact: false, icon: 'M6 3v12M18 9a3 3 0 1 0 0-6 3 3 0 0 0 0 6ZM6 21a3 3 0 1 0 0-6 3 3 0 0 0 0 6ZM18 9a9 9 0 0 1-9 9' },
  { path: '/search', label: 'Search', exact: false, icon: 'M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14ZM20 20l-3.5-3.5' },
  { path: '/digest', label: 'Digest', exact: false, icon: 'M4 4h16v16H4zM4 9h16M9 20V9' },
  { path: '/suggestions', label: 'Suggestions', exact: false, icon: 'M9 18h6M10 22h4M12 2a7 7 0 0 0-4 12.7V17h8v-2.3A7 7 0 0 0 12 2Z' },
];
