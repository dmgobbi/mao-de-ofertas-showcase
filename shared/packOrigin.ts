const productionHosts = new Set([
  'maodeofertas.com.br',
  'www.maodeofertas.com.br',
])

export function packOrigin(origin: string): string {
  return productionHosts.has(new URL(origin).host) ? 'https://maodeofertas.com.br' : origin
}
