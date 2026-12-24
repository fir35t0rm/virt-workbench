const CHECK_MS = 1000;
const WARNING_MS = 60_000;

interface Options {
  /** How long the app may go without input. Read on every check, so a change applies at once. */
  limitMs: () => number;
  /** Turns the warning before signing out on or off. */
  warn: (on: boolean) => void;
  expire: () => void;
  now?: () => number;
}

/** Signs the user out after a time without input. Uses the clock, so time asleep counts too. */
export class IdleTimer {
  readonly #options: Options;
  readonly #now: () => number;
  #last = 0;
  #warned = false;
  #timer: NodeJS.Timeout | undefined;

  constructor(options: Options) {
    this.#options = options;
    this.#now = options.now ?? Date.now;
  }

  start(): void {
    this.stop();
    this.#last = this.#now();
    this.#timer = setInterval(() => this.check(), CHECK_MS);
  }

  stop(): void {
    clearInterval(this.#timer);
    this.#timer = undefined;
    this.#setWarning(false);
  }

  /** Call on any key press or mouse input. */
  activity(): void {
    if (!this.#timer) return;
    // The first input after a long sleep must not revive an old session.
    this.check();
    if (!this.#timer) return;
    this.#last = this.#now();
    this.#setWarning(false);
  }

  check(): void {
    const limit = this.#options.limitMs();
    const idle = this.#now() - this.#last;
    if (idle >= limit) {
      this.stop();
      this.#options.expire();
    } else {
      this.#setWarning(idle >= limit - Math.min(WARNING_MS, limit / 2));
    }
  }

  #setWarning(on: boolean): void {
    if (this.#warned === on) return;
    this.#warned = on;
    this.#options.warn(on);
  }
}
