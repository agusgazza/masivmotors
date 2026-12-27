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

// checklist: papel que tiene que estar en la carpeta de cada auto en venta (se puede marcar "No corresponde").
// vence: papel con fecha de vencimiento, para avisar antes de que trabe una venta.
const TIPOS_PAPEL = [
  { id: "titulo", nombre: "Título del automotor", checklist: true },
  { id: "cedula", nombre: "Cédula (verde o azul)", checklist: true },
  { id: "08", nombre: "Formulario 08", checklist: true },
  { id: "verificacion", nombre: "Verificación policial", checklist: true, vence: true },
  { id: "informe-dominio", nombre: "Informe de dominio", checklist: true, vence: true },
  { id: "libre-deuda", nombre: "Libre deuda (patentes o multas)", checklist: true, vence: true },
  { id: "vtv", nombre: "VTV", checklist: true, vence: true },
  { id: "dni-titular", nombre: "DNI del titular", checklist: true },
  { id: "seguro", nombre: "Póliza de seguro", vence: true },
  { id: "firmado", nombre: "Documento firmado" },
  { id: "otro", nombre: "Otro" },
];
const MAX_ARCHIVO = 25 * 1024 * 1024;
const SLUG = /^[a-z0-9-]{1,80}$/, ID = /^[a-z0-9]{6,40}$/;
const POR_VENCER_DIAS = 30;

const error = (status, message) => Object.assign(new Error(message), { status });
const texto = (v, max) => String(v == null ? "" : v).replace(/\s+/g, " ").trim().slice(0, max);
const tipoPapel = id => TIPOS_PAPEL.find(t => t.id === id);
const sumarDias = (iso, n) => { const d = new Date(iso + "T12:00:00Z"); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
// Fecha de vencimiento: "" o null la borra; si no, tiene que ser una fecha real (AAAA-MM-DD).
function fechaVence(v) {
  if (v == null || v === "") return null;
  const s = String(v).trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s) || sumarDias(s, 0) !== s || s < "2000-01-01" || s > "2100-12-31") throw error(400, "La fecha de vencimiento no es válida.");
  return s;
}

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

  function agregar(slug, buf, { tipo, nombre, descripcion, documento, vence, por }) {
    validarSlug(slug);
    if (!buf || !buf.length) throw error(400, "El archivo está vacío.");
    if (buf.length > MAX_ARCHIVO) throw error(413, `El archivo pesa más de ${MAX_ARCHIVO / 1024 / 1024} MB. Escanealo con menos resolución o en blanco y negro.`);
    const formato = tipoArchivo(buf);
    if (!formato) throw error(400, "Solo se pueden guardar PDF o fotos (JPG, PNG o WEBP).");
    const t = documento ? tipoPapel("firmado") : (tipoPapel(tipo) && tipo !== "firmado" ? tipoPapel(tipo) : tipoPapel("otro"));
    const id = Date.now().toString(36) + crypto.randomBytes(4).toString("hex");
    const papel = {
      id, archivo: id + formato.ext, mime: formato.mime, tamano: buf.length,
      tipo: t.id, tipoNombre: t.nombre,
      nombre: texto(nombre, 120) || t.nombre, descripcion: texto(descripcion, 200),
      vence: t.vence ? fechaVence(vence) : null,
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

  // Corregir un papel ya subido: qué es, el detalle y el vencimiento. Los firmados de un documento no cambian de tipo.
  function actualizar(slug, id, cambios, por) {
    if (!ID.test(String(id))) throw error(404, "Ese papel no existe.");
    return conIndice(slug, ind => {
      const papel = ind.archivos.find(a => a.id === id && !a.eliminado);
      if (!papel) throw error(404, "Ese papel no existe.");
      if (cambios.tipo != null && !papel.documento) {
        const t = tipoPapel(String(cambios.tipo));
        if (!t || t.id === "firmado") throw error(400, "Elegí qué papel es.");
        papel.tipo = t.id; papel.tipoNombre = t.nombre;
      }
      if (cambios.descripcion != null) papel.descripcion = texto(cambios.descripcion, 200);
      const t = tipoPapel(papel.tipo);
      if (cambios.vence !== undefined) papel.vence = t && t.vence ? fechaVence(cambios.vence) : null;
      else if (!(t && t.vence)) papel.vence = null;
      papel.editado = { fecha: new Date().toISOString(), por: por || null };
      guardarIndice(slug, ind);
      return papel;
    });
  }

  // Un papel del checklist que no aplica a este auto (por ejemplo, la VTV de un 0 km).
  function marcarNoCorresponde(slug, tipo, valor, por) {
    const t = tipoPapel(String(tipo));
    if (!t || !t.checklist) throw error(404, "Ese papel no está en la lista.");
    return conIndice(slug, ind => {
      ind.noCorresponde = ind.noCorresponde || {};
      if (valor) ind.noCorresponde[t.id] = { fecha: new Date().toISOString(), por: por || null };
      else delete ind.noCorresponde[t.id];
      guardarIndice(slug, ind);
      return checklist(slug, null);
    });
  }

  // Estado de los papeles del auto: el checklist (cargado, falta, vencido, por vencer o no corresponde) y,
  // aparte, los papeles que no son del checklist (seguro, otros). hoy: AAAA-MM-DD (hora argentina).
  function checklist(slug, hoy) {
    hoy = hoy || new Date().toISOString().slice(0, 10);
    const ind = leerIndice(slug), vivos = ind.archivos.filter(a => !a.eliminado), nc = ind.noCorresponde || {};
    const limite = sumarDias(hoy, POR_VENCER_DIAS);
    const estadoVence = vence => !vence ? null : vence < hoy ? "vencido" : vence <= limite ? "por-vencer" : "vigente";
    const items = TIPOS_PAPEL.filter(t => t.checklist).map(t => {
      const papeles = vivos.filter(a => a.tipo === t.id);
      // Si hay varios (un papel renovado), vale el que vence más tarde.
      const vence = t.vence ? papeles.map(a => a.vence).filter(Boolean).sort().pop() || null : null;
      const ev = estadoVence(vence);
      const estado = nc[t.id] ? "no-corresponde" : !papeles.length ? "falta" : ev === "vencido" || ev === "por-vencer" ? ev : "ok";
      return { tipo: t.id, nombre: t.nombre, vencePide: !!t.vence, estado, vence, sinFecha: !!(t.vence && papeles.length && !vence), noCorresponde: nc[t.id] || null };
    });
    const otros = vivos.filter(a => !(tipoPapel(a.tipo) || {}).checklist && a.tipo !== "firmado");
    const vencimientos = [
      ...items.filter(i => i.estado === "vencido" || i.estado === "por-vencer").map(i => ({ tipo: i.tipo, nombre: i.nombre, vence: i.vence, estado: i.estado })),
      ...TIPOS_PAPEL.filter(t => t.vence && !t.checklist).map(t => {
        const vence = otros.filter(a => a.tipo === t.id).map(a => a.vence).filter(Boolean).sort().pop();
        const ev = estadoVence(vence);
        return ev === "vencido" || ev === "por-vencer" ? { tipo: t.id, nombre: t.nombre, vence, estado: ev } : null;
      }).filter(Boolean),
    ].sort((a, b) => a.vence.localeCompare(b.vence));
    return {
      items, vencimientos,
      faltan: items.filter(i => i.estado === "falta").map(i => i.nombre),
      vencidos: vencimientos.filter(v => v.estado === "vencido").length,
      porVencer: vencimientos.filter(v => v.estado === "por-vencer").length,
    };
  }

  return { listar, firmados, agregar, obtener, eliminar, actualizar, marcarNoCorresponde, checklist };
}

module.exports = { crearCarpetas, TIPOS_PAPEL, MAX_ARCHIVO, POR_VENCER_DIAS, tipoArchivo };
