// Recibo de seña. Cada tipo de documento (recibo de venta, indemnidad, garantía...) es un archivo como
// este en lib/tipos/, más su plantilla en plantillas/, y se registra en lib/documentos.js (TIPOS).
//
// Lo común a todos (vehículo, comprador, empresa, número, fecha y ejemplar) lo arma lib/documentos.js.
// Acá solo va lo propio del recibo de seña: sus campos, sus reglas y cómo se completan en la plantilla.
"use strict";
const { montoEnLetras, miles } = require("../letras");

const fechaCorta = iso => iso ? iso.split("-").reverse().join("/") : ""; // 2026-12-16 -> 16/12/2026

module.exports = {
  id: "recibo-sena",
  nombre: "Recibo de seña",
  plantilla: "recibo-sena.html",   // en plantillas/
  campoNumero: "numero_recibo",    // cómo se llama el número en la plantilla
  estadoAuto: "senado",            // al generarlo, el auto queda señado (en la web: "Reservado")
  pideDominio: true,               // si el auto no tiene patente cargada, la pide el formulario

  // Campos de la operación. Tipos: moneda, monto, fecha, texto, texto-largo.
  campos: [
    { id: "moneda", etiqueta: "Moneda", tipo: "moneda", requerido: true },
    { id: "precio_total", etiqueta: "Precio pactado", tipo: "monto", requerido: true, ayuda: "El precio negociado con el comprador, no el de referencia." },
    { id: "monto_sena", etiqueta: "Monto de la seña", tipo: "monto", requerido: true },
    { id: "fecha_transferencia", etiqueta: "Fecha de transferencia acordada", tipo: "fecha" },
    { id: "observaciones", etiqueta: "Observaciones", tipo: "texto-largo", max: 280, lineas: 4 },
  ],

  validar(op) {
    const errores = [];
    if (op.precio_total && op.monto_sena && op.monto_sena >= op.precio_total) errores.push("La seña tiene que ser menor que el precio pactado.");
    return errores;
  },

  // Campos de la plantilla propios del recibo.
  datos(op) {
    return {
      moneda: op.moneda,
      monto_sena: miles(op.monto_sena),
      monto_sena_letras: montoEnLetras(op.monto_sena, op.moneda),
      precio_total: miles(op.precio_total),
      precio_total_letras: montoEnLetras(op.precio_total, op.moneda),
      saldo: miles(op.precio_total - op.monto_sena),
      fecha_transferencia: fechaCorta(op.fecha_transferencia),
      observaciones: op.observaciones,
    };
  },

  // Una línea para la lista de documentos del auto.
  resumen: op => `Seña ${op.moneda} ${miles(op.monto_sena)} sobre ${op.moneda} ${miles(op.precio_total)}`,
};
