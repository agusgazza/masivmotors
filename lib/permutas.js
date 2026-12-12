// Pedidos de cotización ("Permutar" en la web): la persona manda su auto para que se lo coticen,
// para permutarlo o vendérselo a la agencia.
// La web no pide nombre ni teléfono: la persona manda el resumen por WhatsApp desde su número, con un
// código, y con ese código se encuentra la consulta en el panel. (Las consultas anteriores a este cambio
// pueden tener nombre, teléfono y email.) Se guardan con las fotos del auto en
// data/privado/permutas/<id>/ (consulta.json + fotos), que está en .gitignore y nunca se sirve por URL.
// El panel las ve con sesión iniciada.
"use strict";
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { escribirAtomico, reintentar } = require("./almacen");

const ESTADOS = ["nueva", "contactado", "cerrada"];
const ID = /^\d{8}-\d{6}-[a-f0-9]{6}$/;
const FOTO = /^foto-\d{2}\.(jpg|png|webp)$/;
const MIN_FOTOS = 1, MAX_FOTOS = 12, MAX_FOTO_BYTES = 8 * 1024 * 1024;
// Listas cerradas: lo que llegue fuera de estas opciones se guarda vacío.
const OPCIONES = {
  combustible: ["Nafta", "Diésel", "GNC", "Nafta / GNC", "Híbrido", "Eléctrico"],
  caja: ["Manual", "Automática"],
  estado: ["Excelente", "Muy bueno", "Bueno", "Con detalles"],
  duenos: ["1", "2", "3 o más"],
  titular: ["Sí", "No"],
  vtv: ["Sí", "No", "Vencida"],
  objetivo: ["Permutarlo por otro", "Vendérselo a la agencia", "Todavía no sé"],
};

const texto = (v, max) => String(v == null ? "" : v).replace(/\s+/g, " ").trim().slice(0, max);
const largo = (v, max) => String(v == null ? "" : v).replace(/\r\n?/g, "\n").replace(/[^\S\n]+/g, " ").replace(/\n{3,}/g, "\n\n").trim().slice(0, max);
const opcion = (campo, v) => (OPCIONES[campo].includes(v) ? v : "");
const error = (status, message) => Object.assign(new Error(message), { status });

function imageExt(buf) {
  if (buf.length > 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return ".jpg";
  if (buf.length > 8 && buf.readUInt32BE(0) === 0x89504e47) return ".png";
  if (buf.length > 12 && buf.toString("latin1", 0, 4) === "RIFF" && buf.toString("latin1", 8, 12) === "WEBP") return ".webp";
  return null;
}

// Valida lo que manda la web. Devuelve {vehiculo, busca, fotos: [Buffer con su extensión]}.
// autoPorCodigo(n): descripción del auto del stock con ese código público, o null.
function validar(d, anioActual, autoPorCodigo) {
  const v = d.vehiculo || {}, b = d.busca || {};
  const vehiculo = {
    marca: texto(v.marca, 40), modelo: texto(v.modelo, 60), version: texto(v.version, 80),
    anio: Number(v.anio), km: Number(String(v.km ?? "").replace(/\D/g, "")),
    combustible: opcion("combustible", v.combustible), caja: opcion("caja", v.caja), color: texto(v.color, 30),
    estado: opcion("estado", v.estado), duenos: opcion("duenos", v.duenos), titular: opcion("titular", v.titular), vtv: opcion("vtv", v.vtv),
    detalles: largo(v.detalles, 1500),
  };
  // Si quiere permutar, puede elegir un auto del stock (por su código público). Se guarda la descripción.
  const objetivo = opcion("objetivo", b.objetivo), cod = Number(b.interes);
  const interes = objetivo === "Permutarlo por otro" && Number.isInteger(cod) && cod > 0 && autoPorCodigo ? autoPorCodigo(cod) || "" : "";
  const busca = { objetivo, interes };

  if (!vehiculo.marca) throw error(400, "Falta la marca del auto.");
  if (!vehiculo.modelo) throw error(400, "Falta el modelo del auto.");
  if (!Number.isInteger(vehiculo.anio) || vehiculo.anio < 1950 || vehiculo.anio > anioActual + 1) throw error(400, "Revisá el año del auto.");
  if (String(v.km ?? "").trim() === "" || !Number.isFinite(vehiculo.km) || vehiculo.km > 2000000) throw error(400, "Revisá el kilometraje.");

  const fotos = [];
  for (const f of Array.isArray(d.fotos) ? d.fotos.slice(0, MAX_FOTOS + 1) : []) {
    const s = String(f || "");
    const buf = Buffer.from(s.slice(s.indexOf(",") + 1), "base64");
    const ext = imageExt(buf);
    if (!ext) throw error(400, "Una de las fotos no es una imagen JPG, PNG o WebP.");
    if (buf.length > MAX_FOTO_BYTES) throw error(413, "Una de las fotos pesa demasiado.");
    fotos.push({ buf, ext });
  }
  if (fotos.length < MIN_FOTOS) throw error(400, "Subí al menos una foto del auto.");
  if (fotos.length > MAX_FOTOS) throw error(400, `Podés subir hasta ${MAX_FOTOS} fotos.`);
  return { vehiculo, busca, fotos };
}

function crearPermutas({ dir }) {
  const carpeta = id => {
    if (!ID.test(String(id))) throw error(404, "No encontrada.");
    const p = path.join(dir, id);
    if (!fs.existsSync(path.join(p, "consulta.json"))) throw error(404, "No encontrada.");
    return p;
  };
  const leer = id => JSON.parse(reintentar(() => fs.readFileSync(path.join(carpeta(id), "consulta.json"), "utf8")));
  const guardar = c => escribirAtomico(path.join(dir, c.id, "consulta.json"), JSON.stringify(c, null, 2) + "\n");

  function crear(datos, { ahora = new Date(), anioActual, autoPorCodigo } = {}) {
    const { vehiculo, busca, fotos } = validar(datos, anioActual, autoPorCodigo);
    const t = ahora.toISOString();
    const id = t.slice(0, 10).replace(/-/g, "") + "-" + t.slice(11, 19).replace(/:/g, "") + "-" + crypto.randomBytes(3).toString("hex");
    const p = path.join(dir, id);
    fs.mkdirSync(p, { recursive: true });
    const nombres = fotos.map((f, i) => {
      const n = `foto-${String(i + 1).padStart(2, "0")}${f.ext}`;
      fs.writeFileSync(path.join(p, n), f.buf);
      return n;
    });
    // El código va en el mensaje de WhatsApp: con él se encuentra la consulta en el panel.
    const codigo = id.slice(-6).toUpperCase();
    const c = { id, codigo, creado: t, estado: "nueva", nota: "", vehiculo, busca, fotos: nombres };
    guardar(c);
    return { id, codigo };
  }

  function listar() {
    if (!fs.existsSync(dir)) return [];
    return fs.readdirSync(dir).filter(n => ID.test(n)).map(n => { try { return leer(n); } catch { return null; } })
      .filter(Boolean).sort((a, b) => b.creado.localeCompare(a.creado));
  }

  function actualizar(id, { estado, nota }) {
    const c = leer(id);
    if (estado !== undefined) {
      if (!ESTADOS.includes(estado)) throw error(400, "Estado inválido.");
      c.estado = estado;
    }
    if (nota !== undefined) c.nota = largo(nota, 1000);
    guardar(c);
    return c;
  }

  // Ruta de una foto, para servirla al panel. null si el nombre no es válido o no existe.
  function foto(id, nombre) {
    if (!FOTO.test(String(nombre))) return null;
    const f = path.join(carpeta(id), nombre);
    return fs.existsSync(f) ? f : null;
  }

  // Borra la consulta y sus fotos del disco, sin copia.
  function eliminar(id) {
    const p = carpeta(id);
    reintentar(() => fs.rmSync(p, { recursive: true, force: true }));
  }

  return { crear, listar, actualizar, foto, eliminar };
}

module.exports = { crearPermutas, OPCIONES, ESTADOS, MIN_FOTOS, MAX_FOTOS };
