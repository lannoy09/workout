// The local-only build must be the main app with sync disabled, nothing else.
// Catches a stale strength-cardio.html (regenerate with: python3 workout/generate_plan.py).
const fs = require('fs'), path = require('path'), assert = require('assert');
const DIR = path.resolve(__dirname, '..', 'workout');
const strip = s => s.replace(/^const BACKEND_URL = .*$/m, 'const BACKEND_URL = <x>;');
const sites = fs.readFileSync(path.join(DIR, 'strength-cardio-sites.html'), 'utf8');
const local = fs.readFileSync(path.join(DIR, 'strength-cardio.html'), 'utf8');
assert(/^const BACKEND_URL = '';/m.test(local), 'local build has sync disabled');
assert(/^const BACKEND_URL = 'https:\/\/script\.google\.com\//m.test(sites), 'main app points at the Apps Script');
assert.equal(strip(local), strip(sites), 'strength-cardio.html is stale: run python3 workout/generate_plan.py');
console.log('Build tests: all passed');
