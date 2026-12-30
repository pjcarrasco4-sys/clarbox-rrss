// La cola: bloques "=== <id>" + texto en textos.txt. El tipo sale de lo que haya en medios/:
//   <id>.mp4 → reel · <id>_1.jpg, <id>_2.jpg… → carrusel · <id>.jpg → foto
import fs from 'node:fs';

export function leerCola(textos = 'textos.txt', medios = 'medios') {
  const hay = fs.readdirSync(medios);
  return fs.readFileSync(textos, 'utf8').replace(/\r/g, '').split(/^=== */m).slice(1).map(b => {
    const [id, ...resto] = b.split('\n');
    const p = { id: id.trim(), texto: resto.join('\n').trim() };
    const laminas = hay.filter(f => f.startsWith(`${p.id}_`) && /_\d+\.jpg$/.test(f))
      .sort((a, b) => a.match(/_(\d+)\./)[1] - b.match(/_(\d+)\./)[1]);
    if (hay.includes(`${p.id}.mp4`)) return { ...p, tipo: 'reel', archivos: [`${p.id}.mp4`] };
    if (laminas.length > 1) return { ...p, tipo: 'carrusel', archivos: laminas };
    if (hay.includes(`${p.id}.jpg`)) return { ...p, tipo: 'foto', archivos: [`${p.id}.jpg`] };
    return { ...p, tipo: null, archivos: [] };
  });
}
