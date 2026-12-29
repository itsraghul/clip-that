import { UserError } from "../types.js";

/** Runs jobs one at a time, in order. */
export class RenderQueue {
  private tail: Promise<unknown> = Promise.resolve();
  private waiting = 0;

  constructor(private readonly limit = 5) {}

  run<T>(job: () => Promise<T>): Promise<T> {
    if (this.waiting >= this.limit) {
      return Promise.reject(new UserError("I'm still busy with earlier clips. Try again in a minute."));
    }
    this.waiting++;
    const result = this.tail.then(job).finally(() => this.waiting--);
    this.tail = result.catch(() => {});
    return result;
  }
}
