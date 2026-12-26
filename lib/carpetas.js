// Carpeta de cada auto: los papeles escaneados (título, cédula, 08, verificación...) y las copias firmadas
// de los documentos que genera el panel (recibo de seña, recibo de venta, entrega).
//
// Vive en data/privado/carpetas/<auto>/: un archivo por papel y un indice.json con sus datos.
// Nada de esto llega a la web. Eliminar un papel no lo borra: pasa a la subcarpeta eliminados/,
// porque son papeles legales y un error no tiene que costar el original.
"use strict";
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { crearAlmacen, escribirAtomico, reintentar } = require("./almacen");

const TIPOS_PAPEL = [
  { id: "titulo", nombre: "Título del automotor" },
  { id: "cedula", nombre: "Cédula (verde o azul)" },
  { id: "08", nombre: "Formulario 08" },
  { id: "verificacion", nombre: "Verificación policial" },
  { id: "informe-dominio", nombre: "Informe de dominio" },
  { id: "libre-deuda", nombre: "Libre deuda (patentes o multas)" },
  { id: "vtv", nombre: "VTV" },
  { id: "seguro", nombre: "Póliza de seguro" },
  { id: "dni-titular", nombre: "DNI del titular" },
  { id: "firmado", nombre: "Documento firmado" },
  { id: "otro", nombre: "Otro" },
];
const MAX_ARCHIVO = 25 * 1024 * 1024;
const SLUG = /^[a-z0-9-]{1,80}$/, ID = /^[a-z0-9]{6,40}$/;

const error = (status, message) => Object.assign(new Error(message), { status });
const texto = (v, max) => String(v == null ? "" : v).replace(/\s+/g, " ").trim().slice(0, max);

// Solo PDF e imágenes: se reconoce por el contenido, no por el nombre del archivo.
function tipoArchivo(buf) {
  if (buf.length > 4 && buf.toString("latin1", 0, 5) === "%PDF-") return { ext: ".pdf", mime: "application/pdf" };
  if (buf.length > 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return { ext: ".jpg", mime: "image/jpeg" };
  if (buf.length > 8 && buf.readUInt32BE(0) === 0x89504e47) return { ext: ".png", mime: "image/png" };
  if (buf.length > 12 && buf.toString("latin1", 0, 4) === "RIFF" && buf.toString("latin1", 8, 12) === "WEBP") return { ext: ".webp", mime: "image/webp" };
  return null;
}

function crearCarpetas(dir) {
  const almacen = crearAlmacen(dir);
  const validarSlug = slug => { if (!SLUG.test(String(slug))) throw error(404, "Ese auto no existe."); return slug; };
  const leerIndice = slug => almacen.leer(path.join(validarSlug(slug), "indice.json"), { archivos: [] });
  const guardarIndice = (slug, ind) => almacen.escribir(path.join(slug, "indice.json"), ind);
  // El índice se modifica de a un pedido por vez (dos personas subiendo papeles al mismo auto).
  const conIndice = (slug, fn) => { fs.mkdirSync(path.join(dir, slug), { recursive: true }); return almacen.conCandado(path.join(slug, "indice"), () => fn(leerIndice(slug))); };

  // Papeles vigentes del auto (sin los eliminados), el más nuevo primero.
  function listar(slug) {
    return leerIndice(slug).archivos.filter(a => !a.eliminado).sort((a, b) => b.subido.fecha.localeCompare(a.subido.fecha));
  }

  // Copias firmadas por documento: {"recibo-sena|0001-00000001": papel}.
  function firmados(slug) {
    const out = {};
    for (const a of listar(slug)) if (a.documento) out[`${a.documento.tipo}|${a.documento.numero}`] ||= a;
    return out;
  }

  function agregar(slug, buf, { tipo, nombre, descripcion, documento, por }) {
    validarSlug(slug);
    if (!buf || !buf.length) throw error(400, "El archivo está vacío.");
    if (buf.length > MAX_ARCHIVO) throw error(413, `El archivo pesa más de ${MAX_ARCHIVO / 1024 / 1024} MB. Escanealo con menos resolución o en blanco y negro.`);
    const formato = tipoArchivo(buf);
    if (!formato) throw error(400, "Solo se pueden guardar PDF o fotos (JPG, PNG o WEBP).");
    const t = TIPOS_PAPEL.find(x => x.id === tipo) || TIPOS_PAPEL.find(x => x.id === (documento ? "firmado" : "otro"));
    const id = Date.now().toString(36) + crypto.randomBytes(4).toString("hex");
    const papel = {
      id, archivo: id + formato.ext, mime: formato.mime, tamano: buf.length,
      tipo: t.id, tipoNombre: t.nombre,
      nombre: texto(nombre, 120) || t.nombre, descripcion: texto(descripcion, 200),
      documento: documento ? { tipo: texto(documento.tipo, 40), numero: texto(documento.numero, 40), nombre: texto(documento.nombre, 60) } : null,
      subido: { fecha: new Date().toISOString(), por: por || null },
    };
    return conIndice(slug, ind => {
      escribirAtomico(path.join(dir, slug, papel.archivo), buf);
      ind.archivos.push(papel);
      guardarIndice(slug, ind);
      return papel;
    });
  }

  function obtener(slug, id) {
    if (!ID.test(String(id))) throw error(404, "Ese papel no existe.");
    const papel = leerIndice(slug).archivos.find(a => a.id === id && !a.eliminado);
    if (!papel) throw error(404, "Ese papel no existe.");
    return { papel, ruta: path.join(dir, slug, papel.archivo) };
  }

  // No se borra: pasa a eliminados/ y queda anotado quién y cuándo.
  function eliminar(slug, id, por) {
    if (!ID.test(String(id))) throw error(404, "Ese papel no existe.");
    return conIndice(slug, ind => {
      const papel = ind.archivos.find(a => a.id === id && !a.eliminado);
      if (!papel) throw error(404, "Ese papel no existe.");
      const destino = path.join(dir, slug, "eliminados");
      fs.mkdirSync(destino, { recursive: true });
      try { reintentar(() => fs.renameSync(path.join(dir, slug, papel.archivo), path.join(destino, papel.archivo))); } catch (e) { if (e.code !== "ENOENT") throw e; }
      papel.eliminado = { fecha: new Date().toISOString(), por: por || null };
      guardarIndice(slug, ind);
      return papel;
    });
  }

  return { listar, firmados, agregar, obtener, eliminar };
}

module.exports = { crearCarpetas, TIPOS_PAPEL, MAX_ARCHIVO, tipoArchivo };
