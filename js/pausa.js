// Web pública: soltar la conexión en vivo cuando nadie mira (cuida el límite de conexiones
// Realtime del plan gratis). Todo en silencio: nunca se muestra un aviso de pausa ni de conexión.
//
// - Página oculta 30 s → se cierran los canales y se frena el modo consulta.
// - Visible pero sin tocar nada 10 min (sin pointerdown, scroll ni keydown) → lo mismo.
// - Al volver a la página o al primer toque → se traen los datos y se reabre el canal.

export function soltarCuandoNadieMira(almacen, { ocultoMs = 30_000, quietoMs = 10 * 60_000 } = {}) {
  let timerOculto = null;
  let timerQuieto = null;

  const contarQuieto = () => {
    clearTimeout(timerQuieto);
    timerQuieto = setTimeout(() => almacen.pausar(), quietoMs);
  };

  const actividad = () => {
    if (document.visibilityState !== 'visible') return;
    if (almacen.pausado) almacen.reanudar();
    contarQuieto();
  };
  for (const ev of ['pointerdown', 'keydown', 'scroll']) {
    addEventListener(ev, actividad, { passive: true, capture: true });
  }

  document.addEventListener('visibilitychange', () => {
    clearTimeout(timerOculto);
    if (document.visibilityState === 'hidden') {
      clearTimeout(timerQuieto);
      timerOculto = setTimeout(() => almacen.pausar(), ocultoMs);
    } else {
      if (almacen.pausado) almacen.reanudar();
      contarQuieto();
    }
  });

  if (document.visibilityState === 'visible') contarQuieto();
  return { reiniciar: contarQuieto };
}
