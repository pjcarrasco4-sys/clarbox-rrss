// Pruebas con un Meta de mentira: no se publica nada de verdad.   npm test
import test from 'node:test'; import assert from 'node:assert/strict'; import http from 'node:http'; import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
import { spawn } from 'node:child_process';
import { leerCola } from '../scripts/cola.mjs';

const cola = leerCola(), config = JSON.parse(fs.readFileSync('config.json', 'utf8'));

function meta({ falla = () => false } = {}) {
  const hechas = []; let n = 100;
  const s = http.createServer((req, res) => {
    const t = []; req.on('data', d => t.push(d)).on('end', () => {
      const url = new URL(req.url, 'http://x'), cuerpo = Buffer.concat(t), ruta = url.pathname.slice(1);
      const params = req.headers['content-type']?.includes('urlencoded') ? Object.fromEntries(new URLSearchParams(cuerpo.toString())) : {};
      const r = o => res.end(JSON.stringify(o));
      hechas.push({ metodo: req.method, ruta, params, bytes: cuerpo.length, cab: req.headers });
      if (falla(req.method, ruta, params)) return r({ error: { message: 'fallo de prueba', code: 1 } });
      if (req.method === 'GET' && ruta === config.pagina) return r({ id: 'PAG', name: 'x', access_token: 'tok-pagina', instagram_business_account: { id: 'IG', username: 'x' } });
      if (req.method === 'GET' && /media$|posts$/.test(ruta)) return r({ data: [] });
      if (req.method === 'GET') return r({ status_code: 'FINISHED' });
      if (params.upload_type === 'resumable') return r({ id: String(++n), uri: `http://localhost:${s.address().port}/subida` });
      if (ruta === 'subida') return r({ success: true });
      r({ id: String(++n) });
    });
  });
  return new Promise(ok => s.listen(0, () => ok({ s, hechas, url: `http://localhost:${s.address().port}` })));
}
async function corre(estado, opciones, args = []) {
  const m = await meta(opciones), f = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'rrss-')), 'estado.json');
  if (estado) fs.writeFileSync(f, JSON.stringify(estado));
  const p = spawn(process.execPath, ['scripts/publicar.mjs', ...args], { env: { ...process.env, META_API: m.url, META_API_VIDEO: m.url, META_TOKEN: 'tok', PAUSA_MS: '5', IMG_BASE: 'https://img', ESTADO: f } });
  let salida = ''; p.stdout.on('data', d => salida += d); p.stderr.on('data', d => salida += d);
  const codigo = await new Promise(r => p.on('close', r)); m.s.close();
  return { codigo, salida, hechas: m.hechas, estado: fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')) : null };
}
const hasta = id => cola.slice(0, cola.findIndex(p => p.id === id)).map(p => p.id);
const de = tipo => cola.find(p => p.tipo === tipo);

test('la cola está completa y cumple los límites de Instagram', () => {
  assert.equal(cola.length, 30);
  assert.equal(new Set(cola.map(p => p.texto.split('\n')[0])).size, 30, 'la primera línea de cada texto no se repite (sirve para no duplicar)');
  for (const p of cola) {
    assert.ok(p.tipo, `${p.id} no tiene nada en medios/`);
    assert.ok(p.archivos.length <= 10, p.id);
    assert.ok(`${p.texto}\n\n${config.llamadaAccion.instagram}\n\n${config.hashtags}`.length <= 2200, p.id);
  }
});
test('reel: sube el vídeo entero a las dos redes', async () => {
  const p = de('reel'), r = await corre({ publicados: hasta(p.id), ultima: null }), bytes = fs.statSync(`medios/${p.archivos[0]}`).size;
  assert.equal(r.codigo, 0, r.salida);
  const sube = r.hechas.find(h => h.ruta === 'subida');
  assert.equal(sube.bytes, bytes); assert.equal(sube.cab.file_size, String(bytes)); assert.equal(sube.cab.authorization, 'OAuth tok-pagina');
  assert.ok(r.hechas.find(h => h.ruta === 'PAG/videos').bytes > bytes);
  assert.ok(r.hechas.some(h => h.ruta === 'IG/media_publish')); assert.equal(r.estado.publicados.at(-1), p.id);
});
test('carrusel: manda todas las láminas en orden', async () => {
  const p = de('carrusel'), r = await corre({ publicados: hasta(p.id), ultima: null });
  assert.equal(r.codigo, 0, r.salida);
  assert.deepEqual(r.hechas.filter(h => h.params.is_carousel_item).map(h => h.params.image_url), p.archivos.map(f => `https://img/${f}`));
  assert.equal(r.hechas.find(h => h.params.media_type === 'CAROUSEL').params.children.split(',').length, p.archivos.length);
  assert.equal(Object.keys(r.hechas.find(h => h.ruta === 'PAG/feed').params).filter(k => k.startsWith('attached_media')).length, p.archivos.length);
});
test('foto: va a las dos redes, cada una con su llamada', async () => {
  const p = de('foto'), r = await corre({ publicados: hasta(p.id), ultima: null });
  assert.equal(r.codigo, 0, r.salida);
  assert.match(r.hechas.find(h => h.ruta === 'IG/media' && h.params.caption).params.caption, /Enlace en la bio/);
  assert.match(r.hechas.find(h => h.ruta === 'PAG/photos').params.message, /https:\/\//);
});
test('una sola publicación al día', async () => {
  const r = await corre({ publicados: [cola[0].id], ultima: new Date().toISOString() });
  assert.equal(r.hechas.length, 0); assert.match(r.salida, /Nada que publicar/);
});
test('si falla una red, la otra sale y la que falló queda pendiente y se recupera', async () => {
  const p = de('foto'), falla = (m, ruta) => m === 'POST' && ruta.startsWith('IG/');
  const r = await corre({ publicados: hasta(p.id), ultima: null }, { falla });
  assert.equal(r.codigo, 1); assert.deepEqual(r.estado.pendientes, { instagram: [p.id], facebook: [] });
  const r2 = await corre(r.estado);
  assert.equal(r2.codigo, 0, r2.salida); assert.deepEqual(r2.estado.pendientes.instagram, []); assert.ok(!r2.hechas.some(h => h.metodo === 'POST' && h.ruta.startsWith('PAG/')));
});
test('al acabar la cola vuelve a empezar', async () => {
  const r = await corre({ publicados: cola.map(p => p.id), ultima: null });
  assert.equal(r.codigo, 0, r.salida); assert.deepEqual(r.estado.publicados, [cola[0].id]); assert.equal(r.estado.vuelta, 2);
});

test('simular comprueba la conexión y no publica nada', async () => {
  const r = await corre(null, {}, ['--simular']);
  assert.equal(r.codigo, 0, r.salida);
  assert.match(r.salida, /Instagram @x/);
  assert.ok(r.hechas.length && r.hechas.every(h => h.metodo === 'GET'));
  assert.equal(r.estado, null);
});
