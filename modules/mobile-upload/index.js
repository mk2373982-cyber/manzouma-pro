'use strict';

const {
  TOKEN_RE,
  DEFAULT_TTL_MS,
  detectLanIpv4,
  normalizeBaseUrl,
  resolveMobileUploadBaseUrl,
  createMobileUploadService
} = require('./mobile-upload.service');
const { registerMobileUploadRoutes } = require('./mobile-upload.routes');

module.exports = {
  TOKEN_RE,
  DEFAULT_TTL_MS,
  detectLanIpv4,
  normalizeBaseUrl,
  resolveMobileUploadBaseUrl,
  createMobileUploadService,
  registerMobileUploadRoutes
};
