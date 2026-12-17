'use strict';

const contextService = require('./context.service');
const { registerWordHelperUpdateRoutes } = require('./update.routes');

module.exports = {
  ...contextService,
  contextService,
  registerWordHelperUpdateRoutes
};
