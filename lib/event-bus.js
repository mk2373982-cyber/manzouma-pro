'use strict';

const { EventEmitter } = require('node:events');
const { logNonFatal } = require('./safe-log');

const EVENTS = Object.freeze({
  STUDY_CREATED: 'study:created',
  STUDY_UPDATED: 'study:updated',
  STUDY_CANCELLED: 'study:cancelled',
  REPORT_APPROVED: 'report:approved',
  PACS_MATCHED: 'pacs:matched'
});

function createEventBus() {
  const emitter = new EventEmitter();
  emitter.setMaxListeners(50);

  async function safeEmit(eventName, payload) {
    const listeners = emitter.rawListeners(eventName);
    if (!listeners.length) return [];

    const results = [];
    for (const rawListener of listeners) {
      const fn = typeof rawListener.listener === 'function' ? rawListener.listener : rawListener;
      if (typeof rawListener.listener === 'function') {
        emitter.removeListener(eventName, fn);
      }
      try {
        const res = await Promise.resolve(fn(payload));
        results.push(res);
      } catch (err) {
        logNonFatal(`eventBus.safeEmit(${eventName})`, err);
      }
    }
    return results;
  }

  return {
    EVENTS,
    emitter,
    on: (eventName, listener) => emitter.on(eventName, listener),
    once: (eventName, listener) => emitter.once(eventName, listener),
    off: (eventName, listener) => emitter.off(eventName, listener),
    removeAllListeners: (eventName) => emitter.removeAllListeners(eventName),
    safeEmit
  };
}

const defaultBus = createEventBus();

module.exports = {
  ...defaultBus,
  eventBus: defaultBus,
  createEventBus
};
