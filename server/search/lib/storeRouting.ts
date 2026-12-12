import { norm } from '../../../shared/text'

/**
 * Roteamento por categoria das lojas ao vivo (VTEX e Shopify BR).
 * Pura e sem rede: decide QUAIS lojas consultar para uma busca, para não gastar
 * subrequests do Worker perguntando "iPhone" para uma loja de óculos ou "ração" para uma marca de sérum.
 */
export type StoreCategory =
  | 'beauty'
  | 'skincare'
  | 'pharma'
  | 'fashion'
  | 'underwear'
  | 'shoes'
  | 'sports'
  | 'appliances'
  | 'electronics'
  | 'home'
  | 'eyewear'
  | 'drinkware'
  | 'snacks'
  | 'pet'
  | 'market'

/** Palavras (normalizadas, sem acento) que puxam cada categoria. Frases com espaço são aceitas. */
const CATEGORY_WORDS: Record<StoreCategory, string[]> = {
  beauty: [
    'perfume', 'perfumes', 'colonia', 'colonias', 'eau', 'parfum', 'fragrancia', 'desodorante', 'shampoo', 'condicionador',
    'mascara capilar', 'hidratante', 'hidratantes', 'serum', 'seruns', 'skincare', 'skin care', 'protetor solar', 'filtro solar',
    'maquiagem', 'batom', 'base liquida', 'corretivo', 'rimel', 'esmalte', 'sabonete', 'creme', 'cremes', 'locao', 'oleo corporal',
    'retinol', 'niacinamida', 'vitamina c', 'acido hialuronico', 'limpador facial', 'tonico facial', 'gel de limpeza', 'cabelo', 'capilar',
  ],
  /** Rosto/pele (marcas DTC de skincare): não inclui perfume, cabelo nem maquiagem. */
  skincare: [
    'serum', 'seruns', 'skincare', 'skin care', 'protetor solar', 'filtro solar', 'hidratante facial', 'creme facial', 'retinol',
    'niacinamida', 'vitamina c', 'acido hialuronico', 'limpador facial', 'tonico facial', 'gel de limpeza', 'sabonete facial',
    'antiolheiras', 'olheiras', 'antiacne', 'acne', 'oleosidade', 'esfoliante', 'mascara facial', 'protetor labial', 'hidratante labial',
  ],
  pharma: [
    'protetor solar', 'remedio', 'farmacia', 'vitamina', 'vitaminas', 'suplemento', 'dermocosmetico', 'fralda', 'fraldas', 'termometro',
    'absorvente', 'escova de dente', 'creme dental', 'pasta de dente', 'enxaguante', 'colageno', 'omega 3', 'whey', 'creatina',
  ],
  fashion: [
    'camiseta', 'camisetas', 'camisa', 'camisas', 'polo', 'calca', 'calcas', 'jeans', 'vestido', 'vestidos', 'blusa', 'blusas',
    'jaqueta', 'jaquetas', 'moletom', 'moletons', 'casaco', 'bermuda', 'bermudas', 'short', 'shorts', 'saia', 'saias', 'macacao',
    'pijama', 'regata', 'cropped', 'body', 'blazer', 'tricot', 'sueter', 'roupa', 'roupas', 'look',
  ],
  underwear: ['cueca', 'cuecas', 'calcinha', 'calcinhas', 'sutia', 'sutias', 'meia', 'meias', 'lingerie', 'calcinha absorvente'],
  shoes: ['tenis', 'sapato', 'sapatos', 'sandalia', 'sandalias', 'chinelo', 'chinelos', 'bota', 'botas', 'sapatenis', 'chuteira', 'chuteiras'],
  sports: [
    'corrida', 'running', 'academia', 'treino', 'fitness', 'legging', 'top esportivo', 'chuteira', 'futebol', 'bola', 'mochila',
    'garrafa termica', 'squeeze', 'esportivo', 'esportiva', 'bike', 'bicicleta', 'yoga', 'natacao',
  ],
  appliances: [
    'air fryer', 'airfryer', 'fritadeira', 'liquidificador', 'batedeira', 'cafeteira', 'aspirador', 'ventilador', 'micro ondas',
    'microondas', 'geladeira', 'refrigerador', 'fogao', 'cooktop', 'lavadora', 'lava e seca', 'maquina de lavar', 'ferro de passar',
    'sanduicheira', 'grill', 'purificador', 'mixer', 'processador', 'chaleira', 'forno eletrico', 'panela eletrica', 'panela de pressao',
    'climatizador', 'ar condicionado', 'secador', 'chapinha', 'escova secadora', 'massageador', 'robo aspirador', 'espremedor', 'centrifuga',
    'torradeira', 'pipoqueira', 'mopa', 'vaporizador', 'adega', 'freezer', 'lava loucas', 'lava louca', 'depurador', 'coifa',
  ],
  electronics: [
    'fone', 'fones', 'headset', 'bluetooth', 'caixa de som', 'som', 'smartphone', 'celular', 'iphone', 'galaxy', 'tv', 'smart tv', 'televisao',
    'notebook', 'monitor', 'mouse', 'teclado', 'carregador', 'power bank', 'tablet', 'smartwatch', 'relogio inteligente', 'camera',
    'webcam', 'soundbar', 'roteador', 'pendrive', 'ssd', 'cabo usb', 'controle', 'console', 'videogame', 'ps5', 'ps4', 'playstation', 'playstation 5', 'playstation5', 'projetor', 'impressora',
    'laptop', 'laptops',
  ],
  home: [
    'panela', 'panelas', 'jogo de panelas', 'frigideira', 'faqueiro', 'talheres', 'copo', 'copos', 'caneca', 'garrafa', 'pote', 'potes',
    'toalha', 'lencol', 'edredom', 'travesseiro', 'colchao', 'cortina', 'tapete', 'organizador', 'luminaria', 'cadeira', 'mesa',
    // Móveis e decoração (nov/2026: “puff courino” caía no conjunto geral e consultava farmácia e loja de roupa).
    'puff', 'puffs', 'puf', 'pufe', 'banqueta', 'banquetas', 'banquinho', 'banquinhos', 'poltrona', 'poltronas', 'sofa', 'sofas',
    'recamier', 'corino', 'courino', 'courinho', 'courissimo', 'estofado', 'estofados', 'decoracao', 'cadeiras', 'mesas', 'luminarias',
  ],
  eyewear: ['oculos', 'oculos de sol', 'armacao', 'lente'],
  drinkware: ['copo termico', 'garrafa termica', 'caneca termica', 'termico', 'termica', 'quencher', 'tumbler', 'cooler', 'squeeze'],
  snacks: ['barra de proteina', 'barrinha', 'snack', 'snacks', 'pasta de amendoim', 'granola', 'whey', 'proteina'],
  pet: ['racao', 'racoes', 'petisco', 'petiscos', 'coleira', 'areia higienica', 'areia sanitaria', 'cachorro', 'gato', 'pet', 'arranhador'],
  market: [
    'cafe', 'leite', 'arroz', 'feijao', 'azeite', 'cerveja', 'vinho', 'chocolate', 'biscoito', 'detergente', 'sabao', 'amaciante',
    'papel higienico', 'fralda', 'fraldas', 'achocolatado', 'refrigerante', 'agua', 'cafe em capsula', 'capsula',
  ],
}

const PHRASES: [StoreCategory, string][] = (Object.entries(CATEGORY_WORDS) as [StoreCategory, string[]][])
  .flatMap(([cat, words]) => words.map((w) => [cat, w] as [StoreCategory, string]))

function padded(query: string): string {
  return ' ' + norm(query).replace(/[^a-z0-9]+/g, ' ').trim() + ' '
}

/** Categorias da busca, na ordem em que aparecem no catálogo acima (sem duplicar). */
export function categoriesOf(query: string): StoreCategory[] {
  const text = padded(query)
  const hit = new Set<StoreCategory>()
  for (const [cat, phrase] of PHRASES) {
    if (text.includes(' ' + phrase + ' ')) hit.add(cat)
  }
  return [...hit]
}

/** Loja roteável: categorias que atende, apelidos de marca e se entra no conjunto geral. */
export type RoutableStore = {
  slug: string
  categories: readonly StoreCategory[]
  /** Nomes (normalizados) que, citados na busca, forçam a loja. Ex.: "hering", "track field". */
  aliases?: readonly string[]
  /** Entra quando a busca não tem categoria reconhecida. */
  general?: boolean
}

/** A busca cita a loja pelo nome? ("camiseta insider", "sérum sallve"). */
export function mentionsStore(query: string, store: RoutableStore): boolean {
  const text = padded(query)
  return (store.aliases ?? []).some((alias) => text.includes(' ' + alias + ' '))
}

/**
 * Escolhe até `max` lojas: primeiro as citadas pelo nome, depois as da categoria
 * (na ordem do catálogo, que já vem por qualidade) e, sem categoria, o conjunto geral.
 */
export function routeStores<S extends RoutableStore>(query: string, stores: readonly S[], max: number, fallbackToGeneral = true): S[] {
  const cats = categoriesOf(query)
  const picked: S[] = []
  const add = (s: S) => {
    if (picked.length < max && !picked.includes(s)) picked.push(s)
  }
  stores.filter((s) => mentionsStore(query, s)).forEach(add)
  if (cats.length) {
    // Rodízio por categoria: "tênis de corrida" pega lojas de calçado E de esporte, sem uma categoria esgotar o teto.
    const lists = cats.map((c) => stores.filter((s) => s.categories.includes(c)))
    for (let i = 0; picked.length < max && lists.some((l) => i < l.length); i++) {
      for (const list of lists) if (list[i]) add(list[i])
    }
    // Categoria reconhecida sem nenhuma loja especialista: cai no conjunto geral (busca nunca fica sem vitrine).
    if (fallbackToGeneral && !picked.length) stores.filter((s) => s.general).forEach(add)
  } else if (fallbackToGeneral) {
    stores.filter((s) => s.general).forEach(add)
  }
  return picked
}
