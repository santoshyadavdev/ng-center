import { inject, signal } from '@angular/core';
import { ApiService } from '../core/api.service';
import { describeError } from '../core/format';

/** Delete state shared by History and Search. Call from an injection context. */
export function promptDeleter(afterDelete: (all: boolean) => void) {
  const api = inject(ApiService);
  const busyId = signal<string | null>(null);
  const error = signal<string | null>(null);
  const message = signal<string | null>(null);

  function run(request: ReturnType<ApiService['deletePrompt']>, id: string, done: string): void {
    busyId.set(id);
    error.set(null);
    message.set(null);
    request.subscribe({
      next: (res) => {
        busyId.set(null);
        // Never claim a deletion that did not happen.
        if (id !== '*' && res.deleted === 0) error.set('That prompt was already gone. The list has been refreshed.');
        else message.set(done.replace('{n}', String(res.deleted)));
        afterDelete(id === '*');
      },
      error: (err) => {
        busyId.set(null);
        error.set(describeError(err));
      },
    });
  }

  return {
    busyId: busyId.asReadonly(),
    error: error.asReadonly(),
    message: message.asReadonly(),
    deleteOne: (id: string) => run(api.deletePrompt(id), id, 'Prompt deleted.'),
    deleteAll: () => run(api.deleteAllPrompts(), '*', 'Deleted {n} prompts.'),
  };
}
