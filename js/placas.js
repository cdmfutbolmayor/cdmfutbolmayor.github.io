// Placas para compartir (Instagram y WhatsApp), dibujadas en canvas en el mismo celular.
// TODAS miden 1080×1920 (pantalla completa) y usan la misma plantilla: `base()` dibuja el fondo, el encabezado y el
// pie, siempre en el mismo lugar, y `armarPlacas()` rellena el medio con lo que diga la placa.
import {
  cfg, calcularTabla, calcularGoleadores, fechasOrdenadas, ganadorPartido, armarCruces, hayPlayoff, NOMBRE_RONDA,
  nombreCruce, esReprogramado, tieneResultado, COLUMNAS_TABLA, valorColumna, incidenciasPartido,
  libresDeFecha, tarjetasDeFecha,
} from './calculos.js';
import { itemsDeFecha } from './fixture.js';
import { fechaCorta, fechaLarga, fechaLargaMin, hora, inicial, plural, textoSobre, toISO } from './util.js';
import { golesPorLado, hayPenales, mapaEquipos, nombreLado, partidoVisible, textoFinAnticipado, textoCuenta } from './ui.js';

export const PLACA_ANCHO = 1080; // 9:16, pantalla completa: historias de Instagram y estados de WhatsApp
export const PLACA_ALTO = 1920;
/** Lugar del contenido. Arriba y abajo queda aire para lo que Instagram y WhatsApp ponen encima (nombre, respuesta). */
export const PLACA_ZONA = { arriba: 420, abajo: 1680 };
const W = PLACA_ANCHO;
const H = PLACA_ALTO;
const X0 = 64; // margen de los costados
const AN = W - X0 * 2;
const AZUL = '#0b2d5b';
const CLARO = '#b8c9e3';
const TIT = '"Barlow Condensed", "Arial Narrow", sans-serif';
const TXT = 'Inter, system-ui, sans-serif';

// ── Recursos ───────────────────────────────────────────────

const imagenes = new Map();
function cargarImagen(src) {
  if (!src) return Promise.resolve(null);
  if (imagenes.has(src)) return imagenes.get(src);
  const p = new Promise((ok) => {
    const img = new Image();
    if (!src.startsWith('data:')) img.crossOrigin = 'anonymous';
    img.onload = () => ok(img);
    img.onerror = () => ok(null);
    img.src = src;
  });
  imagenes.set(src, p);
  return p;
}

async function prepararFuentes() {
  if (!document.fonts) return;
  await Promise.all([
    document.fonts.load(`700 76px ${TIT}`),
    document.fonts.load(`600 40px ${TIT}`),
    document.fonts.load(`400 30px ${TXT}`),
    document.fonts.load(`600 30px ${TXT}`),
    document.fonts.load(`700 30px ${TXT}`),
  ].map((p) => p.catch(() => {})));
  await document.fonts.ready;
}

async function precargarEscudos(equipos) {
  await Promise.all(equipos.filter((e) => e && e.escudo_url).map((e) => cargarImagen(e.escudo_url)));
}

// ── Dibujo ─────────────────────────────────────────────────

function rect(ctx, x, y, w, h, r, fill) {
  ctx.beginPath();
  ctx.roundRect ? ctx.roundRect(x, y, w, h, r) : ctx.rect(x, y, w, h);
  ctx.fillStyle = fill;
  ctx.fill();
}

function fuente(ctx, peso, tam, fam = TXT) {
  ctx.font = `${peso} ${tam}px ${fam}`;
}

/** Escribe texto achicándolo (y si hace falta cortándolo con …) para que entre en maxW. */
function texto(ctx, t, x, y, { maxW = 9999, tam = 30, peso = 600, fam = TXT, color = '#1a1a1a', align = 'left', min = 18 } = {}) {
  t = String(t ?? '');
  let s = tam;
  fuente(ctx, peso, s, fam);
  while (s > min && ctx.measureText(t).width > maxW) { s -= 1; fuente(ctx, peso, s, fam); }
  let out = t;
  if (ctx.measureText(out).width > maxW) {
    while (out.length > 1 && ctx.measureText(`${out}…`).width > maxW) out = out.slice(0, -1);
    out += '…';
  }
  ctx.fillStyle = color;
  ctx.textAlign = align;
  ctx.textBaseline = 'middle';
  ctx.fillText(out, x, y);
  return s;
}

/**
 * Parte el texto en renglones (hasta `max`) para que entre en maxW, sin cortarlo con "…": si no entra ni en
 * `max` renglones, achica la letra hasta `min`. Devuelve { lineas, tam }.
 */
function partirLineas(ctx, t, maxW, { tam = 30, peso = 600, fam = TXT, max = 2, min = 18 } = {}) {
  const palabras = String(t ?? '').trim().split(/[^\S\u00a0]+/).filter(Boolean); // el espacio que no corta une palabras
  for (let s = tam; s >= min; s--) {
    fuente(ctx, peso, s, fam);
    const lineas = [];
    let actual = '';
    let entra = true;
    for (const p of palabras) {
      const prueba = actual ? `${actual} ${p}` : p;
      if (ctx.measureText(prueba).width <= maxW) { actual = prueba; continue; }
      if (ctx.measureText(p).width > maxW) { entra = false; break; } // una palabra sola no entra: más chica
      if (actual) lineas.push(actual);
      actual = p;
    }
    if (actual) lineas.push(actual);
    if (entra && lineas.length <= max) return { lineas, tam: s };
  }
  // Último recurso (no debería pasar con nombres de hasta 40 letras): en un renglón con la letra mínima
  return { lineas: [palabras.join(' ')], tam: min };
}

/** Escribe renglones ya partidos, centrados en (x, cy) como bloque. Devuelve el alto. */
function escribirLineas(ctx, { lineas, tam }, x, cy, { peso = 600, fam = TXT, color = '#1a1a1a', align = 'center', interlinea = 1.2 } = {}) {
  const paso = tam * interlinea;
  const y0 = cy - ((lineas.length - 1) * paso) / 2;
  fuente(ctx, peso, tam, fam);
  ctx.fillStyle = color;
  ctx.textAlign = align;
  ctx.textBaseline = 'middle';
  lineas.forEach((l, i) => ctx.fillText(l, x, y0 + i * paso));
  return lineas.length * paso;
}

/** Pelotita (gol) de diámetro d, centrada en (cx, cy). */
function dibujarPelota(ctx, cx, cy, d) {
  ctx.save();
  ctx.beginPath();
  ctx.arc(cx, cy, d / 2, 0, Math.PI * 2);
  ctx.fillStyle = '#fff';
  ctx.fill();
  ctx.lineWidth = Math.max(2, d * 0.09);
  ctx.strokeStyle = '#1a1a1a';
  ctx.stroke();
  ctx.beginPath();
  const r = d * 0.2;
  for (let i = 0; i < 5; i++) {
    const a = -Math.PI / 2 + (i * 2 * Math.PI) / 5;
    const px = cx + r * Math.cos(a);
    const py = cy + r * Math.sin(a);
    if (i) ctx.lineTo(px, py); else ctx.moveTo(px, py);
  }
  ctx.closePath();
  ctx.fillStyle = '#1a1a1a';
  ctx.fill();
  ctx.restore();
}

/** Tarjeta chica (roja, si no se pide otro color), centrada en (cx, cy). */
function dibujarTarjeta(ctx, cx, cy, alto, color = '#d32f2f') {
  const ancho = alto * 0.7;
  rect(ctx, cx - ancho / 2, cy - alto / 2, ancho, alto, 3, color);
}

function dibujarEscudo(ctx, eq, cx, cy, d) {
  const img = eq && eq.escudo_url ? imagenesListas.get(eq.escudo_url) : null;
  ctx.save();
  ctx.beginPath();
  ctx.arc(cx, cy, d / 2, 0, Math.PI * 2);
  ctx.closePath();
  if (img) {
    ctx.fillStyle = '#fff';
    ctx.fill();
    ctx.clip();
    ctx.drawImage(img, cx - d / 2, cy - d / 2, d, d);
  } else {
    const color = (eq && eq.color) || '#98a2b0';
    ctx.fillStyle = color;
    ctx.fill();
    fuente(ctx, 700, Math.round(d * 0.48));
    ctx.fillStyle = textoSobre(color);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(eq ? inicial(eq.nombre) : '?', cx, cy + d * 0.02);
  }
  ctx.restore();
}

const imagenesListas = new Map();

/** El fondo de todas las placas: azul de arriba a abajo, con las líneas de una cancha. */
function dibujarFondo(ctx) {
  const g = ctx.createLinearGradient(0, 0, 0, H);
  g.addColorStop(0, '#15468a');
  g.addColorStop(0.45, AZUL);
  g.addColorStop(1, '#061b38');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, W, H);
  // Franjas del césped
  ctx.fillStyle = 'rgba(255,255,255,.022)';
  for (let i = 0; i < 12; i += 2) ctx.fillRect(0, (i * H) / 12, W, H / 12);
  // Líneas de la cancha
  ctx.save();
  ctx.strokeStyle = 'rgba(255,255,255,.13)';
  ctx.lineWidth = 5;
  const m = 30;
  const cx = W / 2;
  const caja = (w, h) => {
    ctx.strokeRect(cx - w / 2, m, w, h);
    ctx.strokeRect(cx - w / 2, H - m - h, w, h);
  };
  const arco = (x, y, r, a, b) => { ctx.beginPath(); ctx.arc(x, y, r, a, b); ctx.stroke(); };
  ctx.strokeRect(m, m, W - m * 2, H - m * 2);
  caja(300, 46);
  caja(620, 108);
  ctx.beginPath();
  ctx.moveTo(m, H / 2);
  ctx.lineTo(W - m, H / 2);
  ctx.stroke();
  arco(cx, H / 2, 190, 0, Math.PI * 2);
  for (const [x, y, a] of [[m, m, 0], [W - m, m, Math.PI / 2], [W - m, H - m, Math.PI], [m, H - m, -Math.PI / 2]]) arco(x, y, 30, a, a + Math.PI / 2);
  ctx.restore();
}

/** La plantilla: fondo, encabezado y pie. `parte` ("1 de 2") va arriba a la derecha si el contenido va en varias placas. */
async function base(D, titulo, pie, parte = '') {
  await prepararFuentes();
  const c = cfg(D);
  const logo = await cargarImagen(new URL('../assets/logo-mitre-75.jpg', import.meta.url).href);
  await precargarEscudos(D.equipos || []);
  for (const e of D.equipos || []) {
    if (e.escudo_url) imagenesListas.set(e.escudo_url, await cargarImagen(e.escudo_url));
  }
  const cv = document.createElement('canvas');
  cv.width = W;
  cv.height = H;
  const ctx = cv.getContext('2d');
  dibujarFondo(ctx);

  // Encabezado
  rect(ctx, X0, 208, 136, 168, 14, '#fff');
  if (logo) {
    const s = Math.min(124 / logo.width, 156 / logo.height);
    ctx.drawImage(logo, 132 - (logo.width * s) / 2, 292 - (logo.height * s) / 2, logo.width * s, logo.height * s);
  }
  texto(ctx, `${(c.nombre || 'Nocturno Comercial').toUpperCase()} · C.D. MITRE`, 232, 246, { tam: 36, peso: 700, fam: TIT, color: CLARO, maxW: parte ? 660 : 784 });
  if (parte) texto(ctx, parte, W - X0, 246, { tam: 36, peso: 700, fam: TIT, color: '#fff', align: 'right' });
  texto(ctx, titulo.toUpperCase(), 232, 324, { tam: 88, peso: 700, fam: TIT, color: '#fff', maxW: 784, min: 40 });

  // Pie
  const prox = pie === undefined ? textoProxima(D) : pie;
  if (prox) texto(ctx, prox, W / 2, 1732, { tam: 34, peso: 600, color: '#fff', align: 'center', maxW: AN });
  return { cv, ctx };
}

/** Medidas para un tamaño t entre 0 (mínimo) y 1 (máximo), a partir de { nombre: [mínimo, máximo] }. */
function medidas(rangos, t) {
  return Object.fromEntries(Object.entries(rangos).map(([k, [min, max]]) => [k, Math.round(min + (max - min) * t)]));
}

/**
 * Rellena la plantilla con una lista de bloques y devuelve las placas, todas de 1080×1920.
 *  - `medir(ctx, t)`: los bloques medidos ({ alto, … }) para un tamaño t de 0 (letra mínima) a 1 (máxima).
 *  - `dibujar(ctx, bloque, y, alto)`: dibuja uno.
 * Con poco contenido se agranda todo parejo y con mucho se achica; lo que sobra se reparte y queda centrado. Si no
 * entra ni con la letra mínima, sigue en otra placa ("1 de 2"): nunca se alarga la imagen ni se corta un bloque.
 *  - `cab`: { alto, dibujar(ctx, y) } que se repite arriba de los bloques. `notas`: renglones fijos abajo.
 *  - `llenar`: un solo bloque que ocupa todo el lugar. `unaSola`: todo en una placa; si no entra, se achica entero.
 */
async function armarPlacas(D, { titulo, pie, medir, dibujar, gap = [12, 28], cab = null, notas = [], llenar = false, unaSola = false, vacio = '' }) {
  await prepararFuentes(); // para medir bien
  const top = PLACA_ZONA.arriba;
  const fin = PLACA_ZONA.abajo - (notas.length ? notas.length * 44 + 16 : 0);
  const altoCab = cab ? cab.alto : 0;
  const disp = fin - top - altoCab;
  const ctxM = document.createElement('canvas').getContext('2d');
  const gapDe = (t) => Math.round(gap[0] + (gap[1] - gap[0]) * t);
  let bloques = medir(ctxM, 0);
  if (!bloques.length) {
    const { cv, ctx } = await base(D, titulo, pie);
    rect(ctx, X0, H / 2 - 110, AN, 220, 16, '#fff');
    texto(ctx, vacio, W / 2, H / 2, { tam: 42, color: AZUL, align: 'center', maxW: AN - 60 });
    return [cv];
  }
  const largo = (bs, g) => bs.reduce((a, b) => a + b.alto, 0) + (bs.length - 1) * g;
  const paginas = unaSola ? [bloques.map((_, i) => i)] : repartir(bloques.map((b) => b.alto), disp, gapDe(0));
  // El tamaño más grande con el que entran todas las placas (todas con la misma letra)
  let g = gapDe(0);
  for (let i = 50; i > 0; i--) {
    const bs = medir(ctxM, i / 50);
    if (paginas.every((is) => largo(is.map((n) => bs[n]), gapDe(i / 50)) <= disp)) { bloques = bs; g = gapDe(i / 50); break; }
  }
  const placas = [];
  for (const [n, is] of paginas.entries()) {
    const { cv, ctx } = await base(D, titulo, pie, paginas.length > 1 ? `${n + 1} de ${paginas.length}` : '');
    const bs = is.map((i) => bloques[i]);
    // Lo que sobra: las filas crecen un poco y el bloque queda centrado en alto
    const sobra = Math.max(0, disp - largo(bs, g));
    const extra = llenar ? sobra : Math.min(Math.min(...bs.map((b) => b.alto)) * 0.6, sobra / bs.length);
    const total = largo(bs, g) + extra * bs.length;
    notas.forEach((t, i) => texto(ctx, t, W / 2, fin + 42 + i * 44, { tam: 30, peso: 500, color: CLARO, align: 'center', maxW: AN }));
    // Un solo bloque que no entra ni con la letra mínima (más de 25 goleadores de un lado): se achica entero, no se corta
    const k = Math.min(1, disp / total);
    let y = Math.max(0, (disp - total) / 2);
    ctx.translate((W * (1 - k)) / 2, top);
    ctx.scale(k, k);
    if (cab) { cab.dibujar(ctx, y); y += altoCab; }
    for (const b of bs) {
      dibujar(ctx, b, y, b.alto + extra);
      y += b.alto + extra + g;
    }
    placas.push(cv);
  }
  return placas;
}

/** Primera fecha con partidos sin jugar desde hoy. */
export function proximaFecha(D, despuesDe = null) {
  const hoy = toISO(new Date());
  return fechasOrdenadas(D).find((f) => {
    if (despuesDe && f.numero <= despuesDe.numero) return false;
    const ps = (D.partidos || []).filter((p) => p.fecha_id === f.id);
    return ps.some((p) => p.estado === 'programado' && p.dia >= hoy);
  }) || null;
}

function textoProxima(D, despuesDe) {
  const f = proximaFecha(D, despuesDe);
  return f ? `Próxima fecha: ${fechaLargaMin(f.dia_previsto)}` : '';
}

function nombreFecha(D, f) {
  return f.fase === 'playoff' ? (f.nombre || `Fecha ${f.numero}`) : `Fecha ${f.numero}`;
}

// ── Filas comunes ──────────────────────────────────────────

// Fila de resultado: escudos grandes con el nombre abajo, el marcador en el medio y, debajo de cada equipo, los
// goleadores (pelotita + nombre completo, ×N) y los expulsados (tarjeta roja; la doble amarilla también). Sin amarillas.
// Medidas [mínima, máxima]: con poco contenido se agranda todo parejo y con mucho se achica, nunca por debajo de la
// mínima. Primero se mide (para saber cuánto entra) y después se dibuja.
const RES = {
  pad: [14, 44], escudo: [64, 250], gapNombre: [6, 24], tamNom: [28, 48], gapInc: [4, 26], tamInc: [28, 40],
  tamMarcador: [48, 116], tamFin: [22, 32],
};
const RES_SEP = 280; // del centro de la placa al centro de cada equipo
const RES_NOM_W = 356;
const LADOS = ['local', 'visitante'];

function medirResultado(ctx, D, p, eqs, t) {
  const g = medidas(RES, t);
  const r = ganadorPartido(p);
  const peso = (l) => (r && r.ganador === p[`${l}_id`] ? 700 : 500);
  const nombre = (l, tam) => partirSinPasarse(ctx, nombreLado(p, l, eqs), RES_NOM_W, { tam, peso: peso(l), max: 3, min: RES.tamNom[0] });
  // Los dos nombres con la misma letra
  const tamNom = Math.min(...LADOS.map((l) => nombre(l, g.tamNom).tam));
  const nom = Object.fromEntries(LADOS.map((l) => [l, nombre(l, tamNom)]));
  const datos = partidoVisible(p) ? incidenciasPartido(D, p) : null;
  const icono = Math.round(g.tamInc * 0.86);
  const items = (l) => (datos ? [
    ...datos[l].goles.map((x) => ({ tipo: 'gol', texto: `${x.nombre}${textoCuenta(x)}` })),
    ...datos[l].expulsados.map((x) => ({ tipo: 'roja', texto: x.nombre })),
  ] : []).map((it) => {
    // Nombre completo: si no entra, pasa a otro renglón
    const partes = partirSinPasarse(ctx, it.texto, RES_NOM_W - icono - 10, { tam: g.tamInc, peso: 500, min: RES.tamInc[0] });
    return { ...it, partes, alto: partes.lineas.length * partes.tam * 1.2 + g.gapInc / 2 };
  });
  const inc = Object.fromEntries(LADOS.map((l) => [l, items(l)]));
  const aviso = textoFinAnticipado(p, eqs);
  const fin = aviso ? partirSinPasarse(ctx, aviso, W - 200, { tam: g.tamFin, peso: 600, min: RES.tamFin[0] }) : null;
  const altoNom = Math.max(...LADOS.map((l) => nom[l].lineas.length)) * tamNom * 1.2;
  const altoInc = Math.max(...LADOS.map((l) => inc[l].reduce((a, it) => a + it.alto, 0)));
  const altoFin = fin ? fin.lineas.length * fin.tam * 1.2 + g.gapNombre : 0;
  const alto = g.pad * 2 + g.escudo + g.gapNombre + altoNom + (altoInc ? g.gapInc + altoInc : 0) + altoFin;
  return { p, g, peso, nom, inc, icono, fin, altoNom, altoFin, alto };
}

function dibujarResultado(ctx, m, y, h, eqs) {
  const { p, g } = m;
  rect(ctx, 64, y, W - 128, h, 16, '#fff');
  const jugado = tieneResultado(p) && p.estado !== 'programado';
  const arriba = y + (h - m.alto) / 2; // el sobrante, repartido arriba y abajo
  const cy = arriba + g.pad + g.escudo / 2;
  const cx = W / 2;
  const pen = hayPenales(p);
  const marcador = jugado
    ? `${p.goles_local}${pen ? ` (${p.penales_local})` : ''} - ${p.goles_visitante}${pen ? ` (${p.penales_visitante})` : ''}`
    : hora(p.hora);
  const cajaMax = (RES_SEP - g.escudo / 2 - 38) * 2; // lugar entre los dos escudos
  const cajaW = Math.min(cajaMax, g.tamMarcador * (pen ? 4 : 2.8));
  const cajaH = g.tamMarcador * 1.35;
  rect(ctx, cx - cajaW / 2, cy - cajaH / 2, cajaW, cajaH, 12, p.estado === 'en_juego' ? '#c62828' : AZUL);
  texto(ctx, marcador, cx, cy + 2, { tam: g.tamMarcador, peso: 700, fam: TIT, color: '#fff', align: 'center', maxW: cajaW - 20 });
  const yNom = cy + g.escudo / 2 + g.gapNombre;
  for (const [l, x] of [['local', cx - RES_SEP], ['visitante', cx + RES_SEP]]) {
    dibujarEscudo(ctx, eqs.get(p[`${l}_id`]), x, cy, g.escudo);
    escribirLineas(ctx, m.nom[l], x, yNom + (m.nom[l].lineas.length * m.nom[l].tam * 1.2) / 2, { peso: m.peso(l) });
    let yy = yNom + m.altoNom + g.gapInc;
    for (const it of m.inc[l]) {
      const { lineas, tam } = it.partes;
      fuente(ctx, 500, tam);
      const ancho = Math.max(...lineas.map((t) => ctx.measureText(t).width));
      const x0 = x - (ancho + m.icono + 10) / 2; // ícono + espacio (10) + texto, centrado bajo el equipo
      const cyItem = yy + it.alto / 2;
      const yIcono = cyItem - ((lineas.length - 1) * tam * 1.2) / 2; // a la altura del 1er renglón
      if (it.tipo === 'gol') dibujarPelota(ctx, x0 + m.icono / 2, yIcono, m.icono); else dibujarTarjeta(ctx, x0 + m.icono / 2, yIcono, m.icono);
      escribirLineas(ctx, it.partes, x0 + m.icono + 10, cyItem, { peso: 500, align: 'left' });
      yy += it.alto;
    }
  }
  if (m.fin) escribirLineas(ctx, m.fin, cx, arriba + m.alto - g.pad - (m.altoFin - g.gapNombre) / 2, { color: '#8a4b00' });
}

/**
 * Reparte bloques en la menor cantidad de placas, sin partir ninguno ni cambiar el orden, lo más parejas posible.
 * Devuelve listas de índices. Un bloque que solo ya no entra va en una placa para él.
 */
function repartir(altos, disp, gap) {
  const largo = (a, b) => altos.slice(a, b).reduce((t, h) => t + h, 0) + (b - a - 1) * gap;
  const mejor = [{ n: 0, peor: 0, cortes: [] }]; // mejor[b]: cómo repartir los primeros b bloques
  for (let b = 1; b <= altos.length; b++) {
    for (let a = 0; a < b; a++) {
      if (b - a > 1 && largo(a, b) > disp) continue;
      const x = { n: mejor[a].n + 1, peor: Math.max(mejor[a].peor, largo(a, b)), cortes: [...mejor[a].cortes, [a, b]] };
      if (!mejor[b] || x.n < mejor[b].n || (x.n === mejor[b].n && x.peor < mejor[b].peor)) mejor[b] = x;
    }
  }
  return mejor[altos.length].cortes.map(([a, b]) => altos.map((_, i) => i).slice(a, b));
}

// ── Tipos de placa ─────────────────────────────────────────

// La placa de un solo partido: ocupa todo el lugar.
const PART = {
  pad: [30, 64], tamEst: [32, 46], gap: [14, 40], escudo: [150, 330], tamNom: [34, 56], tamMar: [130, 270], tamPen: [32, 46], tamGol: [28, 42],
};

/** 1. Resultado de un partido */
export async function placaPartido(D, partidoId) {
  const p = D.partidos.find((x) => x.id === partidoId);
  const f = D.fechas.find((x) => x.id === p.fecha_id);
  const eqs = mapaEquipos(D);
  const titulo = p.estado === 'en_juego' ? 'En juego' : p.estado === 'finalizado' ? 'Resultado' : 'Partido';
  const jugado = tieneResultado(p) && p.estado !== 'programado';
  const r = ganadorPartido(p);
  const [estado, colorEst] = p.estado === 'en_juego' ? ['EN JUEGO', '#c62828'] : p.estado === 'finalizado' ? ['FINAL', '#4f5b6b'] : [`${fechaLarga(p.dia)} · ${hora(p.hora)}`, '#4f5b6b'];
  const goles = golesPorLado(D, p);
  const penales = hayPenales(p) ? `Penales ${p.penales_local} a ${p.penales_visitante}` : '';
  const CX = { local: W / 2 - 236, visitante: W / 2 + 236 };
  const ANCHO = 420;

  const medir = (ctx, t) => {
    const g = medidas(PART, t);
    const peso = (l) => (r && r.ganador === p[`${l}_id`] ? 700 : 600);
    const nombre = (l, tam) => partirSinPasarse(ctx, nombreLado(p, l, eqs), ANCHO, { tam, peso: peso(l), max: 3, min: PART.tamNom[0] });
    const tamNom = Math.min(...LADOS.map((l) => nombre(l, g.tamNom).tam));
    const nom = Object.fromEntries(LADOS.map((l) => [l, nombre(l, tamNom)]));
    const icono = Math.round(g.tamGol * 0.86);
    // Nombre completo: si no entra, pasa a otro renglón (no se corta con "…")
    const lista = (l) => (goles[l] ? goles[l].split(', ') : []).map((x) => {
      const partes = partirSinPasarse(ctx, x, ANCHO - icono - 12, { tam: g.tamGol, peso: 500, min: PART.tamGol[0] });
      return { partes, alto: partes.lineas.length * partes.tam * 1.2 + g.gap * 0.4 };
    });
    const gol = Object.fromEntries(LADOS.map((l) => [l, lista(l)]));
    const altoNom = Math.max(...LADOS.map((l) => nom[l].lineas.length)) * tamNom * 1.2;
    const altoGol = Math.max(...LADOS.map((l) => gol[l].reduce((a, x) => a + x.alto, 0)), jugado ? g.tamGol * 1.4 : 0);
    const alto = g.pad * 2 + g.tamEst * 1.2 + g.gap + g.escudo + g.gap * 0.6 + altoNom + g.gap + g.tamMar * 0.9
      + (penales ? g.tamPen * 1.5 : 0) + (altoGol ? g.gap * 2 + altoGol : 0);
    return [{ g, peso, nom, gol, icono, altoNom, altoGol, alto }];
  };

  const dibujar = (ctx, m, y0, h) => {
    const { g } = m;
    rect(ctx, X0, y0, AN, h, 24, '#fff');
    let y = y0 + (h - m.alto) / 2 + g.pad;
    texto(ctx, estado, W / 2, y + g.tamEst * 0.6, { tam: g.tamEst, peso: 700, color: colorEst, align: 'center', maxW: AN - 80 });
    y += g.tamEst * 1.2 + g.gap;
    for (const l of LADOS) {
      dibujarEscudo(ctx, eqs.get(p[`${l}_id`]), CX[l], y + g.escudo / 2, g.escudo);
      escribirLineas(ctx, m.nom[l], CX[l], y + g.escudo + g.gap * 0.6 + (m.nom[l].lineas.length * m.nom[l].tam * 1.2) / 2, { peso: m.peso(l) });
    }
    y += g.escudo + g.gap * 0.6 + m.altoNom + g.gap;
    texto(ctx, jugado ? `${p.goles_local} - ${p.goles_visitante}` : 'vs', W / 2, y + g.tamMar * 0.48, { tam: g.tamMar, peso: 700, fam: TIT, color: AZUL, align: 'center', maxW: AN - 80 });
    y += g.tamMar * 0.9;
    if (penales) { texto(ctx, penales, W / 2, y + g.tamPen * 0.75, { tam: g.tamPen, peso: 600, color: '#4f5b6b', align: 'center' }); y += g.tamPen * 1.5; }
    if (!m.altoGol) return;
    y += g.gap;
    ctx.fillStyle = '#e2e7ef';
    ctx.fillRect(X0 + 46, y, AN - 92, 2);
    y += g.gap;
    if (!m.gol.local.length && !m.gol.visitante.length) {
      texto(ctx, p.goles_local + p.goles_visitante > 0 ? 'Sin goleadores cargados' : 'Sin goles', W / 2, y + g.tamGol * 0.7, { tam: g.tamGol, peso: 500, color: '#4f5b6b', align: 'center' });
    }
    for (const l of LADOS) {
      let yy = y;
      for (const { partes, alto } of m.gol[l]) {
        fuente(ctx, 500, partes.tam);
        const x = CX[l] - (Math.max(...partes.lineas.map((t) => ctx.measureText(t).width)) + m.icono + 12) / 2;
        const cy = yy + alto / 2;
        dibujarPelota(ctx, x + m.icono / 2, cy - ((partes.lineas.length - 1) * partes.tam * 1.2) / 2, m.icono);
        escribirLineas(ctx, partes, x + m.icono + 12, cy, { peso: 500, align: 'left' });
        yy += alto;
      }
    }
  };
  return armarPlacas(D, {
    titulo: `${titulo} · ${p.ronda === 'todos' ? nombreFecha(D, f) : nombreCruce(p.ronda, p.llave)}`, pie: textoProxima(D, f), medir, dibujar, llenar: true,
  });
}

/** 2. Resultados de la fecha */
export async function placaFecha(D, fechaId) {
  const f = D.fechas.find((x) => x.id === fechaId);
  const eqs = mapaEquipos(D);
  const ps = itemsDeFecha(D, f).filter((x) => x.tipo === 'partido');
  return armarPlacas(D, {
    titulo: `Resultados · ${nombreFecha(D, f)}`,
    pie: textoProxima(D, f),
    vacio: 'Esta fecha no tiene partidos.',
    gap: [14, 28],
    medir: (ctx, t) => ps.map((p) => medirResultado(ctx, D, p, eqs, t)),
    dibujar: (ctx, m, y, h) => dibujarResultado(ctx, m, y, h, eqs),
  });
}

const TABLA = { fila: [76, 138], pos: [44, 56], escudo: [48, 76], tamNom: [28, 38], tamMk: [22, 26], tamNum: [30, 36], tamPts: [42, 62] };

/** 3. Tabla de posiciones: las mismas columnas, en el mismo orden, que la tabla de la web (COLUMNAS_TABLA). */
export async function placaTabla(D) {
  // Columnas desde la derecha: Pts más ancha
  const anchoCol = (k) => (k === 'pts' ? 78 : 57);
  const cols = [];
  let x = W - X0 - 14;
  for (const col of [...COLUMNAS_TABLA].reverse()) {
    const w = anchoCol(col.k);
    cols.unshift({ ...col, cx: x - w / 2 });
    x -= w;
  }
  const marca = (f) => (f.descalificado ? 'Descalificado' : f.aDefinirPorSorteo ? 'A definir por sorteo' : '');
  const filas = calcularTabla(D);
  return armarPlacas(D, {
    titulo: 'Tabla de posiciones',
    vacio: 'Todavía no hay equipos.',
    gap: [8, 16],
    // Las columnas de la web, con su texto
    cab: { alto: 56, dibujar: (ctx, y) => cols.forEach((col) => texto(ctx, col.t, col.cx, y + 26, { tam: 30, peso: 700, color: '#fff', align: 'center' })) },
    medir: (ctx, t) => filas.map((f) => {
      const g = medidas(TABLA, t);
      const xNom = X0 + 14 + g.pos + 10 + g.escudo + 12;
      const nom = partirSinPasarse(ctx, f.nombre, x - 10 - xNom, { tam: g.tamNom, peso: 600, max: 3, min: 24 });
      const altoNom = nom.lineas.length * nom.tam * 1.2;
      return { f, g, xNom, nom, altoNom, alto: Math.max(g.fila, altoNom + (marca(f) ? g.tamMk * 1.3 : 0) + 22) };
    }),
    dibujar: (ctx, { f, g, xNom, nom, altoNom }, y, h) => {
      rect(ctx, X0, y, AN, h, 14, f.descalificado ? '#eef0f4' : '#fff');
      const cy = y + h / 2;
      const zc = f.zona === 'final' || f.zona === 'campeon' ? AZUL : f.zona === 'playoff' ? '#2f6fc2' : null;
      const xPos = X0 + 14 + g.pos / 2;
      if (zc) rect(ctx, xPos - g.pos / 2, cy - g.pos / 2, g.pos, g.pos, 8, zc);
      texto(ctx, String(f.pos), xPos, cy + 1, { tam: g.tamNum, peso: 700, color: zc ? '#fff' : '#4f5b6b', align: 'center' });
      dibujarEscudo(ctx, f, X0 + 14 + g.pos + 10 + g.escudo / 2, cy, g.escudo);
      const mk = marca(f);
      const yNom = mk ? cy - g.tamMk * 0.65 : cy;
      escribirLineas(ctx, nom, xNom, yNom, { peso: 600, align: 'left' });
      if (mk) texto(ctx, mk, xNom, yNom + altoNom / 2 + g.tamMk * 0.65, { tam: g.tamMk, peso: 600, color: f.descalificado ? '#b71c1c' : '#8a4b00', maxW: x - 10 - xNom });
      for (const col of cols) {
        const v = valorColumna(f, col.k);
        if (col.k === 'pts') texto(ctx, v, col.cx, cy, { tam: g.tamPts, peso: 700, fam: TIT, color: AZUL, align: 'center', maxW: 72 });
        else texto(ctx, v, col.cx, cy, { tam: g.tamNum, peso: 500, color: col.k === 'dg' ? '#4f5b6b' : '#1a1a1a', align: 'center', maxW: anchoCol(col.k) - 6 });
      }
    },
  });
}

const GOL = { fila: [84, 170], escudo: [54, 110], tamNom: [30, 46], tamEq: [24, 34], tamGol: [54, 96] };

/** 4. Goleadores (top 10) */
export async function placaGoleadores(D) {
  const eqs = mapaEquipos(D);
  const lista = calcularGoleadores(D).slice(0, 10);
  const der = W - X0 - 130; // de acá a la derecha, los goles
  return armarPlacas(D, {
    titulo: 'Goleadores',
    vacio: 'Todavía no hay goles cargados.',
    gap: [8, 20],
    medir: (ctx, t) => lista.map((x) => {
      const g = medidas(GOL, t);
      const eq = eqs.get(x.equipo_id);
      const xNom = X0 + 92 + g.escudo + 22;
      const nom = partirSinPasarse(ctx, x.nombre, der - xNom, { tam: g.tamNom, peso: 700, max: 2, min: 28 });
      const equipo = partirSinPasarse(ctx, eq ? eq.nombre : '', der - xNom, { tam: g.tamEq, peso: 500, max: 2, min: 22 });
      const altoNom = nom.lineas.length * nom.tam * 1.2;
      const altoEq = equipo.lineas.length * equipo.tam * 1.2;
      return { x, g, eq, xNom, nom, equipo, altoNom, altoEq, alto: Math.max(g.fila, altoNom + altoEq + 20) };
    }),
    dibujar: (ctx, { x, g, eq, xNom, nom, equipo, altoNom, altoEq }, y, h) => {
      rect(ctx, X0, y, AN, h, 14, '#fff');
      const cy = y + h / 2;
      const arriba = cy - (altoNom + altoEq) / 2;
      texto(ctx, String(x.pos), X0 + 48, cy, { tam: 38, peso: 700, color: '#4f5b6b', align: 'center' });
      dibujarEscudo(ctx, eq, X0 + 92 + g.escudo / 2, cy, g.escudo);
      escribirLineas(ctx, nom, xNom, arriba + altoNom / 2, { peso: 700, align: 'left' });
      escribirLineas(ctx, equipo, xNom, arriba + altoNom + altoEq / 2, { peso: 500, color: '#4f5b6b', align: 'left' });
      texto(ctx, String(x.goles), W - X0 - 68, cy, { tam: g.tamGol, peso: 700, fam: TIT, color: AZUL, align: 'center', maxW: 110 });
    },
  });
}

// Fila de un partido por jugarse o de un cruce: escudos con el nombre abajo y "vs" (o el resultado) en el medio.
const FILA = { pad: [14, 40], escudo: [60, 230], gapNom: [8, 22], tamNom: [28, 44], tamMedio: [40, 92], tamEti: [24, 34], tamHora: [42, 58] };

/**
 * `x`: { p, nombres: { local, visitante }, medio, arriba?, abajo?, colorAbajo?, hora?, reprog?, borde? }. Con `hora`, va
 * en un recuadro a la izquierda y los equipos se corren a la derecha.
 */
function medirFila(ctx, x, t) {
  const g = medidas(FILA, t);
  const centro = x.hora ? 612 : W / 2;
  const sep = x.hora ? 198 : 250;
  const ancho = x.hora ? 370 : 430;
  const nombre = (l, tam) => partirSinPasarse(ctx, x.nombres[l], ancho, { tam, peso: x.ganador === l ? 700 : 600, max: 3, min: FILA.tamNom[0] });
  const tamNom = Math.min(...LADOS.map((l) => nombre(l, g.tamNom).tam));
  const nom = Object.fromEntries(LADOS.map((l) => [l, nombre(l, tamNom)]));
  const altoNom = Math.max(...LADOS.map((l) => nom[l].lineas.length)) * tamNom * 1.2;
  const abajo = x.abajo ? partirSinPasarse(ctx, x.abajo, x.hora ? 760 : AN - 60, { tam: g.tamEti, peso: 600, max: 2, min: FILA.tamEti[0] }) : null;
  const altoArriba = x.arriba ? g.tamEti * 1.5 : 0;
  const altoAbajo = abajo ? abajo.lineas.length * abajo.tam * 1.2 + g.gapNom : 0;
  return { x, g, centro, sep, nom, altoNom, abajo, altoArriba, altoAbajo, alto: g.pad * 2 + altoArriba + g.escudo + g.gapNom + altoNom + altoAbajo };
}

function dibujarFila(ctx, m, y, h, eqs) {
  const { x, g, centro, sep } = m;
  rect(ctx, X0, y, AN, h, 16, '#fff');
  if (x.borde) {
    ctx.strokeStyle = '#8fb6e8';
    ctx.lineWidth = 8;
    ctx.beginPath();
    ctx.roundRect ? ctx.roundRect(X0, y, AN, h, 16) : ctx.rect(X0, y, AN, h);
    ctx.stroke();
  }
  let yy = y + (h - m.alto) / 2 + g.pad;
  if (x.arriba) { texto(ctx, x.arriba, W / 2, yy + g.tamEti * 0.6, { tam: g.tamEti + 4, peso: 700, fam: TIT, color: '#2f6fc2', align: 'center', maxW: AN - 60 }); yy += m.altoArriba; }
  if (x.hora) {
    rect(ctx, X0 + 18, y + h / 2 - g.tamHora * 0.72, 124, g.tamHora * 1.44, 10, x.reprog ? '#fff4e0' : AZUL);
    texto(ctx, x.hora, X0 + 80, y + h / 2 + 2, { tam: g.tamHora, peso: 700, fam: TIT, color: x.reprog ? '#8a4b00' : '#fff', align: 'center', maxW: 108 });
  }
  const cy = yy + g.escudo / 2;
  for (const [l, cx] of [['local', centro - sep], ['visitante', centro + sep]]) {
    dibujarEscudo(ctx, eqs.get(x.p[`${l}_id`]), cx, cy, g.escudo);
    escribirLineas(ctx, m.nom[l], cx, cy + g.escudo / 2 + g.gapNom + (m.nom[l].lineas.length * m.nom[l].tam * 1.2) / 2, { peso: x.ganador === l ? 700 : 600 });
  }
  texto(ctx, x.medio, centro, cy, {
    tam: g.tamMedio, peso: 700, fam: TIT, color: x.medio === 'vs' ? '#8a94a6' : AZUL, align: 'center', maxW: sep * 2 - g.escudo - 24,
  });
  if (m.abajo) escribirLineas(ctx, m.abajo, centro, cy + g.escudo / 2 + g.gapNom + m.altoNom + m.altoAbajo / 2 + g.gapNom / 2, { color: x.colorAbajo });
}

/** "Libre: [escudo] Equipo", centrado. */
function franjaLibre(ctx, equipos, y, h) {
  const TAM = 38;
  const ESC = 62;
  const nombres = equipos.map((e) => e.nombre).join(', ');
  rect(ctx, X0, y, AN, h, 16, '#e8eef7');
  fuente(ctx, 600, TAM);
  const wEti = ctx.measureText('Libre:').width;
  fuente(ctx, 700, TAM);
  const maxNom = AN - 48 - wEti - ESC - 32;
  const wNom = Math.min(ctx.measureText(nombres).width, maxNom);
  const x = (W - (wEti + 16 + ESC + 16 + wNom)) / 2;
  const cy = y + h / 2;
  texto(ctx, 'Libre:', x, cy, { tam: TAM, peso: 600, color: '#4f5b6b' });
  dibujarEscudo(ctx, equipos[0], x + wEti + 16 + ESC / 2, cy, ESC);
  texto(ctx, nombres, x + wEti + 16 + ESC + 16, cy, { tam: TAM, peso: 700, maxW: maxNom + 1 });
}

/** 5. Próxima fecha: partidos con día y hora, actividades, reprogramados y, abajo, quién queda libre */
export async function placaProxima(D, fechaId) {
  const f = fechaId ? D.fechas.find((x) => x.id === fechaId) : proximaFecha(D);
  const eqs = mapaEquipos(D);
  const vacio = 'No hay partidos por jugar.';
  if (!f) return armarPlacas(D, { titulo: 'Próxima fecha', pie: '', vacio, medir: () => [] });
  const items = itemsDeFecha(D, f);
  const libres = libresDeFecha(D, f);
  const fila = (it) => {
    const reprog = esReprogramado(it, f);
    return {
      p: it, reprog, hora: hora(it.hora), medio: 'vs',
      nombres: { local: nombreLado(it, 'local', eqs), visitante: nombreLado(it, 'visitante', eqs) },
      abajo: reprog ? `Reprogramado · ${fechaLargaMin(it.dia)} a las ${hora(it.hora)}` : it.ronda !== 'todos' ? nombreCruce(it.ronda, it.llave) : '',
      colorAbajo: reprog ? '#8a4b00' : '#2f6fc2',
    };
  };
  return armarPlacas(D, {
    titulo: `${nombreFecha(D, f)} · ${fechaLarga(f.dia_previsto)}`,
    pie: textoProxima(D, f),
    vacio,
    medir: (ctx, t) => [
      ...items.map((it) => {
        if (it.tipo !== 'actividad') return medirFila(ctx, fila(it), t);
        const tit = partirSinPasarse(ctx, it.titulo, AN - 200, { tam: Math.round(32 + 10 * t), peso: 600, max: 3, min: 28 });
        return { actividad: it, tit, alto: Math.max(80 + 40 * t, tit.lineas.length * tit.tam * 1.2 + 28) };
      }),
      ...(libres.length ? [{ libres, alto: 80 + 30 * t }] : []),
    ],
    dibujar: (ctx, b, y, h) => {
      if (b.libres) { franjaLibre(ctx, b.libres, y, h); return; }
      if (!b.actividad) { dibujarFila(ctx, b, y, h, eqs); return; }
      rect(ctx, X0, y, AN, h, 16, '#fffbea');
      texto(ctx, hora(b.actividad.hora), X0 + 80, y + h / 2, { tam: 46, peso: 700, fam: TIT, color: '#3d3300', align: 'center' });
      escribirLineas(ctx, b.tit, X0 + 168, y + h / 2, { color: '#3d3300', align: 'left' });
    },
  });
}

// Medidas de la placa de tarjetas
const TARJ = {
  pad: [22, 34], escudo: [54, 92], tamEq: [34, 48], tamNom: [28, 40], tamAc: [22, 30], chipW: [150, 200], chipH: [46, 64], tamChip: [27, 36], tarj: [36, 54], fila: [62, 112],
};

/** Como partirLineas, pero nunca se pasa de maxW: una palabra larguísima se parte. */
function partirSinPasarse(ctx, t, maxW, opciones) {
  fuente(ctx, opciones.peso, opciones.min);
  const palabras = String(t ?? '').trim().split(/[^\S\u00a0]+/).flatMap((p) => {
    const trozos = [];
    let actual = '';
    for (const letra of p) {
      if (actual && ctx.measureText(actual + letra).width > maxW) { trozos.push(actual); actual = letra; } else actual += letra;
    }
    return [...trozos, actual];
  });
  return partirLineas(ctx, palabras.join(' '), maxW, { max: 8, ...opciones });
}

function medirTarjetasEquipo(ctx, grupo, eq, t) {
  const m = medidas(TARJ, t);
  const nombre = partirSinPasarse(ctx, eq ? eq.nombre : '', AN - m.pad * 2 - m.escudo - 16, { tam: m.tamEq, peso: 700, min: 28 });
  const cab = Math.max(m.escudo, nombre.lineas.length * nombre.tam * 1.2) + 24;
  const anchoTarjetas = m.tarj * 0.7 * 2 + 8;
  const nomW = AN - m.pad * 2 - m.chipW - 16 - anchoTarjetas - 16;
  const filas = grupo.jugadores.map((j) => {
    const nom = partirSinPasarse(ctx, j.nombre, nomW, { tam: m.tamNom, peso: 600, min: TARJ.tamNom[0] });
    const altoNom = nom.lineas.length * nom.tam * 1.2;
    const altoTxt = altoNom + (j.amarillas ? m.tamAc * 1.3 : 0);
    return { j, nom, altoNom, altoTxt, h: Math.max(m.fila, altoTxt + 16) };
  });
  return { m, eq, nombre, cab, filas, anchoTarjetas, alto: cab + filas.reduce((a, f) => a + f.h, 0) + 8 };
}

function dibujarTarjetasEquipo(ctx, b, y, alto) {
  const { m } = b;
  const x = X0;
  const mas = (alto - b.alto) / (b.filas.length + 1); // lo que sobra, repartido entre el nombre del equipo y sus filas
  const cab = b.cab + mas;
  rect(ctx, x, y, AN, alto, 16, '#fff');
  dibujarEscudo(ctx, b.eq, x + m.pad + m.escudo / 2, y + cab / 2, m.escudo);
  escribirLineas(ctx, b.nombre, x + m.pad + m.escudo + 16, y + cab / 2, { peso: 700, color: AZUL, align: 'left' });
  const der = x + AN - m.pad;
  const xTarj = der - m.chipW - 16 - b.anchoTarjetas;
  const medio = m.tarj * 0.35;
  let fy = y + cab;
  for (const { j, nom, altoNom, altoTxt, h: hFila } of b.filas) {
    const h = hFila + mas;
    ctx.fillStyle = '#e2e7ef';
    ctx.fillRect(x + m.pad, fy, AN - m.pad * 2, 2);
    const cy = fy + h / 2 + 1;
    const arriba = cy - altoTxt / 2;
    escribirLineas(ctx, nom, x + m.pad, arriba + altoNom / 2, { peso: 600, align: 'left' });
    if (j.amarillas) {
      texto(ctx, `Acumula ${plural(j.acumuladas, 'amarilla', 'amarillas')}`, x + m.pad, arriba + altoNom + m.tamAc * 0.65,
        { tam: m.tamAc, peso: 500, color: '#4f5b6b', maxW: xTarj - 12 - x - m.pad });
      dibujarTarjeta(ctx, xTarj + medio, cy, m.tarj, '#f9c21a');
    }
    if (j.rojas) dibujarTarjeta(ctx, xTarj + b.anchoTarjetas - medio, cy, m.tarj);
    if (j.suspension) {
      rect(ctx, der - m.chipW, cy - m.chipH / 2, m.chipW, m.chipH, 10, '#fde7e7');
      texto(ctx, j.suspension.aDefinir ? 'A definir' : plural(j.suspension.fechas, 'fecha', 'fechas'), der - m.chipW / 2, cy + 1,
        { tam: m.tamChip, peso: 700, color: '#b71c1c', align: 'center', maxW: m.chipW - 12 });
    }
    fy += h;
  }
}

/** Tarjetas de la fecha: por equipo, las amarillas y rojas de cada jugador y la suspensión que le toca. Sin multas. */
export async function placaTarjetas(D, fechaId) {
  const f = D.fechas.find((x) => x.id === fechaId);
  const eqs = mapaEquipos(D);
  const grupos = tarjetasDeFecha(D, fechaId);
  return armarPlacas(D, {
    titulo: `Tarjetas · ${nombreFecha(D, f)}`,
    pie: textoProxima(D, f),
    vacio: 'No hubo tarjetas en esta fecha.',
    gap: [14, 28],
    medir: (ctx, t) => grupos.map((g) => medirTarjetasEquipo(ctx, g, eqs.get(g.equipo_id), t)),
    dibujar: dibujarTarjetasEquipo,
  });
}

/** 6. Cruces del playoff */
export async function placaPlayoff(D) {
  const c = cfg(D);
  const eqs = mapaEquipos(D);
  const real = hayPlayoff(D);
  let partidos;
  if (real) partidos = D.partidos.filter((p) => p.ronda !== 'todos');
  else {
    partidos = armarCruces(c, calcularTabla(D)).flatMap((r) => r.partidos.map((p) => ({
      ronda: p.ronda, llave: p.llave, local_origen: p.local.origen, visitante_origen: p.visitante.origen,
      local_id: /º$/.test(p.local.origen) ? p.local.equipo_id : null,
      visitante_id: /º$/.test(p.visitante.origen) ? p.visitante.equipo_id : null,
    })));
  }
  const orden = ['cuartos', 'semi', 'tercer_puesto', 'final_playoff', 'final', 'gran_final'];
  partidos.sort((a, b) => orden.indexOf(a.ronda) - orden.indexOf(b.ronda) || (a.llave || 0) - (b.llave || 0));
  const fila = (p) => {
    const r = ganadorPartido(p);
    const nom = (l) => {
      const eq = eqs.get(p[`${l}_id`]);
      const o = p[`${l}_origen`] || '';
      return eq ? (/º$/.test(o) ? `${o} ${eq.nombre}` : eq.nombre) : (o || 'A definir');
    };
    const pen = hayPenales(p);
    return {
      p,
      arriba: nombreCruce(p.ronda, p.llave).toUpperCase(),
      nombres: { local: nom('local'), visitante: nom('visitante') },
      medio: real && tieneResultado(p) && p.estado !== 'programado'
        ? `${p.goles_local}${pen ? ` (${p.penales_local})` : ''} - ${p.goles_visitante}${pen ? ` (${p.penales_visitante})` : ''}` : 'vs',
      ganador: r ? LADOS.find((l) => p[`${l}_id`] === r.ganador) : null,
      borde: p.ronda === 'gran_final' || (p.ronda === 'final' && c.primero_modo !== 'final'),
    };
  };
  return armarPlacas(D, {
    titulo: real ? 'Playoff' : 'Así quedarían los cruces',
    pie: real ? undefined : 'Con la tabla de hoy',
    vacio: 'Este torneo no tiene playoff.',
    gap: [14, 30],
    medir: (ctx, t) => partidos.map((p) => medirFila(ctx, fila(p), t)),
    dibujar: (ctx, m, y, h) => dibujarFila(ctx, m, y, h, eqs),
  });
}

const FIX = { cab: [38, 76], fila: [32, 84], tamTit: [30, 50], tamNom: [24, 40], escudo: [28, 62] };

/** 7. Fixture completo de la 1ª fase: todas las fechas con su día (tentativo), los partidos sin horario y quién queda libre. Siempre en una sola placa. */
export async function placaFixture(D) {
  const eqs = mapaEquipos(D);
  const fechas = fechasOrdenadas(D).filter((f) => f.fase === 'todos');
  const activos = (D.equipos || []).filter((e) => e.activo !== false);
  const bloques = fechas.map((f) => {
    const partidos = itemsDeFecha(D, f).filter((x) => x.tipo === 'partido');
    const juegan = new Set(partidos.flatMap((p) => [p.local_id, p.visitante_id]));
    return { f, partidos, libres: activos.filter((e) => !juegan.has(e.id)) };
  });
  const otroDia = (p, f) => p.dia && f.dia_previsto && p.dia !== f.dia_previsto;
  const mx = W / 2;

  const medir = (ctx, t) => bloques.map(({ f, partidos, libres }) => {
    const g = medidas(FIX, t);
    const lugar = partidos.some((p) => otroDia(p, f)) ? 118 : 0; // para la marca de otro día
    const filas = partidos.map((p) => {
      const jugado = tieneResultado(p) && p.estado !== 'programado';
      const r = jugado ? ganadorPartido(p) : null;
      const medio = jugado ? 104 : 60;
      const ancho = AN / 2 - 18 - medio / 2 - g.escudo - 20 - lugar;
      const nom = Object.fromEntries(LADOS.map((l) => {
        const peso = r && r.ganador === p[`${l}_id`] ? 700 : 600;
        const nombre = nombreLado(p, l, eqs);
        // En un renglón, aunque sea con la letra un poco más chica; si es muy largo, en dos
        fuente(ctx, peso, 18);
        const enUno = ctx.measureText(nombre).width <= ancho;
        return [l, { peso, ...partirSinPasarse(ctx, nombre, ancho, { tam: enUno ? g.tamNom : Math.min(g.tamNom, 22), peso, max: enUno ? 1 : 2, min: 18 }) }];
      }));
      return { p, jugado, medio, nom, h: Math.max(g.fila, ...LADOS.map((l) => nom[l].lineas.length * nom[l].tam * 1.15 + 4)) };
    });
    return { f, g, filas, libres, alto: g.cab + 4 + filas.reduce((a, x) => a + x.h, 0) + 4 };
  });

  const dibujar = (ctx, b, y, alto) => {
    const { f, g } = b;
    const mas = (alto - b.alto) / Math.max(b.filas.length, 1);
    rect(ctx, X0, y, AN, alto, 16, '#fff');
    // Cabecera de la fecha
    rect(ctx, X0, y, AN, g.cab, [16, 16, 0, 0], '#dfe9f7');
    const cyCab = y + g.cab / 2 + 1;
    const dia = f.dia_previsto ? fechaLarga(f.dia_previsto) : 'Día a definir';
    texto(ctx, `FECHA ${f.numero} · ${dia}`, X0 + 20, cyCab, { tam: g.tamTit, peso: 700, fam: TIT, color: AZUL, maxW: AN * 0.5 });
    if (b.libres.length) {
      const tam = Math.min(g.tamNom, 32);
      const esc = g.escudo - 2;
      const nombres = b.libres.map((e) => e.nombre).join(', ');
      const tamL = texto(ctx, nombres, X0 + AN - 20, cyCab, { tam, peso: 700, align: 'right', maxW: AN * 0.5 - esc - 130 });
      const x = X0 + AN - 20 - Math.min(ctx.measureText(nombres).width, AN * 0.5 - esc - 130) - 8;
      dibujarEscudo(ctx, b.libres[0], x - esc / 2, cyCab, esc);
      texto(ctx, 'Libre:', x - esc - 8, cyCab, { tam: tamL, peso: 600, color: '#4f5b6b', align: 'right' });
    }
    let fy = y + g.cab + 4;
    for (const { p, jugado, medio, nom, h } of b.filas) {
      const cy = fy + (h + mas) / 2;
      // Sin horarios: solo los partidos. Si uno se pasó a otro día, se marca el día a la izquierda.
      if (otroDia(p, f)) {
        rect(ctx, X0 + 12, cy - 19, 106, 38, 8, '#fff4e0');
        texto(ctx, fechaCorta(p.dia), X0 + 65, cy + 1, { tam: 28, peso: 700, fam: TIT, color: '#8a4b00', align: 'center', maxW: 98 });
      }
      texto(ctx, jugado ? `${p.goles_local} - ${p.goles_visitante}` : 'vs', mx, cy + 1, { tam: g.tamNom + (jugado ? 6 : 0), peso: 700, fam: TIT, color: jugado ? AZUL : '#4f5b6b', align: 'center', maxW: medio });
      for (const [l, s] of [['local', -1], ['visitante', 1]]) {
        dibujarEscudo(ctx, eqs.get(p[`${l}_id`]), mx + s * (medio / 2 + g.escudo / 2 + 4), cy, g.escudo);
        escribirLineas(ctx, nom[l], mx + s * (medio / 2 + g.escudo + 18), cy, { peso: nom[l].peso, align: s < 0 ? 'right' : 'left', interlinea: 1.15 });
      }
      fy += h + mas;
    }
  };
  return armarPlacas(D, {
    titulo: 'Fixture', vacio: 'Todavía no se armó el fixture.', gap: [8, 24], medir, dibujar, unaSola: true,
    notas: bloques.length ? ['Días tentativos. En algunas fechas se pueden sumar partidos exhibición.'] : [],
  });
}

// ── Compartir ──────────────────────────────────────────────

/** Canvas → archivo PNG listo para compartir. */
export async function archivoDePlaca(cv, nombre = 'placa') {
  const blob = await new Promise((ok) => cv.toBlob(ok, 'image/png'));
  const archivo = `${nombre.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')}.png`;
  return new File([blob], archivo, { type: 'image/png' });
}

/**
 * Abre el menú de compartir del celular (WhatsApp, Instagram, etc.) con todas las placas juntas. Si no se puede, las
 * descarga. Llamar directo desde el toque del botón (iPhone no deja compartir si pasa mucho tiempo).
 */
export async function compartirArchivos(files) {
  if (navigator.canShare && navigator.canShare({ files })) {
    try {
      await navigator.share({ files });
      return 'compartida';
    } catch (err) {
      if (err && err.name === 'AbortError') return 'cancelada';
    }
  }
  for (const [i, file] of files.entries()) {
    if (i) await new Promise((r) => setTimeout(r, 400)); // seguidas, el navegador se queda solo con una
    const url = URL.createObjectURL(file);
    const a = document.createElement('a');
    a.href = url;
    a.download = file.name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  }
  return 'descargada';
}

export const TIPOS_PLACA = [
  { id: 'fecha', texto: 'Resultados de la fecha' },
  { id: 'tarjetas', texto: 'Tarjetas de la fecha' },
  { id: 'tabla', texto: 'Tabla de posiciones' },
  { id: 'goleadores', texto: 'Goleadores' },
  { id: 'proxima', texto: 'Próxima fecha' },
  { id: 'playoff', texto: 'Cruces del playoff' },
  { id: 'fixture', texto: 'Fixture completo' },
];

export { NOMBRE_RONDA };
