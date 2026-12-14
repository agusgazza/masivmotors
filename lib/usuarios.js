// Usuarios del panel y sus permisos.
//
// Se guardan en data/privado/usuarios.json (fuera de git y nunca servido por URL). Las claves no se
// guardan: se guarda un hash con scrypt y una sal al azar (con el crypto de Node, sin dependencias).
// Si el archivo no existe, se crea el primer administrador con ADMIN_USER / ADMIN_PASS.
//
// Ver la información del panel es para todos los usuarios activos; los permisos son para hacer cambios.
"use strict";
const crypto = require("crypto");

const PERMISOS = [
  { id: "publicaciones", nombre: "Publicaciones", detalle: "Crear, editar, pausar y ordenar autos." },
  { id: "eliminar", nombre: "Eliminar publicaciones", detalle: "Borrar autos del todo (no se puede deshacer)." },
  { id: "documentos", nombre: "Documentos", detalle: "Generar recibos de seña y de venta y documentos de entrega." },
  { id: "credito", nombre: "Consultar crédito", detalle: "Consultar en el BCRA si un cliente es apto para el crédito." },
  { id: "anular", nombre: "Anular documentos", detalle: "Anular recibos y documentos de entrega." },
  { id: "permutas", nombre: "Permutas", detalle: "Cambiar el estado, anotar y eliminar consultas de permuta." },
  { id: "configuracion", nombre: "Configuración", detalle: "WhatsApp de la web, datos de la empresa, logos y numeración." },
  { id: "usuarios", nombre: "Usuarios", detalle: "Crear usuarios, cambiar sus permisos y sus claves." },
];
const TODOS = PERMISOS.map(p => p.id);
// Perfiles para cargar rápido los permisos; después se ajustan uno por uno.
const PERFILES = {
  administrador: TODOS,
  vendedor: ["publicaciones", "documentos", "credito", "permutas"],
};
// Permisos que se sumaron después de crear usuarios: a quién se le dan solos la primera vez.
// (Después cada uno se puede sacar o poner a mano, y no se vuelve a dar.)
const PERMISOS_NUEVOS = { credito: u => u.permisos.includes("documentos") };
// Los que existían cuando se guardaron los primeros usuarios (sin "permisosConocidos").
const PERMISOS_ORIGINALES = ["publicaciones", "eliminar", "documentos", "anular", "permutas", "configuracion", "usuarios"];
const USUARIO = /^[a-z0-9._-]{3,30}$/;
const CLAVE_MIN = 8;

const error = (status, message) => Object.assign(new Error(message), { status });

function hashClave(clave) {
  const sal = crypto.randomBytes(16);
  return `scrypt$${sal.toString("hex")}$${crypto.scryptSync(String(clave), sal, 32).toString("hex")}`;
}
function claveCorrecta(clave, guardado) {
  const [alg, sal, hash] = String(guardado || "").split("$");
  if (alg !== "scrypt" || !sal || !hash) return false;
  const calculado = crypto.scryptSync(String(clave), Buffer.from(sal, "hex"), 32);
  const esperado = Buffer.from(hash, "hex");
  return esperado.length === calculado.length && crypto.timingSafeEqual(calculado, esperado);
}
const HASH_DE_RELLENO = hashClave(crypto.randomBytes(12).toString("hex")); // para que un usuario inexistente tarde lo mismo

// Lo que se puede mostrar de un usuario (nunca el hash de la clave).
const publico = u => ({ id: u.id, usuario: u.usuario, nombre: u.nombre, permisos: u.permisos, activo: u.activo, creado: u.creado, creadoPor: u.creadoPor || null, ultimoAcceso: u.ultimoAcceso || null });

function validarClave(clave) {
  if (String(clave || "").length < CLAVE_MIN) throw error(400, `La clave tiene que tener al menos ${CLAVE_MIN} caracteres.`);
}
const limpiarPermisos = p => TODOS.filter(id => (Array.isArray(p) ? p : []).includes(id));

function crearUsuarios({ almacen, inicial }) {
  function todos() {
    let lista = almacen.leer("usuarios.json", null);
    if (!lista) {
      // Primera vez: el administrador inicial, con la clave que se configuró al iniciar el servidor.
      lista = [{ id: crypto.randomBytes(6).toString("hex"), usuario: String(inicial.usuario).toLowerCase(), nombre: "Administrador",
        clave: hashClave(inicial.clave), permisos: TODOS, permisosConocidos: TODOS, activo: true, creado: new Date().toISOString(), creadoPor: null }];
      almacen.escribir("usuarios.json", lista);
    }
    // Permisos nuevos: se dan una sola vez a quien corresponde.
    let cambio = false;
    for (const u of lista) {
      const conocidos = u.permisosConocidos || PERMISOS_ORIGINALES;
      for (const p of TODOS) if (!conocidos.includes(p)) {
        if (PERMISOS_NUEVOS[p] && PERMISOS_NUEVOS[p](u) && !u.permisos.includes(p)) u.permisos = limpiarPermisos([...u.permisos, p]);
        cambio = true;
      }
      if (cambio) u.permisosConocidos = TODOS;
    }
    if (cambio) almacen.escribir("usuarios.json", lista);
    return lista;
  }
  const guardar = lista => almacen.escribir("usuarios.json", lista);
  const buscar = (lista, id) => { const u = lista.find(x => x.id === id); if (!u) throw error(404, "Ese usuario no existe."); return u; };
  // Siempre tiene que quedar alguien activo que pueda administrar usuarios.
  function controlarAdministradores(lista) {
    if (!lista.some(u => u.activo && u.permisos.includes("usuarios")))
      throw error(400, "Tiene que quedar al menos un usuario activo con el permiso de Usuarios.");
  }

  // Devuelve el usuario si la clave es correcta y está activo; si no, null.
  function login(usuario, clave) {
    const u = todos().find(x => x.usuario === String(usuario || "").trim().toLowerCase());
    const ok = claveCorrecta(clave, u ? u.clave : HASH_DE_RELLENO);
    return u && ok && u.activo ? publico(u) : null;
  }

  function obtener(id) { const u = todos().find(x => x.id === id); return u ? publico(u) : null; }
  const listar = () => todos().map(publico);

  function crear(datos, por) {
    return almacen.conCandado("usuarios", () => {
      const lista = todos();
      const usuario = String(datos.usuario || "").trim().toLowerCase(), nombre = String(datos.nombre || "").replace(/\s+/g, " ").trim().slice(0, 50);
      if (!USUARIO.test(usuario)) throw error(400, "El usuario tiene que tener de 3 a 30 letras o números, sin espacios (puede llevar . _ -).");
      if (lista.some(u => u.usuario === usuario)) throw error(400, `Ya existe el usuario "${usuario}".`);
      if (nombre.length < 2) throw error(400, "Escribí el nombre de la persona.");
      validarClave(datos.clave);
      const nuevo = { id: crypto.randomBytes(6).toString("hex"), usuario, nombre, clave: hashClave(datos.clave), permisos: limpiarPermisos(datos.permisos), permisosConocidos: TODOS,
        activo: true, creado: new Date().toISOString(), creadoPor: por ? { id: por.id, nombre: por.nombre } : null };
      lista.push(nuevo);
      guardar(lista);
      return publico(nuevo);
    });
  }

  // Cambia nombre, permisos o si está activo. Nadie puede desactivarse a sí mismo.
  function editar(id, datos, por) {
    return almacen.conCandado("usuarios", () => {
      const lista = todos(), u = buscar(lista, id);
      if (datos.nombre !== undefined) {
        const nombre = String(datos.nombre).replace(/\s+/g, " ").trim().slice(0, 50);
        if (nombre.length < 2) throw error(400, "Escribí el nombre de la persona.");
        u.nombre = nombre;
      }
      if (datos.permisos !== undefined) u.permisos = limpiarPermisos(datos.permisos);
      if (datos.activo !== undefined) {
        if (!datos.activo && por && por.id === id) throw error(400, "No podés desactivar tu propio usuario.");
        u.activo = !!datos.activo;
      }
      controlarAdministradores(lista);
      guardar(lista);
      return publico(u);
    });
  }

  // El administrador le pone una clave nueva a otro usuario (por ejemplo, si se la olvidó).
  function cambiarClave(id, nueva) {
    validarClave(nueva);
    return almacen.conCandado("usuarios", () => {
      const lista = todos(), u = buscar(lista, id);
      u.clave = hashClave(nueva);
      guardar(lista);
      return publico(u);
    });
  }

  // Cada uno cambia su propia clave, con la actual.
  function cambiarMiClave(id, actual, nueva) {
    validarClave(nueva);
    return almacen.conCandado("usuarios", () => {
      const lista = todos(), u = buscar(lista, id);
      if (!claveCorrecta(actual, u.clave)) throw error(400, "La clave actual no es correcta.");
      u.clave = hashClave(nueva);
      guardar(lista);
      return publico(u);
    });
  }

  function registrarAcceso(id) {
    try { almacen.conCandado("usuarios", () => { const lista = todos(), u = lista.find(x => x.id === id); if (u) { u.ultimoAcceso = new Date().toISOString(); guardar(lista); } }); } catch {}
  }

  return { login, obtener, listar, crear, editar, cambiarClave, cambiarMiClave, registrarAcceso };
}

module.exports = { crearUsuarios, PERMISOS, PERFILES, TODOS, hashClave, claveCorrecta };
