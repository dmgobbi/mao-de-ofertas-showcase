/**
 * Páginas estáticas de /sobre, /privacidade, /termos e /dados geradas no build.
 * O app é uma SPA, mas quem pede /privacidade (buscadores, quem abre sem JavaScript, qualquer um com o link)
 * precisa receber HTTP 200 com o título e o texto REAIS da página — e não o HTML da Home.
 * O Cloudflare Pages serve dist/privacidade.html em /privacidade antes de qualquer regra de SPA.
 */
import { CONTACT_EMAIL, LEGAL_PAGES, ROUTED_LEGAL_KEYS, SITE_ORIGIN, type LegalPage } from '../src/content/legal'

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

/** Corpo HTML (semântico, sem classes) do texto da página. */
export function legalBodyHtml(page: LegalPage): string {
  const sections = page.sections
    .map((s) => `<section><h2>${esc(s.h)}</h2>${(s.p ?? []).map((p) => `<p>${esc(p)}</p>`).join('')}${s.ul ? `<ul>${s.ul.map((li) => `<li>${esc(li)}</li>`).join('')}</ul>` : ''}</section>`)
    .join('')
  const faq = page.faq?.length
    ? `<section><h2>Perguntas frequentes</h2>${page.faq.map((f) => `<h3>${esc(f.q)}</h3><p>${esc(f.a)}</p>`).join('')}</section>`
    : ''
  const others = ROUTED_LEGAL_KEYS.filter((k) => k !== page.key)
    .map((k) => `<a href="${LEGAL_PAGES[k].path}">${esc(LEGAL_PAGES[k].label)}</a>`)
    .join(' · ')
  return `<article><h1>${esc(page.title)}</h1><p>${esc(page.intro)}</p>${sections}${faq}<p>Contato: <a href="mailto:${CONTACT_EMAIL}">${CONTACT_EMAIL}</a></p><nav aria-label="Outras páginas"><a href="/">Voltar às ofertas</a> · ${others}</nav></article>`
}

const setAttr = (html: string, pattern: RegExp, value: string) => html.replace(pattern, (_m, head: string, _old: string, tail: string) => `${head}${esc(value)}${tail}`)

/** Troca, no HTML do build, o que é específico da Home pelo da página legal. */
export function renderLegalHtml(indexHtml: string, page: LegalPage): string {
  const url = SITE_ORIGIN + page.path
  const body = legalBodyHtml(page)
  let h = indexHtml
  h = h.replace(/<title>[\s\S]*?<\/title>/, `<title>${esc(page.metaTitle)}</title>`)
  h = setAttr(h, /(<meta name="description" content=")([^"]*)(")/, page.description)
  h = setAttr(h, /(<meta property="og:title" content=")([^"]*)(")/, page.metaTitle)
  h = setAttr(h, /(<meta property="og:description" content=")([^"]*)(")/, page.description)
  h = setAttr(h, /(<meta property="og:url" content=")([^"]*)(")/, url)
  h = setAttr(h, /(<meta name="twitter:title" content=")([^"]*)(")/, page.metaTitle)
  h = setAttr(h, /(<meta name="twitter:description" content=")([^"]*)(")/, page.description)
  if (/<link rel="canonical"/.test(h)) h = setAttr(h, /(<link rel="canonical" href=")([^"]*)(")/, url)
  else h = h.replace('</head>', `    <link rel="canonical" href="${url}" />\n  </head>`)
  if (page.faq?.length) {
    const ld = { '@context': 'https://schema.org', '@type': 'FAQPage', inLanguage: 'pt-BR', url, mainEntity: page.faq.map((f) => ({ '@type': 'Question', name: f.q, acceptedAnswer: { '@type': 'Answer', text: f.a } })) }
    const tag = `    <script type="application/ld+json">${JSON.stringify(ld).replace(/</g, '\\u003c')}</script>\n  </head>`
    h = h.replace('</head>', () => tag)
  }
  if (page.noindex) h = h.replace('</head>', '    <meta name="robots" content="noindex, nofollow" />\n  </head>')
  // Bloco que o React substitui ao montar (conteúdo para buscadores) e o <noscript> (quem não roda JS vê o texto).
  h = h.replace(/(<div data-prerender[^>]*>)[\s\S]*?(<\/div>\s*<\/div>\s*<noscript>)/, `$1${body}$2`)
  h = h.replace(/<noscript>[\s\S]*?<\/noscript>/, `<noscript><div style="max-width:40rem;margin:2rem auto;padding:0 1.25rem;font-family:system-ui,sans-serif;line-height:1.6">${body}</div></noscript>`)
  return h
}

export const legalFileName = (page: LegalPage) => `${page.key}.html`
