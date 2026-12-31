// Placas para WhatsApp (1080×1350 PNG), dibujadas en canvas en el mismo celular.
import {
  cfg, calcularTabla, calcularGoleadores, fechasOrdenadas, ganadorPartido, armarCruces, hayPlayoff, NOMBRE_RONDA,
  nombreCruce, esReprogramado, tieneResultado, COLUMNAS_TABLA, valorColumna, incidenciasPartido,
  libresDeFecha, tarjetasDeFecha,
} from './calculos.js';
import { itemsDeFecha } from './fixture.js';
import { fechaCorta, fechaLarga, fechaLargaMin, hora, inicial, plural, textoSobre, toISO } from './util.js';
import { golesPorLado, hayPenales, mapaEquipos, nombreLado, partidoVisible, textoFinAnticipado, textoCuenta } from './ui.js';

export const PLACA_ANCHO = 1080; // 4:5, publicación de Instagram
export const PLACA_ALTO = 1350;
const W = PLACA_ANCHO;
const H = PLACA_ALTO;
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

/** Fondo, encabezado y pie. `parte` ("1 de 2") va arriba a la derecha cuando el contenido se reparte en varias placas. */
async function base(D, titulo, pie, alto = H, parte = '') {
  await prepararFuentes();
  const c = cfg(D);
  const logo = await cargarImagen(new URL('../assets/logo-mitre-75.jpg', import.meta.url).href);
  await precargarEscudos(D.equipos || []);
  for (const e of D.equipos || []) {
    if (e.escudo_url) imagenesListas.set(e.escudo_url, await cargarImagen(e.escudo_url));
  }
  const cv = document.createElement('canvas');
  cv.width = W;
  cv.height = alto;
  const ctx = cv.getContext('2d');
  ctx.fillStyle = AZUL;
  ctx.fillRect(0, 0, W, alto);

  // Encabezado
  rect(ctx, 64, 60, 136, 168, 14, '#fff');
  if (logo) {
    const s = Math.min(124 / logo.width, 156 / logo.height);
    ctx.drawImage(logo, 132 - (logo.width * s) / 2, 144 - (logo.height * s) / 2, logo.width * s, logo.height * s);
  }
  texto(ctx, `${(c.nombre || 'Nocturno Comercial').toUpperCase()} · C.D. MITRE`, 232, 104, { tam: 34, peso: 700, fam: TIT, color: CLARO, maxW: parte ? 660 : 784 });
  if (parte) texto(ctx, parte, W - 64, 104, { tam: 34, peso: 700, fam: TIT, color: '#fff', align: 'right' });
  texto(ctx, titulo.toUpperCase(), 232, 176, { tam: 84, peso: 700, fam: TIT, color: '#fff', maxW: 784, min: 40 });

  // Pie
  const prox = pie === undefined ? textoProxima(D) : pie;
  if (prox) texto(ctx, prox, 64, alto - 60, { tam: 28, peso: 500, color: CLARO, maxW: W - 128 });
  return { cv, ctx };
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
  tamMarcador: [48, 116], tamFin: [22, 32], gap: [14, 28],
};
const RES_SEP = 280; // del centro de la placa al centro de cada equipo
const RES_NOM_W = 356;
const LADOS = ['local', 'visitante'];

/** Medidas de la fila para un tamaño t entre 0 (mínimo) y 1 (máximo). */
function medidasResultado(t) {
  return Object.fromEntries(Object.entries(RES).map(([k, [min, max]]) => [k, Math.round(min + (max - min) * t)]));
}

function medirResultado(ctx, D, p, eqs, t) {
  const g = medidasResultado(t);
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

/** 1. Resultado de un partido */
export async function placaPartido(D, partidoId) {
  const p = D.partidos.find((x) => x.id === partidoId);
  const f = D.fechas.find((x) => x.id === p.fecha_id);
  const eqs = mapaEquipos(D);
  const titulo = p.estado === 'en_juego' ? 'En juego' : p.estado === 'finalizado' ? 'Resultado' : 'Partido';
  const { cv, ctx } = await base(D, `${titulo} · ${p.ronda === 'todos' ? nombreFecha(D, f) : nombreCruce(p.ronda, p.llave)}`, textoProxima(D, f));
  rect(ctx, 64, 290, W - 128, 900, 22, '#fff');
  const eL = eqs.get(p.local_id);
  const eV = eqs.get(p.visitante_id);
  const r = ganadorPartido(p);
  dibujarEscudo(ctx, eL, 270, 470, 220);
  dibujarEscudo(ctx, eV, W - 270, 470, 220);
  texto(ctx, nombreLado(p, 'local', eqs), 270, 640, { tam: 44, peso: r && r.ganador === p.local_id ? 700 : 600, align: 'center', maxW: 380 });
  texto(ctx, nombreLado(p, 'visitante', eqs), W - 270, 640, { tam: 44, peso: r && r.ganador === p.visitante_id ? 700 : 600, align: 'center', maxW: 380 });
  const jugado = tieneResultado(p) && p.estado !== 'programado';
  texto(ctx, jugado ? `${p.goles_local} - ${p.goles_visitante}` : 'vs', W / 2, 470, { tam: 150, peso: 700, fam: TIT, color: AZUL, align: 'center', maxW: 300 });
  if (hayPenales(p)) texto(ctx, `Penales ${p.penales_local} a ${p.penales_visitante}`, W / 2, 580, { tam: 34, peso: 600, color: '#4f5b6b', align: 'center' });
  if (p.estado === 'en_juego') texto(ctx, 'EN JUEGO', W / 2, 340, { tam: 34, peso: 700, color: '#c62828', align: 'center' });
  else if (p.estado === 'finalizado') texto(ctx, 'FINAL', W / 2, 340, { tam: 34, peso: 700, color: '#4f5b6b', align: 'center' });
  else texto(ctx, `${fechaLarga(p.dia)} · ${hora(p.hora)}`, W / 2, 340, { tam: 34, peso: 600, color: '#4f5b6b', align: 'center' });

  // Goleadores
  const g = golesPorLado(D, p);
  const lista = (s) => (s ? s.split(', ') : []);
  const gl = lista(g.local);
  const gv = lista(g.visitante);
  ctx.fillStyle = '#e2e7ef';
  ctx.fillRect(110, 700, W - 220, 2);
  if (!gl.length && !gv.length) {
    texto(ctx, jugado ? 'Sin goles cargados' : '', W / 2, 760, { tam: 30, peso: 500, color: '#4f5b6b', align: 'center' });
  }
  // Nombre completo: si no entra, pasa a otro renglón (no se corta con "…")
  const partir = (t) => partirLineas(ctx, t, 400, { tam: 32, peso: 500, max: 3, min: 24 });
  const pl = gl.map(partir);
  const pv = gv.map(partir);
  const altoDe = (x) => (x ? x.lineas.length * x.tam * 1.2 + 16 : 0);
  let y = 735;
  for (let i = 0; i < Math.max(pl.length, pv.length); i++) {
    const h = Math.max(altoDe(pl[i]), altoDe(pv[i]));
    if (pl[i]) escribirLineas(ctx, pl[i], 500, y + h / 2, { peso: 500, align: 'right' });
    if (pv[i]) escribirLineas(ctx, pv[i], 580, y + h / 2, { peso: 500, align: 'left' });
    y += h;
  }
  return cv;
}

/**
 * 2. Resultados de la fecha. Devuelve una lista de placas de 1080×1350: casi siempre una; si los partidos no entran
 * ni con la letra mínima, se reparten en varias ("1 de 2", "2 de 2").
 */
export async function placaFecha(D, fechaId) {
  const f = D.fechas.find((x) => x.id === fechaId);
  const eqs = mapaEquipos(D);
  const ps = itemsDeFecha(D, f).filter((x) => x.tipo === 'partido');
  const titulo = `Resultados · ${nombreFecha(D, f)}`;
  const pie = textoProxima(D, f);
  const top = 268;
  const disp = 1250 - top;
  if (!ps.length) {
    const { cv, ctx } = await base(D, titulo, pie);
    texto(ctx, 'Esta fecha no tiene partidos.', W / 2, top + disp / 2, { tam: 36, color: '#fff', align: 'center' });
    return [cv];
  }
  // Medir con un canvas de prueba (las fuentes tienen que estar listas para medir bien)
  await prepararFuentes();
  const ctxM = document.createElement('canvas').getContext('2d');
  const medir = (t) => ps.map((p) => medirResultado(ctxM, D, p, eqs, t));
  const largo = (ms) => ms.reduce((a, m) => a + m.alto, 0) + (ms.length - 1) * ms[0].g.gap;
  const paginas = repartir(medir(0).map((m) => m.alto), disp, medidasResultado(0).gap);
  // El tamaño más grande con el que entran todas las placas (todas con la misma letra)
  let medidas = medir(0);
  for (let t = 1; t > 0; t -= 0.02) {
    const ms = medir(t);
    if (paginas.every((is) => largo(is.map((i) => ms[i])) <= disp)) { medidas = ms; break; }
  }
  const placas = [];
  for (const [n, is] of paginas.entries()) {
    const { cv, ctx } = await base(D, titulo, pie, H, paginas.length > 1 ? `${n + 1} de ${paginas.length}` : '');
    const ms = is.map((i) => medidas[i]);
    const total = largo(ms);
    // Un solo partido que no entra ni con la letra mínima (más de 20 goleadores de un lado): se achica entero, no se corta
    const k = Math.min(1, disp / total);
    ctx.translate((W * (1 - k)) / 2, top);
    ctx.scale(k, k);
    // Lo que sobra: las filas crecen un poco y el bloque queda centrado en alto
    const extra = Math.max(0, Math.min(ms[0].alto * 0.2, (disp - total) / ms.length));
    let y = Math.max(0, (disp - total - extra * ms.length) / 2);
    for (const m of ms) {
      dibujarResultado(ctx, m, y, m.alto + extra, eqs);
      y += m.alto + extra + m.g.gap;
    }
    placas.push(cv);
  }
  return placas;
}

/** 3. Tabla de posiciones: las mismas columnas, en el mismo orden, que la tabla de la web (COLUMNAS_TABLA). */
export async function placaTabla(D) {
  const t = calcularTabla(D);
  await prepararFuentes();
  const ctxM = document.createElement('canvas').getContext('2d');
  // Columnas desde la derecha: Pts más ancha
  const DER = W - 64 - 16;
  const anchoCol = (k) => (k === 'pts' ? 78 : 58);
  const cols = [];
  let x = DER;
  for (const col of [...COLUMNAS_TABLA].reverse()) {
    const w = anchoCol(col.k);
    cols.unshift({ ...col, cx: x - w / 2 });
    x -= w;
  }
  const NOM_X = 214;
  const nomW = x - 12 - NOM_X;
  const marca = (f) => (f.descalificado ? 'Descalificado' : f.aDefinirPorSorteo ? 'A definir por sorteo' : '');
  const filas = t.map((f) => {
    const nom = partirLineas(ctxM, f.nombre, nomW, { tam: 32, peso: 600 });
    const altoTxt = nom.lineas.length * nom.tam * 1.2 + (marca(f) ? 28 : 0);
    return { f, nom, h: Math.max(84, altoTxt + 30) };
  });
  const top = 290;
  const CAB = 56;
  const GAP = 10;
  const total = filas.reduce((a, r) => a + r.h + GAP, 0);
  const alto = Math.max(H, top + CAB + total + 110);
  const { cv, ctx } = await base(D, 'Tabla de posiciones', undefined, alto);
  // Cabecera: las columnas de la web, con su texto
  for (const col of cols) texto(ctx, col.t, col.cx, top + 26, { tam: 26, peso: 700, color: CLARO, align: 'center' });
  let y = top + CAB;
  for (const { f, nom, h } of filas) {
    rect(ctx, 64, y, W - 128, h, 12, f.descalificado ? '#eef0f4' : '#fff');
    const cy = y + h / 2;
    const zc = f.zona === 'final' || f.zona === 'campeon' ? AZUL : f.zona === 'playoff' ? '#2f6fc2' : null;
    if (zc) rect(ctx, 84, cy - 24, 48, 48, 8, zc);
    texto(ctx, String(f.pos), 108, cy + 1, { tam: 30, peso: 700, color: zc ? '#fff' : '#4f5b6b', align: 'center' });
    dibujarEscudo(ctx, f, 170, cy, 50);
    const mk = marca(f);
    const altoNom = nom.lineas.length * nom.tam * 1.2;
    const yNom = mk ? cy - 14 : cy;
    escribirLineas(ctx, nom, NOM_X, yNom, { peso: 600, align: 'left' });
    if (mk) texto(ctx, mk, NOM_X, yNom + altoNom / 2 + 14, { tam: 22, peso: 600, color: f.descalificado ? '#b71c1c' : '#8a4b00', maxW: nomW });
    for (const col of cols) {
      const v = valorColumna(f, col.k);
      if (col.k === 'pts') texto(ctx, v, col.cx, cy, { tam: 44, peso: 700, fam: TIT, color: AZUL, align: 'center' });
      else texto(ctx, v, col.cx, cy, { tam: 32, peso: 500, color: col.k === 'dg' ? '#4f5b6b' : '#1a1a1a', align: 'center', maxW: anchoCol(col.k) - 6 });
    }
    y += h + GAP;
  }
  return cv;
}

/** 4. Goleadores (top 10) */
export async function placaGoleadores(D) {
  const eqs = mapaEquipos(D);
  const g = calcularGoleadores(D).slice(0, 10);
  const { cv, ctx } = await base(D, 'Goleadores');
  const top = 290;
  const h = Math.min(92, (1230 - top) / Math.max(g.length, 1));
  if (!g.length) texto(ctx, 'Todavía no hay goles cargados.', W / 2, 500, { tam: 36, color: '#fff', align: 'center' });
  g.forEach((x, i) => {
    const y = top + i * h;
    rect(ctx, 64, y, W - 128, h - 10, 12, '#fff');
    const cy = y + (h - 10) / 2;
    texto(ctx, String(x.pos), 110, cy, { tam: 32, peso: 700, color: '#4f5b6b', align: 'center' });
    const eq = eqs.get(x.equipo_id);
    dibujarEscudo(ctx, eq, 180, cy, Math.min(50, h - 30));
    texto(ctx, x.nombre, 222, cy - 14, { tam: 32, peso: 700, maxW: 600 });
    texto(ctx, eq ? eq.nombre : '', 222, cy + 20, { tam: 24, peso: 500, color: '#4f5b6b', maxW: 600 });
    texto(ctx, String(x.goles), W - 120, cy, { tam: 56, peso: 700, fam: TIT, color: AZUL, align: 'center' });
  });
  return cv;
}

/** Un partido de la próxima fecha: hora a la izquierda; escudos grandes con el nombre abajo y "vs" en el medio. */
function filaProxima(ctx, it, f, y, h, eqs) {
  rect(ctx, 64, y, W - 128, h, 16, '#fff');
  const reprog = esReprogramado(it, f);
  const etiqueta = reprog ? `Reprogramado · ${fechaLargaMin(it.dia)} a las ${hora(it.hora)}`
    : it.ronda !== 'todos' ? nombreCruce(it.ronda, it.llave) : '';
  const tamNom = h >= 180 ? 32 : 28;
  const altoEti = etiqueta ? 34 : 0;
  // Escudo: lo más grande que entra (con el nombre y la etiqueta abajo), entre 44 y 130
  const d = Math.max(44, Math.min(130, h - 28 - tamNom - 14 - altoEti));
  const alto = d + 14 + tamNom + altoEti;
  const cy = y + (h - alto) / 2 + d / 2;
  const yNom = cy + d / 2 + 14 + tamNom / 2;
  // Hora
  rect(ctx, 84, y + h / 2 - 30, 112, 60, 10, reprog ? '#fff4e0' : AZUL);
  texto(ctx, hora(it.hora), 140, y + h / 2 + 2, { tam: 42, peso: 700, fam: TIT, color: reprog ? '#8a4b00' : '#fff', align: 'center' });
  // Equipos (zona de 216 a 996, centro en 606)
  const centro = 606;
  const sep = 200;
  dibujarEscudo(ctx, eqs.get(it.local_id), centro - sep, cy, d);
  dibujarEscudo(ctx, eqs.get(it.visitante_id), centro + sep, cy, d);
  texto(ctx, 'vs', centro, cy, { tam: 40, peso: 700, fam: TIT, color: '#8a94a6', align: 'center' });
  texto(ctx, nombreLado(it, 'local', eqs), centro - sep, yNom, { tam: tamNom, peso: 600, align: 'center', maxW: 370 });
  texto(ctx, nombreLado(it, 'visitante', eqs), centro + sep, yNom, { tam: tamNom, peso: 600, align: 'center', maxW: 370 });
  if (etiqueta) {
    texto(ctx, etiqueta, centro, yNom + tamNom / 2 + 22, { tam: 24, peso: 600, color: reprog ? '#8a4b00' : '#2f6fc2', align: 'center', maxW: 760 });
  }
}

/** Franja "Libre: [escudo] Equipo", centrada. */
function franjaLibre(ctx, equipos, y, h) {
  const TAM = 34;
  const ESC = 56;
  const nombres = equipos.map((e) => e.nombre).join(', ');
  rect(ctx, 64, y, W - 128, h, 16, '#e8eef7');
  fuente(ctx, 600, TAM);
  const wEti = ctx.measureText('Libre:').width;
  fuente(ctx, 700, TAM);
  const maxNom = W - 128 - 48 - wEti - ESC - 32;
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
  if (!f) {
    const { cv, ctx } = await base(D, 'Próxima fecha', '');
    texto(ctx, 'No hay partidos por jugar.', W / 2, 500, { tam: 36, color: '#fff', align: 'center' });
    return cv;
  }
  const items = itemsDeFecha(D, f);
  const { cv, ctx } = await base(D, `${nombreFecha(D, f)} · ${fechaLarga(f.dia_previsto)}`, textoProxima(D, f));
  // Los partidos usan todo el alto disponible para que los escudos se vean grandes al compartir por WhatsApp.
  const top = 290;
  const GAP = 16;
  const nAct = items.filter((it) => it.tipo === 'actividad').length;
  const nPar = items.length - nAct;
  const libres = libresDeFecha(D, f);
  const hLibre = libres.length ? 80 : 0;
  const espacio = 1230 - top - (items.length - 1) * GAP - (hLibre ? hLibre + GAP : 0);
  const hAct = Math.min(110, espacio / Math.max(items.length, 1));
  const hPar = nPar ? Math.min(290, (espacio - nAct * hAct) / nPar) : 0;
  let y = top;
  for (const it of items) {
    if (it.tipo === 'actividad') {
      rect(ctx, 64, y, W - 128, hAct, 16, '#fffbea');
      texto(ctx, hora(it.hora), 140, y + hAct / 2, { tam: 40, peso: 700, fam: TIT, color: '#3d3300', align: 'center' });
      texto(ctx, it.titulo, 230, y + hAct / 2, { tam: 34, peso: 600, color: '#3d3300', maxW: 760 });
      y += hAct + GAP;
      continue;
    }
    filaProxima(ctx, it, f, y, hPar, eqs);
    y += hPar + GAP;
  }
  if (hLibre) franjaLibre(ctx, libres, y, hLibre);
  return cv;
}

// Medidas de la placa de tarjetas, en una columna de equipos y en dos.
const TARJ = {
  1: { w: 952, pad: 28, escudo: 64, tamEq: 38, tamNom: 32, tamAc: 24, chipW: 176, chipH: 50, tamChip: 30, tarj: 40, fila: 76 },
  2: { w: 464, pad: 18, escudo: 48, tamEq: 30, tamNom: 26, tamAc: 21, chipW: 118, chipH: 42, tamChip: 23, tarj: 32, fila: 62 },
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

function medirTarjetasEquipo(ctx, grupo, eq, m) {
  const nombre = partirSinPasarse(ctx, eq ? eq.nombre : '', m.w - m.pad * 2 - m.escudo - 16, { tam: m.tamEq, peso: 700, min: 22 });
  const cab = Math.max(m.escudo, nombre.lineas.length * nombre.tam * 1.2) + 28;
  const anchoTarjetas = m.tarj * 0.7 * 2 + 8;
  const nomW = m.w - m.pad * 2 - m.chipW - 16 - anchoTarjetas - 16;
  const filas = grupo.jugadores.map((j) => {
    const nom = partirSinPasarse(ctx, j.nombre, nomW, { tam: m.tamNom, peso: 600, min: 20 });
    const altoNom = nom.lineas.length * nom.tam * 1.2;
    const altoTxt = altoNom + (j.amarillas ? m.tamAc * 1.3 : 0);
    return { j, nom, altoNom, altoTxt, h: Math.max(m.fila, altoTxt + 24) };
  });
  return { eq, nombre, cab, filas, anchoTarjetas, alto: cab + filas.reduce((t, f) => t + f.h, 0) + 8 };
}

function dibujarTarjetasEquipo(ctx, b, x, y, m) {
  rect(ctx, x, y, m.w, b.alto, 16, '#fff');
  dibujarEscudo(ctx, b.eq, x + m.pad + m.escudo / 2, y + b.cab / 2, m.escudo);
  escribirLineas(ctx, b.nombre, x + m.pad + m.escudo + 16, y + b.cab / 2, { peso: 700, color: AZUL, align: 'left' });
  const der = x + m.w - m.pad;
  const xTarj = der - m.chipW - 16 - b.anchoTarjetas;
  const medio = m.tarj * 0.35;
  let fy = y + b.cab;
  for (const { j, nom, altoNom, altoTxt, h } of b.filas) {
    ctx.fillStyle = '#e2e7ef';
    ctx.fillRect(x + m.pad, fy, m.w - m.pad * 2, 2);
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
  const top = 290;
  const GAP = 18;
  const PIE = 120;
  await prepararFuentes();
  const ctxM = document.createElement('canvas').getContext('2d');
  const medir = (m) => grupos.map((g) => medirTarjetasEquipo(ctxM, g, eqs.get(g.equipo_id), m));
  const altoDe = (bs) => bs.reduce((t, b) => t + b.alto, 0) + Math.max(bs.length - 1, 0) * GAP;

  let m = TARJ[1];
  let columnas = [medir(m)];
  if (top + altoDe(columnas[0]) + PIE > 2400 && grupos.length > 1) {
    // Muy larga: dos columnas, cortando la lista donde queden más parejas (se lee primero la izquierda)
    m = TARJ[2];
    const bs = medir(m);
    const cortes = bs.slice(1).map((_, i) => [bs.slice(0, i + 1), bs.slice(i + 1)]);
    const largo = (c) => Math.max(...c.map(altoDe));
    columnas = cortes.reduce((a, c) => (largo(c) < largo(a) ? c : a));
  }
  const alto = Math.ceil(Math.max(H, top + Math.max(...columnas.map(altoDe)) + PIE));
  const { cv, ctx } = await base(D, `Tarjetas · ${nombreFecha(D, f)}`, textoProxima(D, f), alto);
  if (!grupos.length) texto(ctx, 'No hubo tarjetas en esta fecha.', W / 2, 500, { tam: 36, color: '#fff', align: 'center' });
  columnas.forEach((bs, i) => {
    let y = top;
    for (const b of bs) {
      dibujarTarjetasEquipo(ctx, b, 64 + i * (m.w + 24), y, m);
      y += b.alto + GAP;
    }
  });
  return cv;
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
  const { cv, ctx } = await base(D, real ? 'Playoff' : 'Así quedarían los cruces', real ? undefined : 'Con la tabla de hoy');
  const orden = ['cuartos', 'semi', 'tercer_puesto', 'final_playoff', 'final', 'gran_final'];
  partidos.sort((a, b) => orden.indexOf(a.ronda) - orden.indexOf(b.ronda) || (a.llave || 0) - (b.llave || 0));
  if (!partidos.length) {
    texto(ctx, 'Este torneo no tiene playoff.', W / 2, 500, { tam: 36, color: '#fff', align: 'center' });
    return cv;
  }
  const top = 290;
  const h = Math.min(124, (1230 - top - (partidos.length - 1) * 14) / partidos.length);
  partidos.forEach((p, i) => {
    const y = top + i * (h + 14);
    const gran = p.ronda === 'gran_final' || (p.ronda === 'final' && c.primero_modo !== 'final');
    rect(ctx, 64, y, W - 128, h, 16, gran ? '#ffffff' : '#ffffff');
    if (gran) { ctx.strokeStyle = '#8fb6e8'; ctx.lineWidth = 6; ctx.beginPath(); ctx.roundRect ? ctx.roundRect(64, y, W - 128, h, 16) : ctx.rect(64, y, W - 128, h); ctx.stroke(); }
    texto(ctx, nombreCruce(p.ronda, p.llave).toUpperCase(), 96, y + 28, { tam: 24, peso: 700, fam: TIT, color: '#2f6fc2', maxW: 400 });
    const cy = y + h / 2 + 14;
    const r = ganadorPartido(p);
    const jugado = real && tieneResultado(p) && p.estado !== 'programado';
    const nom = (l) => {
      const eq = eqs.get(p[`${l}_id`]);
      const o = p[`${l}_origen`] || '';
      return eq ? (/º$/.test(o) ? `${o} ${eq.nombre}` : eq.nombre) : (o || 'A definir');
    };
    texto(ctx, nom('local'), W / 2 - 110, cy, { tam: 32, peso: r && r.ganador === p.local_id ? 700 : 500, align: 'right', maxW: 380 });
    texto(ctx, nom('visitante'), W / 2 + 110, cy, { tam: 32, peso: r && r.ganador === p.visitante_id ? 700 : 500, maxW: 380 });
    const pen = hayPenales(p);
    texto(ctx, jugado ? `${p.goles_local}${pen ? ` (${p.penales_local})` : ''} - ${p.goles_visitante}${pen ? ` (${p.penales_visitante})` : ''}` : 'vs', W / 2, cy, { tam: 44, peso: 700, fam: TIT, color: AZUL, align: 'center', maxW: 190 });
  });
  return cv;
}

/** 7. Fixture completo de la 1ª fase: todas las fechas con su día (tentativo), los partidos sin horario y quién queda libre. Más alta que las otras. */
export async function placaFixture(D) {
  const eqs = mapaEquipos(D);
  const fechas = fechasOrdenadas(D).filter((f) => f.fase === 'todos');
  const activos = (D.equipos || []).filter((e) => e.activo !== false);
  const bloques = fechas.map((f) => {
    const partidos = itemsDeFecha(D, f).filter((x) => x.tipo === 'partido');
    const juegan = new Set(partidos.flatMap((p) => [p.local_id, p.visitante_id]));
    const libres = activos.filter((e) => !juegan.has(e.id));
    return { f, partidos, libres };
  });
  const CAB = 56;
  const FILA = 52;
  const LIB = 40;
  const altoBloque = (b) => CAB + 8 + b.partidos.length * FILA + (b.libres.length ? LIB : 0) + 10;
  const GAP = 14;
  const top = 290;
  const total = bloques.reduce((a, b) => a + altoBloque(b), 0) + Math.max(bloques.length - 1, 0) * GAP;
  const NOTA = 110;
  const alto = Math.max(H, top + total + NOTA + 110);
  const { cv, ctx } = await base(D, 'Fixture', undefined, alto);
  if (!bloques.length) {
    texto(ctx, 'Todavía no se armó el fixture.', W / 2, 500, { tam: 36, color: '#fff', align: 'center' });
    return cv;
  }
  const X = 64;
  const AN = W - 128;
  let y = top;
  for (const b of bloques) {
    const h = altoBloque(b);
    rect(ctx, X, y, AN, h, 16, '#fff');
    // Cabecera de la fecha
    ctx.save();
    ctx.beginPath();
    ctx.roundRect ? ctx.roundRect(X, y, AN, CAB, [16, 16, 0, 0]) : ctx.rect(X, y, AN, CAB);
    ctx.fillStyle = '#e8eef7';
    ctx.fill();
    ctx.restore();
    texto(ctx, `FECHA ${b.f.numero}`, X + 24, y + CAB / 2 + 2, { tam: 36, peso: 700, fam: TIT, color: AZUL });
    texto(ctx, b.f.dia_previsto ? fechaLarga(b.f.dia_previsto) : 'Día a definir', X + AN - 24, y + CAB / 2 + 2, { tam: 30, peso: 700, fam: TIT, color: AZUL, align: 'right', maxW: 420 });
    let fy = y + CAB + 8;
    for (const p of b.partidos) {
      const cy = fy + FILA / 2;
      // Sin horarios: solo los partidos. Si uno se pasó a otro día, se marca el día a la izquierda.
      const reprog = p.dia && b.f.dia_previsto && p.dia !== b.f.dia_previsto;
      if (reprog) {
        rect(ctx, X + 14, cy - 18, 118, 36, 8, '#fff4e0');
        texto(ctx, fechaCorta(p.dia), X + 14 + 59, cy + 1, { tam: 26, peso: 700, fam: TIT, color: '#8a4b00', align: 'center', maxW: 106 });
      }
      const jugado = tieneResultado(p) && p.estado !== 'programado';
      const r = jugado ? ganadorPartido(p) : null;
      const COL = 120; // lugar para la marca de otro día
      const mx = X + AN / 2;
      const medio = jugado ? 92 : 56;
      texto(ctx, jugado ? `${p.goles_local} - ${p.goles_visitante}` : 'vs', mx, cy + 1, { tam: jugado ? 32 : 26, peso: 700, fam: TIT, color: jugado ? AZUL : '#4f5b6b', align: 'center', maxW: medio });
      const ancho = mx - medio / 2 - (X + 16 + COL) - 52;
      dibujarEscudo(ctx, eqs.get(p.local_id), mx - medio / 2 - 22, cy, 34);
      dibujarEscudo(ctx, eqs.get(p.visitante_id), mx + medio / 2 + 22, cy, 34);
      texto(ctx, nombreLado(p, 'local', eqs), mx - medio / 2 - 48, cy, { tam: 28, peso: r && r.ganador === p.local_id ? 700 : 600, align: 'right', maxW: ancho, min: 16 });
      texto(ctx, nombreLado(p, 'visitante', eqs), mx + medio / 2 + 48, cy, { tam: 28, peso: r && r.ganador === p.visitante_id ? 700 : 600, maxW: ancho, min: 16 });
      fy += FILA;
    }
    if (b.libres.length) {
      ctx.fillStyle = '#e2e7ef';
      ctx.fillRect(X + 16, fy + 2, AN - 32, 2);
      const cy = fy + LIB / 2 + 4;
      texto(ctx, 'Libre:', X + AN / 2 - 12, cy, { tam: 26, peso: 600, color: '#4f5b6b', align: 'right' });
      dibujarEscudo(ctx, b.libres[0], X + AN / 2 + 14, cy, 28);
      texto(ctx, b.libres.map((e) => e.nombre).join(', '), X + AN / 2 + 36, cy, { tam: 26, peso: 700, color: '#1a1a1a', maxW: AN / 2 - 60 });
    }
    y += h + GAP;
  }
  texto(ctx, 'Los días son tentativos y pueden cambiar.', W / 2, y + 30, { tam: 30, peso: 600, color: '#fff', align: 'center', maxW: W - 128 });
  texto(ctx, 'En algunas fechas se pueden sumar partidos exhibición.', W / 2, y + 74, { tam: 30, peso: 600, color: '#fff', align: 'center', maxW: W - 128 });
  return cv;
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
