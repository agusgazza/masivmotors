// Generación de documentos del panel (recibo de seña y los que se sumen después).
//
// Cada tipo de documento se define en lib/tipos/ y usa una plantilla HTML de plantillas/ con campos
// {{asi}}. Este módulo resuelve lo común a todos:
//   - comprador (se guarda por DNI y se autocompleta la próxima vez),
//   - datos del vehículo y de la empresa,
//   - número correlativo por tipo, sin repetir aunque se generen dos a la vez,
//   - fecha del día en hora argentina, original y duplicado,
//   - copia fija de cada documento (datos + HTML) para reimprimirlo idéntico, y anulación.
//
// Todo se guarda en data/privado/ (ver lib/almacen.js).
"use strict";
const fs = require("fs");
const path = require("path");
const { miles, formatoDni } = require("./letras");

// Para sumar un documento nuevo: crear lib/tipos/<id>.js y plantillas/<id>.html, y agregarlo acá.
const TIPOS = [require("./tipos/recibo-sena")];

const COMPRADOR = [
  { id: "dni", etiqueta: "DNI", tipo: "dni", requerido: true },
  { id: "nombre", etiqueta: "Nombre y apellido", tipo: "texto", max: 50, requerido: true },
  { id: "telefono", etiqueta: "Teléfono", tipo: "telefono", max: 20 },
  { id: "domicilio", etiqueta: "Domicilio", tipo: "texto", max: 60, requerido: true },
  { id: "localidad", etiqueta: "Localidad", tipo: "texto", max: 35, requerido: true },
];

// Datos de la empresa que van en los documentos. Los valores por defecto son los del recibo de ejemplo.
const EMPRESA = [
  { id: "empresa_grupo", etiqueta: "Grupo", max: 30, defecto: "ARMAR GROUP" },
  { id: "empresa_marca", etiqueta: "Marca comercial", max: 30, defecto: "Masiv Motors" },
  { id: "empresa_rubros", etiqueta: "Rubros", max: 70, defecto: "Multimarcas, compra, venta y financiación" },
  { id: "empresa_razon_social", etiqueta: "Razón social", max: 40, defecto: "ARMAR GROUP S.R.L." },
  { id: "empresa_domicilio", etiqueta: "Domicilio", max: 45, defecto: "Av. La Plata 1365, CABA" },
  { id: "empresa_cp", etiqueta: "Código postal", max: 10, defecto: "1250" },
  { id: "empresa_cuit", etiqueta: "CUIT", max: 13, defecto: "33-71562945-9" },
  { id: "horario_semana", etiqueta: "Horario de lunes a viernes", max: 40, defecto: "Lunes a viernes de 9 a 19" },
  { id: "horario_finde", etiqueta: "Horario de sábados y feriados", max: 40, defecto: "Sábados y feriados de 10 a 17" },
];

const MESES = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];
const MONTO_MAX = 99999999999; // 99.999.999.999
const NUMERO = /^\d{4}-\d{8}$/;
const LOGO_DEFECTO = "logo-escudo.png";
const LOGO_MIME = { ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp" };

function errorUsuario(mensaje, status = 400) { const e = new Error(mensaje); e.status = status; return e; }

// Fecha del día en Argentina, sin importar la zona horaria de la PC.
function fechaArgentina(d = new Date()) {
  const p = {};
  for (const x of new Intl.DateTimeFormat("en-US", { timeZone: "America/Argentina/Buenos_Aires", year: "numeric", month: "numeric", day: "numeric" }).formatToParts(d)) p[x.type] = x.value;
  return { dia: String(+p.day), mes: MESES[+p.month - 1], anio: p.year, iso: `${p.year}-${p.month.padStart(2, "0")}-${p.day.padStart(2, "0")}` };
}

const escapar = s => String(s == null ? "" : s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

// Reemplaza cada {{campo}} de la plantilla. El comentario de ayuda del principio (que lista los campos) se quita.
function completar(plantilla, datos) {
  const faltan = new Set();
  const html = plantilla.replace(/<!--[\s\S]*?-->\n?/g, "").replace(/\{\{([a-z_]+)\}\}/g, (_, k) => {
    if (!(k in datos)) { faltan.add(k); return ""; }
    return escapar(datos[k]);
  });
  if (faltan.size) throw new Error("La plantilla usa campos que no se completaron: " + [...faltan].join(", "));
  return html;
}

// Une varias hojas (original y duplicado) en un solo documento, una por página.
function unirHojas(paginas) {
  if (paginas.length === 1) return paginas[0];
  const cuerpo = h => h.slice(h.indexOf("<body>") + 6, h.lastIndexOf("</body>"));
  const base = paginas[0];
  const cabeza = base.slice(0, base.indexOf("<body>") + 6).replace("</head>", "<style>.hoja{break-after:page}.hoja:last-of-type{break-after:auto}</style>\n</head>");
  return cabeza + paginas.map(cuerpo).join("\n") + base.slice(base.lastIndexOf("</body>"));
}

const formatoNumero = (puntoVenta, n) => `${String(puntoVenta).padStart(4, "0")}-${String(n).padStart(8, "0")}`;

// ── Lectura y validación de lo que se completa en el formulario ──────────────
const linea = (v, max) => String(v == null ? "" : v).replace(/\s+/g, " ").trim().slice(0, max ? max + 1 : undefined);

function leerCampo(c, valor, errores) {
  const nombre = c.etiqueta.toLowerCase();
  switch (c.tipo) {
    case "moneda": {
      const v = String(valor || "");
      if (v !== "$" && v !== "US$") errores.push("Elegí la moneda: pesos o dólares.");
      return v;
    }
    case "monto": {
      const s = String(valor == null ? "" : valor).replace(/[.\s]/g, "");
      if (s === "") { if (c.requerido) errores.push(`Completá ${nombre}.`); return 0; }
      if (!/^\d+$/.test(s)) { errores.push(`${c.etiqueta}: usá solo números, sin centavos.`); return 0; }
      const n = Number(s);
      if (n <= 0) errores.push(`${c.etiqueta} tiene que ser mayor a cero.`);
      if (n > MONTO_MAX) errores.push(`${c.etiqueta} es demasiado alto.`);
      return n;
    }
    case "fecha": {
      const v = String(valor || "").trim();
      if (!v) { if (c.requerido) errores.push(`Completá ${nombre}.`); return ""; }
      const d = new Date(v + "T12:00:00Z");
      if (!/^\d{4}-\d{2}-\d{2}$/.test(v) || isNaN(d) || d.toISOString().slice(0, 10) !== v) errores.push(`${c.etiqueta}: la fecha no es válida.`);
      return v;
    }
    case "dni": {
      const v = String(valor || "").replace(/\D/g, "");
      if (!/^\d{7,8}$/.test(v)) errores.push("El DNI tiene que tener 7 u 8 números.");
      return v;
    }
    case "telefono": {
      const v = linea(valor);
      if (v && !/^[\d\s+()-]+$/.test(v)) errores.push("El teléfono solo puede tener números, espacios, +, guiones y paréntesis.");
      if (v.length > c.max) errores.push(`${c.etiqueta}: máximo ${c.max} caracteres.`);
      if (!v && c.requerido) errores.push(`Completá ${nombre}.`);
      return v;
    }
    case "texto-largo": {
      const v = String(valor == null ? "" : valor).replace(/\r\n?/g, "\n").split("\n").map(l => l.replace(/[ \t]+/g, " ").trim()).join("\n").replace(/\n{3,}/g, "\n\n").trim();
      if (v.length > c.max) errores.push(`${c.etiqueta}: máximo ${c.max} caracteres (tiene ${v.length}).`);
      if (c.lineas && v.split("\n").length > c.lineas) errores.push(`${c.etiqueta}: máximo ${c.lineas} renglones.`);
      if (!v && c.requerido) errores.push(`Completá ${nombre}.`);
      return v;
    }
    default: { // texto
      const v = linea(valor);
      if (c.max && v.length > c.max) errores.push(`${c.etiqueta}: máximo ${c.max} caracteres.`);
      if (!v && c.requerido) errores.push(`Completá ${nombre}.`);
      return v;
    }
  }
}

function crearDocumentos({ almacen, dirPlantillas }) {
  const tipos = new Map(TIPOS.map(t => [t.id, t]));
  const tipo = id => { const t = tipos.get(id); if (!t) throw errorUsuario("Ese tipo de documento no existe.", 404); return t; };
  const dirDocs = id => almacen.ruta("documentos", id);

  // ── Empresa ──
  function datosEmpresa() {
    const guardado = almacen.leer("empresa.json", {});
    const datos = {};
    for (const c of EMPRESA) datos[c.id] = guardado[c.id] != null ? guardado[c.id] : c.defecto;
    return { datos, logo: guardado.logo || "" };
  }
  function logoDataUri() {
    const { logo } = datosEmpresa();
    const archivo = logo ? almacen.ruta(logo) : path.join(dirPlantillas, LOGO_DEFECTO);
    const mime = LOGO_MIME[path.extname(archivo).toLowerCase()] || "image/png";
    return `data:${mime};base64,${fs.readFileSync(archivo).toString("base64")}`;
  }
  const numeracion = () => almacen.leer("numeracion.json", {});
  const serieDe = id => Object.assign({ puntoVenta: 1, ultimo: 0 }, numeracion()[id]);

  // Número más alto ya emitido con ese punto de venta (por si numeracion.json no estuviera al día).
  function mayorEmitido(id, puntoVenta) {
    const pv = String(puntoVenta).padStart(4, "0") + "-";
    let max = 0;
    try { for (const f of fs.readdirSync(dirDocs(id))) if (f.startsWith(pv) && f.endsWith(".json")) max = Math.max(max, Number(f.slice(5, 13))); } catch {}
    return max;
  }

  function empresa() {
    const { datos, logo } = datosEmpresa();
    const series = {};
    for (const t of tipos.values()) {
      const s = serieDe(t.id);
      series[t.id] = { puntoVenta: s.puntoVenta, proximo: Math.max(s.ultimo, mayorEmitido(t.id, s.puntoVenta)) + 1 };
    }
    return { campos: EMPRESA, datos, logo: logoDataUri(), logoPropio: !!logo, numeracion: series };
  }

  function guardarEmpresa(entrada, { imagenLogo } = {}) {
    const errores = [], guardado = almacen.leer("empresa.json", {});
    for (const c of EMPRESA) {
      const v = leerCampo({ ...c, requerido: true }, (entrada.datos || {})[c.id], errores);
      guardado[c.id] = v;
    }
    if (errores.length) throw errorUsuario(errores.join(" "));

    const cambiosNum = [];
    for (const [id, n] of Object.entries(entrada.numeracion || {})) {
      const t = tipo(id);
      const pv = Number(n.puntoVenta), proximo = Number(n.proximo);
      if (!Number.isInteger(pv) || pv < 1 || pv > 9999) throw errorUsuario(`${t.nombre}: el punto de venta va de 1 a 9999.`);
      if (!Number.isInteger(proximo) || proximo < 1 || proximo > 99999999) throw errorUsuario(`${t.nombre}: el próximo número no es válido.`);
      const emitido = mayorEmitido(id, pv);
      if (proximo <= emitido) throw errorUsuario(`${t.nombre}: ya se emitió el ${formatoNumero(pv, emitido)}, así que el próximo tiene que ser ${emitido + 1} o más.`);
      cambiosNum.push([id, { puntoVenta: pv, ultimo: proximo - 1 }]);
    }

    if (imagenLogo) {
      const nombre = "logo-empresa" + imagenLogo.ext;
      fs.mkdirSync(almacen.dir, { recursive: true });
      fs.writeFileSync(almacen.ruta(nombre), imagenLogo.buf);
      guardado.logo = nombre;
    } else if (entrada.logoDefecto) delete guardado.logo;

    almacen.escribir("empresa.json", guardado);
    if (cambiosNum.length) almacen.conCandado("numeracion", () => {
      const num = numeracion();
      for (const [id, s] of cambiosNum) num[id] = s;
      almacen.escribir("numeracion.json", num);
    });
    return empresa();
  }

  // ── Compradores (compartidos entre todos los documentos) ──
  const comprador = dni => almacen.leer("compradores.json", {})[String(dni).replace(/\D/g, "")] || null;
  function guardarComprador(c, cuando) {
    const todos = almacen.leer("compradores.json", {});
    todos[c.dni] = { nombre: c.nombre, telefono: c.telefono, domicilio: c.domicilio, localidad: c.localidad, actualizado: cuando };
    almacen.escribir("compradores.json", todos);
  }

  // ── Armado ──
  function leerEntrada(t, entrada) {
    const errores = [], comp = {}, op = {};
    for (const c of COMPRADOR) comp[c.id] = leerCampo(c, (entrada.comprador || {})[c.id], errores);
    for (const c of t.campos) op[c.id] = leerCampo(c, (entrada.operacion || {})[c.id], errores);
    if (!errores.length) errores.push(...t.validar(op));
    return { comprador: comp, op, errores, duplicado: !!entrada.duplicado };
  }

  function armarDatos(t, { comprador: comp, op }, auto, numero, fecha, ejemplar) {
    const { datos: emp } = datosEmpresa();
    return {
      ...emp,
      logo_src: logoDataUri(),
      [t.campoNumero]: numero,
      ejemplar,
      fecha_dia: fecha.dia, fecha_mes: fecha.mes, fecha_anio: fecha.anio,
      comprador_nombre: comp.nombre, comprador_dni: formatoDni(comp.dni), comprador_telefono: comp.telefono,
      comprador_domicilio: comp.domicilio, comprador_localidad: comp.localidad,
      vehiculo_dominio: auto.dominio || "", vehiculo_marca: auto.brand,
      vehiculo_modelo: [auto.model, auto.ver].filter(Boolean).join(" "), vehiculo_anio: String(auto.year),
      ...t.datos(op),
    };
  }

  function renderizar(t, leido, auto, numero, fecha) {
    const plantilla = fs.readFileSync(path.join(dirPlantillas, t.plantilla), "utf8");
    const ejemplares = leido.duplicado ? ["Original", "Duplicado"] : ["Original"];
    const hojas = ejemplares.map(ej => completar(plantilla, armarDatos(t, leido, auto, numero, fecha, ej)));
    return { html: unirHojas(hojas), ejemplares, datos: armarDatos(t, leido, auto, numero, fecha, "Original") };
  }

  // Vista previa: el documento tal como va a salir, con el número que le tocaría (sin reservarlo).
  function vistaPrevia(id, entrada, auto) {
    const t = tipo(id), leido = leerEntrada(t, entrada);
    if (leido.errores.length) return { errores: leido.errores };
    const s = serieDe(id), numero = formatoNumero(s.puntoVenta, Math.max(s.ultimo, mayorEmitido(id, s.puntoVenta)) + 1);
    return { errores: [], numero, html: renderizar(t, leido, auto, numero, fechaArgentina()).html };
  }

  // Genera el documento: asigna el número y guarda una copia fija (datos + HTML) que no cambia aunque después se edite el auto.
  function generar(id, entrada, auto) {
    const t = tipo(id), leido = leerEntrada(t, entrada);
    if (leido.errores.length) throw errorUsuario(leido.errores.join(" "));
    const dir = dirDocs(id);
    fs.mkdirSync(dir, { recursive: true });
    return almacen.conCandado("numeracion", () => {
      const num = numeracion(), s = Object.assign({ puntoVenta: 1, ultimo: 0 }, num[id]);
      const fecha = fechaArgentina(), creado = new Date().toISOString();
      for (let n = s.ultimo + 1; n <= 99999999; n++) {
        const numero = formatoNumero(s.puntoVenta, n);
        const { html, ejemplares, datos } = renderizar(t, leido, auto, numero, fecha);
        delete datos.logo_src; // el logo queda dentro del HTML guardado
        const doc = {
          tipo: id, nombre: t.nombre, numero, estado: "vigente", creado, fecha: fecha.iso,
          auto: { slug: auto.slug, codigo: auto.codigo, descripcion: `${auto.brand} ${datos.vehiculo_modelo} ${auto.year}`, dominio: auto.dominio || "" },
          comprador: leido.comprador, operacion: leido.op, ejemplares, resumen: t.resumen(leido.op), datos, anulacion: null,
        };
        try { fs.writeFileSync(path.join(dir, numero + ".html"), html, { flag: "wx" }); } // "wx": nunca pisa un documento que ya existe
        catch (e) { if (e.code === "EEXIST") continue; throw e; }
        fs.writeFileSync(path.join(dir, numero + ".json"), JSON.stringify(doc, null, 2) + "\n", { flag: "wx" });
        num[id] = { puntoVenta: s.puntoVenta, ultimo: n };
        almacen.escribir("numeracion.json", num);
        guardarComprador(leido.comprador, creado);
        return doc;
      }
      throw errorUsuario("Se agotó la numeración de este punto de venta.");
    });
  }

  function obtener(id, numero) {
    tipo(id);
    if (!NUMERO.test(numero)) throw errorUsuario("Ese documento no existe.", 404);
    const base = path.join(dirDocs(id), numero);
    try { return { doc: JSON.parse(fs.readFileSync(base + ".json", "utf8")), html: fs.readFileSync(base + ".html", "utf8") }; }
    catch (e) { if (e.code === "ENOENT") throw errorUsuario("Ese documento no existe.", 404); throw e; }
  }

  // Anular no borra nada: el documento conserva su número y queda marcado.
  function anular(id, numero, motivo) {
    return almacen.conCandado("numeracion", () => {
      const { doc } = obtener(id, numero);
      if (doc.estado === "anulado") throw errorUsuario("Ese documento ya estaba anulado.");
      doc.estado = "anulado";
      doc.anulacion = { fecha: new Date().toISOString(), motivo: linea(motivo, 200).slice(0, 200) };
      almacen.escribir(path.join("documentos", id, numero + ".json"), doc);
      return doc;
    });
  }

  function listar(slug) {
    const lista = [];
    for (const t of tipos.values()) {
      let archivos = [];
      try { archivos = fs.readdirSync(dirDocs(t.id)).filter(f => f.endsWith(".json")); } catch {}
      for (const f of archivos) {
        const d = JSON.parse(fs.readFileSync(path.join(dirDocs(t.id), f), "utf8"));
        if (slug && d.auto.slug !== slug) continue;
        lista.push({ tipo: d.tipo, nombre: d.nombre, numero: d.numero, estado: d.estado, creado: d.creado, fecha: d.fecha,
          comprador: d.comprador.nombre, resumen: d.resumen, anulacion: d.anulacion });
      }
    }
    return lista.sort((a, b) => b.creado.localeCompare(a.creado));
  }

  function describir() {
    return {
      comprador: COMPRADOR,
      tipos: [...tipos.values()].map(t => ({ id: t.id, nombre: t.nombre, campos: t.campos, pideDominio: !!t.pideDominio, estadoAuto: t.estadoAuto || null })),
    };
  }

  return { tipo, describir, empresa, guardarEmpresa, comprador, vistaPrevia, generar, obtener, anular, listar };
}

module.exports = { crearDocumentos, completar, unirHojas, escapar, fechaArgentina, formatoNumero, COMPRADOR, EMPRESA, TIPOS, MONTO_MAX, miles };
