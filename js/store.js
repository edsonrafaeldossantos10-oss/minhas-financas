// ---------------------------------------------------------------------------
// Regras de negócio: saldos, faturas, status de contas recorrentes, metas.
// Tudo calculado em cima do que está no IndexedDB (via db.js) — nada fica
// "guardado" de forma redundante, então o saldo nunca desincroniza dos
// lançamentos.
// ---------------------------------------------------------------------------

const Store = {
  // ---------------------------------------------------------------- Contas
  async listContas() {
    const contas = await DB.getAll('contas');
    return contas.sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR'));
  },

  // Saldo até a data informada (padrão: hoje). V3.1 (correção): lançamentos
  // com data futura não entram no saldo antes do dia.
  async saldoDaConta(contaId, transacoes, ate = todayISODate()) {
    const all = transacoes || await DB.getAll('transacoes');
    let saldo = 0;
    const conta = await DB.get('contas', contaId);
    if (conta) saldo += Number(conta.saldoInicial) || 0;
    for (const t of all) {
      if (t.data > ate) continue;
      if (t.tipo === 'receita' && t.contaId === contaId) saldo += t.valor;
      else if (t.tipo === 'despesa' && t.contaId === contaId && t.formaPagamento !== 'credito') saldo -= t.valor;
      else if (t.tipo === 'investimento' && t.contaId === contaId) saldo -= t.valor;
      else if (t.tipo === 'transferencia') {
        if (t.contaId === contaId) saldo -= t.valor;
        if (t.contaDestinoId === contaId) saldo += t.valor;
      }
    }
    return saldo;
  },

  // Conta sugerida: a do último lançamento; sem nenhum, a primeira que não
  // seja a "Dinheiro" criada pelo app.
  async contaPadraoId() {
    const [contas, transacoes] = await Promise.all([this.listContas(), DB.getAll('transacoes')]);
    const ultima = transacoes.filter((t) => t.contaId && contas.some((c) => c.id === t.contaId))
      .sort((a, b) => b.criadoEm.localeCompare(a.criadoEm))[0];
    if (ultima) return ultima.contaId;
    return (contas.find((c) => c.nome !== 'Dinheiro') || contas[0] || {}).id || null;
  },

  async listContasComSaldo(ate = todayISODate()) {
    const [contas, transacoes] = await Promise.all([this.listContas(), DB.getAll('transacoes')]);
    const result = [];
    for (const conta of contas) {
      result.push({ ...conta, saldoAtual: await this.saldoDaConta(conta.id, transacoes, ate) });
    }
    return result;
  },

  async saldoTotal(ate = todayISODate()) {
    const contas = await this.listContasComSaldo(ate);
    return contas.reduce((sum, c) => sum + c.saldoAtual, 0);
  },

  // ---------------------------------------------------------------- Cartões
  competenciaDaFatura(dataISO, diaFechamento) {
    const [y, m, d] = dataISO.split('-').map(Number);
    let cy = y, cm = m;
    if (d > diaFechamento) {
      cm += 1;
      if (cm > 12) { cm = 1; cy += 1; }
    }
    return `${cy}-${String(cm).padStart(2, '0')}`;
  },

  // Fatura em que um lançamento entra. Nas parcelas, conta os meses a partir
  // da fatura da compra. V3.1 (correção): numa compra do dia 31, duas
  // parcelas podiam cair na mesma fatura por causa dos meses curtos.
  competenciaDoLancamento(t, diaFechamento) {
    if (t.dataCompra && t.parcela) {
      const base = this.competenciaDaFatura(t.dataCompra, diaFechamento);
      return addMonthsToISODate(`${base}-01`, t.parcela.numero - 1).slice(0, 7);
    }
    return this.competenciaDaFatura(t.data, diaFechamento);
  },

  // Quanto falta pagar de uma fatura. V3.1 (correção): compra feita depois
  // de pagar a fatura volta a aparecer como valor em aberto.
  faltaPagarFatura(cartao, competencia, total, transacoes) {
    if (!(cartao.faturasPagas || []).includes(competencia)) return total;
    const pagamentos = transacoes.filter((t) => t.pagamentoFatura && t.cartaoPagoId === cartao.id && t.competenciaPaga === competencia);
    if (!pagamentos.length) return 0; // paga em versão antiga, sem o vínculo
    const falta = total - pagamentos.reduce((s, t) => s + t.valor, 0);
    return falta > 0.004 ? Math.round(falta * 100) / 100 : 0;
  },

  competenciaAtual(diaFechamento) {
    return this.competenciaDaFatura(todayISODate(), diaFechamento);
  },

  // V3 (correção): a fatura da competência M fecha no dia de fechamento de M.
  // Se o dia de vencimento é MENOR ou IGUAL ao de fechamento (ex.: fecha dia
  // 25, vence dia 5), o vencimento cai no mês SEGUINTE — antes o app
  // mostrava o vencimento antes mesmo da fatura fechar.
  vencimentoDaCompetencia(competencia, diaVencimento, diaFechamento) {
    let [y, m] = competencia.split('-').map(Number);
    let mesIdx = m - 1;
    if (diaFechamento && Number(diaVencimento) <= Number(diaFechamento)) {
      mesIdx += 1;
      if (mesIdx > 11) { mesIdx = 0; y += 1; }
    }
    return isoDateForYearMonthDay(y, mesIdx, Math.min(diaVencimento, daysInMonth(y, mesIdx)));
  },

  rotuloCompetencia(competencia) {
    const [y, m] = competencia.split('-').map(Number);
    return monthLabel(y, m - 1);
  },

  async listCartoes() {
    const cartoes = await DB.getAll('cartoes');
    return cartoes.sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR'));
  },

  async resumoCartao(cartao, transacoes) {
    const todas = transacoes || await DB.getAll('transacoes');
    const all = todas.filter((t) => t.tipo === 'despesa' && t.cartaoId === cartao.id);
    const competenciaAberta = this.competenciaAtual(cartao.diaFechamento);

    const porCompetencia = {};
    for (const t of all) {
      const comp = this.competenciaDoLancamento(t, cartao.diaFechamento);
      porCompetencia[comp] = (porCompetencia[comp] || 0) + t.valor;
    }
    // daqui em diante, só o que ainda falta pagar de cada fatura
    for (const comp of Object.keys(porCompetencia)) {
      porCompetencia[comp] = this.faltaPagarFatura(cartao, comp, porCompetencia[comp], todas);
    }

    const faturaAtual = porCompetencia[competenciaAberta] || 0;
    const limiteUtilizado = Object.values(porCompetencia).reduce((sum, v) => sum + v, 0);

    // V3 (correção): faturas que JÁ FECHARAM e ainda não foram pagas também
    // aparecem (antes sumiam da tela assim que o mês virava e não havia como
    // marcá-las como pagas).
    const proximasCompetencias = Object.keys(porCompetencia)
      .filter((c) => porCompetencia[c] > 0)
      .sort()
      .map((comp) => ({
        competencia: comp,
        valor: porCompetencia[comp],
        vencimento: this.vencimentoDaCompetencia(comp, cartao.diaVencimento, cartao.diaFechamento),
        aberta: comp === competenciaAberta,
        fechada: comp < competenciaAberta,
        status: comp < competenciaAberta ? 'fechada' : comp === competenciaAberta ? 'aberta' : 'futura',
      }));
    const faturaFechada = proximasCompetencias
      .filter((f) => f.fechada)
      .reduce((s, f) => s + f.valor, 0);

    return {
      faturaAtual,
      faturaFechada,
      limiteUtilizado,
      limiteDisponivel: Math.max(0, (Number(cartao.limite) || 0) - limiteUtilizado),
      competenciaAberta,
      proximasFaturas: proximasCompetencias,
    };
  },

  async marcarFaturaPaga(cartaoId, competencia, contaId) {
    const cartao = await DB.get('cartoes', cartaoId);
    if (!cartao) throw new Error('Cartão não encontrado.');
    const transacoes = await DB.getAll('transacoes');
    const total = transacoes
      .filter((t) => t.tipo === 'despesa' && t.cartaoId === cartaoId &&
        this.competenciaDoLancamento(t, cartao.diaFechamento) === competencia)
      .reduce((sum, t) => sum + t.valor, 0);
    const valor = this.faltaPagarFatura(cartao, competencia, total, transacoes);

    const faturasPagas = new Set(cartao.faturasPagas || []);
    faturasPagas.add(competencia);
    await DB.put('cartoes', { ...cartao, faturasPagas: [...faturasPagas] });

    if (valor > 0 && contaId) {
      // pagamentoFatura: true → abate o saldo da conta, mas NÃO entra como
      // "despesa do mês" (as compras do cartão já foram contadas uma vez,
      // no dia da compra). Antes o mesmo gasto era contado duas vezes.
      await DB.put('transacoes', {
        id: uid(),
        tipo: 'despesa',
        descricao: `Pagamento fatura ${cartao.nome} (${this.rotuloCompetencia(competencia)})`,
        valor,
        data: todayISODate(),
        categoria: 'Faturas',
        contaId,
        formaPagamento: 'debito',
        pagamentoFatura: true,
        cartaoPagoId: cartaoId,
        competenciaPaga: competencia,
        observacao: '',
        criadoEm: nowISO(),
      });
    }
  },

  async desmarcarFaturaPaga(cartaoId, competencia) {
    const cartao = await DB.get('cartoes', cartaoId);
    if (!cartao) return;
    const faturasPagas = (cartao.faturasPagas || []).filter((c) => c !== competencia);
    await DB.put('cartoes', { ...cartao, faturasPagas });
    await DB.deleteWhere('transacoes', (t) => t.pagamentoFatura && t.cartaoPagoId === cartaoId && t.competenciaPaga === competencia);
  },

  // ------------------------------------------------------------ Categorias
  async listCategorias(tipo) {
    const categorias = await DB.getAll('categorias');
    const filtradas = tipo ? categorias.filter((c) => c.tipo === tipo) : categorias;
    return filtradas.sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR'));
  },

  async criarCategoria(nome, tipo) {
    const nomeLimpo = nome.trim();
    if (!nomeLimpo) throw new Error('Nome da categoria é obrigatório.');
    const existentes = await this.listCategorias(tipo);
    if (existentes.some((c) => c.nome.toLowerCase() === nomeLimpo.toLowerCase())) {
      return existentes.find((c) => c.nome.toLowerCase() === nomeLimpo.toLowerCase());
    }
    const categoria = { id: uid(), nome: nomeLimpo, tipo, padrao: false };
    await DB.put('categorias', categoria);
    return categoria;
  },

  // ------------------------------------------------------------ Lançamentos
  async criarLancamento(dados) {
    const base = {
      id: uid(),
      tipo: dados.tipo,
      descricao: dados.descricao.trim(),
      valor: Number(dados.valor),
      data: dados.data,
      categoria: dados.categoria || null,
      contaId: dados.contaId || null,
      contaDestinoId: dados.contaDestinoId || null,
      cartaoId: dados.cartaoId || null,
      formaPagamento: dados.formaPagamento || null,
      observacao: dados.observacao || '',
      recorrenteId: dados.recorrenteId || null,
      cicloPago: dados.cicloPago || null,
      compraId: null,
      parcela: null,
      criadoEm: nowISO(),
    };

    if (dados.tipo === 'despesa' && dados.parcelas && Number(dados.parcelas) > 1) {
      const total = Number(dados.parcelas);
      const valorParcela = Math.floor(Math.round(base.valor * 100) / total) / 100;
      const compraId = uid();
      const lancamentos = [];
      let somaDistribuida = 0;
      for (let i = 0; i < total; i++) {
        const isUltima = i === total - 1;
        const valor = isUltima ? Math.round((base.valor - somaDistribuida) * 100) / 100 : valorParcela;
        somaDistribuida += valor;
        lancamentos.push({
          ...base,
          id: uid(),
          valor,
          data: addMonthsToISODate(dados.data, i),
          compraId,
          dataCompra: dados.data,
          parcela: { numero: i + 1, total },
          descricao: `${base.descricao} (${i + 1}/${total})`,
        });
      }
      await DB.bulkPut('transacoes', lancamentos);
      return lancamentos;
    }

    await DB.put('transacoes', base);
    return [base];
  },

  async atualizarLancamento(id, dados) {
    const atual = await DB.get('transacoes', id);
    if (!atual) throw new Error('Lançamento não encontrado.');
    // V3 (correção): ao editar uma parcela, mantém o "(3/10)" no fim da
    // descrição — antes ele era perdido ao salvar.
    let descricao = dados.descricao.trim();
    if (atual.parcela) descricao = `${descricao} (${atual.parcela.numero}/${atual.parcela.total})`;
    const atualizado = {
      ...atual,
      descricao,
      valor: Number(dados.valor),
      data: dados.data,
      categoria: dados.categoria || null,
      contaId: dados.contaId || null,
      contaDestinoId: dados.contaDestinoId || null,
      cartaoId: dados.cartaoId || null,
      formaPagamento: dados.formaPagamento || null,
      observacao: dados.observacao || '',
    };
    // data trocada à mão: a fatura passa a seguir a nova data
    if (atual.dataCompra && dados.data !== atual.data) delete atualizado.dataCompra;
    await DB.put('transacoes', atualizado);
    return atualizado;
  },

  async excluirLancamento(id, { todasParcelas } = {}) {
    const t = await DB.get('transacoes', id);
    if (!t) return;
    if (todasParcelas && t.compraId) {
      await DB.deleteWhere('transacoes', (item) => item.compraId === t.compraId);
    } else {
      await DB.delete('transacoes', id);
    }
    // V3.1 (correção): apagar o pagamento reabre a fatura (antes o dinheiro
    // voltava para a conta e a fatura continuava como paga).
    if (t.pagamentoFatura && t.cartaoPagoId) {
      const cartao = await DB.get('cartoes', t.cartaoPagoId);
      const restantes = (await DB.getAll('transacoes'))
        .some((x) => x.pagamentoFatura && x.cartaoPagoId === t.cartaoPagoId && x.competenciaPaga === t.competenciaPaga);
      if (cartao && !restantes) {
        await DB.put('cartoes', { ...cartao, faturasPagas: (cartao.faturasPagas || []).filter((c) => c !== t.competenciaPaga) });
      }
    }
  },

  async listTransacoes({ inicio, fim, tipo, categoria, contaId, cartaoId, busca } = {}) {
    let all = await DB.getAll('transacoes');
    if (inicio) all = all.filter((t) => t.data >= inicio);
    if (fim) all = all.filter((t) => t.data <= fim);
    if (tipo) all = all.filter((t) => t.tipo === tipo);
    if (categoria) all = all.filter((t) => t.categoria === categoria);
    if (contaId) all = all.filter((t) => (t.contaId === contaId && t.formaPagamento !== 'credito') || t.contaDestinoId === contaId);
    if (cartaoId) all = all.filter((t) => t.cartaoId === cartaoId);
    if (busca) {
      const q = busca.trim().toLowerCase();
      all = all.filter((t) =>
        t.descricao.toLowerCase().includes(q) ||
        (t.categoria || '').toLowerCase().includes(q) ||
        (t.observacao || '').toLowerCase().includes(q));
    }
    return all.sort((a, b) => (a.data < b.data ? 1 : a.data > b.data ? -1 : b.criadoEm.localeCompare(a.criadoEm)));
  },

  // ------------------------------------------------------------- Resumo mês
  async resumoMes(year, month) {
    const inicio = isoDateForYearMonthDay(year, month, 1);
    const fim = isoDateForYearMonthDay(year, month, daysInMonth(year, month));
    const transacoes = await this.listTransacoes({ inicio, fim });
    const receitas = transacoes.filter((t) => t.tipo === 'receita').reduce((s, t) => s + t.valor, 0);
    const despesasReais = transacoes.filter(ehDespesaReal);
    const despesasDinheiro = despesasReais
      .filter((t) => t.formaPagamento !== 'credito')
      .reduce((s, t) => s + t.valor, 0);
    const despesasCredito = despesasReais
      .filter((t) => t.formaPagamento === 'credito')
      .reduce((s, t) => s + t.valor, 0);
    const despesas = despesasDinheiro + despesasCredito;
    const investimentos = transacoes.filter((t) => t.tipo === 'investimento').reduce((s, t) => s + t.valor, 0);
    return { receitas, despesas, despesasCredito, investimentos, resultado: receitas - despesas, transacoes };
  },

  // --------------------------------------------------- V2: visão consolidada
  async resumoCartoesConsolidado() {
    const cartoes = await this.listCartoes();
    const transacoes = await DB.getAll('transacoes');
    let limiteTotal = 0, limiteUtilizado = 0, faturaAtual = 0, faturaFechada = 0;
    let proxima = null;
    for (const cartao of cartoes) {
      const resumo = await this.resumoCartao(cartao, transacoes);
      limiteTotal += Number(cartao.limite) || 0;
      limiteUtilizado += resumo.limiteUtilizado;
      faturaAtual += resumo.faturaAtual;
      faturaFechada += resumo.faturaFechada;
      resumo.proximasFaturas.forEach((f) => {
        if (f.valor > 0 && (!proxima || f.vencimento < proxima.vencimento)) {
          proxima = { ...f, cartao: cartao.nome };
        }
      });
    }
    return {
      temCartoes: cartoes.length > 0,
      limiteTotal,
      limiteUtilizado,
      limiteDisponivel: Math.max(0, limiteTotal - limiteUtilizado),
      pctUtilizado: limiteTotal > 0 ? (limiteUtilizado / limiteTotal) * 100 : 0,
      faturaAtual,
      faturaFechada,
      proximaFatura: proxima,
    };
  },

  categoriasComPercentual(transacoes, tipo = 'despesa') {
    const porCategoria = {};
    let total = 0;
    transacoes.filter((t) => t.tipo === tipo && !ehPagamentoFatura(t)).forEach((t) => {
      const cat = t.categoria || 'Outros';
      porCategoria[cat] = (porCategoria[cat] || 0) + t.valor;
      total += t.valor;
    });
    return Object.entries(porCategoria)
      .map(([categoria, valor]) => ({ categoria, valor, pct: total > 0 ? (valor / total) * 100 : 0 }))
      .sort((a, b) => b.valor - a.valor);
  },

  maioresDespesas(transacoes, limit = 5) {
    return transacoes
      .filter(ehDespesaReal)
      .sort((a, b) => b.valor - a.valor)
      .slice(0, limit);
  },

  async resumoComparativoMes(year, month) {
    const mesAnterior = month === 0 ? { y: year - 1, m: 11 } : { y: year, m: month - 1 };
    const [atual, anterior] = await Promise.all([
      this.resumoMes(year, month),
      this.resumoMes(mesAnterior.y, mesAnterior.m),
    ]);
    const variacao = (valorAtual, valorAnterior) => {
      if (valorAnterior > 0) return ((valorAtual - valorAnterior) / valorAnterior) * 100;
      return valorAtual > 0 ? 100 : 0;
    };
    return {
      atual,
      anterior,
      deltaDespesasPct: variacao(atual.despesas, anterior.despesas),
      deltaReceitasPct: variacao(atual.receitas, anterior.receitas),
    };
  },

  // Gera frases curtas baseadas SOMENTE nos dados reais já calculados — nunca
  // inventa nada. Cada insight só entra na lista se houver base concreta.
  gerarInsights({ comparativo, categoriasDespesa, cartoesResumo, metas }) {
    const insights = [];
    const { atual, deltaDespesasPct } = comparativo;

    if (categoriasDespesa.length > 0) {
      const top = categoriasDespesa[0];
      insights.push({
        emoji: 'barras',
        texto: `${escapeHTML(top.categoria)} foi sua maior categoria de despesas este mês (${dinheiroHTML(top.valor)}, ${top.pct.toFixed(0)}%).`,
      });
    }

    if (atual.despesas > 0 && comparativo.anterior.despesas > 0) {
      if (deltaDespesasPct <= -1) {
        insights.push({ emoji: 'desce', texto: `Você gastou ${Math.abs(deltaDespesasPct).toFixed(0)}% menos que no mês passado.` });
      } else if (deltaDespesasPct >= 1) {
        insights.push({ emoji: 'sobe', texto: `Você gastou ${deltaDespesasPct.toFixed(0)}% mais que no mês passado.` });
      }
    }

    if (atual.despesas > 0 && atual.despesasCredito > 0) {
      const pctCartao = (atual.despesasCredito / atual.despesas) * 100;
      if (pctCartao >= 1) {
        insights.push({ emoji: 'cartao', texto: `Compras no cartão representam ${pctCartao.toFixed(0)}% das suas despesas deste mês.` });
      }
    }
    if (cartoesResumo.pctUtilizado >= 80) {
      insights.push({ emoji: 'alerta', texto: `Você já usou ${cartoesResumo.pctUtilizado.toFixed(0)}% do limite total dos cartões.` });
    }

    const metaEmProgresso = metas
      .filter((m) => m.valorMeta > 0 && m.valorAtual < m.valorMeta)
      .map((m) => ({ ...m, pct: (m.valorAtual / m.valorMeta) * 100 }))
      .sort((a, b) => b.pct - a.pct)[0];
    if (metaEmProgresso && metaEmProgresso.pct >= 50) {
      insights.push({ emoji: 'meta', texto: `Você está a ${(100 - metaEmProgresso.pct).toFixed(0)}% de atingir sua meta "${escapeHTML(metaEmProgresso.nome)}".` });
    }

    if (atual.resultado < 0) {
      insights.push({ emoji: 'alerta', texto: `Suas despesas ficaram maiores que suas receitas este mês (${dinheiroHTML(atual.resultado)}).` });
    } else if (atual.receitas > 0) {
      insights.push({ emoji: 'ok', texto: `Você economizou ${dinheiroHTML(atual.resultado)} este mês.` });
    }

    return insights.slice(0, 4);
  },

  // ------------------------------------------------------------ Recorrentes
  async listRecorrentes() {
    const recorrentes = await DB.getAll('recorrentes');
    return recorrentes.sort((a, b) => a.diaVencimento - b.diaVencimento);
  },

  proximoVencimento(recorrente, refDate = new Date()) {
    const y = refDate.getFullYear(), m = refDate.getMonth(), d = refDate.getDate();
    const hojeISO = isoDateForYearMonthDay(y, m, d);

    if (recorrente.periodicidade === 'anual') {
      // V3 (correção): usa o mês escolhido + o dia de vencimento informado.
      // Antes usava a data em que a conta foi salva, ignorando o dia digitado.
      const mesBase = recorrente.mesVencimento
        || Number((recorrente.dataBase || `${y}-01-01`).split('-')[1]);
      const dia = (ano) => Math.min(Number(recorrente.diaVencimento) || 1, daysInMonth(ano, mesBase - 1));
      let venc = isoDateForYearMonthDay(y, mesBase - 1, dia(y));
      if (venc < hojeISO) venc = isoDateForYearMonthDay(y + 1, mesBase - 1, dia(y + 1));
      return venc;
    }
    if (recorrente.periodicidade === 'semanal') {
      // diaSemana: 0 = domingo … 6 = sábado
      const diaSemana = recorrente.diaSemana != null ? Number(recorrente.diaSemana) : Number(recorrente.diaVencimento) % 7;
      const hojeSemana = refDate.getDay();
      let diff = diaSemana - hojeSemana;
      if (diff < 0) diff += 7;
      // V3.1 (correção): na virada do mês gerava datas como "31/02".
      const dt = new Date(y, m, d + diff);
      return isoDateForYearMonthDay(dt.getFullYear(), dt.getMonth(), dt.getDate());
    }
    const diaEsteMes = Math.min(Number(recorrente.diaVencimento), daysInMonth(y, m));
    const vencEsteMes = isoDateForYearMonthDay(y, m, diaEsteMes);
    if (vencEsteMes >= hojeISO) return vencEsteMes;
    const proxMesData = new Date(y, m + 1, 1);
    const diaProxMes = Math.min(Number(recorrente.diaVencimento), daysInMonth(proxMesData.getFullYear(), proxMesData.getMonth()));
    return isoDateForYearMonthDay(proxMesData.getFullYear(), proxMesData.getMonth(), diaProxMes);
  },

  // Identifica o ciclo de um vencimento (mês, ano ou semana). Trocar o dia do
  // vencimento não perde os pagamentos já feitos no mês.
  cicloDoVencimento(r, vencimento) {
    if (r.periodicidade === 'anual') return vencimento.slice(0, 4);
    if (r.periodicidade === 'semanal') return vencimento;
    return vencimento.slice(0, 7);
  },

  // Vencimentos desde o cadastro da conta fixa até o próximo (inclusive).
  vencimentosDesdeCadastro(r) {
    const proximo = this.proximoVencimento(r);
    const inicio = r.dataBase || todayISODate();
    const lista = [proximo];
    for (let i = 1; i <= 60; i++) {
      let ref;
      if (r.periodicidade === 'semanal') {
        const [py, pm, pd] = proximo.split('-').map(Number);
        const dt = new Date(py, pm - 1, pd - 7 * i);
        ref = isoDateForYearMonthDay(dt.getFullYear(), dt.getMonth(), dt.getDate());
      } else {
        const passo = r.periodicidade === 'anual' ? 12 : 1;
        const mes = addMonthsToISODate(`${proximo.slice(0, 7)}-01`, -passo * i);
        const [ay, am] = mes.split('-').map(Number);
        // dia cadastrado (31, por exemplo), ajustado ao tamanho de cada mês
        ref = isoDateForYearMonthDay(ay, am - 1, Math.min(Number(r.diaVencimento) || 1, daysInMonth(ay, am - 1)));
      }
      if (ref < inicio) break;
      lista.unshift(ref);
    }
    return lista;
  },

  ciclosPagos(r, vencimentos, transacoes) {
    const pagos = new Set();
    const antigos = [];
    transacoes.filter((t) => t.recorrenteId === r.id).forEach((t) => {
      if (t.cicloPago) pagos.add(t.cicloPago);
      else antigos.push(t.data);
    });
    // Pagamentos de versões antigas não dizem a qual vencimento pertencem:
    // cobrem o último vencido em aberto ou, se não houver, o seguinte.
    antigos.sort().forEach((data) => {
      const emAberto = vencimentos.filter((v) => !pagos.has(this.cicloDoVencimento(r, v)));
      const atrasados = emAberto.filter((v) => v < data);
      const alvo = atrasados[atrasados.length - 1] || emAberto.find((v) => v >= data);
      if (alvo) pagos.add(this.cicloDoVencimento(r, alvo));
    });
    return pagos;
  },

  // V3.1 (correção): conta vencida e não paga continua na lista como
  // "Vencida" (antes pulava para o mês seguinte), e pagar em atraso não marca
  // mais o mês seguinte como pago.
  async listRecorrentesComStatus() {
    const [recorrentes, transacoes] = await Promise.all([this.listRecorrentes(), DB.getAll('transacoes')]);
    const hoje = todayISODate();
    return recorrentes.filter((r) => r.ativo !== false).map((r) => {
      const vencimentos = this.vencimentosDesdeCadastro(r);
      const pagos = this.ciclosPagos(r, vencimentos, transacoes);
      const emAberto = vencimentos.filter((v) => !pagos.has(this.cicloDoVencimento(r, v)));
      const vencimento = emAberto[0] || vencimentos[vencimentos.length - 1];
      const diasParaVencer = Math.round((new Date(`${vencimento}T00:00:00`) - new Date(`${hoje}T00:00:00`)) / 86400000);
      let status = 'proximo';
      if (!emAberto.length) status = 'pago';
      else if (diasParaVencer < 0) status = 'vencido';
      else if (diasParaVencer > 5) status = 'futuro';
      return { ...r, vencimento, ciclo: this.cicloDoVencimento(r, vencimento), status, diasParaVencer };
    }).sort((a, b) => a.vencimento.localeCompare(b.vencimento));
  },

  async pagarRecorrente(recorrenteId, contaId, data, valor, cicloPago) {
    const r = await DB.get('recorrentes', recorrenteId);
    if (!r) throw new Error('Conta recorrente não encontrada.');
    await this.criarLancamento({
      tipo: 'despesa',
      descricao: r.descricao,
      valor: valor || r.valor,
      data: data || todayISODate(),
      categoria: r.categoria,
      contaId,
      formaPagamento: 'debito',
      recorrenteId: r.id,
      cicloPago,
    });
  },

  // ----------------------------------------------------------------- Metas
  async listMetas() {
    const metas = await DB.getAll('metas');
    return metas.sort((a, b) => (a.prazo || '9999').localeCompare(b.prazo || '9999'));
  },

  async ajustarMeta(metaId, valorDelta, descricao) {
    const meta = await DB.get('metas', metaId);
    if (!meta) throw new Error('Meta não encontrada.');
    const historico = meta.historico || [];
    historico.push({ data: nowISO(), valor: valorDelta, descricao: descricao || '' });
    const valorAtual = Math.max(0, (Number(meta.valorAtual) || 0) + valorDelta);
    await DB.put('metas', { ...meta, valorAtual, historico });
  },

  // --------------------------------------------------------------- Perfil
  async salvarNome(nome) {
    await DB.put('configuracoes', { chave: 'nome_usuario', valor: nome.trim() });
  },

  async nomeUsuario() {
    const cfg = await DB.get('configuracoes', 'nome_usuario');
    return (cfg && cfg.valor) || '';
  },
};

// Pagamento de fatura: tira dinheiro da conta, mas não é um "gasto novo"
// (as compras já foram contadas no cartão). Reconhece também pagamentos
// gravados por versões antigas do app.
function ehPagamentoFatura(t) {
  return !!(t.pagamentoFatura || (t.categoria === 'Faturas' && /^Pagamento fatura/.test(t.descricao || '')));
}

function ehDespesaReal(t) {
  return t.tipo === 'despesa' && !ehPagamentoFatura(t);
}
