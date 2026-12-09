// Montos en letras y formatos numéricos para los documentos (recibos, etc.).
// montoEnLetras(5000000, "$")   -> "cinco millones de pesos"
// montoEnLetras(200, "US$")     -> "doscientos dólares estadounidenses"
"use strict";

const UNIDADES = ["cero", "uno", "dos", "tres", "cuatro", "cinco", "seis", "siete", "ocho", "nueve",
  "diez", "once", "doce", "trece", "catorce", "quince", "dieciséis", "diecisiete", "dieciocho", "diecinueve",
  "veinte", "veintiuno", "veintidós", "veintitrés", "veinticuatro", "veinticinco", "veintiséis", "veintisiete", "veintiocho", "veintinueve"];
const DECENAS = ["", "", "", "treinta", "cuarenta", "cincuenta", "sesenta", "setenta", "ochenta", "noventa"];
const CENTENAS = ["", "ciento", "doscientos", "trescientos", "cuatrocientos", "quinientos", "seiscientos", "setecientos", "ochocientos", "novecientos"];

const MONEDAS = {
  "$": { singular: "peso", plural: "pesos" },
  "US$": { singular: "dólar estadounidense", plural: "dólares estadounidenses" },
};

function hasta999(n) {
  if (n === 100) return "cien";
  const partes = [];
  const c = Math.floor(n / 100), r = n % 100;
  if (c) partes.push(CENTENAS[c]);
  if (r) {
    if (r < 30) partes.push(UNIDADES[r]);
    else {
      const d = Math.floor(r / 10), u = r % 10;
      partes.push(u ? `${DECENAS[d]} y ${UNIDADES[u]}` : DECENAS[d]);
    }
  }
  return partes.join(" ");
}

// Delante de un sustantivo masculino ("mil", "millones", "pesos") "uno" pasa a "un" y "veintiuno" a "veintiún".
const apocope = s => s.replace(/veintiuno$/, "veintiún").replace(/(^|\s)uno$/, "$1un");

function bajoMillon(n) { // 1..999.999
  const miles = Math.floor(n / 1000), resto = n % 1000, partes = [];
  if (miles) partes.push(miles === 1 ? "mil" : apocope(hasta999(miles)) + " mil");
  if (resto) partes.push(hasta999(resto));
  return partes.join(" ");
}

// Entero de 0 a 999.999.999.999 en letras, en la forma que va delante del nombre de la moneda.
function numeroEnLetras(n) {
  if (!Number.isSafeInteger(n) || n < 0 || n >= 1e12) throw new RangeError("Monto fuera de rango: " + n);
  if (n === 0) return "cero";
  const millones = Math.floor(n / 1e6), resto = n % 1e6, partes = [];
  if (millones) partes.push(millones === 1 ? "un millón" : apocope(bajoMillon(millones)) + " millones");
  if (resto) partes.push(bajoMillon(resto));
  return apocope(partes.join(" "));
}

function montoEnLetras(n, moneda) {
  const m = MONEDAS[moneda];
  if (!m) throw new Error("Moneda desconocida: " + moneda);
  if (n === 1) return "un " + m.singular;
  const de = n >= 1e6 && n % 1e6 === 0 ? "de " : ""; // "cinco millones de pesos", pero "un millón doscientos mil pesos"
  return `${numeroEnLetras(n)} ${de}${m.plural}`;
}

// 25300000 -> "25.300.000"
const miles = n => String(Math.trunc(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ".");

// "30123456" -> "30.123.456"
const formatoDni = dni => miles(Number(dni));

module.exports = { numeroEnLetras, montoEnLetras, miles, formatoDni, MONEDAS };
