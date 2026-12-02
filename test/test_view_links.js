// Shareable workstation view links (?tab=&shader=) contract pins.
// Static file assertions: no server needed. Run with `node test/view_links.js`.
const assert = require('assert');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const HTML = fs.readFileSync(path.join(ROOT, 'public', 'index.html'), 'utf8');

function mustContain(s, label) {
  assert.ok(HTML.includes(s), 'missing: ' + label);
}

// 1. Copy control present and wired (no new inline handler).
mustContain('id="copyViewLinkBtn"', 'copy button id');
mustContain('aria-label="Copy shareable view link"', 'copy button label');
mustContain("getElementById('copyViewLinkBtn')", 'copy button wiring');
mustContain("addEventListener('click'", 'click wiring');
assert.strictEqual((HTML.match(/id="copyViewLinkBtn"/g) || []).length, 1, 'copy button must be unique');
assert.ok(!HTML.includes('onclick="copyViewLink'), 'no inline copy handler');
assert.ok(!HTML.includes('onclick="buildViewLink'), 'no inline build handler');
assert.ok(!HTML.includes('onclick="applyViewFromURL'), 'no inline applier');

// 2. One-shot applier with consume guard.
mustContain('function applyViewFromURL()', 'applier fn');
mustContain('function buildViewLink()', 'builder fn');
mustContain('function copyViewLink(', 'copier fn');
mustContain('__viewConsumed', 'consume guard');
mustContain('applyViewFromURL();', 'applier invoked');

// 3. Tab validated against live DOM (not a hardcoded list that can drift);
//    shader allowlisted to the three real modes. Keys iterated via Array.from
//    (slice.call on a URLSearchParams iterator always yields []).
mustContain('Array.from(params.keys())', 'iterator-safe key check');
mustContain('function activateWorkstationTab(tab)', 'manual tab switch fn');
mustContain("document.querySelector('.tab-btn[data-tab=\"' + tab + '\"]')", 'tab DOM validation');
mustContain("['bayer-ascii', 'braille-field', 'amber-crt']", 'shader allowlist');
mustContain('VIEW_SHADERS.includes(shader)', 'shader check');
for (const t of ['walletTab', 'escrowTab', 'mcpTipJarTab', 'pouwTab', 'sdkTab']) {
  assert.ok(HTML.includes('data-tab="' + t + '"'), 'missing tab ' + t);
}
for (const s of ['bayer-ascii', 'braille-field', 'amber-crt']) {
  assert.ok(HTML.includes('data-shader-mode="' + s + '"'), 'missing shader ' + s);
}

// 4. Copy chip must not hijack tab state (guarded in the tab handler).
mustContain('if (!btn.hasAttribute(\'data-tab\')) return;', 'tab guard for chipless buttons');

// 5. Release pin.
assert.strictEqual(
  JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version,
  '1.1.0', 'package.json must pin 1.1.0'
);

console.log('VIEW LINK TESTS PASSED (5/5)');
