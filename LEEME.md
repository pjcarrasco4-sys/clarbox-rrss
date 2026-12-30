# Publicación diaria de Clarbox en Instagram y Facebook

Cada día GitHub publica la siguiente pieza de `textos.txt` en las dos redes: un reel, un carrusel o una foto. **No gasta tokens de IA**: todo está ya hecho.

| Archivo | Para qué sirve |
|---|---|
| `textos.txt` | La cola: un bloque `=== nombre` con su texto. El orden es el de publicación. Se puede editar a mano. |
| `medios/` | Las imágenes y vídeos. `nombre.jpg` es una foto, `nombre_1.jpg`, `nombre_2.jpg`… un carrusel y `nombre.mp4` un reel. |
| `config.json` | Página de Facebook, días entre publicaciones, llamada a la acción de cada red y hashtags. |
| `estado.json` | Lo escribe el sistema: qué se ha publicado y cuándo. |

- **Hora:** sobre las 8:30 (GitHub puede retrasarse). A las 17:00 hay un segundo intento, que solo publica si por la mañana no salió nada.
- **Si una red falla**, la otra se publica igual y la que falló se reintenta en la siguiente ejecución. El motivo sale en rojo en la pestaña **Actions**.
- **Cuando se acaba la cola** (30 días) vuelve a empezar por la primera. Avisa cuando quedan 5 para añadir nuevas.
- **Probar sin publicar:** Actions → Publicar en Instagram y Facebook → Run workflow, con «Solo simular» marcado.

## Añadir una publicación
1. Pon la imagen o el vídeo en `medios/` (foto 1080×1350, reel 1080×1920).
2. Añade en `textos.txt` un bloque `=== nombre` con su texto. La primera línea no puede repetirse.
3. `npm test` y sube los cambios.

Los diseños se hacen en `anuncios meta/montaje/piezas` y los reels en `anuncios meta/montaje` (fuera de este repositorio).

El repositorio es público porque Meta descarga las fotos desde aquí. No contiene claves: el token está en el secreto `META_TOKEN` de GitHub.
