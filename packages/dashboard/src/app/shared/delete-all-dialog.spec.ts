import { TestBed } from '@angular/core/testing';
import { DeleteAllDialog } from './delete-all-dialog';

describe('DeleteAllDialog', () => {
  it('keeps the confirm button disabled until DELETE is typed', async () => {
    const fixture = TestBed.createComponent(DeleteAllDialog);
    await fixture.whenStable();
    const el = fixture.nativeElement as HTMLElement;
    let confirmed = 0;
    fixture.componentInstance.confirmed.subscribe(() => confirmed++);

    fixture.componentInstance.open();
    await fixture.whenStable();
    const input = el.querySelector('#delete-all-input') as HTMLInputElement;
    const confirm = el.querySelector('dialog button[type="submit"]') as HTMLButtonElement;
    expect(confirm.disabled).toBe(true);

    for (const value of ['delete', 'DELET']) {
      input.value = value;
      input.dispatchEvent(new Event('input'));
      await fixture.whenStable();
      expect(confirm.disabled).toBe(true);
    }

    input.value = 'DELETE';
    input.dispatchEvent(new Event('input'));
    await fixture.whenStable();
    expect(confirm.disabled).toBe(false);

    el.querySelector('form')!.dispatchEvent(new Event('submit', { cancelable: true }));
    await fixture.whenStable();
    expect(confirmed).toBe(1);
  });
});
