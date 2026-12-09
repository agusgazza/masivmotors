// Documentos de entrega: la declaración de indemnidad (dos ejemplares, como dice su texto) y la
// garantía del automotor, en un solo documento de tres hojas. Solo para autos vendidos.
// No lleva número impreso: el número es interno, para guardarlo, reimprimirlo o anularlo.
"use strict";
const { ahoraArgentina, fechaDesdeIso, sumarDias, fechaCorta } = require("../fechas");

const DIAS_GARANTIA = 90;
const vencimiento = fechaEntrega => sumarDias(fechaEntrega, DIAS_GARANTIA);

module.exports = {
  id: "entrega",
  nombre: "Documentos de entrega",
  numeroInterno: true,
  pideDominio: true,
  compradorRequiere: ["provincia"], // la declaración la pide; si el comprador no la tiene, se carga acá y se guarda

  campos: [
    { id: "fecha_entrega", etiqueta: "Fecha de entrega", tipo: "fecha", requerido: true },
    { id: "hora_entrega", etiqueta: "Hora de entrega", tipo: "hora", requerido: true },
    { id: "version", etiqueta: "Versión del auto (para la garantía)", tipo: "texto", max: 70, requerido: true },
  ],

  hojas: () => [
    { plantilla: "indemnidad-entrega.html", ejemplar: "Ejemplar 1 de 2" },
    { plantilla: "indemnidad-entrega.html", ejemplar: "Ejemplar 2 de 2" },
    { plantilla: "garantia.html", ejemplar: "Garantía" },
  ],

  // La fecha de los documentos es la de la entrega (no la del día en que se imprimen).
  fecha: op => fechaDesdeIso(op.fecha_entrega),

  visible: ctx => !!ctx.auto.vendido,
  bloqueo(ctx) {
    if (!ctx.auto.vendido) return "Los documentos de entrega son para autos vendidos.";
    if (!ctx.vigente("recibo-venta")) return "Este auto no tiene un recibo de venta vigente.";
    if (ctx.vigente("entrega")) return "Este auto ya tiene documentos de entrega vigentes. Para hacer otros, primero anulá esos.";
    return null;
  },

  // Comprador del recibo de venta (con las correcciones que se hayan guardado), fecha y hora del momento.
  prellenar(ctx) {
    const venta = ctx.leer("recibo-venta", ctx.vigente("recibo-venta").numero);
    const ahora = ahoraArgentina();
    return {
      comprador: venta.comprador,
      operacion: { fecha_entrega: ahora.iso, hora_entrega: ahora.hora, version: [ctx.auto.model, ctx.auto.ver].filter(Boolean).join(" ") },
      avisos: [`Comprador del recibo de venta N.º ${venta.numero}. Si corregís algún dato, se guarda en el comprador (los documentos ya generados no cambian).`],
    };
  },

  datos: op => ({
    hora_entrega: op.hora_entrega,
    fecha_entrega: fechaCorta(op.fecha_entrega),
    fecha_vencimiento: fechaCorta(vencimiento(op.fecha_entrega)),
    vehiculo_version: op.version,
  }),

  resumen: op => `Entregado el ${fechaCorta(op.fecha_entrega)} a las ${op.hora_entrega} · garantía hasta ${fechaCorta(vencimiento(op.fecha_entrega))}`,

  // Queda guardado en el auto: la fecha de entrega y hasta cuándo vale la garantía.
  alGenerar(doc, ctx) {
    ctx.guardarPrivado({ entrega: { documento: doc.numero, fecha: doc.operacion.fecha_entrega, hora: doc.operacion.hora_entrega, garantiaHasta: vencimiento(doc.operacion.fecha_entrega) } });
  },
  alAnular(doc, ctx) {
    if (ctx.auto.entrega && ctx.auto.entrega.documento === doc.numero) ctx.guardarPrivado({ entrega: null });
    return {};
  },

  DIAS_GARANTIA, vencimiento,
};
