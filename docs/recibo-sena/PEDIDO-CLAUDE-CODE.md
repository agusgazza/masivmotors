# Pedido para Claude Code: recibos de seña desde el panel de Masiv Motors

## Contexto

Tenemos la web de Masiv Motors (catálogo público de autos) y un panel de administración donde se crean, editan y eliminan las publicaciones. Queremos sumar tres cambios:

1. Guardar la patente (dominio) de cada auto, solo para uso interno.
2. Sacar el precio de la web pública: el interesado tiene que consultar por WhatsApp.
3. Generar recibos de seña en PDF desde la ficha de un auto en el panel, completando la menor cantidad de datos posible.

En esta carpeta están el template del recibo (`recibo-sena-template.html`), un ejemplo de datos (`datos-ejemplo.json`), cómo debe quedar (`recibo-sena-ejemplo.pdf`), el logo (`logo-escudo.png`) y notas del template (`LEEME.md`).

## Cómo está armado hoy (importante)

- `index.html` es la web pública, estática, y lee las publicaciones de `data/cars.js`.
- `data/cars.js` lo escribe el panel (`admin.html`) a través de `server.js`, un servidor Node sin dependencias, con login.
- **Todo lo que esté en `data/cars.js` es público**, aunque la página no lo muestre: cualquiera puede abrir ese archivo. Por eso la patente, el precio y los datos de compradores y recibos **no pueden ir ahí**. Tienen que vivir en archivos privados (por ejemplo `data/privado/`), que solo lea y escriba `server.js` detrás del login, que nunca se sirvan por URL y que estén en `.gitignore` (tienen datos personales: DNI, domicilio, teléfono).
- El proyecto no usa dependencias. Mantenelo así salvo que haya una buena razón; si querés sumar una, preguntame antes.

**Antes de escribir código:** revisá el repo (stack, modelo de datos de los autos, cómo funciona el panel y la autenticación) y proponeme un plan con los archivos que vas a tocar. Esperá mi OK.

## 1. Patente privada

- Agregar el campo `dominio` a cada auto, en el alta y en la edición del panel. Opcional por ahora: los autos ya cargados lo pueden tener vacío.
- Guardarlo en el almacenamiento privado (ver arriba), vinculado al auto por su identificador, nunca en `data/cars.js`.
- Normalizarlo al guardar: mayúsculas, sin espacios ni guiones. Validar los formatos AAA000 y AA000AA.
- No puede ser público en ningún lado: ni en el HTML, ni en las respuestas de la API pública, ni en metadatos o datos estructurados. Ocultarlo con CSS no alcanza: no tiene que salir del servidor hacia la web pública.
- No se puede repetir entre autos activos.

## 2. Precio fuera de la web pública

- El precio sigue en el panel, como precio de referencia interno, pero se mueve de `data/cars.js` al almacenamiento privado. Migrar los precios que ya están cargados.
- La web pública no lo muestra en ningún lugar: listado, ficha, filtros, orden por precio, metadatos (Open Graph, JSON-LD) ni respuestas de la API. Igual que la patente, tiene que dejar de enviarse, no solo esconderse.
- En su lugar, un botón "Consultar precio" que abre WhatsApp con un mensaje ya escrito que identifica el auto. Por ejemplo: "Hola, quiero consultar el precio del Volkswagen Gol Power 2008 (código 23)". El número de WhatsApp sale de la configuración.
- Si hay filtros u orden por precio en la web, sacarlos o reemplazarlos.

## 3. Recibo de seña desde el panel

### Flujo

1. En la ficha del auto (panel), botón "Generar recibo de seña".
2. Se abre un formulario corto con los datos del auto ya completos, solo para ver.
3. La persona completa solo lo que falta (ver tabla).
4. Vista previa, y botón "Generar PDF".
5. Al generar:
   - Se asigna el número correlativo.
   - Se guarda el recibo con todos los datos usados (una copia fija, aunque después cambie el auto).
   - Se guarda asociado al auto, en privado.
   - El auto pasa a estado "Señado" (en la web se ve como reservado, si existe ese estado; si no, proponelo).
   - Se ofrece descargar o imprimir.
6. En la ficha del auto, un listado de sus recibos con la opción de volver a descargar o anular. Un recibo anulado conserva su número y queda marcado como anulado; no se borra.

### De dónde sale cada dato

| Dato del recibo | Origen |
| --- | --- |
| Marca, modelo, año | Del auto (ya está en el sistema) |
| Dominio | Del auto (campo nuevo, punto 1). Si está vacío, pedirlo en el formulario y guardarlo en el auto |
| Logo, razón social, marca comercial, rubros, domicilio, CP, CUIT, horarios | Configuración de la empresa, se carga una sola vez |
| Número de recibo | Automático, correlativo, sin repetir aunque dos personas generen a la vez |
| Fecha (día, mes en letras, año) | Automática, fecha del día, zona horaria de Argentina |
| Ejemplar | "Original" (opción de imprimir también el "Duplicado" en una segunda página) |
| Saldo | Calculado: precio pactado menos seña |
| Montos en letras | Calculados según la moneda |
| Comprador: nombre, DNI, teléfono, domicilio, localidad | Manual. Guardar los compradores: si el DNI ya existe, autocompletar el resto |
| Moneda | Manual: pesos o dólares |
| Precio pactado | Manual. Es el precio negociado, no el del auto. Se puede mostrar el precio de referencia como ayuda, pero el campo arranca vacío |
| Monto de la seña | Manual |
| Fecha de transferencia acordada | Manual, opcional |
| Observaciones | Manual, opcional |

### Reglas

- La seña tiene que ser mayor a cero y menor que el precio pactado.
- DNI: solo números, entre 7 y 8 dígitos; se muestra con puntos.
- Montos con separador de miles con punto. En letras: "doscientos dólares estadounidenses", "cinco millones de pesos".
- Escapar los textos ingresados antes de meterlos en el HTML.
- Solo usuarios logueados del panel pueden generar, ver o anular recibos. Ni los recibos ni los datos de compradores pueden ser accesibles por URL pública.

### PDF

- Usar `recibo-sena-template.html` tal cual: reemplazar cada `{{campo}}`.
- Para no sumar dependencias, la opción preferida es que el panel abra el recibo completo en una pestaña nueva y use la impresión del navegador ("Guardar como PDF" o imprimir directo). El template ya está preparado para A4 con `@page`. Si te parece mejor generar el PDF en el servidor (Puppeteer o Playwright), explicame el costo de sumar esa dependencia antes de hacerlo.
- Guardar en privado una copia de los datos de cada recibo (y el HTML completo), para poder reimprimirlo idéntico.
- Tiene que entrar en una página. Probar con nombres, domicilios y observaciones largos.
- No modificar los textos legales del template.

### Pruebas que espero

- Montos en letras: 1, 15, 100, 200, 1.000, 5.000, 21.500, 1.000.000, 5.000.000, 25.300.000, en pesos y en dólares.
- Numeración correlativa sin duplicados con dos generaciones simultáneas.
- La web pública no expone ni el dominio ni el precio: revisar `index.html`, `data/cars.js` y cualquier archivo que sirva `server.js` sin login.
- Los archivos privados están en `.gitignore` y no se sirven por URL.
- Un recibo generado no cambia si después se edita el auto.
