'use strict';

const transliteration = require('./transliteration.service');
const registerPatientRoutes = require('../../routes/patients');

module.exports = {
  ...transliteration,
  transliteration,
  registerPatientRoutes
};
