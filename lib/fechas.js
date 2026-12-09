// Fechas en hora argentina, sin depender de la zona horaria de la PC.
"use strict";

const MESES = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];
const ZONA = "America/Argentina/Buenos_Aires";

function partes(d) {
  const p = {};
  for (const x of new Intl.DateTimeFormat("en-US", { timeZone: ZONA, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(d)) p[x.type] = x.value;
  return p;
}

// {dia: "9", mes: "diciembre", anio: "2026", iso: "2026-12-09", hora: "16:30"}
function ahoraArgentina(d = new Date()) {
  const p = partes(d);
  return { dia: String(+p.day), mes: MESES[+p.month - 1], anio: p.year, iso: `${p.year}-${p.month}-${p.day}`, hora: `${p.hour}:${p.minute}` };
}

// "2026-12-09" -> {dia: "9", mes: "diciembre", anio: "2026", iso}
function fechaDesdeIso(iso) {
  const [a, m, d] = iso.split("-");
  return { dia: String(+d), mes: MESES[+m - 1], anio: a, iso };
}

// Días corridos sobre una fecha "aaaa-mm-dd" (cruza meses, años y febrero bisiesto).
function sumarDias(iso, dias) {
  const [a, m, d] = iso.split("-").map(Number);
  return new Date(Date.UTC(a, m - 1, d + dias)).toISOString().slice(0, 10);
}

// "2026-12-09" -> "09/12/2026"
const fechaCorta = iso => iso ? iso.slice(0, 10).split("-").reverse().join("/") : "";

module.exports = { MESES, ahoraArgentina, fechaDesdeIso, sumarDias, fechaCorta };
