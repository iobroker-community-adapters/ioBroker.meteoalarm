'use strict';

const path = require('node:path');
const { tests } = require('@iobroker/testing');

// The adapter is a scheduled one: it terminates after each run.
// Without a location it stops with 0 (NO_ERROR), after processing with 11 (ADAPTER_REQUESTED_TERMINATION).
tests.integration(path.join(__dirname, '..'), { allowedExitCodes: [0, 11] });
