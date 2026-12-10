import { provideHttpClient, withFetch, withInterceptors } from '@angular/common/http';
import { ApplicationConfig, inject, provideAppInitializer, provideBrowserGlobalErrorListeners } from '@angular/core';
import { provideRouter } from '@angular/router';
import { routes } from './app.routes';
import { ConfigService } from './core/config.service';
import { teamSessionInterceptor } from './core/team.service';

export const appConfig: ApplicationConfig = {
  providers: [
    provideBrowserGlobalErrorListeners(),
    // Team mode: a 401 on a session request drops the session, so the shell shows sign-in.
    provideHttpClient(withFetch(), withInterceptors([teamSessionInterceptor])),
    provideRouter(routes),
    // config.json must be read before any view calls the API. load() never throws: a failure is
    // kept in ConfigService.error and shown by the shell.
    provideAppInitializer(() => inject(ConfigService).load()),
  ],
};
