import { afterAll, beforeAll } from 'vitest';

/** jsdom has no native dialog methods. Real focus/inertness is checked in Edge. */
export function mockNativeDialog() {
  const names = ['showModal', 'close'] as const;
  const originals = names.map((name) =>
    Object.getOwnPropertyDescriptor(HTMLDialogElement.prototype, name),
  );
  beforeAll(() => {
    for (const name of names)
      Object.defineProperty(HTMLDialogElement.prototype, name, {
        configurable: true,
        value: function (this: HTMLDialogElement) {
          if (name === 'showModal') this.setAttribute('open', '');
          else this.removeAttribute('open');
        },
      });
  });
  afterAll(() =>
    names.forEach((name, index) => {
      const original = originals[index];
      if (original) Object.defineProperty(HTMLDialogElement.prototype, name, original);
      else Reflect.deleteProperty(HTMLDialogElement.prototype, name);
    }),
  );
}
