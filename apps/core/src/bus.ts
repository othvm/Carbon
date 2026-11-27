import { EventEmitter } from "node:events";
import type { RunEvent } from "@carbon/protocol";

/** Per-thread event fan-out for SSE listeners. */
export class Bus {
  private readonly emitter = new EventEmitter();

  constructor() {
    this.emitter.setMaxListeners(200);
  }

  publish(threadId: string, event: RunEvent): void {
    this.emitter.emit(threadId, event);
  }

  subscribe(threadId: string, listener: (event: RunEvent) => void): () => void {
    this.emitter.on(threadId, listener);
    return () => this.emitter.off(threadId, listener);
  }
}
