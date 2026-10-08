import { vi } from 'vitest';

type Listener = (...args: unknown[]) => void;

/** Server-driven socket double: events and acknowledgements are controlled by each test. */
export class FakeLobbySocket {
  connected = false;
  active = true;
  listeners = new Map<string, Set<Listener>>();
  acknowledgements: ((error: Error | null, response?: unknown) => void)[] = [];
  connect = vi.fn(() => this);
  disconnect = vi.fn(() => {
    this.connected = false;
    return this;
  });
  timeout = vi.fn(() => this);
  emit = vi.fn(
    (_event: string, _payload: unknown, ack: (error: Error | null, response?: unknown) => void) => {
      this.acknowledgements.push(ack);
      return this;
    },
  );
  on(event: string, listener: Listener) {
    const set = this.listeners.get(event) ?? new Set<Listener>();
    set.add(listener);
    this.listeners.set(event, set);
    return this;
  }
  off(event: string, listener: Listener) {
    this.listeners.get(event)?.delete(listener);
    return this;
  }
  server(event: string, ...args: unknown[]) {
    if (event === 'connect') this.connected = true;
    if (event === 'disconnect') this.connected = false;
    for (const listener of this.listeners.get(event) ?? []) listener(...args);
  }
  ack(response?: unknown, index = this.acknowledgements.length - 1, error: Error | null = null) {
    this.acknowledgements[index]?.(error, response);
  }
}
