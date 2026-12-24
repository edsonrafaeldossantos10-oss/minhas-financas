// ---------------------------------------------------------------------------
// Lançar falando ou escrevendo. A pessoa fala, o app monta os lançamentos e ela
// confirma com um toque. A transcrição da voz é feita pelo navegador (precisa
// de internet); a interpretação do texto roda no aparelho (interprete.js).
// ---------------------------------------------------------------------------

Views.falar = {
  titulo: 'Falar ou escrever',
  texto: '',
  itens: [],
  ouvindo: false,

  suportaVoz() { return !!(window.SpeechRecognition || window.webkitSpeechRecognition); },

  async render() {
    this.pararVoz();
    this.texto = '';
    this.itens = [];
    const [categorias, contas, cartoes, contaPadraoId] = await Promise.all([
      Store.listCategorias(), Store.listContas(), Store.listCartoes(), Store.contaPadraoId(),
    ]);
    this.contexto = { categorias, contas, cartoes, contaPadraoId };
    const voz = this.suportaVoz();
    return `
      <div class="falar">
        ${voz ? `
        <button class="microfone" data-action="alternarVoz" id="btn-voz" aria-pressed="false">
          <span class="bola">${icon('microfone', 34)}</span><span id="voz-rotulo">Toque e fale</span>
        </button>
        <div class="voz-aviso" id="voz-aviso" role="status"></div>` : ''}
        <div class="campo">
          <label for="falar-texto">${voz ? 'Ou escreva aqui' : 'Escreva ou use o microfone do teclado'}</label>
          <textarea id="falar-texto" rows="3" data-oninput="digitar" placeholder="Entrada de 200, Pix da mãe. Saída 50, posto de gasolina"></textarea>
          <div class="ajuda">Pode dizer vários de uma vez. Também entende "ontem", "dia 10" e "no cartão em 3 vezes".</div>
        </div>
      </div>
      <div id="falar-itens"></div>
      ${voz ? '<p class="texto-fraco mt-16">A voz é transformada em texto pelo serviço do seu navegador, com internet. Os lançamentos ficam só neste aparelho.</p>' : ''}`;
  },

  interpretar() {
    this.itens = Interprete.interpretar(this.texto, this.contexto);
    this.desenharItens();
  },

  desenharItens() {
    const el = document.getElementById('falar-itens');
    if (!el) return;
    if (!this.itens.length) {
      el.innerHTML = this.texto.trim() && !this.ouvindo
        ? `<p class="texto-suave">Ainda não encontrei um valor. Diga, por exemplo, "saída 50 mercado".</p>` : '';
      return;
    }
    const { contas, cartoes, categorias } = this.contexto;
    const nome = (lista, id) => (lista.find((x) => x.id === id) || {}).nome || '';
    const opcoes = (lista, atual) => lista.map(([v, l]) => `<option value="${escapeHTML(v)}" ${v === atual ? 'selected' : ''}>${escapeHTML(l)}</option>`).join('');
    const n = this.itens.length;
    el.innerHTML = `
      <div class="section-title">${n === 1 ? 'Confira o lançamento' : `Confira os ${n} lançamentos`}</div>
      <div class="card">
        ${this.itens.map((i, k) => {
          const cats = categorias.filter((c) => c.tipo === (i.tipo === 'receita' ? 'receita' : 'despesa'));
          const origem = i.cartaoId ? `${nome(cartoes, i.cartaoId)}${i.parcelas > 1 ? ` em ${i.parcelas}x` : ''}` : nome(contas, i.contaId);
          return `
          <details class="falado" data-k="${k}" ${i.aberto ? 'open' : ''}>
            <summary>
              <span class="icone-tipo ${i.cartaoId ? 'ouro' : i.tipo}">${icon(i.cartaoId ? 'cartao' : ICONE_TIPO[i.tipo], 20)}</span>
              <span class="info"><span class="desc">${escapeHTML(i.descricao)}</span>
                <span class="meta">${escapeHTML([i.data === todayISODate() ? 'Hoje' : formatDateBR(i.data), i.categoria, origem].filter(Boolean).join(', '))}</span></span>
              <span class="lado"><span class="valor ${i.tipo}">${SINAL_TIPO[i.tipo]}${formatBRL(i.valor)}</span><span class="corrigir">Corrigir</span></span>
            </summary>
            <div class="falado-campos">
              <div class="linha-campos">
                <div class="campo"><label for="f-tipo-${k}">Tipo</label><select id="f-tipo-${k}" data-onchange="corrigir" data-campo="tipo">${opcoes([['receita', 'Entrada'], ['despesa', 'Saída'], ['investimento', 'Investimento']], i.tipo)}</select></div>
                <div class="campo"><label for="f-valor-${k}">Valor</label><input id="f-valor-${k}" type="text" inputmode="decimal" data-onchange="corrigir" data-campo="valor" value="${valorParaInput(i.valor)}"></div>
              </div>
              <div class="campo"><label for="f-desc-${k}">Descrição</label><input id="f-desc-${k}" type="text" data-onchange="corrigir" data-campo="descricao" value="${escapeHTML(i.descricao)}"></div>
              <div class="linha-campos">
                <div class="campo"><label for="f-cat-${k}">Categoria</label><select id="f-cat-${k}" data-onchange="corrigir" data-campo="categoria">${opcoes(cats.map((c) => [c.nome, c.nome]), i.categoria)}</select></div>
                <div class="campo"><label for="f-data-${k}">Data</label><input id="f-data-${k}" type="date" data-onchange="corrigir" data-campo="data" value="${i.data}"></div>
              </div>
              <div class="campo"><label for="f-orig-${k}">${i.tipo === 'despesa' && cartoes.length ? 'Conta ou cartão' : 'Conta'}</label><select id="f-orig-${k}" data-onchange="corrigir" data-campo="origem">${opcoes([
                ...contas.map((c) => [`conta:${c.id}`, c.nome]),
                ...(i.tipo === 'despesa' ? cartoes.map((c) => [`cartao:${c.id}`, `Cartão ${c.nome}`]) : []),
              ], i.cartaoId ? `cartao:${i.cartaoId}` : `conta:${i.contaId}`)}</select></div>
              <button type="button" class="btn btn-perigo btn-sm" data-action="descartar" data-k="${k}">${icon('lixo', 16)} Descartar</button>
            </div>
          </details>`;
        }).join('')}
      </div>
      <button class="btn btn-primario mt-16" data-action="salvar">${icon('check', 18)} ${n === 1 ? 'Salvar lançamento' : `Salvar ${n} lançamentos`}</button>`;
  },

  // ----------------------------------------------------------------- voz
  avisar(msg) {
    const el = document.getElementById('voz-aviso');
    if (el) el.textContent = msg;
  },

  marcarOuvindo(sim) {
    this.ouvindo = sim;
    const btn = document.getElementById('btn-voz');
    if (!btn) return;
    btn.classList.toggle('ouvindo', sim);
    btn.setAttribute('aria-pressed', String(sim));
    document.getElementById('voz-rotulo').textContent = sim ? 'Ouvindo. Toque para terminar' : 'Toque e fale';
  },

  mostrarTexto(texto) {
    this.texto = texto;
    const campo = document.getElementById('falar-texto');
    if (campo) campo.value = texto;
    this.interpretar();
  },

  iniciarVoz() {
    const Rec = window.SpeechRecognition || window.webkitSpeechRecognition;
    const rec = new Rec();
    rec.lang = 'pt-BR';
    rec.interimResults = true;
    rec.continuous = false; // no Android o modo contínuo repete palavras
    let base = this.texto.trim();
    let ouviu = '';
    rec.onresult = (e) => {
      if (this.rec !== rec) return;
      ouviu = Array.from(e.results).map((r) => r[0].transcript).join(' ').trim();
      this.mostrarTexto([base, ouviu].filter(Boolean).join('. '));
    };
    rec.onerror = (e) => {
      if (this.rec !== rec) return;
      const motivo = {
        'not-allowed': 'O microfone está bloqueado. Libere nas permissões do navegador ou escreva abaixo.',
        'service-not-allowed': 'A voz não funciona neste navegador. Use o microfone do teclado no campo abaixo.',
        'audio-capture': 'Nenhum microfone encontrado. Escreva abaixo.',
        network: 'A voz precisa de internet. Sem conexão, escreva abaixo.',
        'language-not-supported': 'Este navegador não entende português por voz. Escreva abaixo.',
      }[e.error];
      if (motivo) { this.avisar(motivo); this.pararVoz(); }
    };
    rec.onend = () => {
      if (this.rec !== rec) return;
      // pausa curta na fala: continua ouvindo; silêncio: termina
      if (ouviu) this.iniciarVoz();
      else { this.pararVoz(); if (!this.texto.trim()) this.avisar('Não ouvi nada. Toque e fale de novo.'); }
    };
    this.rec = rec;
    try { rec.start(); this.marcarOuvindo(true); } catch (err) { this.pararVoz(); this.avisar('Não foi possível ligar o microfone. Escreva abaixo.'); }
  },

  pararVoz() {
    const rec = this.rec;
    this.rec = null;
    if (rec) { try { rec.abort(); } catch (e) {} }
    this.marcarOuvindo(false);
    if (document.getElementById('falar-itens') && this.contexto) this.desenharItens();
  },

  actions: {
    alternarVoz() {
      const v = Views.falar;
      v.avisar('');
      if (v.ouvindo) v.pararVoz();
      else v.iniciarVoz();
    },

    digitar(campo) {
      const v = Views.falar;
      if (v.ouvindo) v.pararVoz();
      v.texto = campo.value;
      v.interpretar();
    },

    corrigir(el) {
      const v = Views.falar;
      const item = v.itens[Number(el.closest('[data-k]').dataset.k)];
      const campo = el.dataset.campo;
      if (campo === 'valor') item.valor = parseValorInput(el.value);
      else if (campo === 'descricao') item.descricao = el.value.trim();
      else if (campo === 'origem') {
        const [tipo, id] = [el.value.slice(0, el.value.indexOf(':')), el.value.slice(el.value.indexOf(':') + 1)];
        item.cartaoId = tipo === 'cartao' ? id : null;
        item.contaId = tipo === 'conta' ? id : null;
        if (!item.cartaoId) item.parcelas = 1;
      } else item[campo] = el.value;
      if (campo === 'tipo') {
        if (item.tipo !== 'despesa' && item.cartaoId) { item.cartaoId = null; item.parcelas = 1; item.contaId = v.contexto.contaPadraoId; }
        const nomes = v.contexto.categorias.filter((c) => c.tipo === (item.tipo === 'receita' ? 'receita' : 'despesa')).map((c) => c.nome);
        if (item.tipo === 'investimento' && nomes.includes('Investimentos')) item.categoria = 'Investimentos';
        else if (!nomes.includes(item.categoria)) item.categoria = nomes.includes('Outros') ? 'Outros' : nomes[0] || null;
      }
      v.itens.forEach((i) => { i.aberto = i === item; });
      v.desenharItens();
    },

    descartar(el) {
      const v = Views.falar;
      v.itens.splice(Number(el.dataset.k), 1);
      if (!v.itens.length) { v.mostrarTexto(''); return; }
      v.desenharItens();
    },

    async salvar() {
      const v = Views.falar;
      if (v.salvando) return;
      if (v.itens.some((i) => !(i.valor > 0))) { App.toast('Há um lançamento sem valor.'); return; }
      if (v.itens.some((i) => !i.descricao)) { App.toast('Há um lançamento sem descrição.'); return; }
      if (v.itens.some((i) => !i.data)) { App.toast('Há um lançamento sem data.'); return; }
      v.salvando = true;
      try {
        v.pararVoz();
        const n = v.itens.length;
        for (const i of [...v.itens]) {
          await Store.criarLancamento({
            tipo: i.tipo, descricao: i.descricao, valor: i.valor, data: i.data, categoria: i.categoria,
            contaId: i.contaId, cartaoId: i.cartaoId, parcelas: i.parcelas,
            formaPagamento: i.tipo === 'despesa' ? (i.cartaoId ? 'credito' : 'debito') : null,
          });
          v.itens.shift(); // se algo falhar no meio, não grava o mesmo duas vezes
        }
        App.toast(n === 1 ? 'Lançamento salvo!' : `${n} lançamentos salvos!`);
        App.navigate('dashboard');
      } catch (err) {
        v.desenharItens();
        App.toast('Não foi possível salvar. Tente de novo.');
      } finally {
        v.salvando = false;
      }
    },
  },
};
