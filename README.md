# Masiv Motors

Sitio web de Masiv Motors (usados seleccionados, Av. La Plata 1365, CABA) con un panel admin para cargar, editar y eliminar publicaciones y generar recibos de seña, sin tocar código.

## Cómo está armado

| Archivo | Qué es |
| --- | --- |
| `index.html` | La página pública. Es HTML estático: se puede abrir con doble clic. |
| `data/config.js` | El WhatsApp de la web. Lo escribe el panel (Configuración). |
| `data/cars.js` | Las publicaciones. **Es público**: lo escribe el panel y nunca lleva patente ni datos de compradores. El precio, solo el de los autos con "Mostrar el precio en la web" tildado. |
| `data/equipamiento.js` | La lista de equipamiento que se tilda en cada publicación (seguridad, confort, multimedia, exterior). La usan la web, el panel y el servidor. Para sumar un ítem se agrega ahí con un id nuevo; no hay que cambiar los ids que ya se usan. |
| `data/privado/` | **Datos privados** (ver abajo). No se sube al repo y el servidor no lo sirve nunca. |
| `img/<auto>/` | Las fotos de cada publicación. |
| `admin.html` | El panel admin. |
| `server.js` | Servidor Node mínimo, sin dependencias. Hace falta para usar el panel. |
| `lib/` | Lo que usa el servidor: almacenamiento privado, documentos, montos en letras, permutas. |
| `plantillas/` | Las plantillas de los documentos (recibo de seña) y el logo. |
| `tests/` | Pruebas automáticas. |
| `docs/recibo-sena/` | El pedido original del recibo, el ejemplo y las notas de la plantilla. |
| `Abrir panel admin.bat` | En Windows, inicia el servidor y abre el panel. |

## Usar el panel admin

Hace falta tener [Node.js](https://nodejs.org) instalado.

- **Windows:** doble clic en `Abrir panel admin.bat`.
- **Cualquier sistema:** `node server.js` y entrar a <http://localhost:8787/admin>.

Cada persona entra con su propio usuario y clave. La primera vez que arranca el servidor se crea el administrador con el usuario y la clave de `ADMIN_USER` y `ADMIN_PASS` (si no están definidas, los valores de respaldo que están al principio de `server.js`). Después, cada uno cambia su clave con **Mi clave**, arriba a la derecha. Antes de publicar el sitio en internet, definí esas variables o cambiá la clave del administrador.

### Consulta crediticia (BCRA)

En **Inicio → Consultar crédito** se escribe el DNI o el CUIL del cliente y el panel consulta la [Central de Deudores del BCRA](https://www.bcra.gob.ar/archivos/Catalogo/Content/files/pdf/central-deudores-v1.pdf) (API pública, gratis y sin clave). Con el DNI se buscan los dos CUIL posibles (20 y 27, o 23). Las reglas están en `lib/credito.js`:

- **Apto:** tiene deudas informadas y en todas tiene situación 1 o 2.
- **No apto:** situación 3, 4 o 5 en alguna entidad.
- **Sin historial:** hoy no tiene deudas (si las tuvo en los últimos 24 meses, lo dice). La Central de Deudores solo informa deudas: no dice si la persona cobra sueldo en blanco ni si tiene cuenta, así que no alcanza para descartarla. El panel sugiere pedir el último recibo de sueldo y consultar en el banco donde cobra.
- **Para tener en cuenta** (no cambia el resultado): situación 3 o peor en los últimos 12 meses, cheques rechazados sin pagar, refinanciaciones y juicios.

No se guarda nada: ni el documento ni el resultado. Los datos del BCRA son mensuales y la aprobación final es del banco.

### Mercado Libre (en prueba)

Base para publicar los autos en Mercado Libre desde el panel. Por ahora el panel solo **conecta la cuenta** de Mercado Libre de la agencia; publicar, pausar y cerrar avisos viene después. Está en `lib/mercadolibre.js` y no tiene nada propio de Masiv: sirve igual para cualquier agencia.

- **Una aplicación para todas las agencias.** Atajo tiene una aplicación registrada en el [portal de desarrolladores de Mercado Libre](https://developers.mercadolibre.com.ar/devcenter) (Client ID y Client Secret). Cada agencia conecta **su propia cuenta** a esa aplicación; nadie ve su contraseña y las publicaciones quedan a nombre de la agencia.
- **Configuración → Mercado Libre:** se cargan una vez los datos de la aplicación (Client ID, Client Secret y la dirección de retorno, exactamente la registrada) y después se conecta la cuenta: "Abrir Mercado Libre para autorizar", entrar con la cuenta de la agencia y tocar "Permitir".
- **En esta PC, la vuelta se pega a mano.** Mercado Libre solo acepta direcciones de retorno `https` (no `localhost`), así que después de autorizar lleva a la dirección registrada (puede mostrar un error, no importa). Se copia esa dirección de la barra del navegador, la que tiene `code=`, y se pega en el panel. El link de autorización vale 20 minutos y se usa una vez. Cuando el sistema esté publicado, la dirección de retorno puede ser la del propio panel.
- **El permiso se renueva solo.** Dura unas 6 horas; el panel lo renueva antes de que venza con el "refresh token", que es de un solo uso: se guarda siempre el último. Si Mercado Libre corta la conexión (por ejemplo, la agencia revocó el permiso), el panel lo avisa y hay que volver a conectar.
- **Privado:** el Client Secret y los permisos quedan en `data/privado/mercadolibre.json` y nunca salen del servidor; el panel solo muestra si están cargados. Configurar y conectar pide el permiso de **Configuración**.
- La aplicación tiene que estar **aprobada** por Mercado Libre para poder conectar una cuenta. Las pruebas usan un Mercado Libre simulado (`tests/mercadolibre.test.js`): nunca llaman a la API real.

### Usuarios y permisos

En **Configuración → Usuarios**, quien tiene el permiso de Usuarios crea usuarios, edita sus permisos cuando quiera, les pone una clave nueva y los desactiva (desactivar corta el acceso enseguida y no borra lo que hizo esa persona). Ver la información es para todos; los permisos son para hacer cambios:

| Permiso | Qué permite |
| --- | --- |
| Publicaciones | Crear, editar, pausar y ordenar autos. |
| Eliminar publicaciones | Borrar autos del todo. |
| Documentos | Generar recibos de seña y de venta y documentos de entrega. |
| Consultar crédito | Consultar en el BCRA si un cliente es apto para el crédito. |
| Anular documentos | Anular recibos y documentos de entrega. |
| Permutas | Cambiar el estado, anotar y eliminar consultas de permuta. |
| Configuración | WhatsApp de la web, datos de la empresa, logos y numeración. |
| Usuarios | Crear usuarios, cambiar sus permisos y sus claves. |

Los usuarios nuevos arrancan con todos los permisos menos Usuarios; hay dos perfiles para cargar rápido (Administrador y Vendedor). Siempre tiene que quedar al menos un usuario activo con el permiso de Usuarios. Cada documento guarda quién lo generó y quién lo anuló. Las claves se guardan cifradas (scrypt) en `data/privado/usuarios.json`.

**Eliminar desde el panel borra de verdad** (publicaciones con sus fotos, fotos quitadas de una publicación y consultas de permuta): no queda copia y no se puede deshacer. Por eso el panel pide confirmación. Los recibos y documentos ya generados no se borran nunca.

## Datos privados: dónde quedan

Todo lo privado vive en la carpeta **`data/privado/`**, solo en la PC donde corre el panel:

| Archivo | Contenido |
| --- | --- |
| `autos.json` | Patente, precio (y si se muestra en la web) y entrega (fecha y vencimiento de la garantía) de cada auto. |
| `permutas/` | Consultas de permuta de la web: datos y fotos del auto (las anteriores al cambio, también nombre y teléfono). |
| `carpetas/` | La carpeta de cada auto: papeles escaneados (título, cédula, 08…) y copias firmadas de los documentos. Una subcarpeta por auto, con un `indice.json`; lo eliminado queda en `eliminados/`. |
| `vendidos.json` | Los autos vendidos, que salen de `data/cars.js` y de la web. |
| `compradores.json` | Compradores (DNI, nombre, teléfono, domicilio, localidad, provincia). |
| `documentos/<tipo>/` | Cada documento generado (seña, venta, entrega): sus datos y el HTML completo, para reimprimirlo idéntico. |
| `empresa.json`, `logo-grupo.*`, `logo-marca.*`, `logo-firma.*` | Datos de la empresa, los logos propios y la imagen de la firma de la agencia, si se cargaron. |
| `numeracion.json`, `codigos.json` | Último número usado de cada documento y último código público de auto. |
| `usuarios.json` | Usuarios del panel, sus permisos y sus claves cifradas. |
| `mercadolibre.json` | Datos de la aplicación de Mercado Libre (con el Client Secret) y el permiso de la cuenta conectada. |
| `respaldo/` | Copia de `data/cars.js` de antes de sacarle los precios. |

Esa carpeta está en `.gitignore`: **no se sube a GitHub**, así que tampoco llega a la copia de otra persona que clone el repo.

**Si cambiás de PC:** copiá la carpeta `data/privado/` entera a la misma ubicación en la PC nueva, con el servidor cerrado en las dos. Sin esa carpeta, el panel arranca sin patentes, precios, compradores ni recibos, y la numeración vuelve a empezar.

Conviene tener una copia de seguridad de esa carpeta. Si el proyecto está en OneDrive, OneDrive ya la respalda.

## El panel

Pestañas: **Inicio**, **Publicaciones**, **Señas**, **Documentación**, **Permutas** y **Configuración** (WhatsApp de la web, datos de la empresa, logos y numeración).

La **patente es obligatoria** al cargar un auto (y al editar uno publicado): con ella se lo encuentra en Documentación.

**Inicio** es lo primero que se ve al entrar: el resumen del día.
- Números: publicados, reservados, señas vigentes, pausados, vendidos en el mes y permutas nuevas (cada uno lleva a su pestaña).
- **Transferencias de la semana**: señas con la transferencia acordada en los próximos 7 días (y las atrasadas), con el saldo.
- **Garantías vigentes**: las que vencen en los próximos 15 días, marcadas.
- **Permutas nuevas** sin responder.
- **Para completar**: autos publicados sin patente, sin precio, sin equipamiento o con menos de 4 fotos, y vendidos sin documentos de entrega.

**Recordatorios por WhatsApp**: en las transferencias (Inicio y Señas) y en las garantías por vencer, un botón abre el chat del comprador con el mensaje ya escrito (por ejemplo, la fecha de transferencia y el saldo). Necesita el teléfono del comprador cargado en el recibo.

**Compartir un auto**: cada auto tiene su link propio, `/auto/<auto>` (por ejemplo `/auto/ford-focus-2014`). Al pegarlo en WhatsApp o en redes muestra la foto, el modelo y el precio si se muestra en la web (si no, "Consultá el precio por WhatsApp"). En la web está el botón **Compartir** en la ficha de cada auto, y en el panel, **Copiar link** y **Compartir por WhatsApp**. La vista previa funciona cuando la web está publicada en internet: WhatsApp no puede leer una página que está en tu PC.

## Equipamiento y garantía en la web

- **Equipamiento:** en la ficha de cada publicación hay casillas agrupadas (Seguridad, Confort, Multimedia, Exterior). En la web se muestra solo lo tildado, en la ficha del auto. Mientras no tenga nada tildado, el auto figura en **Inicio → Para completar**.
- **Garantía:** cada tarjeta del stock muestra "Garantía 90 días" y la ficha explica que cubre motor y caja desde la entrega. Los 90 días están en `GARANTIA_DIAS`, al principio del script de `index.html`; si cambia el plazo, hay que cambiarlo ahí, en `DIAS_GARANTIA` de `lib/tipos/entrega.js` y en el texto de `plantillas/garantia.html`.

## Precio y WhatsApp

Cada publicación tiene su precio en el panel, con la casilla **Mostrar el precio en la web** (tildada por defecto). Si está tildada, el precio se ve en la tarjeta del stock, en la ficha del auto y en la vista previa al compartir el link. Si se destilda o el precio está vacío, en su lugar aparece "Consultar precio", que abre WhatsApp con un mensaje que identifica el auto por su código, por ejemplo: "Hola, quiero consultar el precio del Volkswagen Suran 1.6 Comfortline 2011 (código 1)".

El orden "Menor precio" / "Mayor precio" aparece solo si todos los precios publicados están en la misma moneda: pesos y dólares no se pueden comparar.

Al abrir el servidor, `data/cars.js` se vuelve a escribir desde los datos guardados, así la web siempre refleja qué precios están tildados.

El número de WhatsApp se cambia desde el panel, en **Configuración** (acepta el número escrito de cualquier forma: con o sin 0, 15, +54 o espacios). Se guarda en `data/config.js`, que es público y lo lee la página. Si ese archivo no carga, la página usa el número de respaldo que está al principio del script de `index.html`.

Cada auto tiene un código público que se asigna solo al crearlo. Nunca se reutiliza el de un auto eliminado.

## Documentos: seña, venta y entrega

Se generan desde la **carpeta de cada auto** (en **Documentación**, o con el botón **Carpeta** de Publicaciones y Señas), con vista previa. El recibo de venta también sale directo desde **Señas** y desde **Inicio**. Si algo no entra en la hoja, se marca y no deja generar hasta corregirlo. Al generar se asigna el número, se guarda una copia fija (que no cambia aunque después se edite el auto o la empresa) y se abre la impresión: "Guardar como PDF" o imprimir.

1. **Recibo de seña.** Se carga el comprador (con el DNI se completan solos los datos de uno ya cargado) y la operación. Si el auto no tiene patente (autos cargados antes de que fuera obligatoria), se pide ahí y queda guardada. El auto pasa a "Señado" (en la web, "Reservado"). Hay una sola seña vigente por auto: para hacer otra, primero se anula la anterior.
2. **Recibo de venta.** Si el auto tiene seña vigente, trae el comprador y la moneda de la seña y muestra el saldo pendiente; el monto lo completás vos. Al generarlo, la seña queda "aplicada" y el auto pasa a "Vendido": sale de la web y sigue en **Documentación**, con el filtro "Vendidos".
3. **Documentos de entrega** (solo autos vendidos). Un documento de tres hojas: la declaración de indemnidad dos veces (ejemplar 1 y 2 de 2) y la garantía. Trae el comprador del recibo de venta; si corregís algo, se guarda en el comprador. Queda registrada la entrega y la garantía de 90 días corridos.

La pestaña **Señas** muestra los autos señados con el comprador, la seña, el saldo y la fecha de transferencia (la más cercana primero). Desde ahí se genera el recibo de venta cuando el comprador paga el total; al terminar, el panel ofrece generar en el momento los documentos de entrega.

**Estado en la web.** Cada auto está Disponible, Reservado o Pausado:
- la seña lo pasa solo a **Reservado**, y la venta lo saca de la web y queda como **vendido** en Documentación (no se borra: si se anula la venta, vuelve);
- **Pausado** lo saca de la web pero lo deja en el panel. Se pone o se saca con el botón "Pausar" / "Volver a publicar" de la lista, o en "Estado en la web" de la ficha;
- con una seña vigente no se puede volver a Disponible a mano: hay que anular la seña.

Las garantías que todavía valen están en **Inicio**, primero la que vence antes. En la ficha de cada auto vendido se ve si la garantía está vigente o vencida.

**Localidad del comprador.** Al escribirla, el panel sugiere las localidades oficiales de Argentina (Georef: INDEC / IGN), con su partido y provincia; al elegir una se completa la provincia sola. Se puede escribir cualquier otra cosa igual. Los datos están guardados en `lib/localidades.json`, así que funciona sin internet. Para actualizarlos (una vez por año alcanza):

```
node herramientas/actualizar-localidades.js
```

**Anular** no borra nada: el documento conserva su número y sale con la marca "ANULADO". Se anula en orden inverso:
- la entrega: se borra la garantía del auto;
- la venta (si no tiene entrega vigente): la seña vuelve a vigente y el auto vuelve a la web, señado o disponible, con su mismo código;
- la seña (si no está aplicada a una venta): se puede volver a poner el auto como disponible.

Cada documento tiene su numeración propia (la entrega, una interna que no se imprime). Los datos de la empresa, los dos logos y el próximo número de cada documento se cargan en **Configuración**.

**Firma de la agencia:** en **Configuración → Firma de la agencia** se carga una imagen de la firma (foto o escaneo en birome sobre papel blanco, recortada) y, si se quiere, su aclaración (nombre y cargo). Desde ahí, el recibo de seña, el de venta y la declaración de entrega salen con la firma estampada sobre la línea "Firma <razón social>" y la aclaración completa; la línea del comprador queda en blanco. La garantía no tiene línea de la agencia y no cambia. Es una imagen de la firma, no una firma digital con certificado (Ley 25.506). Los documentos ya generados no cambian; con **Quitar firma** los próximos vuelven a salir en blanco.

### Documentación y carpeta del auto: firmados y papeles

La pestaña **Documentación** lista todos los autos: publicados, reservados, pausados y vendidos. Se busca por patente, marca, modelo, año, código, nombre o DNI del comprador, o número de recibo, y se filtra por estado o por los que tienen firmados pendientes. Cada auto abre su **Carpeta del auto** (también con el botón **Carpeta** de Publicaciones y Señas, o desde la ficha):

- **Documentos de la agencia:** los recibos y la entrega que genera el panel. Cada uno muestra si ya tiene su **copia firmada**; si no, el botón **Subir firmado** guarda el escaneo asociado a ese documento. Mientras falte, figura en **Inicio → Para completar**.
- **Papeles del auto (checklist):** título, cédula, 08, verificación policial, informe de dominio, libre deuda, VTV y DNI del titular. Cada uno muestra si está **cargado**, si **falta**, si está **vencido** o **por vencer** (30 días antes). Si alguno no aplica a ese auto (por ejemplo, la VTV de un 0 km), se marca **No corresponde**. La póliza de seguro y "Otro" van aparte, en **Otros papeles**.
- **Vencimientos:** la verificación, el informe de dominio, el libre deuda, la VTV y el seguro llevan la fecha de vencimiento que figura en el papel. Si hay varios (uno renovado), vale el que vence más tarde. **Inicio** avisa los vencidos y los que vencen en 30 días, y cuántos autos en venta tienen papeles faltantes; **Documentación** los filtra. Los vendidos no generan avisos.
- **Corregir:** cada papel se puede reclasificar (por ejemplo, un "Otro" que en realidad es la cédula), y se le carga o cambia la fecha de vencimiento y el detalle.
- **Subir desde la PC:** «Subir desde la PC…» o el botón **Subir** de cada papel del checklist; se suben uno o varios archivos.
- **Subir desde el celular:** «Subir desde el celular» muestra un **QR**. Con el celular conectado al mismo Wi-Fi que la PC, se escanea con la cámara, se elige qué papel es y se le saca una foto; llega directo a la carpeta del auto, ya achicada. El link vale **30 minutos** y solo sirve para subir papeles a ese auto: no deja ver ni borrar nada, y deja de servir si quien lo generó pierde el permiso de Documentos. Mientras haya un link vigente, el servidor abre un segundo puerto en la red local (el siguiente al del panel, 8788) que atiende únicamente esas subidas; cuando vencen todos, se cierra. La primera vez, Windows puede preguntar si Node.js puede usar la red: hay que tocar **Permitir** en redes privadas. Si el celular no conecta, revisá que esté en el mismo Wi-Fi (no en una red de invitados) y que la red de la PC sea privada.
- **Formatos:** PDF o fotos (JPG, PNG, WEBP), hasta 25 MB cada uno. Se reconocen por el contenido, no por el nombre.
- **Ver** es para todos los usuarios; **subir y eliminar** piden el permiso de Documentos. Eliminar no borra el archivo: pasa a `eliminados/` dentro de la carpeta del auto, con quién y cuándo.
- Un auto con documentos generados (aunque estén anulados) o con papeles en su carpeta no se puede eliminar: se pausa. Los vendidos conservan su carpeta.

Todo queda en `data/privado/carpetas/`, que no se sube a GitHub: **hay que incluirlo en las copias de seguridad** junto con el resto de `data/privado/`.

### Sumar otro documento

1. Copiá uno de `lib/tipos/` (por ejemplo `recibo-venta.js`) como `lib/tipos/<nombre>.js` y cambiá sus campos, sus hojas, cómo se completa la plantilla y sus reglas (cuándo se puede generar, qué pasa al generarlo y al anularlo).
2. Poné la plantilla en `plantillas/<nombre>.html`, con campos `{{asi}}`.
3. Agregalo a la lista `TIPOS` de `lib/documentos.js`.

El comprador, el vehículo, la empresa, la fecha, la numeración, la copia fija, la anulación y la vista previa ya funcionan para cualquier documento nuevo. El panel arma el formulario solo, con los campos que definas.

Las plantillas originales y los logos en alta calidad están en `docs/documentos/`. En `plantillas/` van las mismas plantillas sin cambios y los logos achicados a resolución de impresión, para que los documentos pesen menos.

## Permutas

La web tiene una sección de cotización ("¿Cuánto vale tu auto?"), a la que lleva el menú **Permutar**, y también el botón "Entregar mi auto en parte de pago" de cada auto. Es un formulario: la persona sube fotos de su auto (al menos 1, hasta 12), elige año y marca de una lista (o escribe la marca si no está, por ejemplo una moto), completa modelo y kilometraje (obligatorios), datos opcionales (versión, combustible, caja y detalles) y qué quiere hacer (permutarlo, vendérselo a la agencia o todavía no sabe; obligatorio). Si quiere permutar, puede elegir el auto del stock que le interesa.

**No pide nombre, WhatsApp ni email:** al enviar se abre WhatsApp con el resumen y la persona lo manda desde su número. El mensaje lleva un **código de cotización** (por ejemplo "cotización 38AE1C"); en la pestaña Permutas del panel se busca por ese código para ver las fotos y los datos. Las consultas anteriores a este cambio conservan el nombre y el teléfono que se cargaron.

- Las fotos se achican en el navegador antes de enviarse (lado mayor 1600 px), así suben rápido desde el celular.
- Cada consulta se guarda en **`data/privado/permutas/<fecha-hora-código>/`**: `consulta.json` y las fotos. Es privado como el resto de `data/privado/`: no se sube al repo y el servidor no lo sirve por URL.
- En el panel, la pestaña **Permutas** las muestra con sus fotos (las nuevas primero y con un contador en la pestaña), con un buscador por código. Desde ahí se cambia el estado (Nueva, Contactado, Cerrada) y se anotan la tasación o lo que se le ofreció; la respuesta se da en el chat de WhatsApp donde llegó el código. Eliminar la borra del todo, con sus fotos.
- Protección contra abuso: hasta 5 consultas por hora desde una misma conexión (con la sesión del panel iniciada no cuenta, para poder probar), solo imágenes de verdad (JPG, PNG o WebP) y un campo invisible que descarta los envíos de robots.

Al enviar, además de guardarse en el panel, se abre WhatsApp con un resumen de todo lo que completó la persona, para que la conversación siga por ahí.

**Importante:** para que las fotos lleguen al panel, la web la tiene que servir `server.js` (igual que el panel). Si `index.html` se abre con doble clic, o si la web se publica como sitio estático sin el servidor, igual se abre WhatsApp con el resumen y se le pide a la persona que mande las fotos por el chat.

## Pruebas

```
node --test
```

Corren contra una copia temporal de datos: no tocan `data/` ni `img/`.

## Otras variables del servidor

- `PORT`: puerto (por defecto 8787).
- `HOST`: por defecto `127.0.0.1`, solo accesible desde la misma PC. En un hosting, `0.0.0.0`.
