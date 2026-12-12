/**
 * Aviso honesto quando a busca não achou a oferta exata e o deck mostra as parecidas.
 * `query` é o texto como a pessoa digitou (acentos e caixa preservados); `broader` é a categoria mais ampla (ex.: “perfume”).
 */
export function relatedBanner(query: string, broader: string | null): string {
  return `Sem oferta exata de “${query}” agora — mostrando ${broader ? `ofertas de ${broader}` : 'ofertas parecidas'}`
}

/**
 * Aviso quando a carta do topo já é da continuação (as exatas acabaram e emendamos as parecidas, sem parede).
 * Sem repetir a busca: ela já está na pílula do topo, e o aviso precisa caber numa linha em 360px.
 */
export function tailBanner(): string {
  return 'Mais opções parecidas'
}

/**
 * Aviso quando a carta do topo veio da escada de consulta (`shared/relaxQuery.ts`): diz qual busca está na mesa.
 * “nada exato” só quando a busca original não teve nenhuma exata; se teve e acabaram, não promete o que não é verdade.
 */
export function relaxedBanner(shown: string, original: string, hadExact: boolean): string {
  return hadExact
    ? `Acabaram as exatas — mostrando resultados para “${shown}”`
    : `Mostrando resultados para “${shown}” (nada exato para “${original}”)`
}

/**
 * Aviso quando a carta do topo é uma parecida emendada por a busca ter poucas ofertas com desconto confirmado.
 * `hadExact`: a busca teve ao menos uma oferta com desconto (então “sem mais”, e não “sem”).
 */
export function similarBanner(query: string, hadExact: boolean): string {
  return hadExact
    ? `Sem mais desconto em “${query}” agora. Ofertas parecidas:`
    : `Sem desconto em “${query}” agora. Ofertas parecidas:`
}
