// Publica en Instagram y en la página de Facebook la siguiente pieza de la cola (foto, carrusel o reel), una al día.
// Cada red se controla por separado: si una falla, queda en "pendientes" y se reintenta en la siguiente ejecución.
// Al acabar la cola vuelve a empezar por la primera, para que no falte publicación ningún día.
// Uso: npm run publicar   (necesita META_TOKEN: token del usuario del sistema)
//      npm run simular    (muestra lo que publicaría, sin tocar nada)
import fs from 'node:fs';
import { leerCola } from './cola.mjs';

const SIMULAR = process.argv.includes('--simular');
const API = process.env.META_API ?? 'https://graph.facebook.com/v27.0';
const API_VIDEO = process.env.META_API_VIDEO ?? 'https://graph-video.facebook.com/v27.0';
const PAUSA = Number(process.env.PAUSA_MS ?? 30000); // espera entre reintentos
const ESTADO = process.env.ESTADO ?? 'estado.json';
const REDES = ['instagram', 'facebook'];

const config = JSON.parse(fs.readFileSync('config.json', 'utf8'));
const estado = fs.existsSync(ESTADO) ? JSON.parse(fs.readFileSync(ESTADO, 'utf8')) : { publicados: [], ultima: null };
estado.vuelta ??= 1;
estado.pendientes = { instagram: [], facebook: [], ...estado.pendientes };
const guardar = () => fs.writeFileSync(ESTADO, JSON.stringify(estado, null, 2) + '\n');
const espera = ms => new Promise(r => setTimeout(r, ms));

const base = process.env.IMG_BASE
  ?? `https://raw.githubusercontent.com/${process.env.GITHUB_REPOSITORY}/${process.env.GITHUB_REF_NAME ?? 'main'}/medios`;
const enlace = f => `${base}/${encodeURIComponent(f)}`;
const cola = leerCola();
const pie = (red, p) => `${p.texto}\n\n${config.llamadaAccion[red]}\n\n${config.hashtags}`;

// Se cuentan días de calendario, no horas: GitHub puede arrancar varias horas tarde
const dia = fecha => Math.floor(new Date(fecha).getTime() / 864e5);
const toca = !estado.ultima || dia(Date.now()) - dia(estado.ultima) >= config.diasEntrePublicaciones;
let quedan = cola.filter(p => !estado.publicados.includes(p.id));
if (!quedan.length && cola.length) { // cola acabada: otra vuelta
  estado.publicados = []; estado.vuelta++; quedan = cola;
}
const siguiente = quedan[0];
const atrasados = REDES.map(red => ({ red, post: cola.find(p => p.id === estado.pendientes[red][0]) })).filter(x => x.post);

if (SIMULAR) {
  for (const { red, post } of atrasados) console.log(`Pendiente en ${red}: ${post.id}`);
  console.log(`--- SIMULACIÓN (${toca ? 'toca hoy' : 'hoy ya se ha publicado'}) · quedan ${quedan.length} de ${cola.length} · vuelta ${estado.vuelta} ---`);
  console.log(`${siguiente.tipo}: ${siguiente.archivos.join(', ')}`);
  for (const red of REDES) console.log(`\n[${red}] ${pie(red, siguiente).length} caracteres\n${pie(red, siguiente)}`);
  if (!process.env.META_TOKEN) process.exit(0); // en GitHub hay token: sigue y comprueba la conexión, sin publicar
}
if (quedan.length <= 5) console.log(`::warning::Quedan ${quedan.length} publicaciones nuevas. Después se repite la cola desde el principio: añade más a textos.txt.`);
if (!SIMULAR && !atrasados.length && !(toca && siguiente)) {
  console.log(`Nada que publicar ahora (última publicación: ${estado.ultima}).`);
  process.exit(0);
}

let token = process.env.META_TOKEN;
if (!token) throw new Error('Falta el secreto META_TOKEN');

async function leer(res) {
  const { error, ...json } = await res.json();
  if (error) throw new Error(`${error.message} ${error.error_user_msg ?? ''} (código ${error.code}/${error.error_subcode ?? '-'})`);
  if (json.debug_info) throw new Error(json.debug_info.message);
  return json;
}
async function api(ruta, params = {}, metodo = 'GET') {
  const url = new URL(`${API}/${ruta}`);
  const cuerpo = new URLSearchParams({ ...params, access_token: token });
  if (metodo === 'GET') url.search = cuerpo;
  return leer(await fetch(url, metodo === 'POST' ? { method: 'POST', body: cuerpo } : {}));
}

async function conReintentos(nombre, fn, veces = 3) {
  for (let i = 1; ; i++) {
    try { return await fn(); } catch (e) {
      if (i === veces) throw e;
      console.log(`… ${nombre}: intento ${i} fallido: ${e.message}`);
      await espera(PAUSA);
    }
  }
}

// Con el token del usuario del sistema se pide el de la página, que es el que publica en ella y en su Instagram vinculado
const pagina = await conReintentos('Meta', async () => {
  const p = await api(config.pagina, { fields: 'id,name,access_token,instagram_business_account{id,username}' });
  if (!p.access_token) throw new Error('META_TOKEN no da acceso a publicar en la página');
  return p;
}).catch(e => {
  console.log(`::error title=Conexión con Meta::${e.message.replace(/\s+/g, ' ')}`); // visible en el resumen de GitHub
  process.exit(1);
});
token = pagina.access_token;
const ig = pagina.instagram_business_account;
if (SIMULAR) {
  console.log(`::${ig ? 'notice' : 'error'} title=Conexión con Meta::Página ${pagina.name} · Instagram ${ig ? '@' + ig.username : 'SIN VINCULAR'}`);
  process.exit(ig ? 0 : 1);
}

/** Instagram procesa cada foto o vídeo antes de poder publicarlo (un reel puede tardar minutos). */
async function listo(contenedor) {
  for (let i = 0; ; i++) {
    const { status_code, status } = await api(contenedor, { fields: 'status_code,status' });
    if (status_code === 'FINISHED') return contenedor;
    if (status_code === 'ERROR' || status_code === 'EXPIRED' || i === 80) throw new Error(`no pudo procesarlo: ${status ?? status_code}`);
    await espera(PAUSA / 6);
  }
}

const publicarEn = {
  async instagram(post) {
    const caption = pie('instagram', post);
    let contenedor;
    if (post.tipo === 'reel') { // el vídeo se sube directamente: GitHub no lo sirve como vídeo y Meta podría rechazar el enlace
      const video = fs.readFileSync(`medios/${post.archivos[0]}`);
      const c = await api(`${ig.id}/media`, { media_type: 'REELS', upload_type: 'resumable', share_to_feed: 'true', caption }, 'POST');
      await leer(await fetch(c.uri, { method: 'POST', headers: { Authorization: `OAuth ${token}`, offset: '0', file_size: String(video.length) }, body: video }));
      contenedor = c.id;
    } else if (post.tipo === 'carrusel') {
      const hijos = [];
      for (const f of post.archivos) hijos.push(await listo((await api(`${ig.id}/media`, { image_url: enlace(f), is_carousel_item: 'true' }, 'POST')).id));
      contenedor = (await api(`${ig.id}/media`, { media_type: 'CAROUSEL', children: hijos.join(','), caption }, 'POST')).id;
    } else contenedor = (await api(`${ig.id}/media`, { image_url: enlace(post.archivos[0]), caption }, 'POST')).id;
    return (await api(`${ig.id}/media_publish`, { creation_id: await listo(contenedor) }, 'POST')).id;
  },
  async facebook(post) {
    const message = pie('facebook', post);
    if (post.tipo === 'reel') {
      const datos = new FormData();
      datos.set('access_token', token);
      datos.set('description', message);
      datos.set('source', new Blob([fs.readFileSync(`medios/${post.archivos[0]}`)], { type: 'video/mp4' }), post.archivos[0]);
      return (await leer(await fetch(`${API_VIDEO}/${pagina.id}/videos`, { method: 'POST', body: datos }))).id;
    }
    if (post.tipo === 'carrusel') {
      const fotos = {};
      for (const [i, f] of post.archivos.entries()) {
        const { id } = await api(`${pagina.id}/photos`, { url: enlace(f), published: 'false' }, 'POST');
        fotos[`attached_media[${i}]`] = JSON.stringify({ media_fbid: id });
      }
      return (await api(`${pagina.id}/feed`, { message, ...fotos }, 'POST')).id;
    }
    const r = await api(`${pagina.id}/photos`, { url: enlace(post.archivos[0]), message }, 'POST');
    return r.post_id ?? r.id;
  },
};

// A veces Meta devuelve error aunque sí haya publicado: se mira antes de cada intento para no duplicar
async function yaPublicado(red, { texto }) {
  const [ruta, campo] = red === 'instagram' ? [`${ig.id}/media`, 'caption'] : [`${pagina.id}/posts`, 'message'];
  const { data = [] } = await api(ruta, { fields: campo, limit: 15 });
  return data.some(m => m[campo]?.startsWith(texto.split('\n')[0]));
}

async function publicar(red, post) {
  try {
    if (red === 'instagram' && !ig) throw new Error('la página no tiene Instagram vinculado');
    if (!post.tipo) throw new Error(`no hay nada en medios/ para ${post.id}`);
    await conReintentos(red, async () => {
      if (await yaPublicado(red, post)) return console.log(`✓ ${red}: ${post.id} ya estaba publicada`);
      console.log(`✓ ${red}: ${post.tipo} ${post.id} publicada (${await publicarEn[red](post)})`);
    });
    return true;
  } catch (e) {
    console.log(`::error title=${red} ${post.id}::${e.message.replace(/\s+/g, ' ')}`); // visible en el resumen de GitHub
    process.exitCode = 1;
    return false;
  }
}

// 1) Lo que quedó pendiente en alguna red (una pieza por red y ejecución)
for (const { red, post } of atrasados) {
  if (await publicar(red, post)) { estado.pendientes[red].shift(); guardar(); }
}

// 2) La siguiente pieza de la cola, si toca
if (toca && siguiente) {
  const fallidas = [];
  for (const red of REDES) if (!await publicar(red, siguiente)) fallidas.push(red);
  if (fallidas.length < REDES.length) { // si fallan todas no se marca: se vuelve a intentar entera
    estado.publicados.push(siguiente.id);
    estado.ultima = new Date().toISOString();
    for (const red of fallidas) estado.pendientes[red].push(siguiente.id);
    guardar();
  }
}
