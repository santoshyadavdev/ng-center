import { ChangeDetectionStrategy, Component, ElementRef, computed, input, output, signal, viewChild } from '@angular/core';

export const CONFIRM_WORD = 'DELETE';

/** "Delete all prompts" behind a native <dialog>. The confirm button stays disabled until DELETE is typed. */
@Component({
  selector: 'app-delete-all-dialog',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <button type="button" class="btn btn-danger-outline" (click)="open()" [disabled]="busy()">Delete all prompts</button>
    <dialog #dialog class="dialog" aria-labelledby="delete-all-title" (close)="typed.set('')">
      <form method="dialog" (submit)="submit($event)">
        <h2 id="delete-all-title">Delete all prompts?</h2>
        <p>This removes every captured prompt for this repo. It can't be undone.</p>
        <label for="delete-all-input">Type <strong>{{ word }}</strong> to confirm</label>
        <input
          id="delete-all-input"
          type="text"
          autocomplete="off"
          spellcheck="false"
          [value]="typed()"
          (input)="typed.set($any($event.target).value)"
        />
        <div class="dialog-actions">
          <button type="button" class="btn" (click)="close()">Cancel</button>
          <button type="submit" class="btn btn-danger" [disabled]="!canConfirm()">Delete all prompts</button>
        </div>
      </form>
    </dialog>
  `,
})
export class DeleteAllDialog {
  readonly busy = input(false);
  readonly confirmed = output<void>();

  protected readonly word = CONFIRM_WORD;
  protected readonly typed = signal('');
  protected readonly canConfirm = computed(() => this.typed().trim() === CONFIRM_WORD);
  private readonly dialog = viewChild.required<ElementRef<HTMLDialogElement>>('dialog');

  open(): void {
    const el = this.dialog().nativeElement;
    this.typed.set('');
    // jsdom has no showModal(); fall back to the open attribute.
    if (typeof el.showModal === 'function') el.showModal();
    else el.setAttribute('open', '');
  }

  close(): void {
    const el = this.dialog().nativeElement;
    if (typeof el.close === 'function') el.close();
    else el.removeAttribute('open');
    this.typed.set('');
  }

  protected submit(event: Event): void {
    event.preventDefault();
    if (!this.canConfirm()) return;
    this.close();
    this.confirmed.emit();
  }
}
