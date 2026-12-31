// Asks a question about what is typed without making anybody wait: a pause in the typing asks, one question at a time,
// and an answer counts only for the input it was asked for.

/** The last answer, or why there is none, and the input it is for. */
export interface Answer<O> {
  readonly key: string;
  readonly out?: O;
  readonly error?: unknown;
}

export class Asking<I, O> {
  /** Kept while a newer question is open, so that a page can go on showing it. */
  last: Answer<O> | undefined;
  private readonly ask: (input: I) => Promise<O>;
  private readonly onAnswer: () => void;
  private readonly pause: number;
  private wanted: { readonly key: string; readonly input: I } | undefined;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private isOpen = false;

  constructor(ask: (input: I) => Promise<O>, onAnswer: () => void, pause: number) {
    this.ask = ask;
    this.onAnswer = onAnswer;
    this.pause = pause;
  }

  /** Whether `last` is the answer for what is typed now. */
  get isCurrent(): boolean {
    return this.last !== undefined && this.last.key === this.wanted?.key;
  }

  /** From now on `input` is what is asked for; the same one is not asked again. */
  want(input: I): void {
    const key = JSON.stringify(input);
    if (key === this.wanted?.key) {
      return;
    }
    this.wanted = { key, input };
    clearTimeout(this.timer);
    this.timer = this.isCurrent
      ? undefined
      : setTimeout(() => {
          this.timer = undefined;
          void this.run();
        }, this.pause);
  }

  /** Nothing is asked for, and an open answer is dropped; `last` goes too unless it `stays` on the page. */
  stop(stays = false): void {
    clearTimeout(this.timer);
    this.timer = undefined;
    this.wanted = undefined;
    if (!stays) {
      this.last = undefined;
    }
  }

  private async run(): Promise<void> {
    const { wanted } = this;
    if (this.isOpen || wanted === undefined || this.isCurrent) {
      return;
    }
    const { key, input } = wanted;
    this.isOpen = true;
    let answer: Answer<O>;
    try {
      answer = { key, out: await this.ask(input) };
    } catch (error) {
      answer = { key, error };
    }
    this.isOpen = false;
    if (this.wanted?.key === key) {
      this.last = answer;
      this.onAnswer();
    } else if (this.timer === undefined) {
      // Its turn came while this one was open.
      await this.run();
    }
  }
}
