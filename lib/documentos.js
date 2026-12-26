// Generación de documentos del panel: recibo de seña, recibo de venta, documentos de entrega
// y los que se sumen después.
//
// Cada tipo de documento se define en lib/tipos/ (sus campos, sus hojas y sus reglas) y usa
// plantillas HTML de plantillas/ con campos {{asi}}. Este módulo resuelve lo común a todos:
//   - comprador (se guarda por DNI y se autocompleta la próxima vez),
//   - datos del vehículo y de la empresa (con sus logos),
//   - número correlativo propio de cada tipo, sin repetir aunque se generen dos a la vez,
//   - fecha en hora argentina y armado de varias hojas en un solo documento,
//   - copia fija de cada documento (datos + HTML) para reimprimirlo idéntico,
//   - anulación y estados (vigente, anulado, aplicada),
//   - y le da a cada tipo lo que necesita para sus reglas (ver `contexto`).
//
// Todo se guarda en data/privado/ (ver lib/almacen.js).
"use strict";
const fs = require("fs");
const path = require("path");
const { formatoDni } = require("./letras");
const { ahoraArgentina } = require("./fechas");

// Para sumar un documento nuevo: crear lib/tipos/<id>.js y su plantilla en plantillas/, y agregarlo acá.
const TIPOS = [require("./tipos/recibo-sena"), require("./tipos/recibo-venta"), require("./tipos/entrega")];

const PROVINCIAS = ["Buenos Aires", "Ciudad Autónoma de Buenos Aires", "Catamarca", "Chaco", "Chubut", "Córdoba", "Corrientes", "Entre Ríos",
  "Formosa", "Jujuy", "La Pampa", "La Rioja", "Mendoza", "Misiones", "Neuquén", "Río Negro", "Salta", "San Juan", "San Luis", "Santa Cruz",
  "Santa Fe", "Santiago del Estero", "Tierra del Fuego", "Tucumán"];

const COMPRADOR = [
  { id: "dni", etiqueta: "DNI", tipo: "dni", requerido: true },
  { id: "nombre", etiqueta: "Nombre y apellido", tipo: "texto", max: 50, requerido: true },
  { id: "telefono", etiqueta: "Teléfono", tipo: "telefono", max: 20 },
  { id: "domicilio", etiqueta: "Domicilio", tipo: "texto", max: 60, requerido: true },
  // sugerencias: el panel propone localidades oficiales (lib/localidades.js) y completa la provincia.
  { id: "localidad", etiqueta: "Localidad", tipo: "texto", max: 52, requerido: true, sugerencias: "localidades" },
  { id: "provincia", etiqueta: "Provincia", tipo: "provincia" },
];

// Datos de la empresa que van en los documentos. Los valores por defecto son los de los documentos de ejemplo.
const EMPRESA = [
  { id: "empresa_grupo", etiqueta: "Grupo", max: 30, defecto: "Armar Group" },
  { id: "empresa_marca", etiqueta: "Marca comercial", max: 30, defecto: "Masiv Motors" },
  { id: "empresa_rubros", etiqueta: "Rubros", max: 70, defecto: "Multimarcas, compra, venta y financiación" },
  { id: "empresa_razon_social", etiqueta: "Razón social", max: 40, defecto: "ARMAR GROUP S.R.L." },
  { id: "empresa_domicilio", etiqueta: "Domicilio", max: 45, defecto: "Av. La Plata 1365, CABA" },
  { id: "empresa_cp", etiqueta: "Código postal", max: 10, defecto: "1250" },
  { id: "empresa_cuit", etiqueta: "CUIT", max: 13, defecto: "33-71562945-9" },
  { id: "empresa_instagram", etiqueta: "Instagram (sin @)", max: 30, defecto: "masivmotors" },
  { id: "horario_semana", etiqueta: "Horario de lunes a viernes", max: 40, defecto: "Lunes a viernes de 9 a 19" },
  { id: "horario_finde", etiqueta: "Horario de sábados y feriados", max: 40, defecto: "Sábados y feriados de 10 a 17" },
  { id: "lugar_firma", etiqueta: "Lugar de firma (documentos de entrega)", max: 70, defecto: "Avenida La Plata 1365, Parque Chacabuco (CABA)" },
  { id: "firma_aclaracion", etiqueta: "Aclaración de la firma de la agencia (nombre y cargo)", max: 50, defecto: "", opcional: true },
];

// Los dos logos de los documentos. Se pueden reemplazar desde "Datos de la empresa".
const LOGOS = {
  grupo: { campo: "logo_grupo_src", etiqueta: "Escudo de Armar Group", defecto: "logo-armar-group.png" },
  marca: { campo: "logo_marca_src", etiqueta: "Logo de Masiv Motors", defecto: "logo-masiv-motors.png" },
  // Firma de la agencia: no tiene una por defecto. Si se carga, sale estampada en la línea "Firma <razón social>".
  firma: { campo: "firma_src", etiqueta: "Firma de la agencia", defecto: null },
};

const MONTO_MAX = 99999999999; // 99.999.999.999
const NUMERO = /^\d{4}-\d{8}$/;
const MIME = { ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp" };

function errorUsuario(mensaje, status = 400) { const e = new Error(mensaje); e.status = status; return e; }

const escapar = s => String(s == null ? "" : s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

// Reemplaza cada {{campo}} de la plantilla. El comentario de ayuda del principio (que lista los campos) se quita.
// Firma de la agencia: en la línea "Firma <razón social>" de cada hoja pone la imagen de la firma (si se cargó)
// y la aclaración (si se escribió). Las plantillas no cambian: se completa la línea que ya tienen.
// Las hojas sin esa línea (la garantía, que firma solo el comprador) quedan igual.
function estamparFirma(html, { src, empresa_razon_social: razon, firma_aclaracion: aclaracion }) {
  if (!src && !aclaracion) return html;
  const linea = `<div class="firma"><b>Firma ${escapar(razon)}</b><br>Aclaración:</div>`;
  if (!html.includes(linea)) return html;
  // Estilos en línea (no en <head>): al unir hojas en un solo documento cada una conserva los suyos.
  // multiply: el fondo blanco de una firma escaneada no tapa la línea.
  const img = src ? `<img class="firma-img" src="${escapar(src)}" alt="" style="position:absolute;left:0;bottom:calc(100% - 3mm);max-width:62mm;max-height:20mm;mix-blend-mode:multiply">` : "";
  return html.split(linea).join(`<div class="firma firmada" style="position:relative">${img}<b>Firma ${escapar(razon)}</b><br>Aclaración:${aclaracion ? " " + escapar(aclaracion) : ""}</div>`);
}
function completar(plantilla, datos) {
  const faltan = new Set();
  const html = plantilla.replace(/<!--[\s\S]*?-->\n?/g, "").replace(/\{\{([a-z_]+)\}\}/g, (_, k) => {
    if (!(k in datos)) { faltan.add(k); return ""; }
    return escapar(datos[k]);
  });
  if (faltan.size) throw new Error("La plantilla usa campos que no se completaron: " + [...faltan].join(", "));
  return html;
}

// Une varias hojas (de una o varias plantillas) en un solo documento, una por página.
// Las plantillas nuevas ya traen el salto de página entre hojas; si alguna no lo trae, se agrega.
function unirHojas(paginas) {
  if (paginas.length === 1) return paginas[0];
  const cuerpo = h => h.slice(h.indexOf("<body>") + 6, h.lastIndexOf("</body>"));
  const base = paginas[0];
  let cabeza = base.slice(0, base.indexOf("<body>") + 6);
  if (!/break-(before|after):page/.test(cabeza)) cabeza = cabeza.replace("</head>", "<style>.hoja+.hoja{break-before:page}</style>\n</head>");
  // Si las hojas vienen de plantillas distintas, cada una conserva su propio <style>.
  const estilos = [...new Set(paginas.slice(1).map(h => (h.match(/<style>[\s\S]*?<\/style>/) || [""])[0]))].filter(s => !cabeza.includes(s));
  if (estilos.length) cabeza = cabeza.replace("</head>", estilos.join("\n") + "\n</head>");
  return cabeza + paginas.map(cuerpo).join("\n") + base.slice(base.lastIndexOf("</body>"));
}

const formatoNumero = (puntoVenta, n) => `${String(puntoVenta).padStart(4, "0")}-${String(n).padStart(8, "0")}`;

// ── Lectura y validación de lo que se completa en los formularios ────────────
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
    case "hora": {
      const v = String(valor || "").trim().slice(0, 5);
      if (!v) { if (c.requerido) errores.push(`Completá ${nombre}.`); return ""; }
      if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(v)) errores.push(`${c.etiqueta}: la hora no es válida (usá hh:mm).`);
      return v;
    }
    case "dni": {
      const v = String(valor || "").replace(/\D/g, "");
      if (!/^\d{7,8}$/.test(v)) errores.push("El DNI tiene que tener 7 u 8 números.");
      return v;
    }
    case "provincia": {
      const v = linea(valor);
      if (!v) { if (c.requerido) errores.push(`Elegí la ${nombre}.`); return ""; }
      if (!PROVINCIAS.includes(v)) errores.push(`La provincia "${v}" no es válida: elegila de la lista.`);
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

// `autos` lo da server.js: obtener(slug), setEstado(slug, estado), guardarPrivado(slug, cambios), validarDominio(slug, dominio).
function crearDocumentos({ almacen, dirPlantillas, autos }) {
  const tipos = new Map(TIPOS.map(t => [t.id, t]));
  const tipo = id => { const t = tipos.get(id); if (!t) throw errorUsuario("Ese tipo de documento no existe.", 404); return t; };
  const dirDocs = id => almacen.ruta("documentos", id);
  const camposComprador = t => COMPRADOR.map(c => (t.compradorRequiere || []).includes(c.id) ? { ...c, requerido: true } : c);

  // ── Empresa ──
  function datosEmpresa() {
    const guardado = almacen.leer("empresa.json", {});
    const datos = {};
    for (const c of EMPRESA) datos[c.id] = guardado[c.id] != null ? guardado[c.id] : c.defecto;
    return { datos, logos: guardado.logos || {} };
  }
  function logoDataUri(clave) {
    const propio = datosEmpresa().logos[clave];
    if (!propio && !LOGOS[clave].defecto) return null;
    const archivo = propio ? almacen.ruta(propio) : path.join(dirPlantillas, LOGOS[clave].defecto);
    return `data:${MIME[path.extname(archivo).toLowerCase()] || "image/png"};base64,${fs.readFileSync(archivo).toString("base64")}`;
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
  const proximoNumero = id => { const s = serieDe(id); return formatoNumero(s.puntoVenta, Math.max(s.ultimo, mayorEmitido(id, s.puntoVenta)) + 1); };

  function empresa() {
    const { datos, logos } = datosEmpresa();
    const series = {};
    for (const t of tipos.values()) {
      if (t.numeroInterno) continue;
      const s = serieDe(t.id);
      series[t.id] = { nombre: t.nombre, puntoVenta: s.puntoVenta, proximo: Math.max(s.ultimo, mayorEmitido(t.id, s.puntoVenta)) + 1 };
    }
    const logosOut = {};
    for (const [k, l] of Object.entries(LOGOS)) logosOut[k] = { etiqueta: l.etiqueta, src: logoDataUri(k), propio: !!logos[k] };
    return { campos: EMPRESA, datos, logos: logosOut, numeracion: series };
  }

  // imagenes: {grupo: {buf, ext} | "defecto", marca: ...}
  function guardarEmpresa(entrada, imagenes = {}) {
    const errores = [], guardado = almacen.leer("empresa.json", {});
    for (const c of EMPRESA) {
      let v = (entrada.datos || {})[c.id];
      if (c.id === "empresa_instagram") v = String(v == null ? "" : v).trim().replace(/^@+/, "");
      guardado[c.id] = leerCampo({ ...c, requerido: !c.opcional }, v, errores);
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

    guardado.logos = guardado.logos || {};
    for (const [clave, img] of Object.entries(imagenes)) {
      if (!LOGOS[clave]) continue;
      if (img === "defecto") { delete guardado.logos[clave]; continue; }
      const nombre = `logo-${clave}${img.ext}`;
      fs.mkdirSync(almacen.dir, { recursive: true });
      fs.writeFileSync(almacen.ruta(nombre), img.buf);
      guardado.logos[clave] = nombre;
    }
    delete guardado.logo; // logo único de la etapa 1, reemplazado por los dos logos

    almacen.escribir("empresa.json", guardado);
    if (cambiosNum.length) almacen.conCandado("documentos", () => {
      const num = numeracion();
      for (const [id, s] of cambiosNum) num[id] = s;
      almacen.escribir("numeracion.json", num);
    });
    return empresa();
  }

  // ── Compradores (compartidos entre todos los documentos) ──
  const comprador = dni => almacen.leer("compradores.json", {})[String(dni).replace(/\D/g, "")] || null;
  function guardarComprador(c, cuando) {
    const todos = almacen.leer("compradores.json", {}), antes = todos[c.dni] || {};
    todos[c.dni] = { nombre: c.nombre, telefono: c.telefono, domicilio: c.domicilio, localidad: c.localidad,
      provincia: c.provincia || antes.provincia || "", actualizado: cuando };
    almacen.escribir("compradores.json", todos);
  }

  // ── Documentos guardados ──
  function obtener(id, numero) {
    tipo(id);
    if (!NUMERO.test(numero)) throw errorUsuario("Ese documento no existe.", 404);
    const base = path.join(dirDocs(id), numero);
    try { return { doc: JSON.parse(fs.readFileSync(base + ".json", "utf8")), html: fs.readFileSync(base + ".html", "utf8") }; }
    catch (e) { if (e.code === "ENOENT") throw errorUsuario("Ese documento no existe.", 404); throw e; }
  }
  const guardarDoc = doc => almacen.escribir(path.join("documentos", doc.tipo, doc.numero + ".json"), doc);

  function listar(slug) {
    const lista = [];
    for (const t of tipos.values()) {
      let archivos = [];
      try { archivos = fs.readdirSync(dirDocs(t.id)).filter(f => f.endsWith(".json")); } catch {}
      for (const f of archivos) {
        const d = JSON.parse(fs.readFileSync(path.join(dirDocs(t.id), f), "utf8"));
        if (slug && d.auto.slug !== slug) continue;
        lista.push({ tipo: d.tipo, nombre: d.nombre, numero: d.numero, estado: d.estado, creado: d.creado, fecha: d.fecha, slug: d.auto.slug,
          comprador: d.comprador.nombre, dni: d.comprador.dni || "", resumen: d.resumen, anulacion: d.anulacion, creadoPor: d.creadoPor || null, aplicadaEn: d.aplicadaEn || null, numeroInterno: !!t.numeroInterno });
      }
    }
    return lista.sort((a, b) => b.creado.localeCompare(a.creado));
  }

  // Lo que cada tipo puede consultar y hacer sobre el auto en sus reglas (lib/tipos/).
  function contexto(slug) {
    const auto = autos.obtener(slug);
    if (!auto) throw errorUsuario("Esa publicación ya no existe.", 404);
    const ctx = {
      auto, docs: listar(slug),
      vigente: id => ctx.docs.find(d => d.tipo === id && d.estado === "vigente") || null,
      leer: (id, numero) => obtener(id, numero).doc,
      marcar: (id, numero, cambios) => { const d = obtener(id, numero).doc; Object.assign(d, cambios); guardarDoc(d); ctx.docs = listar(slug); },
      setEstado: estado => { autos.setEstado(slug, estado); ctx.auto = autos.obtener(slug); },
      guardarPrivado: cambios => { autos.guardarPrivado(slug, cambios); ctx.auto = autos.obtener(slug); },
      comprador,
    };
    return ctx;
  }

  // ── Armado ──
  function leerEntrada(t, entrada) {
    const errores = [], comp = {}, op = {};
    for (const c of camposComprador(t)) comp[c.id] = leerCampo(c, (entrada.comprador || {})[c.id], errores);
    for (const c of t.campos) op[c.id] = leerCampo(c, (entrada.operacion || {})[c.id], errores);
    if (!errores.length && t.validar) errores.push(...t.validar(op));
    return { comprador: comp, op, errores, duplicado: !!(t.conDuplicado && entrada.duplicado) };
  }

  // El auto con la patente: si no tiene y el documento la pide, se usa la del formulario (validada).
  function autoConDominio(t, ctx, entrada) {
    if (ctx.auto.dominio || !t.pideDominio) return { auto: ctx.auto, dominioNuevo: "" };
    const dominio = String(entrada.dominio || "").toUpperCase().replace(/[\s.\-_]/g, "");
    if (!dominio) throw errorUsuario("Cargá la patente del auto.");
    autos.validarDominio(ctx.auto.slug, dominio);
    return { auto: { ...ctx.auto, dominio }, dominioNuevo: dominio };
  }

  function armarDatos(t, leido, auto, numero, fecha, ejemplar) {
    const { datos: emp } = datosEmpresa();
    const comp = leido.comprador;
    const datos = {
      ...emp,
      logo_grupo_src: logoDataUri("grupo"), logo_marca_src: logoDataUri("marca"),
      ejemplar,
      fecha_dia: fecha.dia, fecha_mes: fecha.mes, fecha_anio: fecha.anio,
      comprador_nombre: comp.nombre, comprador_dni: formatoDni(comp.dni), comprador_telefono: comp.telefono,
      comprador_domicilio: comp.domicilio, comprador_localidad: comp.localidad, comprador_provincia: comp.provincia,
      vehiculo_dominio: auto.dominio || "", vehiculo_marca: auto.brand,
      vehiculo_modelo: [auto.model, auto.ver].filter(Boolean).join(" "), vehiculo_anio: String(auto.year),
      ...t.datos(leido.op, { auto }),
    };
    if (t.campoNumero) datos[t.campoNumero] = numero;
    return datos;
  }

  function renderizar(t, leido, auto, numero) {
    const fecha = t.fecha ? t.fecha(leido.op) : ahoraArgentina();
    const hojas = t.hojas(leido);
    const cache = {};
    const plantilla = nombre => cache[nombre] || (cache[nombre] = fs.readFileSync(path.join(dirPlantillas, nombre), "utf8"));
    const firma = { src: logoDataUri("firma"), ...datosEmpresa().datos };
    const html = unirHojas(hojas.map(h => estamparFirma(completar(plantilla(h.plantilla), armarDatos(t, leido, auto, numero, fecha, h.ejemplar)), firma)));
    const datos = armarDatos(t, leido, auto, numero, fecha, hojas[0].ejemplar);
    delete datos.logo_grupo_src; delete datos.logo_marca_src; // los logos quedan dentro del HTML guardado
    return { html, datos, hojas: hojas.map(h => `${h.plantilla.replace(".html", "")}: ${h.ejemplar}`), fecha };
  }

  // Qué documentos se pueden generar para un auto, y por qué no los que no.
  function acciones(slug) {
    const ctx = contexto(slug);
    return [...tipos.values()].filter(t => t.visible(ctx)).map(t => ({ tipo: t.id, nombre: t.nombre, bloqueo: t.bloqueo(ctx) || null }));
  }

  // Datos precompletados del formulario (ej. el comprador de la seña en el recibo de venta).
  function prellenar(id, slug) {
    const t = tipo(id), ctx = contexto(slug);
    const bloqueo = t.bloqueo(ctx);
    if (bloqueo) return { bloqueo };
    const p = t.prellenar ? t.prellenar(ctx) : {};
    if (p.comprador && p.comprador.dni) p.comprador = { ...p.comprador, ...(comprador(p.comprador.dni) || {}), dni: p.comprador.dni };
    return { comprador: p.comprador || null, operacion: p.operacion || {}, ayudas: p.ayudas || {}, avisos: p.avisos || [], pideDominio: !!(t.pideDominio && !ctx.auto.dominio) };
  }

  // Vista previa: el documento tal como va a salir, con el número que le tocaría (sin reservarlo).
  function vistaPrevia(id, entrada) {
    const t = tipo(id), ctx = contexto(String(entrada.auto || ""));
    const bloqueo = t.bloqueo(ctx);
    if (bloqueo) return { errores: [bloqueo] };
    const leido = leerEntrada(t, entrada);
    let auto;
    try { ({ auto } = autoConDominio(t, ctx, entrada)); } catch (e) { if (e.status === 400) leido.errores.unshift(e.message); else throw e; }
    if (leido.errores.length) return { errores: leido.errores };
    const numero = proximoNumero(id);
    return { errores: [], numero: t.numeroInterno ? null : numero, html: renderizar(t, leido, auto, numero).html };
  }

  // Genera el documento: asigna el número, guarda una copia fija (datos + HTML) que no cambia aunque
  // después se edite el auto, y aplica las reglas del tipo (estado del auto, seña aplicada, garantía...).
  // usuario: quién lo genera (queda registrado en el documento).
  function generar(id, entrada, { usuario } = {}) {
    const t = tipo(id);
    return almacen.conCandado("documentos", () => {
      const ctx = contexto(String(entrada.auto || ""));
      const bloqueo = t.bloqueo(ctx);
      if (bloqueo) throw errorUsuario(bloqueo, 409);
      const leido = leerEntrada(t, entrada);
      if (leido.errores.length) throw errorUsuario(leido.errores.join(" "));
      const { auto, dominioNuevo } = autoConDominio(t, ctx, entrada);
      const dir = dirDocs(id);
      fs.mkdirSync(dir, { recursive: true });
      const num = numeracion(), s = Object.assign({ puntoVenta: 1, ultimo: 0 }, num[id]);
      const creado = new Date().toISOString();
      for (let n = Math.max(s.ultimo, mayorEmitido(id, s.puntoVenta)) + 1; n <= 99999999; n++) {
        const numero = formatoNumero(s.puntoVenta, n);
        const r = renderizar(t, leido, auto, numero);
        const archivoHtml = path.join(dir, numero + ".html");
        try { fs.writeFileSync(archivoHtml, r.html, { flag: "wx" }); } // "wx": nunca pisa un documento que ya existe
        catch (e) { if (e.code === "EEXIST") continue; throw e; }
        const doc = {
          tipo: id, nombre: t.nombre, numero, estado: "vigente", creado, fecha: r.fecha.iso,
          auto: { slug: auto.slug, codigo: auto.codigo, descripcion: `${auto.brand} ${r.datos.vehiculo_modelo} ${auto.year}`, dominio: auto.dominio || "" },
          comprador: leido.comprador, operacion: leido.op, hojas: r.hojas, resumen: t.resumen(leido.op), datos: r.datos, anulacion: null,
          creadoPor: usuario ? { id: usuario.id, nombre: usuario.nombre } : null,
        };
        try {
          if (dominioNuevo) ctx.guardarPrivado({ dominio: dominioNuevo });
          if (t.alGenerar) t.alGenerar(doc, ctx);
          fs.writeFileSync(path.join(dir, numero + ".json"), JSON.stringify(doc, null, 2) + "\n", { flag: "wx" });
        } catch (e) { fs.rmSync(archivoHtml, { force: true }); throw e; }
        num[id] = { puntoVenta: s.puntoVenta, ultimo: n };
        almacen.escribir("numeracion.json", num);
        guardarComprador(leido.comprador, creado);
        return doc;
      }
      throw errorUsuario("Se agotó la numeración de este punto de venta.");
    });
  }

  // Anular no borra nada: el documento conserva su número y queda marcado. Cada tipo decide qué
  // se deshace (ej. anular la venta devuelve el auto a la web y la seña a vigente).
  function anular(id, numero, motivo, opciones = {}) {
    const t = tipo(id);
    return almacen.conCandado("documentos", () => {
      const { doc } = obtener(id, numero);
      if (doc.estado === "anulado") throw errorUsuario("Ese documento ya estaba anulado.");
      const ctx = contexto(doc.auto.slug);
      const bloqueo = t.bloqueoAnular ? t.bloqueoAnular(doc, ctx) : null;
      if (bloqueo) throw errorUsuario(bloqueo, 409);
      doc.estado = "anulado";
      doc.anulacion = { fecha: new Date().toISOString(), motivo: linea(motivo, 200).slice(0, 200), por: opciones.usuario ? { id: opciones.usuario.id, nombre: opciones.usuario.nombre } : null };
      guardarDoc(doc);
      ctx.docs = listar(doc.auto.slug);
      const efecto = t.alAnular ? t.alAnular(doc, ctx, opciones) || {} : {};
      return { doc, ...efecto };
    });
  }

  function describir() {
    return {
      comprador: COMPRADOR, provincias: PROVINCIAS,
      tipos: [...tipos.values()].map(t => ({ id: t.id, nombre: t.nombre, campos: t.campos, compradorRequiere: t.compradorRequiere || [],
        conDuplicado: !!t.conDuplicado, opcionLiberar: !!t.opcionLiberar, numeroInterno: !!t.numeroInterno })),
    };
  }

  return { tipo, describir, empresa, guardarEmpresa, comprador, acciones, prellenar, vistaPrevia, generar, obtener, anular, listar };
}

module.exports = { crearDocumentos, completar, estamparFirma, unirHojas, escapar, formatoNumero, COMPRADOR, EMPRESA, LOGOS, PROVINCIAS, TIPOS, MONTO_MAX };
