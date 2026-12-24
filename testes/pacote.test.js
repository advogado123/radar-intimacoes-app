// Confere o pacote instalável: manifesto, ícones e arquivos guardados para uso sem internet.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const RAIZ = path.join(__dirname, '..');

test('manifesto válido para instalação (Android, Windows, Mac)', () => {
  const m = JSON.parse(fs.readFileSync(path.join(RAIZ, 'manifest.webmanifest'), 'utf8'));
  assert.equal(m.display, 'standalone');
  assert.ok(m.name && m.short_name && m.start_url && m.id);
  assert.ok(m.icons.some(i => i.sizes === '192x192'));
  assert.ok(m.icons.some(i => i.sizes === '512x512' && !i.purpose));
  assert.ok(m.icons.some(i => i.purpose === 'maskable'));
  for (const i of m.icons) assert.ok(fs.existsSync(path.join(RAIZ, i.src)), i.src);
});

test('ícones PNG com o tamanho declarado', () => {
  const tam = f => { const b = fs.readFileSync(path.join(RAIZ, f)); return [b.readUInt32BE(16), b.readUInt32BE(20)]; };
  assert.deepEqual(tam('icon-192.png'), [192, 192]);
  assert.deepEqual(tam('icon-512.png'), [512, 512]);
  assert.deepEqual(tam('icon-maskable-512.png'), [512, 512]);
  assert.deepEqual(tam('apple-touch-icon.png'), [180, 180]);
});

test('service worker guarda todos os arquivos que existem e compila', () => {
  const sw = fs.readFileSync(path.join(RAIZ, 'sw.js'), 'utf8');
  new vm.Script(sw);
  const lista = JSON.parse(sw.match(/const ARQUIVOS = (\[[^\]]+\])/)[1].replace(/'/g, '"'));
  for (const f of lista) if (f !== './') assert.ok(fs.existsSync(path.join(RAIZ, f)), f);
  const html = fs.readFileSync(path.join(RAIZ, 'index.html'), 'utf8');
  for (const f of [...html.matchAll(/(?:src|href)="([^"#:]+)"/g)].map(m => m[1])) assert.ok(lista.includes(f), `${f} fora do cache`);
});

test('nenhuma dependência externa além do DJEN (privacidade e uso sem internet)', () => {
  for (const f of ['index.html', 'app.js', 'prazos.js', 'sw.js']) {
    const s = fs.readFileSync(path.join(RAIZ, f), 'utf8');
    const urls = [...s.matchAll(/https?:\/\/[^\s'"`)<]+/g)].map(m => m[0]).filter(u => !u.startsWith('https://comunicaapi.pje.jus.br/'));
    assert.deepEqual(urls, [], f);
  }
});

test('elementos escondidos continuam escondidos mesmo com display definido no CSS', () => {
  const html = fs.readFileSync(path.join(RAIZ, 'index.html'), 'utf8');
  assert.match(html, /\[hidden\]\{display:none!important\}/);
});
