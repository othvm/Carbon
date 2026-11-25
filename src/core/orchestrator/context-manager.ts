import type { Message } from '../llm/types.js';

export class ContextManager {
  private history: Message[] = [];
  private maxHistoryMessages: number;

  constructor(maxHistoryMessages: number = 20) {
    this.maxHistoryMessages = maxHistoryMessages;
  }

  public getHistory(): Message[] {
    return [...this.history];
  }

  public addMessage(msg: Message): void {
    this.history.push(msg);
    if (this.history.length > this.maxHistoryMessages) {
      // Keep system messages or prune older pairs
      this.history = this.history.slice(-this.maxHistoryMessages);
    }
  }

  public clear(): void {
    this.history = [];
  }
}
