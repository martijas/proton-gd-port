/**
 * The two frames the game stands still after a reset or on the way out of
 * the pause menu, and the sound that waits for them.
 *
 * preResumeGame sets a counter to 2. Every frame's update first resumes the
 * waiting audio if the counter has run out, and only then, if the game has
 * started, spends one of the counter's frames by stepping nothing. So two
 * frames pass with no step, and on the third the sound comes back and the
 * level moves, together.
 * [gdp GJBaseGameLayer::preResumeGame :430083-430087 (+11044 = 2);
 *  tryResumeAudio :430193-430207 (+11602), first thing in update :469716;
 *  getModifiedDelta :430227-430232, called only once the game has started
 *  :469719-469720; the flag set by PlayLayer::resume :93531-93534,
 *  startMusic :105424, loadFromCheckpoint :105544 and resetLevel :106055]
 */
export const RESUME_HOLD_FRAMES = 2;

export class ResumeHold {
  /** Frames still to pass without a step. [+11044] */
  frames = 0;
  /** The paused sound waits for the hold to run out. [+11602] */
  waiting = false;
  /** What the attempt's sound does when the hold runs out, in order; one of each kind. */
  private deferred = new Map<string, () => void>();

  /** [gdp GJBaseGameLayer::preResumeGame :430083-430087] */
  preResume(): void {
    this.frames = RESUME_HOLD_FRAMES;
  }

  /** Whether this frame steps nothing. */
  get holding(): boolean {
    return this.frames > 0;
  }

  /** Whether an attempt's sound is still waiting to start. */
  get pending(): boolean {
    return this.deferred.size > 0;
  }

  /** The attempt's sound, started on the first frame that moves. A later one of the same kind takes the earlier one's place. */
  defer(kind: string, action: () => void): void {
    this.deferred.set(kind, action);
  }

  /** A new attempt: what the last one still had waiting is dropped. */
  dropDeferred(): void {
    this.deferred.clear();
  }

  /**
   * The top of a frame's update: with the hold run out, the paused sound
   * resumes and the attempt's sound starts. True if anything did.
   * [gdp GJBaseGameLayer::tryResumeAudio :430198-430204]
   */
  tryResume(resume: () => void): boolean {
    if (this.frames > 0) return false;
    let did = false;
    if (this.waiting) {
      this.waiting = false;
      resume();
      did = true;
    }
    if (this.deferred.size > 0) {
      const run = [...this.deferred.values()];
      this.deferred.clear();
      for (const action of run) action();
      did = true;
    }
    return did;
  }

  /**
   * The end of a frame in which the level's update ran: a started game
   * spends one frame of the hold. [gdp getModifiedDelta :430227-430232]
   */
  frame(started: boolean): void {
    if (started && this.frames > 0) this.frames--;
  }

  /** Leaving the level: nothing waits. True if the paused sound was waiting, which the caller resumes. */
  clear(): boolean {
    const was = this.waiting;
    this.frames = 0;
    this.waiting = false;
    this.deferred.clear();
    return was;
  }
}
