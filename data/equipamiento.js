// Equipamiento que se puede tildar en cada publicación (panel) y que se muestra en la ficha del auto (web).
// Lo usan la página, el panel y el servidor (que valida los ids). Para sumar un ítem: agregalo acá,
// con un id nuevo. No cambies ni borres el id de uno que ya se usa: las publicaciones guardan los ids.
(function (global) {
  var EQUIPAMIENTO = [
    { grupo: "Seguridad", items: [
      { id: "abs", nombre: "Frenos ABS" },
      { id: "airbags", nombre: "Airbags frontales" },
      { id: "airbags-lat", nombre: "Airbags laterales o de cortina" },
      { id: "esp", nombre: "Control de estabilidad" },
      { id: "isofix", nombre: "Anclajes ISOFIX" },
      { id: "sensores", nombre: "Sensores de estacionamiento" },
      { id: "camara", nombre: "Cámara de retroceso" },
    ] },
    { grupo: "Confort", items: [
      { id: "aire", nombre: "Aire acondicionado" },
      { id: "climatizador", nombre: "Climatizador automático" },
      { id: "direccion", nombre: "Dirección asistida" },
      { id: "vidrios", nombre: "Levantavidrios eléctricos" },
      { id: "cierre", nombre: "Cierre centralizado con comando" },
      { id: "espejos", nombre: "Espejos eléctricos" },
      { id: "crucero", nombre: "Control de velocidad crucero" },
      { id: "sin-llave", nombre: "Arranque sin llave" },
      { id: "cuero", nombre: "Tapizado de cuero" },
      { id: "techo", nombre: "Techo solar o panorámico" },
    ] },
    { grupo: "Multimedia", items: [
      { id: "pantalla", nombre: "Pantalla táctil" },
      { id: "carplay", nombre: "Android Auto / Apple CarPlay" },
      { id: "bluetooth", nombre: "Bluetooth" },
      { id: "usb", nombre: "Puertos USB" },
      { id: "computadora", nombre: "Computadora de a bordo" },
    ] },
    { grupo: "Exterior", items: [
      { id: "llantas", nombre: "Llantas de aleación" },
      { id: "antinieblas", nombre: "Faros antiniebla" },
      { id: "led", nombre: "Luces LED" },
      { id: "barras", nombre: "Barras de techo" },
      { id: "4x4", nombre: "Tracción 4x4" },
      { id: "enganche", nombre: "Enganche de remolque" },
    ] },
  ];
  if (typeof module !== "undefined" && module.exports) module.exports = EQUIPAMIENTO;
  else global.MASIV_EQUIPAMIENTO = EQUIPAMIENTO;
})(this);
