import { Routes } from '@angular/router';

const t = (view: string) => `${view} · ngcoach dashboard`;

export const routes: Routes = [
  { path: '', pathMatch: 'full', title: t('Overview'), loadComponent: () => import('./views/overview').then((m) => m.OverviewView) },
  { path: 'history', title: t('History'), loadComponent: () => import('./views/history').then((m) => m.HistoryView) },
  { path: 'scores', title: t('Score over time'), loadComponent: () => import('./views/scores').then((m) => m.ScoresView) },
  { path: 'mistakes', title: t('Recurring mistakes'), loadComponent: () => import('./views/mistakes').then((m) => m.MistakesView) },
  { path: 'repos', title: t('Repos'), loadComponent: () => import('./views/repos').then((m) => m.ReposView) },
  { path: 'search', title: t('Search'), loadComponent: () => import('./views/search').then((m) => m.SearchView) },
  { path: 'digest', title: t('Digest'), loadComponent: () => import('./views/digest').then((m) => m.DigestView) },
  { path: 'suggestions', title: t('Suggestions'), loadComponent: () => import('./views/suggestions').then((m) => m.SuggestionsView) },
  { path: '**', redirectTo: '' },
];

export const NAV = [
  { path: '/', label: 'Overview', exact: true },
  { path: '/history', label: 'History', exact: false },
  { path: '/scores', label: 'Score over time', exact: false },
  { path: '/mistakes', label: 'Recurring mistakes', exact: false },
  { path: '/repos', label: 'Repos', exact: false },
  { path: '/search', label: 'Search', exact: false },
  { path: '/digest', label: 'Digest', exact: false },
  { path: '/suggestions', label: 'Suggestions', exact: false },
];
