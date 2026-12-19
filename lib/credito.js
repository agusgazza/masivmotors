// Consulta crediticia en la Central de Deudores del BCRA (API pública, gratis y sin clave).
//
// Reglas de la agencia (los créditos son con banco):
//   - APTO: tiene deudas informadas en la Central de Deudores y en todas tiene situación 1 o 2.
//   - NO APTO: tiene situación 3, 4 o 5 en alguna entidad.
//   - SIN HISTORIAL: no tiene deudas actuales. La Central de Deudores solo informa deudas: no dice si la
//     persona cobra sueldo en blanco o tiene cuenta en un banco, así que no alcanza para descartarla. Se
//     busca también su historial de 24 meses, y la decisión queda para la agencia (recibo de sueldo, banco).
// Lo demás (cheques rechazados, situaciones malas en meses anteriores, refinanciaciones, juicios)
// se muestra como aviso y no cambia el resultado.
//
// Nada de esto se guarda: ni el documento consultado ni el resultado.
// Manual de la API: https://www.bcra.gob.ar/archivos/Catalogo/Content/files/pdf/central-deudores-v1.pdf
"use strict";

const BCRA_URL = "https://api.bcra.gob.ar/CentralDeDeudores/v1.0";
const SITUACIONES = { 1: "normal", 2: "riesgo bajo", 3: "riesgo medio", 4: "riesgo alto", 5: "irrecuperable" };
const SITUACION_MAXIMA_APTA = 2;

const error = (status, message) => Object.assign(new Error(message), { status });

// Dígito verificador de un CUIL/CUIT (10 primeros dígitos).
function digitoVerificador(diez) {
  const pesos = [5, 4, 3, 2, 7, 6, 5, 4, 3, 2];
  const suma = [...diez].reduce((s, d, i) => s + Number(d) * pesos[i], 0);
  const r = 11 - (suma % 11);
  return r === 11 ? 0 : r; // 10 = no válido con ese prefijo
}
const cuilValido = c => /^\d{11}$/.test(c) && digitoVerificador(c.slice(0, 10)) === Number(c[10]);

// Los CUIL posibles de un DNI: 20 (masculino) y 27 (femenino); si el dígito da 10, el prefijo pasa a 23.
function cuilsDesdeDni(dni) {
  const d = String(dni).padStart(8, "0");
  return [["20", 9], ["27", 4]].map(([prefijo, alternativo]) => {
    const dv = digitoVerificador(prefijo + d);
    return dv === 10 ? `23${d}${alternativo}` : `${prefijo}${d}${dv}`;
  });
}

// Acepta DNI (7 u 8 números) o CUIL/CUIT (11), con o sin puntos y guiones.
function cuilsAConsultar(documento) {
  const n = String(documento || "").replace(/[\s.\-]/g, "");
  if (/^\d{7,8}$/.test(n)) return { tipo: "DNI", documento: n, cuils: cuilsDesdeDni(n) };
  if (/^\d{11}$/.test(n)) {
    if (!cuilValido(n)) throw error(400, "Ese CUIL/CUIT no es válido: revisá los números.");
    return { tipo: "CUIL", documento: n, cuils: [n] };
  }
  throw error(400, "Escribí el DNI (7 u 8 números) o el CUIL/CUIT (11 números).");
}

const periodoLegible = p => (/^\d{6}$/.test(String(p)) ? `${String(p).slice(4)}/${String(p).slice(0, 4)}` : String(p || ""));
const pesos = milesDePesos => Math.round(Number(milesDePesos || 0) * 1000);
const fmtPesos = n => "$ " + Math.round(n).toLocaleString("es-AR");

// Aplica las reglas. deudas/historicas/cheques son las respuestas de la API (results), o null.
function evaluar(deudas, historicas = null, cheques = null) {
  const entidades = [];
  for (const per of (deudas && deudas.periodos) || [])
    for (const e of per.entidades || [])
      entidades.push({
        entidad: String(e.entidad || "").trim(), periodo: String(per.periodo || ""), situacion: Number(e.situacion) || 0,
        monto: pesos(e.monto), diasAtraso: Number(e.diasAtrasoPago) || 0,
        refinanciaciones: !!e.refinanciaciones, situacionJuridica: !!e.situacionJuridica,
        irrecuperableTecnica: !!e.irrecDisposicionTecnica, enRevision: !!e.enRevision, procesoJudicial: !!e.procesoJud,
      });
  entidades.sort((a, b) => b.situacion - a.situacion || b.monto - a.monto);

  const motivos = [], avisos = [];
  const peor = entidades.reduce((m, e) => Math.max(m, e.situacion), 0);
  let resultado;
  if (!entidades.length) {
    resultado = "sin-historial";
    motivos.push("Hoy no tiene deudas informadas en la Central de Deudores.");
  } else if (peor > SITUACION_MAXIMA_APTA) {
    resultado = "no-apto";
    for (const e of entidades.filter(x => x.situacion > SITUACION_MAXIMA_APTA))
      motivos.push(`Situación ${e.situacion} (${SITUACIONES[e.situacion] || "?"}) en ${e.entidad}${e.diasAtraso ? `, ${e.diasAtraso} días de atraso` : ""}.`);
  } else {
    resultado = "apto";
    motivos.push(`Bancarizado, con situación ${peor === 1 ? "1 (normal)" : "2 o mejor"} en ${entidades.length === 1 ? "su única deuda" : `las ${entidades.length} entidades donde tiene deuda`}.`);
  }

  // Avisos: no cambian el resultado, pero el banco los puede mirar.
  for (const e of entidades) {
    const marcas = [e.situacionJuridica && "concurso, quiebra o gestión judicial", e.irrecuperableTecnica && "irrecuperable por disposición técnica",
      e.procesoJudicial && "información en proceso judicial", e.enRevision && "información en revisión", e.refinanciaciones && "refinanciación"].filter(Boolean);
    if (marcas.length) avisos.push(`${e.entidad}: ${marcas.join(", ")}.`);
  }
  if (historicas && historicas.periodos) {
    // Peor situación en los 12 meses hasta el último período informado.
    const mes = p => Number(String(p).slice(0, 4)) * 12 + Number(String(p).slice(4, 6));
    const ultimo = historicas.periodos.reduce((m, p) => Math.max(m, mes(p.periodo) || 0), 0);
    const recientes = historicas.periodos.filter(p => ultimo - mes(p.periodo) < 12);
    let peorPasada = null;
    for (const per of recientes) for (const e of per.entidades || [])
      if (Number(e.situacion) > SITUACION_MAXIMA_APTA && (!peorPasada || Number(e.situacion) > peorPasada.situacion))
        peorPasada = { situacion: Number(e.situacion), entidad: String(e.entidad || "").trim(), periodo: per.periodo };
    if (peorPasada) avisos.push(`En los últimos 12 meses tuvo situación ${peorPasada.situacion} en ${peorPasada.entidad} (${periodoLegible(peorPasada.periodo)}).`);
  }
  let chequesSinPagar = 0, montoChequesSinPagar = 0;
  for (const c of (cheques && cheques.causales) || [])
    for (const ent of c.entidades || [])
      for (const d of ent.detalle || [])
        if (!d.fechaPago) { chequesSinPagar++; montoChequesSinPagar += Number(d.monto) || 0; }
  if (chequesSinPagar) avisos.push(`${chequesSinPagar === 1 ? "Tiene 1 cheque rechazado sin pagar" : `Tiene ${chequesSinPagar} cheques rechazados sin pagar`} (${fmtPesos(montoChequesSinPagar)}).`);

  const periodo = entidades.reduce((m, e) => (e.periodo > m ? e.periodo : m), "");
  return {
    resultado, motivos, avisos, peorSituacion: peor || null,
    deudaTotal: entidades.reduce((s, e) => s + e.monto, 0),
    periodo: periodoLegible(periodo),
    entidades: entidades.map(e => ({ ...e, periodo: periodoLegible(e.periodo), situacionNombre: SITUACIONES[e.situacion] || "" })),
    chequesSinPagar,
  };
}

function crearCredito({ base = BCRA_URL, fetchFn = globalThis.fetch } = {}) {
  // Devuelve results, o null si el BCRA no tiene datos (404).
  async function pedir(ruta) {
    let r;
    try { r = await fetchFn(`${base}/${ruta}`, { headers: { Accept: "application/json" }, signal: AbortSignal.timeout(15000) }); }
    catch { throw error(502, "No se pudo conectar con el BCRA. Revisá la conexión a internet y probá de nuevo en unos minutos."); }
    if (r.status === 404) return null;
    if (r.status === 429) throw error(503, "El BCRA está limitando las consultas. Probá de nuevo en unos minutos.");
    if (!r.ok) throw error(502, `El BCRA no respondió bien (error ${r.status}). Probá de nuevo en unos minutos.`);
    try { return (await r.json()).results || null; } catch { throw error(502, "El BCRA respondió algo que no se pudo leer. Probá de nuevo en unos minutos."); }
  }
  // Historial y cheques son avisos: si fallan, la consulta sigue.
  const opcional = ruta => pedir(ruta).then(r => ({ ok: true, r }), () => ({ ok: false, r: null }));

  async function consultar(documento) {
    const { tipo, documento: doc, cuils } = cuilsAConsultar(documento);
    const encontrados = [];
    for (const cuil of cuils) { const d = await pedir(`Deudas/${cuil}`); if (d) encontrados.push({ cuil, d }); }
    const personas = [];
    for (const { cuil, d } of encontrados) {
      const [h, c] = await Promise.all([opcional(`Deudas/Historicas/${cuil}`), opcional(`Deudas/ChequesRechazados/${cuil}`)]);
      const ev = evaluar(d, h.r, c.r);
      if (!h.ok || !c.ok) ev.avisos.push("No se pudo consultar el historial o los cheques rechazados; el resultado se basa en las deudas actuales.");
      personas.push({ cuil, nombre: String(d.denominacion || "").trim(), ...ev });
    }
    // Sin deudas actuales: se busca si tuvo en los últimos 24 meses (y cómo las pagó).
    if (!personas.length) {
      for (const cuil of cuils) {
        const h = await opcional(`Deudas/Historicas/${cuil}`);
        if (!h.ok || !h.r || !(h.r.periodos || []).length) continue;
        const ev = evaluar(null, h.r, null);
        ev.motivos = ["Hoy no tiene deudas, pero tuvo en los últimos 24 meses: ya las canceló."];
        personas.push({ cuil, nombre: String(h.r.denominacion || "").trim(), ...ev });
      }
    }
    const res = { tipo, documento: doc, consultados: cuils, consultadoEl: new Date().toISOString(), personas };
    if (!personas.length) {
      res.resultado = "sin-historial";
      res.motivos = [`No figura en la Central de Deudores${tipo === "DNI" ? ` (se buscaron los CUIL ${cuils.join(" y ")})` : ""}: no tiene deudas con bancos, tarjetas ni financieras, ni hoy ni en los últimos 24 meses.`];
      res.avisos = tipo === "DNI" ? ["Si el cliente tiene un CUIL con otro prefijo (por ejemplo 24), consultá con el CUIL completo."] : [];
    } else {
      // Si hay dos personas con ese número, se toma la peor: no apto > sin historial > apto.
      const r = personas.map(p => p.resultado);
      res.resultado = r.includes("no-apto") ? "no-apto" : r.includes("sin-historial") ? "sin-historial" : "apto";
    }
    if (res.resultado === "sin-historial")
      res.guia = "Que no tenga deudas no lo descarta: el BCRA no informa sueldos ni cuentas. Si cobra en blanco, pedile el último recibo de sueldo y consultá en el banco donde cobra: suelen dar crédito a sus clientes aunque no tengan historial.";
    return res;
  }
  return { consultar };
}

module.exports = { crearCredito, evaluar, cuilsDesdeDni, cuilValido, cuilsAConsultar, digitoVerificador };
