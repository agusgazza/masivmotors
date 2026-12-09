# Masiv Motors

Sitio web de Masiv Motors (usados seleccionados, Av. La Plata 1365, CABA) con un panel admin para cargar, editar y eliminar publicaciones y generar recibos de seña, sin tocar código.

## Cómo está armado

| Archivo | Qué es |
| --- | --- |
| `index.html` | La página pública. Es HTML estático: se puede abrir con doble clic. |
| `data/cars.js` | Las publicaciones. **Es público**: lo escribe el panel y nunca lleva patente, precio ni datos de compradores. |
| `data/privado/` | **Datos privados** (ver abajo). No se sube al repo y el servidor no lo sirve nunca. |
| `img/<auto>/` | Las fotos de cada publicación. |
| `admin.html` | El panel admin. |
| `server.js` | Servidor Node mínimo, sin dependencias. Hace falta para usar el panel. |
| `lib/` | Lo que usa el servidor: almacenamiento privado, documentos, montos en letras. |
| `plantillas/` | Las plantillas de los documentos (recibo de seña) y el logo. |
| `tests/` | Pruebas automáticas. |
| `docs/recibo-sena/` | El pedido original del recibo, el ejemplo y las notas de la plantilla. |
| `Abrir panel admin.bat` | En Windows, inicia el servidor y abre el panel. |

## Usar el panel admin

Hace falta tener [Node.js](https://nodejs.org) instalado.

- **Windows:** doble clic en `Abrir panel admin.bat`.
- **Cualquier sistema:** `node server.js` y entrar a <http://localhost:8787/admin>.

El usuario y la contraseña por defecto están al principio de `server.js`. Para no usar los de por defecto, definí las variables de entorno `ADMIN_USER` y `ADMIN_PASS` antes de iniciar el servidor (obligatorio si el sitio se publica en internet).

Lo que se elimina desde el panel no se borra: va a `data/papelera/`, que no se sube al repo.

## Datos privados: dónde quedan

Todo lo privado vive en la carpeta **`data/privado/`**, solo en la PC donde corre el panel:

| Archivo | Contenido |
| --- | --- |
| `autos.json` | Patente y precio de referencia de cada auto. |
| `compradores.json` | Compradores (DNI, nombre, teléfono, domicilio, localidad). |
| `documentos/recibo-sena/` | Cada recibo generado: sus datos y el HTML completo, para reimprimirlo idéntico. |
| `empresa.json`, `logo-empresa.*` | Datos de la empresa y logo propio, si se cargó. |
| `numeracion.json`, `codigos.json` | Último número de recibo y último código público de auto usados. |
| `respaldo/` | Copia de `data/cars.js` de antes de sacarle los precios. |

Esa carpeta está en `.gitignore`: **no se sube a GitHub**, así que tampoco llega a la copia de otra persona que clone el repo.

**Si cambiás de PC:** copiá la carpeta `data/privado/` entera a la misma ubicación en la PC nueva, con el servidor cerrado en las dos. Sin esa carpeta, el panel arranca sin patentes, precios, compradores ni recibos, y la numeración vuelve a empezar.

Conviene tener una copia de seguridad de esa carpeta. Si el proyecto está en OneDrive, OneDrive ya la respalda.

## Precio y WhatsApp

La web no muestra precios. Cada auto tiene un botón "Consultar precio" que abre WhatsApp con un mensaje que identifica el auto por su código, por ejemplo: "Hola, quiero consultar el precio del Volkswagen Suran 1.6 Comfortline 2011 (código 1)".

El número de WhatsApp está al principio del script de `index.html` (`const WHATSAPP`).

Cada auto tiene un código público que se asigna solo al crearlo. Nunca se reutiliza el de un auto eliminado.

## Recibos de seña

1. En el panel, abrí el auto y tocá **Generar recibo de seña**.
2. Completá el comprador (con el DNI se completan solos los datos de un comprador ya cargado) y la operación: moneda, precio pactado, seña, fecha de transferencia y observaciones. Si el auto no tiene patente, se pide ahí y queda guardada.
3. La vista previa muestra el recibo real. Si algo no entra en la hoja, se marca y no deja generar hasta corregirlo.
4. **Generar PDF** asigna el número, guarda una copia fija, pasa el auto a "Señado" (en la web, "Reservado") y abre la impresión: "Guardar como PDF" o imprimir.
5. En la ficha del auto quedan sus recibos, para volver a imprimirlos o anularlos. Un recibo anulado conserva su número y sale con la marca "ANULADO".

Los datos de la empresa, el logo y el próximo número de recibo se cargan en **Datos de la empresa**.

### Sumar otro documento (recibo de venta, indemnidad, garantía...)

1. Copiá `lib/tipos/recibo-sena.js` como `lib/tipos/<nombre>.js` y cambiá sus campos, sus reglas y cómo se completa la plantilla.
2. Poné la plantilla en `plantillas/<nombre>.html`, con campos `{{asi}}`.
3. Agregalo a la lista `TIPOS` de `lib/documentos.js`.

El comprador, el vehículo, la empresa, la fecha, la numeración propia de cada documento, la copia fija y la anulación ya funcionan para cualquier documento nuevo. El panel arma el formulario solo, con los campos que definas.

## Pruebas

```
node --test
```

Corren contra una copia temporal de datos: no tocan `data/` ni `img/`.

## Otras variables del servidor

- `PORT`: puerto (por defecto 8787).
- `HOST`: por defecto `127.0.0.1`, solo accesible desde la misma PC. En un hosting, `0.0.0.0`.
