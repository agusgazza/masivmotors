// Recibo de seña. Cada tipo de documento es un archivo como este en lib/tipos/, más sus plantillas en
// plantillas/, y se registra en lib/documentos.js (TIPOS).
//
// Lo común a todos (vehículo, comprador, empresa, número, fecha, copia fija y anulación) lo resuelve
// lib/documentos.js. Acá va solo lo propio: los campos, las hojas, cómo se completa la plantilla y
// las reglas. `ctx` (ver `contexto` en lib/documentos.js) da el auto, sus documentos y cómo cambiarlos.
"use strict";
const { montoEnLetras, miles } = require("../letras");
const { fechaCorta } = require("../fechas");

module.exports = {
  id: "recibo-sena",
  nombre: "Recibo de seña",
  campoNumero: "numero_recibo",  // cómo se llama el número en la plantilla
  pideDominio: true,             // si el auto no tiene patente cargada, la pide el formulario
  conDuplicado: true,            // opción de imprimir también el duplicado
  opcionLiberar: true,           // al anular, ofrece volver a poner el auto como disponible

  // Campos de la operación. Tipos: moneda, monto, fecha, hora, texto, texto-largo.
  campos: [
    { id: "moneda", etiqueta: "Moneda", tipo: "moneda", requerido: true },
    { id: "precio_total", etiqueta: "Precio pactado", tipo: "monto", requerido: true, ayuda: "El precio negociado con el comprador, no el de referencia." },
    { id: "monto_sena", etiqueta: "Monto de la seña", tipo: "monto", requerido: true },
    { id: "fecha_transferencia", etiqueta: "Fecha de transferencia acordada", tipo: "fecha" },
    { id: "observaciones", etiqueta: "Observaciones", tipo: "texto-largo", max: 280, lineas: 4 },
  ],

  hojas: leido => (leido.duplicado ? ["Original", "Duplicado"] : ["Original"]).map(ejemplar => ({ plantilla: "recibo-sena.html", ejemplar })),

  // En qué autos aparece el botón, y si hay algo que impida generarlo.
  visible: ctx => !ctx.auto.vendido,
  bloqueo(ctx) {
    if (ctx.auto.vendido) return "El auto ya está vendido.";
    const s = ctx.vigente("recibo-sena");
    if (s) return `Este auto ya tiene la seña N.º ${s.numero} vigente. Para hacer otra, primero anulá esa.`;
    return null;
  },

  prellenar(ctx) {
    const ref = ctx.auto.precio;
    return {
      operacion: { moneda: ref ? ref.moneda : "$" },
      ayudas: ref ? { precio_total: `Precio de referencia: ${ref.moneda} ${miles(ref.monto)}` } : {},
    };
  },

  validar(op) {
    const errores = [];
    if (op.precio_total && op.monto_sena && op.monto_sena >= op.precio_total) errores.push("La seña tiene que ser menor que el precio pactado.");
    return errores;
  },

  // Campos de la plantilla propios del recibo.
  datos: op => ({
    moneda: op.moneda,
    monto_sena: miles(op.monto_sena),
    monto_sena_letras: montoEnLetras(op.monto_sena, op.moneda),
    precio_total: miles(op.precio_total),
    precio_total_letras: montoEnLetras(op.precio_total, op.moneda),
    saldo: miles(op.precio_total - op.monto_sena),
    fecha_transferencia: fechaCorta(op.fecha_transferencia),
    observaciones: op.observaciones,
  }),

  // Una línea para la lista de documentos del auto.
  resumen: op => `Seña ${op.moneda} ${miles(op.monto_sena)} sobre ${op.moneda} ${miles(op.precio_total)}`,

  alGenerar(doc, ctx) { ctx.setEstado("senado"); },

  bloqueoAnular(doc) {
    if (doc.estado === "aplicada") return `Esta seña está aplicada a la venta N.º ${doc.aplicadaEn.numero}. Para anularla, primero anulá esa venta.`;
    return null;
  },
  alAnular(doc, ctx, { liberarAuto }) {
    if (liberarAuto && ctx.auto.estado === "senado" && !ctx.vigente("recibo-sena")) { ctx.setEstado("disponible"); return { liberado: true }; }
    return { liberado: false };
  },
};
