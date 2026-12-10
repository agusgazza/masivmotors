// Números de WhatsApp argentinos en el formato que usa wa.me: 54 + 9 + código de área + número,
// sin el 0 del código de área ni el 15 de los celulares. Ej.: "011 15 3919-5883" -> "5491139195883".
"use strict";

function normalizar(tel) {
  let d = String(tel == null ? "" : tel).replace(/\D/g, "").replace(/^00/, "");
  if (d.startsWith("54")) { d = d.slice(2); if (d.startsWith("9")) d = d.slice(1); }
  d = d.replace(/^0/, "");
  // Con el 15 son 12 dígitos: código de área (2 a 4) + 15 + número.
  if (d.length === 12) for (const k of [2, 3, 4]) if (d.substr(k, 2) === "15") { d = d.slice(0, k) + d.slice(k + 2); break; }
  return d.length === 10 ? "549" + d : null;
}

module.exports = { normalizar };
