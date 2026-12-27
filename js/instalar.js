// Web pública: ofrece instalar la app al entrar desde el navegador.
// - Android y compu (Chrome, Edge, Samsung): botón "Instalar", cuando el navegador avisa que se puede.
// - iPhone/iPad: no hay forma de instalar con un botón; se muestran los pasos.
// - App ya instalada, o abierta dentro de Instagram/Facebook (ahí no se puede instalar): no aparece nada.
// Con la ✕ el cartel no vuelve a salir; queda un link chico al pie para el que se arrepiente.
const CLAVE = 'nocturno_instalar_cerrado';

const ua = navigator.userAgent;
const esIOS = /iphone|ipad|ipod/i.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const dentroDeOtraApp = /FBAN|FBAV|FB_IAB|Instagram/i.test(ua);
const instalada = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;

const ICO_COMPARTIR = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 15V3"/><path d="M8 7l4-4 4 4"/><path d="M7 11H5v10h14V11h-2"/></svg>';
const ICO_CERRAR = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>';

let pedido = null; // aviso del navegador de que se puede instalar
let cerrado = false;
try { cerrado = localStorage.getItem(CLAVE) === '1'; } catch { /* sin storage */ }

function recordar(valor) {
  cerrado = valor;
  try { if (valor) localStorage.setItem(CLAVE, '1'); else localStorage.removeItem(CLAVE); } catch { /* sin storage */ }
}

function pintar() {
  const cartel = document.getElementById('instalar');
  const pie = document.getElementById('instalar-pie');
  const sePuede = !instalada() && !dentroDeOtraApp && (pedido || esIOS);
  cartel.innerHTML = sePuede && !cerrado ? `
    <section class="instalar-web" aria-label="Instalar la app">
      <img src="assets/icon-192.png" alt="" width="40" height="40">
      <div class="txt"><b>Instalá la app del torneo</b>
        <span class="ayuda">${pedido ? 'Queda con su ícono, como cualquier otra app.' : `Tocá Compartir ${ICO_COMPARTIR} y después "Agregar a inicio".`}</span></div>
      ${pedido ? '<button class="btn primario" type="button" data-instalar>Instalar</button>' : ''}
      <button class="btn-icono" type="button" data-cerrar-instalar aria-label="Cerrar">${ICO_CERRAR}</button>
    </section>` : '';
  pie.innerHTML = sePuede && cerrado ? '<button class="link-instalar" type="button" data-abrir-instalar>Instalar la app</button>' : '';
}

async function instalar() {
  if (!pedido) return;
  const p = pedido;
  pedido = null; // cada aviso del navegador sirve para una sola vez
  try { await p.prompt(); await p.userChoice; } catch { /* lo canceló */ }
  pintar();
}

export function ofrecerInstalar() {
  addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); pedido = e; pintar(); });
  addEventListener('appinstalled', () => { pedido = null; pintar(); });
  document.addEventListener('click', (e) => {
    if (e.target.closest('[data-instalar]')) instalar();
    else if (e.target.closest('[data-cerrar-instalar]')) { recordar(true); pintar(); }
    else if (e.target.closest('[data-abrir-instalar]')) {
      if (pedido) instalar();
      else { recordar(false); pintar(); scrollTo(0, 0); }
    }
  });
  pintar();
}
