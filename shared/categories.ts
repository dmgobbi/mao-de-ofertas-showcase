import { norm } from './text'

/**
 * Taxonomia FIXA de categorias do Brasil (rótulos escritos por humanos, em PT-BR) + classificador determinístico.
 * Roda igual no servidor (cada oferta sai com `category`) e no cliente (gosto, abas, ranker). Sem LLM, sem rede.
 * Quais categorias aparecem como aba, e em que ordem, é decisão dos DADOS (ver src/lib/categories.ts), não daqui.
 */

export type Category = {
  id: string
  label: string
  /** “uma mão de …” na fala do Dealer. */
  noun: string
  /** Termos de busca enviados ao feed da comunidade para esta categoria (aquecidos pelo cron). */
  terms: string[]
  /** Palavras/frases (sem acento) que classificam um TÍTULO de oferta. */
  keywords: string[]
  /** Só os assuntos amplos que, num prompt livre do Dealer, viram a categoria inteira (“café”, “jogos”). Produto específico continua busca. */
  dealerKeywords: string[]
  /** Marcas de loja (chave de shared/brands.ts) que sugerem a categoria quando o título não ajuda. */
  stores?: string[]
}

/** Ordem = precedência do classificador: a mais específica primeiro (“cafeteira” é café, não eletro). */
export const CATEGORIES: Category[] = [
  {
    id: 'games',
    dealerKeywords: ['game', 'games', 'jogo', 'jogos', 'ps5', 'ps4', 'xbox', 'nintendo', 'nintendo switch', 'switch oled', 'playstation', 'gamer'],
    label: 'Games',
    noun: 'games',
    terms: ['games'],
    keywords: ['game', 'games', 'jogo', 'jogos', 'ps5', 'ps4', 'xbox', 'nintendo', 'nintendo switch', 'switch oled', 'playstation', 'gamer', 'steam', 'dualsense', 'console', 'fifa', 'ea sports', 'gta', 'minecraft', 'zelda', 'mario'],
    stores: ['steam', 'playstation', 'nuuvem', 'xbox', 'nintendo'],
  },
  {
    id: 'celulares',
    dealerKeywords: ['celular', 'celulares', 'smartphone', 'smartphones'],
    label: 'Celulares',
    noun: 'celulares',
    terms: ['celular'],
    keywords: [
      'celular', 'celulares', 'smartphone', 'smartphones', 'iphone', 'galaxy s', 'galaxy a', 'galaxy z', 'galaxy m', 'redmi', 'poco', 'moto g', 'moto e', 'motorola edge',
      'pixel', 'carregador', 'carregadores', 'power bank', 'powerbank', 'cabo usb', 'cabo lightning', 'capinha', 'pelicula', 'smartwatch', 'smartband', 'apple watch', 'tablet', 'ipad',
    ],
  },
  {
    id: 'tv',
    dealerKeywords: ['tv', 'tvs', 'smart tv', 'televisao'],
    label: 'TV',
    noun: 'TVs',
    terms: ['smart tv'],
    keywords: ['tv', 'tvs', 'smart tv', 'televisao', 'televisor', 'soundbar', 'projetor', 'fire tv', 'chromecast', 'tv box', 'monitor tv', 'oled', 'qled', 'mini led'],
  },
  {
    id: 'audio',
    dealerKeywords: ['fone', 'fones', 'headset', 'headphone', 'audio', 'caixa de som', 'earbuds', 'airpods'],
    label: 'Fones & áudio',
    noun: 'fones e áudio',
    terms: ['fone'],
    keywords: ['fone', 'fones', 'headset', 'headphone', 'headphones', 'audio', 'caixa de som', 'earbuds', 'airpods', 'earphone', 'jbl', 'echo dot', 'alexa', 'microfone', 'tws'],
  },
  {
    id: 'informatica',
    dealerKeywords: ['notebook', 'notebooks', 'laptop', 'laptops', 'macbook', 'informatica', 'tech', 'tecnologia', 'gadget', 'gadgets', 'eletronico', 'eletronicos'],
    label: 'Informática',
    noun: 'informática',
    terms: ['notebook'],
    keywords: [
      'notebook', 'notebooks', 'laptop', 'laptops', 'macbook', 'computador', 'desktop', 'pc gamer', 'monitor', 'teclado', 'mouse', 'ssd', 'hd externo', 'memoria ram', 'placa de video',
      'rtx', 'gtx', 'processador', 'ryzen', 'intel core', 'roteador', 'impressora', 'pen drive', 'webcam', 'cadeira gamer', 'nobreak', 'placa mae', 'gabinete', 'fonte atx',
    ],
    stores: ['kabum', 'pichau', 'terabyteshop'],
  },
  {
    id: 'tenis',
    dealerKeywords: ['tenis'],
    label: 'Tênis',
    noun: 'tênis',
    terms: ['tenis'],
    keywords: ['tenis', 'sapatenis', 'chuteira', 'chuteiras', 'sapatilha', 'running', 'air max', 'air force', 'jordan', 'ultraboost', 'bota', 'botas', 'sandalia', 'chinelo', 'havaianas'],
    stores: ['asics', 'mizuno', 'trackfield', 'netshoes', 'centauro', 'cariuma'],
  },
  {
    id: 'moda',
    dealerKeywords: ['moda', 'roupa', 'roupas'],
    label: 'Moda',
    noun: 'moda',
    terms: ['camiseta'],
    keywords: [
      'camiseta', 'camisetas', 'camisa', 'camisas', 'polo', 'calca', 'calcas', 'jeans', 'vestido', 'vestidos', 'blusa', 'blusas', 'jaqueta', 'jaquetas', 'moletom', 'casaco', 'bermuda', 'short',
      'saia', 'cueca', 'cuecas', 'calcinha', 'sutia', 'meia', 'meias', 'pijama', 'regata', 'legging', 'bolsa', 'mochila', 'carteira', 'relogio', 'oculos', 'cinto', 'roupa', 'roupas', 'lingerie',
    ],
    stores: ['hering', 'reserva', 'farm', 'cea', 'riachuelo', 'renner', 'dafiti', 'zattini', 'insider', 'minimalclub', 'pantys'],
  },
  {
    id: 'cafe',
    dealerKeywords: ['cafe', 'cafes', 'dolce gusto', 'cafeteira', 'capsula', 'capsulas', 'espresso', 'nespresso'],
    label: 'Café',
    noun: 'café',
    terms: ['cafe'],
    keywords: ['cafe', 'cafes', 'dolce gusto', 'cafeteira', 'cafeteiras', 'capsula', 'capsulas', 'espresso', 'nespresso', 'moedor de cafe', 'coador', 'french press', 'prensa francesa', 'barista'],
  },
  {
    id: 'cozinha',
    dealerKeywords: ['cozinha', 'airfryer', 'air fryer', 'panela', 'liquidificador'],
    label: 'Cozinha',
    noun: 'cozinha',
    terms: ['panela'],
    keywords: [
      'cozinha', 'panela', 'panelas', 'frigideira', 'faca', 'facas', 'air fryer', 'airfryer', 'fritadeira', 'liquidificador', 'batedeira', 'processador de alimentos', 'sanduicheira', 'chaleira',
      'garrafa termica', 'copo termico', 'stanley', 'marmita', 'talher', 'talheres', 'jogo de facas', 'forno eletrico', 'micro ondas', 'microondas', 'espremedor', 'mixer',
      'torradeira', 'pipoqueira', 'cooktop', 'fogao', 'wok', 'assadeira', 'tabua', 'utensilios',
    ],
    stores: ['polishop', 'oster', 'arno', 'electrolux'],
  },
  {
    id: 'casa',
    dealerKeywords: ['casa', 'eletroportatil', 'eletroportateis'],
    label: 'Casa & eletro',
    noun: 'casa e eletro',
    terms: ['aspirador'],
    keywords: [
      'casa', 'eletroportatil', 'eletroportateis', 'eletrodomestico', 'aspirador', 'robo aspirador', 'ventilador', 'climatizador', 'ar condicionado', 'geladeira', 'refrigerador', 'freezer',
      'lavadora', 'maquina de lavar', 'lava e seca', 'ferro de passar', 'purificador', 'umidificador', 'colchao', 'cama', 'travesseiro', 'edredom', 'toalha', 'lencol', 'sofa', 'poltrona', 'rack',
      'estante', 'movel', 'moveis', 'luminaria', 'lampada', 'smart lamp', 'tapete', 'cortina', 'ferramenta', 'furadeira', 'parafusadeira', 'chuveiro', 'secador de cabelo', 'chapinha',
    ],
    stores: ['philco', 'multilaser'],
  },
  {
    id: 'beleza',
    dealerKeywords: ['beleza', 'perfume', 'perfumes', 'perfumaria', 'fragrancia', 'colonia'],
    label: 'Beleza',
    noun: 'beleza',
    terms: ['perfume'],
    keywords: [
      'perfume', 'perfumes', 'perfumaria', 'colonia', 'fragrancia', 'eau de parfum', 'eau de toilette', 'parfum', 'desodorante', 'shampoo', 'condicionador', 'mascara capilar', 'hidratante', 'serum',
      'skincare', 'protetor solar', 'filtro solar', 'maquiagem', 'batom', 'base liquida', 'esmalte', 'sabonete', 'creme facial', 'creme para o rosto', 'barbeador', 'depilador', 'cabelo', 'capilar', 'tonico',
    ],
    stores: ['epocacosmeticos', 'belezanaweb', 'sallve', 'simpleorganic', 'sephora', 'oboticario'],
  },
  {
    id: 'saude',
    dealerKeywords: ['farmacia', 'vitamina', 'vitaminas', 'suplemento', 'suplementos'],
    label: 'Saúde & farmácia',
    noun: 'saúde e farmácia',
    terms: ['vitamina'],
    keywords: [
      'vitamina', 'vitaminas', 'suplemento', 'suplementos', 'whey', 'creatina', 'colageno', 'omega 3', 'fralda', 'fraldas', 'absorvente', 'termometro', 'creme dental', 'pasta de dente', 'escova de dente',
      'enxaguante', 'dermocosmetico', 'remedio', 'farmacia', 'tensiometro', 'oximetro', 'massageador', 'balanca', 'probiotico', 'melatonina', 'proteina',
    ],
    stores: ['drogariasaopaulo', 'paguemenos', 'drogasil', 'droga raia', 'pacheco'],
  },
  {
    id: 'mercado',
    dealerKeywords: ['mercado', 'supermercado'],
    label: 'Mercado',
    noun: 'mercado',
    terms: ['chocolate'],
    keywords: [
      'mercado', 'cerveja', 'cervejas', 'vinho', 'vinhos', 'espumante', 'whisky', 'vodka', 'gin', 'azeite', 'arroz', 'feijao', 'macarrao', 'chocolate', 'chocolates', 'biscoito', 'snack', 'snacks',
      'cereal', 'leite', 'refrigerante', 'agua mineral', 'racao', 'detergente', 'sabao em po', 'amaciante', 'papel higienico', 'barra de proteina', 'granola', 'molho', 'oleo de soja',
    ],
    stores: ['carrefour', 'paodeacucar', 'extra', 'boldsnacks'],
  },
  {
    id: 'brinquedos',
    dealerKeywords: ['brinquedo', 'brinquedos'],
    label: 'Brinquedos',
    noun: 'brinquedos',
    terms: ['lego'],
    keywords: ['brinquedo', 'brinquedos', 'lego', 'boneca', 'bonecas', 'hot wheels', 'funko', 'quebra cabeca', 'jogo de tabuleiro', 'tabuleiro', 'pelucia', 'miniatura', 'playmobil', 'nerf'],
  },
]

export const CATEGORY_IDS: readonly string[] = CATEGORIES.map((c) => c.id)
export const categoryById = (id?: string | null): Category | undefined => CATEGORIES.find((c) => c.id === id)

/** Ids de versões anteriores (chips v1) → categoria atual. Mantém o gosto salvo no aparelho. */
export const LEGACY_CATEGORY_IDS: Record<string, string> = {
  tech200: 'informatica',
  notebooks: 'informatica',
  perfumes: 'beleza',
  audio: 'audio',
  games: 'games',
  casa: 'casa',
  cafe: 'cafe',
}

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
const matcherOf = (words: string[]) => new RegExp(`(?:^| )(?:${[...words].sort((a, b) => b.length - a.length).map(escapeRe).join('|')})(?= |$)`)
const MATCHERS = CATEGORIES.map((c) => ({ id: c.id, re: matcherOf(c.keywords), stores: new Set(c.stores ?? []) }))

/**
 * “Jogo de panelas / de cama / de facas…” não é jogo eletrônico: a palavra “jogo” sai e o objeto decide a categoria.
 */
const HOUSEWARE_SET = /\bjogos? de (cama|mesa|banho|panelas?|facas?|talheres?|toalhas?|lencois?|xicaras?|tacas?|copos?|pratos?|sofa|jantar|cha|cafe|tabuleiro|ferramentas?|chaves?|brocas?)\b/g

/** Título → palavras separadas por espaço (sem acento/pontuação), no formato que os matchers esperam. */
const flat = (s: string) => ' ' + norm(s).replace(HOUSEWARE_SET, '$1').replace(/[^a-z0-9+]+/g, ' ').trim() + ' '

/**
 * Categoria de um texto (título/busca). Determinística: a 1ª categoria (na ordem de {@link CATEGORIES}) que casa.
 * `storeBrand` só desempata quando o título não diz nada (ex.: “Modelador Corporal Slim Control” numa loja de eletro).
 */
export function classifyCategory(text: string, storeBrand?: string | null): string | null {
  const t = flat(text)
  if (t.trim() === '') return null
  for (const m of MATCHERS) if (m.re.test(t)) return m.id
  if (storeBrand) for (const m of MATCHERS) if (m.stores.has(storeBrand)) return m.id
  return null
}

/** Marcas de produto reconhecidas no título (não confundir com a loja). */
const PRODUCT_BRANDS = [
  'apple', 'samsung', 'xiaomi', 'motorola', 'lg', 'sony', 'philips', 'philco', 'electrolux', 'oster', 'arno', 'mondial', 'britania', 'cadence', 'wap', 'brastemp', 'consul', 'midea', 'multilaser',
  'jbl', 'harman', 'bose', 'logitech', 'redragon', 'hyperx', 'razer', 'corsair', 'dell', 'lenovo', 'asus', 'acer', 'hp', 'gigabyte', 'msi', 'kingston', 'sandisk', 'seagate', 'tp link', 'intel', 'amd', 'nvidia',
  'nike', 'adidas', 'puma', 'asics', 'mizuno', 'olympikus', 'fila', 'new balance', 'hering', 'reserva', 'lacoste', 'havaianas', 'under armour', 'vans',
  'nintendo', 'playstation', 'xbox', 'lego', 'hot wheels', 'barbie', 'estrela',
  'nescafe', 'dolce gusto', 'nespresso', 'tres coracoes', 'melitta', 'pilao', 'stanley', 'tramontina', 'tefal', 'panelux', 'hamilton beach', 'fellow',
  'natura', 'boticario', 'loreal', 'nivea', 'dove', 'garnier', 'neutrogena', 'la roche posay', 'granado', 'sallve', 'cadiveu', 'wella', 'bioderma', 'vichy', 'avene', 'ruby rose', 'maybelline',
  'growth', 'max titanium', 'integralmedica', 'dux', 'black skull', 'nestle', 'ambev', 'heineken', 'amstel', 'brahma', 'budweiser', 'garoto', 'lacta', 'bold',
  'kindle', 'echo', 'fire tv', 'chromecast', 'tcl', 'aoc', 'positivo', 'vaio', 'huawei', 'realme', 'poco', 'oppo', 'google',
]
const BRAND_MATCHER = matcherOf(PRODUCT_BRANDS)

/** Marca do PRODUTO no título (“Fone JBL Tune 520BT” → jbl), ou null. */
export function brandOfTitle(title: string): string | null {
  const m = BRAND_MATCHER.exec(flat(title))
  return m ? m[0].trim() : null
}
