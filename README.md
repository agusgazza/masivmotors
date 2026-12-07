# Masiv Motors

Sitio web de Masiv Motors (usados seleccionados, Av. La Plata 1365, CABA) con un panel admin para cargar, editar y eliminar publicaciones sin tocar código.

## Cómo está armado

| Archivo | Qué es |
| --- | --- |
| `index.html` | La página pública. Es HTML estático: se puede abrir con doble clic. |
| `data/cars.js` | Las publicaciones. Lo escribe el panel admin; no hace falta editarlo a mano. |
| `img/<auto>/` | Las fotos de cada publicación. |
| `admin.html` | El panel admin. |
| `server.js` | Servidor Node mínimo, sin dependencias. Solo hace falta para usar el panel. |
| `Abrir panel admin.bat` | En Windows, inicia el servidor y abre el panel. |

## Usar el panel admin

Hace falta tener [Node.js](https://nodejs.org) instalado.

- **Windows:** doble clic en `Abrir panel admin.bat`.
- **Cualquier sistema:** `node server.js` y entrar a <http://localhost:8787/admin>.

El usuario y la contraseña por defecto están al principio de `server.js`. Para no usar los de por defecto, definí las variables de entorno `ADMIN_USER` y `ADMIN_PASS` antes de iniciar el servidor (obligatorio si el sitio se publica en internet).

Lo que se elimina desde el panel no se borra: va a `data/papelera/`, que no se sube al repo.

## Otras variables del servidor

- `PORT`: puerto (por defecto 8787).
- `HOST`: por defecto `127.0.0.1`, solo accesible desde la misma PC. En un hosting, `0.0.0.0`.
