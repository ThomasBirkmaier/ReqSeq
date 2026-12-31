// Asks a question about what is typed without making anybody wait: a pause in the typing asks, one question at a time,
// and an answer counts only for the input it was asked for.

/** The first and the longest wait before a question that failed is asked again. */
const RETRY = 5000;
const LONGEST = 60_000;

/** The last answer, or why there is none, and the input it is for. */
export interface Answer<O> {
  readonly key: string;
  readonly out?: O;
  readonly error?: unknown;
  readonly isFailed: boolean;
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
  /** Grows with each `again`: an answer from before it does not count. */
  private round = 0;
  private retry = RETRY;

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
    const key = `${String(this.round)} ${JSON.stringify(input)}`;
    if (key === this.wanted?.key) {
      return;
    }
    this.wanted = { key, input };
    this.retry = RETRY;
    this.runIn(this.pause);
  }

  /** What the answer depends on changed besides the input: it is asked for again. */
  again(): void {
    this.round += 1;
    if (this.wanted !== undefined) {
      this.want(this.wanted.input);
    }
  }

  private runIn(pause: number): void {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      this.timer = undefined;
      void this.run();
    }, pause);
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
    if (this.isOpen || wanted === undefined || (this.isCurrent && this.last?.isFailed === false)) {
      return;
    }
    const { key, input } = wanted;
    this.isOpen = true;
    let answer: Answer<O>;
    try {
      answer = { key, out: await this.ask(input), isFailed: false };
    } catch (error) {
      answer = { key, error, isFailed: true };
    }
    this.isOpen = false;
    if (this.wanted?.key === key) {
      this.last = answer;
      if (answer.isFailed) {
        this.runIn(this.retry);
        this.retry = Math.min(this.retry * 2, LONGEST);
      }
      this.onAnswer();
    } else if (this.timer === undefined) {
      // Its turn came while this one was open.
      await this.run();
    }
  }
}
