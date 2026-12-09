// Búsqueda de localidades argentinas para autocompletar el formulario del comprador.
// Usa lib/localidades.json (datos oficiales de Georef, ver herramientas/actualizar-localidades.js):
// funciona sin internet y no depende de que la API de Georef esté en línea.
"use strict";
const fs = require("fs");
const path = require("path");

// Sin acentos ni mayúsculas: "Córdoba" y "cordoba" son lo mismo.
const normalizar = s => String(s).normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9ñ]+/g, " ").trim();

// Ante nombres iguales, primero las de la zona de la agencia.
const CERCANAS = ["Ciudad Autónoma de Buenos Aires", "Buenos Aires"];

let indice = null;
function cargar() {
  if (indice) return indice;
  const datos = JSON.parse(fs.readFileSync(path.join(__dirname, "localidades.json"), "utf8"));
  indice = datos.localidades.map(([nombre, p, departamento]) => {
    const n = normalizar(nombre);
    return { nombre, provincia: datos.provincias[p], departamento, n, palabras: n.split(" ") };
  });
  return indice;
}

function buscar(texto, max = 8) {
  const q = normalizar(texto);
  if (q.length < 2) return [];
  const qPalabras = q.split(" ");
  const encontrados = [];
  for (const l of cargar()) {
    let puntaje;
    if (l.n === q) puntaje = 0;                                                    // igual
    else if (l.n.startsWith(q)) puntaje = 1;                                       // empieza igual
    else if (qPalabras.every(w => l.palabras.some(p => p.startsWith(w)))) puntaje = 2; // cada palabra empieza alguna
    else if (q.length >= 4 && l.n.includes(q)) puntaje = 3;                        // está en el medio (con 4 letras o más, para no llenar de ruido)
    else continue;
    encontrados.push({ l, puntaje, cerca: CERCANAS.includes(l.provincia) ? 0 : 1 });
  }
  encontrados.sort((a, b) => a.puntaje - b.puntaje || a.cerca - b.cerca || a.l.nombre.length - b.l.nombre.length || a.l.nombre.localeCompare(b.l.nombre, "es"));
  return encontrados.slice(0, max).map(({ l }) => ({ nombre: l.nombre, provincia: l.provincia, departamento: l.departamento }));
}

module.exports = { buscar, normalizar };
