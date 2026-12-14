const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const dist = path.join(__dirname, '..', 'marketplace', 'dist');
const home = fs.readFileSync(path.join(dist, 'index.html'), 'utf8');
assert.match(home, /<video [^>]*poster="preview\.png"[^>]*src="demo\.mp4"/);
for (const file of ['demo.mp4', 'preview.png', 'site.css', 'icon.png']) {
  assert.ok(fs.statSync(path.join(dist, file)).size > 0, file + ' should be packaged');
}
const catalog = JSON.parse(fs.readFileSync(path.join(dist, 'catalog.json'), 'utf8'));
assert.ok(!catalog.extensions.some((entry) => entry.id === 'whiteboard.date-insert'));
assert.ok(!fs.readdirSync(dist).some((name) => name.startsWith('whiteboard.date-insert-')));
assert.ok(!catalog.extensions.some((entry) => entry.id === 'omninote.spotify'));
assert.ok(!catalog.extensions.some((entry) => entry.id === 'omninote.contributions'));
assert.ok(!fs.existsSync(path.join(__dirname, '..', 'marketplace', 'dist', 'omninote.contributions-1.0.0.zip')));
const extensionsPage = fs.readFileSync(path.join(dist, 'extensions', 'index.html'), 'utf8');
assert.match(extensionsPage, /<h2>Spotify<\/h2>/);
assert.match(extensionsPage, /Bundled on Windows and Linux/);
assert.doesNotMatch(extensionsPage, /Insert today.s date/i);
console.log('Published marketplace catalog checks passed');
