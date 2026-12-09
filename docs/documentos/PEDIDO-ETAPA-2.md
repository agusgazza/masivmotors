# Pedido para Claude Code, etapa 2: venta y entrega

## Contexto

La etapa 1 ya está hecha: patente y precio privados, compradores guardados por DNI, numeración y recibo de seña desde la ficha del auto. Ahora sumamos los documentos que siguen a la seña, con el mismo esquema.

En esta carpeta (`docs/documentos/`) están:

- Cuatro templates con el mismo diseño: `recibo-sena-template.html`, `recibo-venta-template.html`, `indemnidad-entrega-template.html` y `garantia-template.html`. La lista de campos de cada uno está en un comentario al principio del archivo.
- Un PDF de ejemplo de cada uno (`*-ejemplo.pdf`).
- Los logos originales en alta calidad: `logo-armar-group.png` (escudo) y `logo-masiv-motors.png`.
- `datos-ejemplo.json` con todos los campos (datos de compradores inventados).

Los textos legales son los que usa hoy la agencia, con dos errores de tipeo corregidos ("IMDEMNIDAD" por "INDEMNIDAD" y "de un mismo tener" por "de un mismo tenor"). No modifiques ningún texto legal.

**Antes de escribir código:** proponeme un plan con los archivos que vas a tocar y esperá mi OK.

## 0. Actualizar el recibo de seña

- Reemplazar la plantilla de seña actual por `docs/documentos/recibo-sena-template.html`. Usa los logos reales y suma una franja con los colores de la marca.
- Cambios de campos: `logo_src` pasa a ser dos campos, `logo_grupo_src` (escudo) y `logo_marca_src` (logo de Masiv Motors). Se suma `empresa_instagram`.
- En "Datos de la empresa", sumar `empresa_instagram` y `lugar_firma` (por defecto: "Avenida La Plata 1365, Parque Chacabuco (CABA)").
- Los recibos ya generados no cambian: se reimprimen con la copia que se guardó.

## 1. Recibo de venta

- Botón "Generar recibo de venta" en la ficha del auto.
- Si el auto tiene una seña vigente, precompletar comprador y moneda desde esa seña, y mostrar el saldo pendiente como ayuda. El monto arranca vacío: lo completa la persona.
- Si no hubo seña, se carga el comprador como en la seña (buscando primero por DNI).
- Campos manuales: moneda, monto pagado y observaciones (opcional).
- Numeración propia y correlativa para los recibos de venta, separada de la de seña. El primer número se configura en "Datos de la empresa".
- Al generar:
  - El auto pasa a "Vendido" y deja de mostrarse en la web pública.
  - La seña vigente queda marcada como "aplicada".
  - Se guarda la copia fija del recibo, como en la seña.
- Original y duplicado, como en la seña.

## 2. Documentos de entrega

- Botón "Generar documentos de entrega" en la ficha de un auto vendido.
- Genera un solo documento para imprimir con:
  - La declaración de indemnidad dos veces: "Ejemplar 1 de 2" y "Ejemplar 2 de 2" (su texto dice que se firman dos ejemplares).
  - La garantía del automotor.
- Datos a cargar, todos precompletados y editables:
  - Fecha y hora de entrega: las del momento.
  - Provincia del comprador: si falta, se pide una vez y se guarda en el comprador.
  - Versión del auto para la garantía: por defecto, el modelo.
- Todo lo demás sale del auto, del comprador del recibo de venta y de los datos de la empresa.
- Al generar, se guarda en el auto la fecha de entrega y la fecha de vencimiento de la garantía: entrega más 90 días corridos.
- Se guarda la copia fija, como en los recibos.

## 3. Garantías en el panel

- En la ficha del auto: estado de la garantía ("Vigente hasta dd/mm/aaaa" o "Vencida").
- Una vista "Garantías vigentes" con auto, comprador, fecha de entrega y vencimiento, ordenada por la que vence primero.

## 4. Compradores

- Sumar el campo `provincia`.

## Pruebas que espero

- Vencimiento de la garantía: 90 días corridos, incluyendo casos que cruzan fin de año y febrero (con año bisiesto).
- Documentos de entrega: tres páginas en total (dos ejemplares de la declaración y la garantía), cada una en su hoja.
- Numeración de venta independiente de la de seña, sin duplicados con dos generaciones simultáneas.
- Precompletado desde la seña vigente; y sin seña, búsqueda por DNI.
- Un auto vendido no aparece en la web pública ni en `data/cars.js`, o aparece sin datos privados si decidís mantenerlo (proponémelo).
- Los recibos de seña generados antes de este cambio se reimprimen igual que antes.
