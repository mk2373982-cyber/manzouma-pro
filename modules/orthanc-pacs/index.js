'use strict';

const { createOrthancService, DEFAULT_VIEWER_TEMPLATE } = require('./orthanc.service');
const { createMwlService, safeAccessionSlug } = require('./mwl.service');
const { registerOrthancPacsRoutes } = require('./orthanc.routes');

function initOrthancPacsModule(app, deps) {
  const {
    db,
    eventBus,
    requireAuth,
    requireRoles,
    resolveStudyMiddleware,
    broadcastEvent,
    env = process.env,
    fetchImpl = fetch
  } = deps;

  const orthancService = createOrthancService({ db, env, fetchImpl });
  const mwlService = createMwlService({ db, orthancService });

  if (eventBus) {
    mwlService.registerMwlEventListeners({ eventBus });
  }
  if (app) {
    registerOrthancPacsRoutes(app, {
      orthancService,
      mwlService,
      eventBus,
      requireAuth,
      requireRoles,
      resolveStudyMiddleware,
      broadcastEvent
    });
  }

  return {
    orthancService,
    mwlService
  };
}

module.exports = {
  DEFAULT_VIEWER_TEMPLATE,
  safeAccessionSlug,
  createOrthancService,
  createMwlService,
  registerOrthancPacsRoutes,
  initOrthancPacsModule
};
