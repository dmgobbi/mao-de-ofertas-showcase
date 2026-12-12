import { useEffect, useRef, useState, type ImgHTMLAttributes } from 'react'
import { imageHostAllowed } from '../../shared/imageHosts'
import { productImage } from '../../shared/productImage'
import { canTrim, fitTrim, loadTrim, peekTrim, wantWidth, type TrimBox } from '../lib/imageTrim'
import { StoreBadge } from './ui'

type Props = {
  src: string
  alt: string
  /** `sizes` do <img>, para o navegador escolher a largura certa do srcset. */
  sizes: string
  className?: string
  padClassName?: string
  eager?: boolean
  fetchPriority?: ImgHTMLAttributes<HTMLImageElement>['fetchPriority']
  /** Só dispara depois de TODAS as alternativas falharem (foto na versão original e pelo proxy do site). */
  onError?: () => void
  /** Loja da oferta: sem foto, o palco mostra a marca dela no lugar do texto alternativo cru. */
  store?: { brand?: string; name: string }
  /** Tamanho da marca da loja quando não há foto (miniaturas pedem menos que a carta). */
  fallbackSize?: number
  /** Lado menor nativo, depois do decode (para a vitrine recusar thumbnail). */
  onReady?: (edge: number) => void
  /** Corta a margem branca da foto (só onde dá para medir) e a faz preencher o palco. */
  trim?: boolean
}

/**
 * Palco da foto: `object-contain` com respiro, srcset quando existe, e nunca estica além
 * do tamanho nativo no pixel da tela (em retina, 1000 px viram no máximo 500 CSS px).
 */
/** Foto menor que isto é pixel de rastreio ou "sem imagem" da loja: conta como falha. */
const MIN_REAL_EDGE = 16

/** Ordem de tentativas quando a foto não carrega: a melhor versão, a original da loja, o proxy do site. */
type Attempt = 'upgraded' | 'original' | 'proxy' | 'failed'

export const proxiedImage = (url: string): string | null => {
  try {
    return imageHostAllowed(new URL(url).hostname) ? `/api/img?u=${encodeURIComponent(url)}` : null
  } catch {
    return null
  }
}

/** Próxima tentativa depois de uma falha; pula as que não mudam a URL pedida. */
export function nextAttempt(current: Attempt, src: string): Attempt {
  const better = productImage(src)
  // Melhor versão = outra URL ou um srcset de tamanhos sob demanda (a VTEX responde 429 neles, com a foto original ok).
  const hasBetter = better.src !== src || !!better.srcSet
  if (current === 'upgraded') return hasBetter ? 'original' : proxiedImage(src) ? 'proxy' : 'failed'
  if (current === 'original') return proxiedImage(src) ? 'proxy' : 'failed'
  return 'failed'
}

export function ProductPhoto({ src, alt, sizes, className = '', padClassName = 'p-3', eager, fetchPriority, onError, store, fallbackSize = 64, onReady, trim = false }: Props) {
  // A tentativa vale para esta URL; trocou a foto da carta, recomeça pela melhor versão.
  const [tried, setTried] = useState<{ src: string; attempt: Attempt }>({ src, attempt: 'upgraded' })
  const attempt: Attempt = tried.src === src ? tried.attempt : 'upgraded'
  const failed = attempt === 'failed' || !src
  const fail = () => {
    const next = nextAttempt(attempt, src)
    setTried({ src, attempt: next })
    if (next === 'failed') onError?.()
  }
  const picture: ReturnType<typeof productImage> = attempt === 'upgraded'
    ? productImage(src)
    : { src: attempt === 'proxy' ? proxiedImage(src) ?? src : src, edge: null }
  const [edge, setEdge] = useState(picture.edge)
  const dpr = typeof window === 'undefined' ? 2 : (window.devicePixelRatio || 1)
  const maxCss = edge && edge > 0 ? Math.max(1, Math.round(edge / Math.max(1, dpr))) : undefined
  const measurable = trim && canTrim(picture.src)
  const stageRef = useRef<HTMLDivElement>(null)
  const [stage, setStage] = useState<{ w: number; h: number; pl: number; pt: number } | null>(null)
  const [natural, setNatural] = useState<{ w: number; h: number } | null>(null)
  // `undefined` = ainda medindo (a foto espera, invisível, até 600 ms); `null` = sem corte.
  const [box, setBox] = useState<TrimBox | null | undefined>(() => (measurable ? peekTrim(picture.src) : null))
  useEffect(() => {
    if (!measurable) return setBox(null)
    const known = peekTrim(picture.src)
    if (known !== undefined) return setBox(known)
    setBox(undefined)
    let alive = true
    const timer = window.setTimeout(() => alive && setBox((b) => (b === undefined ? null : b)), 600)
    void loadTrim(picture.src).then((b) => alive && setBox(b))
    return () => {
      alive = false
      window.clearTimeout(timer)
    }
  }, [measurable, picture.src])
  useEffect(() => {
    const el = stageRef.current
    if (!el || !measurable) return
    const read = () => {
      const cs = getComputedStyle(el)
      const w = el.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight)
      const h = el.clientHeight - parseFloat(cs.paddingTop) - parseFloat(cs.paddingBottom)
      const pl = parseFloat(cs.paddingLeft)
      const pt = parseFloat(cs.paddingTop)
      setStage((p) => (p && Math.abs(p.w - w) < 0.5 && Math.abs(p.h - h) < 0.5 && p.pl === pl && p.pt === pt ? p : { w, h, pl, pt }))
    }
    read()
    if (typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(read)
    ro.observe(el)
    return () => ro.disconnect()
  }, [measurable])
  const fit = box && natural && stage && stage.w > 0 && stage.h > 0 ? fitTrim(box, natural, stage, 1.2 / Math.max(1, dpr)) : null
  const pending = measurable && box === undefined
  // Com o recorte a foto é mostrada maior que o palco: pede ao navegador uma fonte à altura (sem pixelar).
  const wanted = box && natural && stage && stage.w > 0 && stage.h > 0 ? wantWidth(box, natural.w / natural.h, stage) : null
  if (failed) {
    // Sem foto: a marca da loja no palco, nunca o texto alternativo cru.
    return (
      <div ref={stageRef} role="img" aria-label={alt || store?.name} data-photo-fallback className="absolute inset-0 grid place-items-center overflow-hidden bg-white">
        {store ? <StoreBadge brand={store.brand} name={store.name} size={fallbackSize} /> : null}
      </div>
    )
  }
  return (
    <div ref={stageRef} className={`absolute inset-0 flex items-center justify-center overflow-hidden ${padClassName}`}>
      <img
        src={picture.src}
        srcSet={picture.srcSet}
        sizes={wanted ? `${Math.max(wanted, 1)}px` : sizes}
        alt={alt}
        width={picture.width ?? 800}
        height={picture.height ?? 800}
        draggable={false}
        decoding="async"
        loading={eager ? 'eager' : 'lazy'}
        fetchPriority={fetchPriority}
        data-card-photo
        onError={fail}
        onLoad={(event) => {
          const img = event.currentTarget
          // Pixel de rastreio ou "sem imagem" da loja (1×1, 8×8…): trata como foto quebrada.
          if (img.naturalWidth > 0 && Math.min(img.naturalWidth, img.naturalHeight) < MIN_REAL_EDGE) return fail()
          const settle = (w: number, h: number) => {
            const next = Math.min(w, h) || w
            if (next) {
              setEdge(next)
              setNatural({ w, h })
              onReady?.(next)
            }
          }
          // Com `srcset` em `w`, `naturalWidth` devolve a largura do `sizes` (ex.: 336), não os pixels reais da foto
          // (800 ou 1000): medimos o arquivo carregado de verdade para não achar que a foto é pequena.
          if (!picture.srcSet || !img.currentSrc || typeof Image === 'undefined') return settle(img.naturalWidth, img.naturalHeight)
          const probe = new Image()
          probe.onload = () => settle(probe.naturalWidth || img.naturalWidth, probe.naturalHeight || img.naturalHeight)
          probe.onerror = () => settle(img.naturalWidth, img.naturalHeight)
          probe.src = img.currentSrc
        }}
        style={
          fit
            ? { position: 'absolute', opacity: 1, transition: 'opacity 140ms ease-out', maxWidth: 'none', maxHeight: 'none', width: fit.width, height: fit.height, left: fit.left + stage!.pl, top: fit.top + stage!.pt }
            : { ...(maxCss ? { maxWidth: `min(100%, ${maxCss}px)`, maxHeight: `min(100%, ${maxCss}px)` } : null), ...(measurable ? { opacity: pending ? 0 : 1, transition: 'opacity 140ms ease-out' } : null) }
        }
        className={`${fit ? '' : 'max-h-full max-w-full '}object-contain ${className}`}
      />
    </div>
  )
}
