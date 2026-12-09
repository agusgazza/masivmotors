# Template: recibo de seña

Archivos:

- `recibo-sena-template.html`: el template. Hoja A4, una página, con las tipografías embebidas (se ve igual sin internet). Los campos van entre llaves dobles, por ejemplo `{{comprador_nombre}}`. La lista completa está en un comentario al principio del archivo.
- `datos-ejemplo.json`: un ejemplo de todos los campos, con datos inventados.
- `recibo-sena-ejemplo.pdf`: cómo queda completo.
- `logo-escudo.png`: el escudo recortado del recibo escaneado. Si la agencia tiene el logo original en buena calidad, reemplazarlo.

## Para automatizarlo (instrucciones para Claude Code)

1. Completar el template reemplazando cada `{{campo}}` con los datos de la seña. Escapar `&`, `<` y `>` en los valores que vienen del usuario.
2. `logo_src` admite una URL o un data URI (`data:image/png;base64,...`).
3. Calcular en el sistema, no a mano:
   - `saldo` = precio total - seña, con separador de miles con punto.
   - `monto_sena_letras` y `precio_total_letras`: el monto en letras según la moneda ("doscientos dólares estadounidenses" o "doscientos mil pesos").
   - `numero_recibo`: correlativo, sin repetir.
   - `fecha_dia`, `fecha_mes` (en letras), `fecha_anio`: la fecha del día.
4. Convertir a PDF con Chrome headless (Puppeteer o Playwright): `page.pdf({ format: 'A4', printBackground: true, preferCSSPageSize: true })`.
5. Para original y duplicado, generar dos páginas cambiando `ejemplar`.
6. Al generar la seña: guardar el PDF en la carpeta del auto y pasar el auto a estado "Señado".

## Antes de usarlo

Los textos legales son los mismos del recibo actual de la agencia. Si se les cambia algo, que lo revise un abogado o el gestor.
