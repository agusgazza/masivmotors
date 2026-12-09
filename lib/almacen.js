// Almacenamiento privado del panel: archivos JSON en data/privado/.
// Esa carpeta tiene datos personales (DNI, domicilios) y datos internos (patentes, precios):
// está en .gitignore y server.js nunca la sirve por URL.
"use strict";
const fs = require("fs");
const path = require("path");

const pausa = new Int32Array(new SharedArrayBuffer(4));
const dormir = ms => Atomics.wait(pausa, 0, 0, ms);

// OneDrive y los antivirus a veces tienen un archivo abierto un instante: reintenta antes de fallar.
function reintentar(fn) {
  for (let i = 0; ; i++) {
    try { return fn(); }
    catch (e) {
      if (i >= 20 || !["EPERM", "EBUSY", "EACCES"].includes(e.code)) throw e;
      dormir(25 + i * 10);
    }
  }
}

// Escribe sin dejar nunca un archivo a medias: primero a un temporal y después lo renombra.
function escribirAtomico(archivo, contenido) {
  fs.mkdirSync(path.dirname(archivo), { recursive: true });
  const tmp = `${archivo}.${process.pid}.${Date.now().toString(36)}.tmp`;
  fs.writeFileSync(tmp, contenido);
  try { reintentar(() => fs.renameSync(tmp, archivo)); }
  catch (e) { fs.rmSync(tmp, { force: true }); throw e; }
}

function crearAlmacen(dir) {
  const ruta = (...partes) => path.join(dir, ...partes);

  function leer(nombre, defecto) {
    try { return JSON.parse(reintentar(() => fs.readFileSync(ruta(nombre), "utf8"))); }
    catch (e) { if (e.code === "ENOENT") return defecto; throw e; }
  }
  const escribir = (nombre, datos) => escribirAtomico(ruta(nombre), JSON.stringify(datos, null, 2) + "\n");

  // Ejecuta fn con un candado de archivo: ni dos pedidos ni dos servidores abiertos a la vez pueden
  // entrar juntos (así la numeración no se repite). fn tiene que ser sincrónica.
  function conCandado(nombre, fn) {
    fs.mkdirSync(dir, { recursive: true });
    const candado = ruta(nombre + ".lock");
    const limite = Date.now() + 8000;
    for (;;) {
      try {
        const fd = fs.openSync(candado, "wx");
        fs.writeSync(fd, String(process.pid));
        fs.closeSync(fd);
        break;
      } catch (e) {
        if (e.code !== "EEXIST" && e.code !== "EPERM") throw e;
        try { if (Date.now() - fs.statSync(candado).mtimeMs > 30000) { fs.rmSync(candado, { force: true }); continue; } } catch {}
        if (Date.now() > limite) {
          const err = new Error("Otro usuario está generando un documento. Probá de nuevo en unos segundos.");
          err.status = 409;
          throw err;
        }
        dormir(15);
      }
    }
    try { return fn(); }
    finally { reintentar(() => fs.rmSync(candado, { force: true })); }
  }

  return { dir, ruta, leer, escribir, conCandado };
}

module.exports = { crearAlmacen, escribirAtomico, reintentar };
