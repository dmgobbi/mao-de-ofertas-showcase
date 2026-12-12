/**
 * Textos das páginas /sobre, /privacidade e /termos — fonte única: a tela React e as páginas estáticas geradas no build
 * (para buscadores e quem abre sem JavaScript) usam exatamente este conteúdo.
 */

export const CONTACT_EMAIL = 'contato@maodeofertas.com.br'
export const SITE_ORIGIN = 'https://maodeofertas.com.br'
export const LEGAL_UPDATED = '28 de novembro de 2026'

export type LegalKey = 'sobre' | 'privacidade' | 'termos' | 'dados'
export type LegalSection = { h: string; p?: string[]; ul?: string[] }
export type LegalPage = {
  key: LegalKey
  path: `/${LegalKey}`
  /** Rótulo curto (menu, links no fim de Sobre e das páginas legais). */
  label: string
  /** Fora dos buscadores (meta robots + X-Robots-Tag) e do sitemap. */
  noindex?: boolean
  /** Título da página (h1). */
  title: string
  metaTitle: string
  description: string
  intro: string
  sections: LegalSection[]
  /** Perguntas frequentes: aparecem na página e viram dados estruturados (FAQPage) no HTML gerado. */
  faq?: { q: string; a: string }[]
}

/** Páginas com link em toda parte (rodapé, navegação entre páginas, sitemap). */
export const LEGAL_KEYS: LegalKey[] = ['sobre', 'privacidade', 'termos']
/** Toda página com rota. `dados` fica fora do sitemap e do menu ⋯; o link vive no fim de Sobre e das outras páginas legais. */
export const ROUTED_LEGAL_KEYS: LegalKey[] = [...LEGAL_KEYS, 'dados']

export const LEGAL_PAGES: Record<LegalKey, LegalPage> = {
  sobre: {
    key: 'sobre',
    path: '/sobre',
    label: 'Sobre',
    title: 'Sobre a Mão de Ofertas',
    metaTitle: 'Sobre · Mão de Ofertas',
    description: 'O que é a Mão de Ofertas, de onde vêm as ofertas e como o site se mantém.',
    intro: 'A Mão de Ofertas mostra uma oferta de cada vez, como uma carta. Você segura as que valem a pena, passa as outras e monta sua mão de ofertas.',
    sections: [
      {
        h: 'Como funciona',
        p: ['Cada carta é uma oferta ativa, com foto, loja, preço e um link para a página do produto. Arraste para a direita (ou toque em Segurar) para guardar na sua mão; para a esquerda (ou Passar) para seguir em frente.'],
        ul: [
          'A mesa traz as ofertas em alta e você pode buscar um produto, uma loja ou um teto de preço.',
          'O Dealer entende pedidos escritos do jeito que você fala, como “café até R$ 150”.',
          'Sua mão agrupa as ofertas por loja e pode ser compartilhada por link ou WhatsApp.',
        ],
      },
      {
        h: 'De onde vêm as ofertas',
        p: [
          'As ofertas vêm de comunidades e agregadores públicos de promoções, hoje o Pelando e o Gatry, e dos catálogos públicos de algumas lojas. Antes de mostrar, descartamos o que já expirou, o que está sem preço e o que não tem link para a loja.',
          'O preço e a disponibilidade podem mudar a qualquer momento. Confira sempre o preço final na página da loja antes de comprar.',
        ],
      },
      {
        h: 'Como o site se mantém',
        p: [
          'Alguns links para lojas podem levar um código de afiliado. Se você comprar por eles, a loja pode nos pagar uma comissão. Isso não custa nada a mais para você e não muda o preço.',
          'Não vendemos destaque: a ordem das cartas vem da relevância da busca e da temperatura da comunidade.',
        ],
      },
      {
        h: 'Fale com a gente',
        p: [`Dúvidas, correções ou sugestões: ${CONTACT_EMAIL}.`],
      },
    ],
    faq: [
      { q: 'O que é a Mão de Ofertas?', a: 'É um site gratuito de ofertas da Black Friday em português do Brasil. Em vez de uma lista infinita, ele mostra uma oferta por vez, como uma carta: você segura as que valem a pena, passa as outras e monta a sua mão de ofertas.' },
      { q: 'Como usar?', a: 'Arraste a carta para a direita (ou toque em Segurar) para guardar a oferta e para a esquerda (ou Passar) para ver a próxima. Dá para buscar um produto, uma loja ou um preço máximo, e a sua mão fica agrupada por loja, pronta para compartilhar pelo WhatsApp.' },
      { q: 'De onde vêm as ofertas?', a: 'De comunidades e agregadores públicos de promoções, hoje o Pelando e o Gatry, e dos catálogos públicos de algumas lojas. Antes de mostrar, o site descarta o que já expirou, o que está sem preço e o que não tem link para a loja.' },
      { q: 'Preciso de cadastro ou de aplicativo?', a: 'Não. Funciona direto no navegador, sem login nem cadastro, e dá para instalar na tela inicial do celular. Entrar com uma conta é opcional e serve só para guardar a sua mão.' },
      { q: 'O site é grátis? Como ele se mantém?', a: 'É grátis. Alguns links para lojas levam um código de afiliado, e se você comprar por eles a loja pode pagar uma comissão ao projeto. Isso não muda o preço para você, e ninguém paga para aparecer na frente.' },
      { q: 'Posso confiar nos preços?', a: 'Os preços e o estoque mudam rápido e vêm das fontes e das lojas. Confira sempre o preço final na página da loja antes de comprar.' },
    ],
  },

  privacidade: {
    key: 'privacidade',
    path: '/privacidade',
    label: 'Privacidade',
    title: 'Política de Privacidade',
    metaTitle: 'Privacidade · Mão de Ofertas',
    description: 'Quais dados a Mão de Ofertas guarda, quais cookies usa, de onde vêm as ofertas e como exercer seus direitos pela LGPD.',
    intro: `Esta página explica, em linguagem direta, o que a Mão de Ofertas guarda sobre você, por quê e como você pode pedir a remoção. Atualizada em ${LEGAL_UPDATED}.`,
    sections: [
      {
        h: 'Quem somos e como falar com a gente',
        p: [`A Mão de Ofertas (maodeofertas.com.br) é um site que reúne ofertas de lojas brasileiras. Para qualquer assunto de privacidade, escreva para ${CONTACT_EMAIL}.`],
      },
      {
        h: 'O que fica só no seu aparelho',
        p: ['Guardamos no navegador (localStorage e sessionStorage), sem enviar para nós:'],
        ul: [
          'a sua mão (ofertas, quantidades e o que já foi marcado como comprado);',
          'preferências, como modo escuro, a dica de como arrastar as cartas e se você já viu o guia de início;',
          'as ofertas que você passou nesta visita, para não repetir a mesma carta;',
          'o seu gosto: as últimas buscas, as categorias que você abriu e o que você segurou, passou ou abriu na loja (categoria, marca, loja e faixa de preço), usados para ordenar as cartas no próprio aparelho (em Sobre, ou no menu ⋯, “Limpar meu gosto” apaga isso sem mexer na sua mão).',
        ],
      },
      {
        h: 'O que enviamos de forma anônima',
        p: ['Para melhorar a ordem das ofertas para todo mundo, o site envia, em lotes, um registro de cada gesto no baralho: segurar, passar, ir para a loja, ficar olhando uma oferta, buscar e pedir parecidos. Cada registro leva a oferta, a categoria, a loja, a marca, o preço e o horário, ligados ao código anônimo do mdo_sid (guardamos só o resumo dele). Do que você busca enviamos apenas a categoria, nunca o texto digitado. Não há nome, e-mail, endereço IP nem o que você faz em outros sites nesses registros.'],
      },
      {
        h: 'Medição própria de audiência',
        p: ['Para saber quantas pessoas usam o site e por onde chegam, fazemos a nossa própria medição, sem serviço de anúncios: o código anônimo do mdo_sid, a página de onde você chegou, quando o navegador informa, e os toques no baralho. Isso não identifica você e não acompanha você em outros sites.'],
      },
      {
        h: 'Cookies que usamos',
        ul: [
          'mdo_sid — cookie essencial e anônimo: um código aleatório (não é seu nome, e-mail nem IP) que dura 30 dias. Serve para contar quantas pessoas seguraram uma oferta, para agrupar os gestos anônimos do baralho e para limitar abusos. No nosso banco fica apenas o resumo criptográfico (SHA-256) desse código, nunca o código em si.',
          'mdo_auth — só existe se você entrar numa conta. Mantém você conectado por 30 dias e é descartado quando você sai.',
          'mdo_oauth — temporário (10 minutos), só durante o login com Google ou Apple, para confirmar que o retorno é mesmo do pedido que você fez.',
        ],
        p: ['Não usamos cookies de publicidade nem de rastreamento entre sites.'],
      },
      {
        h: 'Conta (opcional)',
        p: [
          'Você não precisa de conta para usar o site. Se criar uma, por Google, Apple ou link enviado por e-mail, guardamos seu e-mail, seu nome (quando o provedor informa) e a sua mão sincronizada, para você acessar de outros aparelhos. Não temos senha: o link por e-mail vale 15 minutos e funciona uma única vez, e guardamos só o resumo dele.',
          'Os e-mails de login são enviados pelo serviço Resend. Google e Apple recebem apenas o pedido de login que você mesmo inicia.',
        ],
      },
      {
        h: 'Estatísticas de uso',
        p: ['Usamos o Cloudflare Web Analytics para saber, de forma agregada, quantas pessoas visitam o site e quais páginas carregam devagar. Ele não usa cookies e não identifica você.'],
      },
      {
        h: 'Mãos de ofertas compartilhadas por link',
        p: ['Ao compartilhar sua mão, criamos um link curto (maodeofertas.com.br/p/código) que guarda as ofertas, as quantidades e os preços daquele momento. A mão não contém dado pessoal e qualquer pessoa com o link consegue abri-la.'],
      },
      {
        h: 'De onde vêm as ofertas e para onde vão seus cliques',
        p: [
          'As ofertas vêm do Pelando e do Gatry, que são comunidades e agregadores públicos de promoções, e dos catálogos públicos de algumas lojas. Quando você abre uma oferta, vai para o site da loja, que tem a própria política de privacidade.',
          'Alguns links podem levar um código de afiliado: se você comprar, a loja pode nos pagar uma comissão, sem custo extra e sem mudar o preço para você.',
        ],
      },
      {
        h: 'Seus direitos (LGPD)',
        p: [`Você pode pedir acesso, correção, portabilidade ou exclusão dos seus dados, e retirar um consentimento a qualquer momento, escrevendo para ${CONTACT_EMAIL}. Respondemos em até 15 dias. Para apagar o que está só no seu aparelho, limpe os dados do site no navegador.`],
      },
      {
        h: 'Por quanto tempo guardamos',
        ul: [
          'contagem de “seguraram”: só o resumo anônimo, sem nenhum dado pessoal;',
          'conta e mão sincronizada: até você pedir a exclusão;',
          'mãos de ofertas compartilhadas por link: não têm dado pessoal e podem ser apagadas quando ficarem antigas.',
        ],
      },
      {
        h: 'Mudanças nesta política',
        p: ['Se algo importante mudar, atualizamos esta página e a data no topo.'],
      },
    ],
  },

  termos: {
    key: 'termos',
    path: '/termos',
    label: 'Termos',
    title: 'Termos de Uso',
    metaTitle: 'Termos · Mão de Ofertas',
    description: 'Regras de uso da Mão de Ofertas: o que o site é, limites de responsabilidade sobre preços e links, e uso aceitável.',
    intro: `Ao usar a Mão de Ofertas, você concorda com estes termos. Atualizados em ${LEGAL_UPDATED}.`,
    sections: [
      {
        h: 'O que o site é',
        p: ['A Mão de Ofertas é um serviço informativo que mostra ofertas publicadas por terceiros. Não somos uma loja, não vendemos produtos, não recebemos pagamentos e não entregamos nada. A compra acontece no site da loja, sob as regras dela.'],
      },
      {
        h: 'Preços e disponibilidade',
        p: ['Preços, estoque, frete e condições podem mudar a qualquer momento e podem estar diferentes do que mostramos. Confira tudo na página da loja antes de comprar. Não garantimos que uma oferta continue válida nem que o desconto anunciado seja real.'],
      },
      {
        h: 'Ofertas e links de terceiros',
        p: [
          'As ofertas são publicadas por comunidades e agregadores externos. Não controlamos o conteúdo, a qualidade ou a veracidade delas, nem os sites das lojas.',
          'Alguns links podem levar código de afiliado, como explicado na Política de Privacidade.',
        ],
      },
      {
        h: 'Uso aceitável',
        ul: [
          'não use robôs ou automações que sobrecarreguem o site ou contornem limites de uso;',
          'não tente acessar áreas, contas ou dados de outras pessoas;',
          'não use o site para fraude ou para divulgar conteúdo ilegal.',
        ],
      },
      {
        h: 'Conta',
        p: ['A conta é opcional e pessoal. Você é responsável por manter seu e-mail seguro. Podemos suspender contas usadas para abuso.'],
      },
      {
        h: 'Marcas e conteúdo',
        p: ['Nomes, marcas e imagens de produtos pertencem aos seus donos e são exibidos apenas para identificar a oferta. O nome e a interface da Mão de Ofertas pertencem a nós.'],
      },
      {
        h: 'Limite de responsabilidade',
        p: ['Na medida permitida pela lei, não nos responsabilizamos por prejuízos decorrentes de compras feitas em lojas de terceiros, de mudanças de preço ou de indisponibilidade do site. Isso não afasta direitos que o Código de Defesa do Consumidor garante a você.'],
      },
      {
        h: 'Mudanças e foro',
        p: [`Podemos atualizar estes termos; a versão em vigor é a desta página. Aplica-se a lei brasileira, e o foro é o do seu domicílio, quando você for consumidor. Contato: ${CONTACT_EMAIL}.`],
      },
    ],
  },

  dados: {
    key: 'dados',
    path: '/dados',
    label: 'Dados',
    noindex: true,
    title: 'Sobre os dados',
    metaTitle: 'Sobre os dados · Mão de Ofertas',
    description: 'De onde vêm as ofertas e o histórico de preço que aparecem nas cartas da Mão de Ofertas.',
    intro: 'Uma lista curta de onde tiramos as ofertas e o histórico de preço que aparecem nas cartas.',
    sections: [
      {
        h: 'Ofertas',
        ul: [
          'Comunidade: ofertas publicadas e votadas em comunidades públicas de promoções, hoje o Pelando e o Gatry. A carta leva o rótulo “Comunidade” e a temperatura que a comunidade deu.',
          'Catálogo: produtos dos catálogos públicos das lojas KaBuM!, Americanas, C&A, Cobasi, Polishop, Amobeleza, Telhanorte e Óticas Diniz, e ofertas da Amazon. A carta leva o rótulo “Catálogo”.',
          'Quando a busca acha pouca coisa, consultamos a vitrine de algumas lojas na hora. Essa carta diz “Na loja agora”.',
        ],
      },
      {
        h: 'Histórico de preço',
        ul: [
          'nosso próprio acompanhamento: registramos o preço das ofertas que passam pelo site desde novembro de 2026;',
          'comparadores de preço e gráficos públicos de terceiros, quando existem para o produto.',
        ],
        p: ['O selo de histórico só aparece quando a série cobre pelo menos 14 dias e está em dia. Sem dado seguro, a carta não diz nada.'],
      },
      {
        h: 'O que isso não garante',
        p: ['Preço e estoque mudam a qualquer momento. Confira sempre o preço final na página da loja antes de comprar.'],
      },
    ],
  },
}

export const COOKIE_LIST: { name: string; what: string }[] = [
  { name: 'mdo_sid', what: 'Anônimo e essencial. Conta quantas pessoas seguraram uma oferta e faz a nossa medição de audiência (visitas, página de onde você chegou e toques no baralho); só o resumo (SHA-256) fica no banco. Dura 30 dias.' },
  { name: 'mdo_auth', what: 'Só se você entrar numa conta. Mantém a sessão por 30 dias.' },
  { name: 'mdo_oauth', what: 'Temporário (10 minutos), durante o login com Google ou Apple.' },
  { name: 'localStorage', what: 'Sua mão, modo escuro, dicas, se você já viu o guia de início e o gosto aprendido (buscas, categorias, marcas e lojas que você mais mexe). Fica no seu aparelho; os gestos do baralho também seguem, de forma anônima, como descrito na Política de Privacidade; “Limpar meu gosto”, em Sobre ou no menu ⋯, apaga o gosto.' },
  { name: 'Cloudflare Web Analytics', what: 'Estatística agregada, sem cookies e sem identificar você.' },
]

/** `/privacidade`, `/termos/` ou `/sobre?x=1` → chave da página (ou null). */
export function legalKeyFromPath(pathname: string): LegalKey | null {
  const seg = pathname.replace(/\/+$/, '').replace(/^\//, '').toLowerCase()
  return (ROUTED_LEGAL_KEYS as string[]).includes(seg) ? (seg as LegalKey) : null
}
