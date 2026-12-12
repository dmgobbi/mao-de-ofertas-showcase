import { imageHostAllowed, imageHostHasCors } from '../../shared/imageHosts'

/**
 * Corte da margem branca das fotos de produto (a foto "flutuava" pequena no meio do branco).
 *
 * Lê pixels diretamente de hosts com CORS e usa o proxy same-origin para outros CDNs aprovados. A leitura é feita
 * numa cópia em memória (`probe`), nunca na <img> visível, então ela continua apontando para o host original.
 * O corte é conservador: só quando a moldura é um fundo liso e claro (branco, creme, cinza claro) ou transparente,
 * sempre com folga ao redor do produto.
 */

/** Caixa de conteúdo em frações da imagem (0..1). */
export type TrimBox = { x0: number; y0: number; x1: number; y1: number }

const ALPHA_EMPTY = 20
/** Fração mínima de pixels não vazios (por coluna/linha) para a linha contar como conteúdo: ignora ruído de JPEG. */
const NOISE = 0.008
/** Moldura de 2% da foto, usada para estimar o fundo e conferir que ele é liso. */
const FRAME = 0.02
/** Folga ao redor do conteúdo, em fração da imagem. */
const PAD = 0.035
/** Não vale cortar se o conteúdo já ocupa quase tudo; e conteúdo minúsculo é suspeito. */
const MAX_AREA = 0.9
const MIN_AREA = 0.04

export const canTrim = (url: string) => {
  try {
    const parsed = new URL(url)
    if (parsed.username || parsed.password || (parsed.port && parsed.port !== '443')) return false
    if (imageHostHasCors(parsed.hostname)) return parsed.protocol === 'https:' || parsed.protocol === 'http:'
    return parsed.protocol === 'https:' && imageHostAllowed(parsed.hostname)
  } catch {
    return false
  }
}

/** Distância máxima (por canal) ao fundo estimado para um pixel ainda contar como fundo. */
const BG_TOL = 16
/** Fundo claro o bastante para se misturar ao branco do card (estúdio branco, creme, cinza claro). */
const BG_MIN_CHANNEL = 200
/** Fração mínima da moldura que precisa ser fundo: o produto pode encostar na borda (celular em pé), a cena não. */
const FRAME_BG_MIN = 0.7

/** Mediana de uma amostra de 0..255 sem ordenar o array todo (histograma). */
function median(hist: Uint32Array, total: number): number {
  let acc = 0
  for (let v = 0; v < 256; v++) {
    acc += hist[v]
    if (acc * 2 >= total) return v
  }
  return 255
}

/** Pura: acha a caixa de conteúdo de uma imagem RGBA. `null` = não cortar. */
export function detectTrim(data: ArrayLike<number>, w: number, h: number): TrimBox | null {
  if (w < 8 || h < 8) return null
  const fx = Math.max(1, Math.round(w * FRAME))
  const fy = Math.max(1, Math.round(h * FRAME))
  const inFrame = (x: number, y: number) => x < fx || x >= w - fx || y < fy || y >= h - fy
  // 1) Fundo estimado = mediana da moldura (pixels opacos). Sem pixels opacos (PNG recortado) o fundo é o próprio vazio.
  const hr = new Uint32Array(256)
  const hg = new Uint32Array(256)
  const hb = new Uint32Array(256)
  let opaque = 0
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (!inFrame(x, y)) continue
      const i = (y * w + x) * 4
      if (data[i + 3] < ALPHA_EMPTY) continue
      hr[data[i]]++
      hg[data[i + 1]]++
      hb[data[i + 2]]++
      opaque++
    }
  }
  const bg = opaque ? [median(hr, opaque), median(hg, opaque), median(hb, opaque)] : [255, 255, 255]
  if (Math.min(bg[0], bg[1], bg[2]) < BG_MIN_CHANNEL) return null // fundo escuro/colorido ou foto de cena: não mexe
  const isBg = (i: number) =>
    data[i + 3] < ALPHA_EMPTY || (Math.abs(data[i] - bg[0]) <= BG_TOL && Math.abs(data[i + 1] - bg[1]) <= BG_TOL && Math.abs(data[i + 2] - bg[2]) <= BG_TOL)
  // 2) Colunas/linhas com conteúdo (tudo que não é fundo).
  const cols = new Uint32Array(w)
  const rows = new Uint32Array(h)
  let frame = 0
  let frameBg = 0
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const empty = isBg((y * w + x) * 4)
      if (inFrame(x, y)) {
        frame++
        if (empty) frameBg++
      }
      if (!empty) {
        cols[x]++
        rows[y]++
      }
    }
  }
  if (frameBg / frame < FRAME_BG_MIN) return null // a moldura não é fundo liso (foto de ambiente): não mexe
  const minCol = Math.max(2, Math.round(h * NOISE))
  const minRow = Math.max(2, Math.round(w * NOISE))
  let x0 = 0
  let x1 = w - 1
  let y0 = 0
  let y1 = h - 1
  while (x0 < w && cols[x0] < minCol) x0++
  while (x1 > x0 && cols[x1] < minCol) x1--
  while (y0 < h && rows[y0] < minRow) y0++
  while (y1 > y0 && rows[y1] < minRow) y1--
  if (x0 >= x1 || y0 >= y1) return null
  const box: TrimBox = {
    x0: Math.max(0, x0 / w - PAD),
    y0: Math.max(0, y0 / h - PAD),
    x1: Math.min(1, (x1 + 1) / w + PAD),
    y1: Math.min(1, (y1 + 1) / h + PAD),
  }
  const area = (box.x1 - box.x0) * (box.y1 - box.y0)
  if (area > MAX_AREA || area < MIN_AREA) return null
  return box
}

/**
 * Encaixa a caixa de conteúdo no palco (px CSS), centralizada, sem passar de `maxScale` (px CSS por px nativo):
 * a foto nunca é ampliada além do que a tela mostra com nitidez. Pura.
 */
export function fitTrim(box: TrimBox, natural: { w: number; h: number }, stage: { w: number; h: number }, maxScale: number) {
  const cw = (box.x1 - box.x0) * natural.w
  const ch = (box.y1 - box.y0) * natural.h
  const s = Math.max(0.01, Math.min(stage.w / cw, stage.h / ch, maxScale))
  return {
    width: natural.w * s,
    height: natural.h * s,
    left: (stage.w - cw * s) / 2 - box.x0 * natural.w * s,
    top: (stage.h - ch * s) / 2 - box.y0 * natural.h * s,
    scale: s,
  }
}

/**
 * Largura (px CSS) que a foto inteira precisaria ter para o conteúdo recortado preencher o palco. Não depende da
 * resolução baixada (só da proporção), então serve de `sizes` para o navegador pedir uma fonte maior sem escada de downloads.
 */
export function wantWidth(box: TrimBox, aspect: number, stage: { w: number; h: number }, max = 1200) {
  const bw = Math.max(0.05, box.x1 - box.x0)
  const bh = Math.max(0.05, box.y1 - box.y0)
  return Math.min(max, Math.ceil(Math.min(stage.w / bw, (stage.h * aspect) / bh)))
}

const cache = new Map<string, Promise<TrimBox | null>>()
const done = new Map<string, TrimBox | null>()

/** Resultado já conhecido (sem esperar): `undefined` = ainda não medido. */
export const peekTrim = (url: string) => done.get(url)

/** Mede a foto numa cópia com CORS; nunca rejeita (qualquer falha = sem corte). */
export function loadTrim(url: string): Promise<TrimBox | null> {
  const hit = cache.get(url)
  if (hit) return hit
  const p = new Promise<TrimBox | null>((resolve) => {
    if (typeof Image === 'undefined' || typeof document === 'undefined') return resolve(null)
    let probeUrl = url
    try {
      const parsed = new URL(url)
      if (imageHostHasCors(parsed.hostname)) {
        if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return resolve(null)
      } else {
        if (!imageHostAllowed(parsed.hostname) || parsed.protocol !== 'https:' || parsed.username || parsed.password || (parsed.port && parsed.port !== '443')) return resolve(null)
        probeUrl = `/api/img?u=${encodeURIComponent(url)}`
      }
    } catch {
      return resolve(null)
    }
    const im = new Image()
    im.crossOrigin = 'anonymous'
    im.decoding = 'async'
    im.onload = () => {
      try {
        const k = Math.min(1, 160 / Math.max(im.naturalWidth, im.naturalHeight))
        const w = Math.max(1, Math.round(im.naturalWidth * k))
        const h = Math.max(1, Math.round(im.naturalHeight * k))
        const c = document.createElement('canvas')
        c.width = w
        c.height = h
        const ctx = c.getContext('2d', { willReadFrequently: true })
        if (!ctx) return resolve(null)
        ctx.drawImage(im, 0, 0, w, h)
        resolve(detectTrim(ctx.getImageData(0, 0, w, h).data, w, h))
      } catch {
        resolve(null) // canvas "tainted" ou sem memória
      }
    }
    im.onerror = () => resolve(null)
    im.src = probeUrl
  }).then((box) => {
    done.set(url, box)
    return box
  })
  cache.set(url, p)
  return p
}
