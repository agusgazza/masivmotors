// Recibo de venta. Si el auto tiene la seña vigente, toma de ahí el comprador y la moneda, y al generarse
// la deja "aplicada". El auto pasa a "Vendido" y sale de la web pública.
"use strict";
const { montoEnLetras, miles } = require("../letras");

module.exports = {
  id: "recibo-venta",
  nombre: "Recibo de venta",
  campoNumero: "numero_recibo",
  pideDominio: true,
  conDuplicado: true,

  campos: [
    { id: "moneda", etiqueta: "Moneda", tipo: "moneda", requerido: true },
    { id: "monto", etiqueta: "Monto pagado", tipo: "monto", requerido: true },
    { id: "observaciones", etiqueta: "Observaciones", tipo: "texto-largo", max: 400, lineas: 6 },
  ],

  hojas: leido => (leido.duplicado ? ["Original", "Duplicado"] : ["Original"]).map(ejemplar => ({ plantilla: "recibo-venta.html", ejemplar })),

  visible: ctx => !ctx.auto.vendido,
  bloqueo: ctx => ctx.auto.vendido ? "El auto ya está vendido." : null,

  prellenar(ctx) {
    const s = ctx.vigente("recibo-sena");
    if (!s) return { avisos: ["Este auto no tiene seña vigente: cargá el comprador, empezando por el DNI."] };
    const sena = ctx.leer("recibo-sena", s.numero), op = sena.operacion;
    return {
      comprador: sena.comprador,
      operacion: { moneda: op.moneda },
      ayudas: { monto: `Saldo pendiente según la seña N.º ${s.numero}: ${op.moneda} ${miles(op.precio_total - op.monto_sena)}` },
      avisos: [`Se va a aplicar la seña N.º ${s.numero} (${op.moneda} ${miles(op.monto_sena)}, de ${sena.comprador.nombre}).`],
    };
  },

  datos: op => ({ moneda: op.moneda, monto: miles(op.monto), monto_letras: montoEnLetras(op.monto, op.moneda), observaciones: op.observaciones }),

  resumen: op => `Pago ${op.moneda} ${miles(op.monto)}`,

  alGenerar(doc, ctx) {
    const s = ctx.vigente("recibo-sena");
    if (s) {
      ctx.marcar("recibo-sena", s.numero, { estado: "aplicada", aplicadaEn: { tipo: "recibo-venta", numero: doc.numero, fecha: doc.creado } });
      doc.sena = s.numero;
    }
    ctx.setEstado("vendido");
  },

  bloqueoAnular(doc, ctx) {
    const e = ctx.vigente("entrega");
    if (e) return "Este auto tiene documentos de entrega vigentes. Para anular la venta, primero anulá la entrega.";
    return null;
  },
  // La seña vuelve a estar vigente y el auto vuelve a la web (señado, o disponible si no había seña), con su mismo código.
  alAnular(doc, ctx) {
    let estado = "disponible";
    if (doc.sena) {
      const sena = ctx.leer("recibo-sena", doc.sena);
      if (sena.estado === "aplicada") { ctx.marcar("recibo-sena", doc.sena, { estado: "vigente", aplicadaEn: null }); estado = "senado"; }
    }
    ctx.setEstado(estado);
    return { estadoAuto: estado };
  },
};
