// ---------------------------------------------------------------------------
// Entende frases faladas ou escritas e devolve lançamentos prontos.
//   "Entrada de R$ 200, Pix recebido da mãe. Saída 50 posto de gasolina"
//   → [{receita, 200, "Pix recebido da mãe"}, {despesa, 50, "Posto de gasolina"}]
// Roda inteiro no aparelho, por regras: nada é enviado para servidor.
// ---------------------------------------------------------------------------

const Interprete = (() => {
  const semAcento = (s) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

  // ----------------------------------------------- números por extenso
  const NUM = {
    um: 1, uma: 1, dois: 2, duas: 2, tres: 3, quatro: 4, cinco: 5, seis: 6, sete: 7, oito: 8, nove: 9, dez: 10,
    onze: 11, doze: 12, treze: 13, quatorze: 14, catorze: 14, quinze: 15, dezesseis: 16, dezessete: 17, dezoito: 18, dezenove: 19,
    vinte: 20, trinta: 30, quarenta: 40, cinquenta: 50, sessenta: 60, setenta: 70, oitenta: 80, noventa: 90,
    cem: 100, cento: 100, duzentos: 200, duzentas: 200, trezentos: 300, trezentas: 300, quatrocentos: 400, quinhentos: 500,
    seiscentos: 600, setecentos: 700, oitocentos: 800, novecentos: 900, mil: 1000,
  };

  // Troca "duzentos e cinquenta" por "250". "um/uma" sozinho não é número.
  function extensoParaDigitos(texto) {
    const partes = texto.split(/(\s+)/);
    const saida = [];
    const valorDe = (p) => NUM[semAcento(p || '').replace(/[.,;!?]+$/, '')];
    const pontuacao = (p) => (p.match(/[.,;!?]+$/) || [''])[0];
    for (let i = 0; i < partes.length;) {
      let v = valorDe(partes[i]);
      if (v === undefined) { saida.push(partes[i]); i += 1; continue; }
      let total = 0, atual = v === 1000 ? 0 : v, ultimo = v, fim = i;
      if (v === 1000) { total = 1000; }
      let pont = pontuacao(partes[i]);
      while (!pont) {
        let j = fim + 2;
        const comE = semAcento(partes[j] || '') === 'e';
        if (comE) j += 2;
        const prox = valorDe(partes[j]);
        if (prox === undefined) break;
        if (prox === 1000) {
          if (comE || total) break;
          total = (atual || 1) * 1000; atual = 0; ultimo = 1000;
        } else {
          // "vinte e cinco" soma; "cinquenta vinte" são dois números
          const encaixa = ultimo === 1000 || (comE && ((ultimo >= 100 && prox < 100) || (ultimo >= 20 && ultimo < 100 && prox < 10)));
          if (!encaixa) break;
          atual += prox; ultimo = prox;
        }
        fim = j; pont = pontuacao(partes[j]);
      }
      const n = total + atual;
      const seguinte = semAcento(partes[fim + 2] || '');
      if (n === 1 && fim === i && !/^(real|reais|centavos?)/.test(seguinte)) saida.push(partes[i]);
      else saida.push(String(n) + pont);
      i = fim + 1;
    }
    return saida.join('');
  }

  function normalizar(texto) {
    let t = String(texto || '')
      .replace(/^\s*\[\d[^\]]*\]\s*[^:\n]{1,40}:\s*/gm, '') // cabeçalho de mensagem copiada do WhatsApp
      .replace(/\u00a0/g, ' ').replace(/\n+/g, ' ; ');
    // "5 mil" já veio com algarismo: marca antes de converter os extensos
    t = extensoParaDigitos(t.replace(/(\d)\s*mil\b/gi, '$1\u0002'));
    t = t.replace(/(\d+(?:,\d+)?)\u0002(?:\s+e\s+(\d{1,3})\b)?/gi, (_, n, r) => String(parseFloat(n.replace(',', '.')) * 1000 + Number(r || 0)));
    t = t.replace(/(\d[\d.]*)\s*(?:reais|real)\s+e\s+(\d{1,2})(?:\s*centavos?)?(?![\d,.]*\s*(?:reais|real))/gi, (m, r, c) => (/centavo/i.test(m) || c.length === 2 ? `R$ ${r},${pad2(Number(c))}` : m));
    t = t.replace(/(?<![\d,.])(\d{1,2})\s*centavos?/gi, (_, c) => `R$ 0,${pad2(Number(c))}`);
    return t.replace(/\s+/g, ' ').trim();
  }

  // ------------------------------------------------------------ valores
  // Não são dinheiro: "3x", "em 3 vezes", "dia 10", "10/12", "2 litros".
  const NAO_VALOR = /\b(?:em\s+)?\d{1,2}\s*(?:x\b|vezes\b|parcelas?\b)|\bdia\s+\d{1,2}\b(?:\s*(?:do|\/)\s*\d{1,2}\b)?|\b\d{1,2}\/\d{1,2}(?:\/\d{2,4})?\b|\b\d+\s*(?:litros?|kg|quilos?|unidades?)\b/gi;
  const VALOR = /(?:R\$\s*)?\d{1,3}(?:\.\d{3})+(?:,\d{1,2})?(?:\s*(?:reais|real)\b)?|(?:R\$\s*)?\d+(?:[.,]\d{1,2})?(?!\d)(?:\s*(?:reais|real)\b)?/gi;

  function valores(trecho) {
    const limpo = trecho.replace(NAO_VALOR, (m) => ' '.repeat(m.length));
    const achados = [...limpo.matchAll(VALOR)].map((m) => ({ texto: m[0], inicio: m.index, fim: m.index + m[0].length, marcado: /R\$|rea/i.test(m[0]) }));
    const marcados = achados.filter((a) => a.marcado);
    return marcados.length ? marcados : achados;
  }

  // --------------------------------------------------- separar as frases
  const GATILHO = 'entrada|entrou|saida|saída|saiu|recebi|ganhei|gastei|paguei|comprei|despesa|receita|investi|guardei|apliquei|vendi|transferi|mandei';
  const comecaComGatilho = (p) => new RegExp(`^(?:(?:e|ai|aí|ah|depois|também|tambem|mais)[\\s,]+)*(?:${GATILHO})(?![\\p{L}])`, 'iu').test(p.trim());

  function separar(texto) {
    const marcado = texto
      .replace(/([.;!?])\s+/g, '$1\u0001').replace(/,\s+/g, ',\u0001')
      .replace(/\s+e\s+(?=(?:R\$\s*)?\d)/gi, '\u0001')
      .replace(new RegExp(`(?<![\\p{L}])(?=(?:${GATILHO})(?![\\p{L}]))`, 'giu'), '\u0001');
    const pedacos = [];
    marcado.split('\u0001').map((p) => p.trim()).filter(Boolean).forEach((p) => {
      const v = valores(p);
      if (v.length < 2) { pedacos.push(p); return; }
      // vários valores sem pausa: "mercado 50 padaria 20" ou "50 mercado 20 padaria"
      const valorNoInicio = !p.slice(0, v[0].inicio).replace(new RegExp(`${GATILHO}|\\bde\\b`, 'gi'), '').trim();
      let de = 0;
      v.forEach((a, i) => {
        const ate = i === v.length - 1 ? p.length : (valorNoInicio ? v[i + 1].inicio : a.fim);
        pedacos.push(p.slice(de, ate).trim()); de = ate;
      });
    });
    const frases = [];
    let atual = '';
    pedacos.forEach((p, i) => {
      const temValor = valores(atual).length > 0;
      const prox = pedacos[i + 1];
      const abreFrase = comecaComGatilho(p) && !valores(p).length && prox && valores(prox).length && !comecaComGatilho(prox);
      if (temValor && (valores(p).length || abreFrase)) { frases.push(atual); atual = p; } else atual = `${atual} ${p}`.trim();
    });
    if (atual) frases.push(atual);
    return frases;
  }

  // ---------------------------------------------------------------- tipo
  function tipoDaFrase(f) {
    const t = semAcento(f);
    if (/\b(entrada|entrou|receita)\b/.test(t)) return 'receita';
    if (/\b(saida|saiu|despesa)\b/.test(t)) return 'despesa';
    if (/\b(investi|investimento|guardei|apliquei|aplicacao|poupei)\b/.test(t)) return 'investimento';
    if (/\b(recebi|recebido|recebida|ganhei|vendi|salario|reembolso|me pagou|me mandou|caiu na conta)\b/.test(t)) return 'receita';
    if (/\b(gastei|paguei|comprei|pago|mandei|transferi)\b/.test(t)) return 'despesa';
    return null;
  }

  // ----------------------------------------------------------- categoria
  const PALAVRAS = {
    'Combustível': 'posto|gasolina|etanol|alcool|diesel|combustivel|abasteci',
    'Supermercado': 'mercado|supermercado|atacadao|atacado|acougue|hortifruti|sacolao|feira',
    'Alimentação': 'padaria|lanche|almoco|jantar|janta|restaurante|pizza|ifood|marmita|cafe|hamburguer|sorvete|comida|pao',
    'Farmácia': 'farmacia|remedio|drogaria',
    'Saúde': 'medico|dentista|consulta|exame|hospital|plano de saude|unimed',
    'Transporte': 'uber|taxi|onibus|passagem|estacionamento|pedagio|oficina|mecanico|pneu|ipva|carro|moto',
    'Energia': 'luz|energia|cemig', 'Água': 'agua|copasa', 'Internet': 'internet|wifi',
    'Telefone': 'telefone|celular|recarga', 'Moradia': 'aluguel|condominio|casa|gas|reforma',
    'Educação': 'escola|faculdade|curso|mensalidade|livro|material escolar',
    'Lazer': 'cinema|bar|cerveja|festa|show|futebol|churrasco|passeio',
    'Assinaturas': 'netflix|spotify|assinatura|streaming', 'Vestuário': 'roupa|tenis|sapato|camisa|calca|vestido|blusa',
    'Beleza': 'salao|cabelo|barbeiro|barbearia|unha|manicure', 'Pets': 'racao|pet|veterinario|cachorro|gato',
    'Presentes': 'presente', 'Viagem': 'viagem|hotel|pousada', 'Impostos': 'imposto|iptu|taxa|multa',
    'Financiamentos': 'financiamento|emprestimo|consorcio', 'Compras': 'shopping|loja|shopee|mercado livre|amazon|comprei',
  };
  const PALAVRAS_RECEITA = { 'Salário': 'salario|pagamento|adiantamento|decimo terceiro|13', 'Freelance': 'freela|freelance|servico|bico', 'Reembolso': 'reembolso|devolucao|estorno', 'Renda extra': 'vendi|venda|extra', 'Investimentos': 'rendimento|dividendo' };
  const temPalavra = (t, lista) => new RegExp(`(?<![a-z0-9])(?:${lista})(?:s)?(?![a-z0-9])`).test(t);
  const escaparRegex = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

  function categoriaDaFrase(f, tipo, categorias) {
    const nomes = categorias.filter((c) => c.tipo === (tipo === 'receita' ? 'receita' : 'despesa')).map((c) => c.nome);
    if (tipo === 'investimento') return nomes.includes('Investimentos') ? 'Investimentos' : nomes[0] || null;
    const t = semAcento(f);
    const mapa = tipo === 'receita' ? PALAVRAS_RECEITA : PALAVRAS;
    if (/mercado livre/.test(t) && nomes.includes('Compras')) return 'Compras';
    const citada = nomes.find((n) => n !== 'Outros' && temPalavra(t, escaparRegex(semAcento(n))));
    if (citada) return citada;
    const achada = Object.keys(mapa).find((c) => nomes.includes(c) && temPalavra(t, mapa[c]));
    return achada || (nomes.includes('Outros') ? 'Outros' : nomes[0] || null);
  }

  // ---------------------------------------------------------------- data
  function dataDaFrase(f) {
    const t = semAcento(f);
    const hoje = new Date(`${todayISODate()}T12:00:00`);
    const iso = (d) => isoDateForYearMonthDay(d.getFullYear(), d.getMonth(), d.getDate());
    const menos = (n) => { const d = new Date(hoje); d.setDate(d.getDate() - n); return iso(d); };
    if (/\banteontem\b/.test(t)) return menos(2);
    if (/\bontem\b/.test(t)) return menos(1);
    const m = t.match(/\bdia (\d{1,2})\b/);
    if (m) {
      const dia = Number(m[1]);
      // o dia mais recente que já passou
      for (let i = 0; i < 3; i++) {
        const b = new Date(hoje.getFullYear(), hoje.getMonth() - i, 1);
        if (dia < 1 || dia > daysInMonth(b.getFullYear(), b.getMonth())) continue;
        const d = isoDateForYearMonthDay(b.getFullYear(), b.getMonth(), dia);
        if (d <= iso(hoje)) return d;
      }
    }
    return iso(hoje);
  }

  // ----------------------------------------------------------- descrição
  function descricaoDaFrase(f, valor, tipo) {
    let d = `${f.slice(0, valor.inicio)} ${f.slice(valor.fim)}`;
    d = d.replace(/\b(?:em\s+)?\d{1,2}\s*(?:x\b|vezes\b|parcelas?\b)/gi, ' ')
      .replace(/(?<![\p{L}])(?:hoje|ontem|anteontem|(?:no\s+)?dia \d{1,2})(?![\p{L}])/giu, ' ')
      .replace(/(?<![\p{L}])(?:no|de|com o|com)?\s*(?:cart[aã]o de cr[eé]dito|cr[eé]dito|cart[aã]o|d[eé]bito|parcelad[oa])(?![\p{L}])/giu, ' ')
      .replace(/(?<![\p{L}])em dinheiro(?![\p{L}])/giu, ' ')
      .replace(/[.;!?,]+/g, ' ').replace(/\s+/g, ' ').trim();
    const inicio = new RegExp(`^(?:(?:ah|ahn|hum|é|eh|então|entao|aí|ai|e|mais|depois|também|tambem|uma?|teve|foi|valor|reais|de|do|da|dos|das|no|na|nos|nas|em|com|pra|para|pro|o|a|${GATILHO})(?![\\p{L}])\\s*)+`, 'iu');
    d = d.replace(inicio, '').replace(/\s+(?:de|do|da|no|na|em|com|e|ah|aí|por)$/iu, '').trim();
    if (!d) return { receita: 'Entrada', despesa: 'Saída', investimento: 'Investimento' }[tipo];
    return (d.charAt(0).toUpperCase() + d.slice(1)).slice(0, 80);
  }

  // contexto: { categorias, contas, cartoes, contaPadraoId }
  function interpretar(texto, contexto) {
    const itens = [];
    let tipoAnterior = null;
    separar(normalizar(texto)).forEach((frase) => {
      const valor = valores(frase)[0];
      if (!valor) return;
      const n = parseValorInput(valor.texto.replace(/[^\d.,]/g, ''));
      if (!(n > 0)) return;
      const tipo = tipoDaFrase(frase) || tipoAnterior || 'despesa';
      tipoAnterior = tipo;
      const t = semAcento(frase);
      const citado = (lista) => lista.find((x) => temPalavra(t, escaparRegex(semAcento(x.nome))));
      const noCredito = tipo === 'despesa' && contexto.cartoes.length > 0 && /\b(credito|cartao)\b/.test(t) && !/\bdebito\b/.test(t);
      const cartao = noCredito ? (citado(contexto.cartoes) || contexto.cartoes[0]) : null;
      const vezes = t.match(/\b(\d{1,2})\s*(?:x\b|vezes\b|parcelas?\b)/);
      const conta = citado(contexto.contas);
      itens.push({
        tipo, valor: n,
        descricao: descricaoDaFrase(frase, valor, tipo),
        categoria: categoriaDaFrase(frase, tipo, contexto.categorias),
        data: dataDaFrase(frase),
        cartaoId: cartao ? cartao.id : null,
        parcelas: cartao && vezes ? Math.min(24, Math.max(1, Number(vezes[1]))) : 1,
        contaId: cartao ? null : (conta ? conta.id : contexto.contaPadraoId),
      });
    });
    return itens;
  }

  return { interpretar };
})();
