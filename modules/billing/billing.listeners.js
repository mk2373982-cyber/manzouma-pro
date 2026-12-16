'use strict';

const { EVENTS } = require('../../lib/event-bus');
const { logNonFatal } = require('../../lib/safe-log');

/**
 * Decoupled billing event listeners subscribed to domain events.
 * Tracks domain billing lifecycle events and invokes optional hooks
 * without coupling studies/reports routes directly to billing internals.
 */
function registerBillingEventListeners({ eventBus, onBillingEvent } = {}) {
  if (!eventBus) return () => {};

  const stats = {
    studies_created: 0,
    studies_cancelled: 0,
    last_event_at: null
  };

  const notify = (eventType, detail) => {
    stats.last_event_at = new Date().toISOString();
    if (typeof onBillingEvent === 'function') {
      try {
        onBillingEvent(eventType, detail);
      } catch (err) {
        logNonFatal(`billingListeners.${eventType}`, err);
      }
    }
  };

  const onStudyCreated = (payload = {}) => {
    const studies = Array.isArray(payload.studies)
      ? payload.studies
      : (payload.study ? [payload.study] : []);
    if (!studies.length) return;
    stats.studies_created += studies.length;
    notify(EVENTS.STUDY_CREATED, {
      count: studies.length,
      study_ids: studies.map((s) => s.id)
    });
  };

  const onStudyCancelled = (payload = {}) => {
    const study = payload.study || payload;
    if (!study || !study.id) return;
    stats.studies_cancelled += 1;
    notify(EVENTS.STUDY_CANCELLED, {
      study_id: study.id,
      refund_amount: Number(study.refund_amount) || 0
    });
  };

  eventBus.on(EVENTS.STUDY_CREATED, onStudyCreated);
  eventBus.on(EVENTS.STUDY_CANCELLED, onStudyCancelled);

  return {
    getStats: () => ({ ...stats }),
    unregister: () => {
      eventBus.off(EVENTS.STUDY_CREATED, onStudyCreated);
      eventBus.off(EVENTS.STUDY_CANCELLED, onStudyCancelled);
    }
  };
}

module.exports = {
  registerBillingEventListeners
};
