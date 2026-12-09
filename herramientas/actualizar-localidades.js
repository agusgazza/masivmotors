// Actualiza lib/localidades.json con las localidades oficiales de Georef (Estado argentino: INDEC / IGN).
//
//   node herramientas/actualizar-localidades.js            descarga los datos de infra.datos.gob.ar
//   node herramientas/actualizar-localidades.js archivo    usa un localidades.json ya descargado
//
// El panel busca en ese archivo, así que las sugerencias funcionan sin internet y aunque la API de Georef esté caída.
"use strict";
const fs = require("fs");
const path = require("path");
const { PROVINCIAS } = require("../lib/documentos");

const URL_GEOREF = "https://infra.datos.gob.ar/georef/localidades.json";
const DESTINO = path.join(__dirname, "..", "lib", "localidades.json");

// Georef usa el nombre completo de Tierra del Fuego; el panel, el corto.
const provinciaCorta = nombre => PROVINCIAS.find(p => nombre === p || nombre.startsWith(p + ",")) || null;

(async () => {
  const archivo = process.argv[2];
  const datos = archivo ? JSON.parse(fs.readFileSync(archivo, "utf8")) : await (await fetch(URL_GEOREF, { signal: AbortSignal.timeout(60000) })).json();
  const vistas = new Set(), filas = [];
  for (const l of datos.localidades) {
    const provincia = provinciaCorta(l.provincia.nombre);
    if (!provincia) throw new Error("Provincia desconocida: " + l.provincia.nombre);
    const departamento = (l.departamento && l.departamento.nombre) || "";
    const clave = `${l.nombre}|${departamento}|${provincia}`;
    if (vistas.has(clave)) continue; // Georef repite algunas localidades (mismo nombre, mismo partido)
    vistas.add(clave);
    filas.push([l.nombre, PROVINCIAS.indexOf(provincia), departamento]);
  }
  // En CABA Georef tiene los barrios; muchos compradores ponen "CABA" como localidad.
  filas.push(["CABA", PROVINCIAS.indexOf("Ciudad Autónoma de Buenos Aires"), "Ciudad Autónoma de Buenos Aires"]);
  filas.sort((a, b) => a[0].localeCompare(b[0], "es") || a[1] - b[1]);
  const salida = { fuente: "Georef (datos.gob.ar): INDEC / IGN", actualizado: new Date().toISOString().slice(0, 10), provincias: PROVINCIAS, localidades: filas };
  fs.writeFileSync(DESTINO, JSON.stringify(salida) + "\n");
  console.log(`${filas.length} localidades guardadas en ${path.relative(process.cwd(), DESTINO)}`);
})().catch(e => { console.error("No se pudo actualizar:", e.message); process.exit(1); });
