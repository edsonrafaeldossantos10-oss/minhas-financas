// ---------------------------------------------------------------------------
// Cadastro da primeira abertura (V3.1). Cada pessoa informa o próprio nome e,
// se quiser, a conta principal com o saldo de hoje. Tudo fica só no aparelho.
//
// Quem já usava o app:
//  - com nome escolhido por ela mesma → não vê esta tela;
//  - com o nome que vinha fixo nas versões antigas → vê uma única vez, com o
//    nome preenchido, para confirmar ou trocar. Nenhum lançamento é alterado.
// ---------------------------------------------------------------------------

const NOME_FIXO_ANTIGO = 'Natállia';

const Cadastro = {
  async necessario() {
    const feito = await DB.get('configuracoes', 'cadastro_feito');
    if (feito && feito.valor) return false;
    const nome = await Store.nomeUsuario();
    if (nome && nome !== NOME_FIXO_ANTIGO) {
      await this.marcarFeito();
      return false;
    }
    return true;
  },

  async marcarFeito() {
    await DB.put('configuracoes', { chave: 'cadastro_feito', valor: true });
  },

  async mostrarTela(aoConcluir) {
    const [nome, contas, transacoes, cartoes] = await Promise.all([
      Store.nomeUsuario(), Store.listContas(), DB.getAll('transacoes'), DB.getAll('cartoes'),
    ]);
    // Só pede a conta quando o app ainda está vazio.
    const vazio = !transacoes.length && !cartoes.length && contas.length === 1 && !Number(contas[0].saldoInicial);

    const tela = document.createElement('div');
    tela.className = 'cadastro-tela';
    tela.innerHTML = `
      <div class="cadastro-capa"><div>
        <h1>Minhas<br>Finanças</h1>
        ${grafismoHTML()}
      </div></div>
      <form class="cadastro-form" novalidate>
        <p class="texto-suave">${nome ? 'Confirme ou troque seu nome.' : 'Diga seu nome para começar.'} Seus dados ficam só neste aparelho.</p>

        <div class="campo">
          <label for="cad-nome">Seu nome</label>
          <input type="text" id="cad-nome" maxlength="40" autocomplete="given-name" autocapitalize="words"
            placeholder="Como quer aparecer no app" value="${escapeHTML(nome)}" aria-describedby="cad-nome-erro">
          <div class="erro-campo" id="cad-nome-erro" role="alert"></div>
        </div>

        ${vazio ? `
        <div class="campo">
          <label for="cad-conta">Conta principal (opcional)</label>
          <input type="text" id="cad-conta" maxlength="40" autocomplete="off" placeholder="Ex: Nubank, Itaú, Caixa">
        </div>
        <div class="campo">
          <label for="cad-saldo">Saldo de hoje nessa conta (opcional)</label>
          <input type="text" inputmode="decimal" id="cad-saldo" autocomplete="off" placeholder="0,00">
        </div>` : ''}

        <button type="submit" class="btn btn-primario mt-8">${nome ? 'Salvar cadastro' : 'Criar cadastro'}</button>
        ${vazio ? `
        <button type="button" class="btn btn-texto mt-8" id="cad-importar">Já uso o app: importar backup</button>
        <input type="file" id="cad-arquivo" accept="application/json,.json" hidden>` : ''}
      </form>`;
    document.body.appendChild(tela);

    const campo = (id) => tela.querySelector('#' + id);
    const mostrarErro = (id, msg) => {
      campo(`${id}-erro`).textContent = msg;
      campo(id).setAttribute('aria-invalid', msg ? 'true' : 'false');
      if (msg) campo(id).focus();
    };
    const concluir = async () => { tela.remove(); await aoConcluir(); };

    campo('cad-nome').addEventListener('input', () => mostrarErro('cad-nome', ''));

    let salvando = false;
    tela.querySelector('form').addEventListener('submit', async (e) => {
      e.preventDefault();
      if (salvando) return;
      const novoNome = campo('cad-nome').value.trim();
      if (!novoNome) { mostrarErro('cad-nome', 'Informe seu nome para continuar.'); return; }
      const nomeConta = vazio ? campo('cad-conta').value.trim() : '';
      const saldo = vazio ? parseValorInput(campo('cad-saldo').value) : 0;

      salvando = true;
      try {
        if (nomeConta) {
          const existente = contas[0].nome.toLowerCase() === nomeConta.toLowerCase() ? contas[0] : null;
          await DB.put('contas', existente
            ? { ...existente, saldoInicial: saldo }
            : { id: uid(), nome: nomeConta, saldoInicial: saldo, criadoEm: nowISO() });
        } else if (saldo) {
          // sem nome de conta, o saldo vai para a conta "Dinheiro" já criada
          await DB.put('contas', { ...contas[0], saldoInicial: saldo });
        }
        await Store.salvarNome(novoNome);
        await this.marcarFeito();
        // Pede ao navegador para não descartar os dados por falta de espaço.
        if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
        await concluir();
      } catch (err) {
        salvando = false;
        App.toast('Não foi possível salvar o cadastro. Tente de novo.');
      }
    });

    if (vazio) {
      campo('cad-importar').addEventListener('click', () => campo('cad-arquivo').click());
      campo('cad-arquivo').addEventListener('change', async (e) => {
        const arquivo = e.target.files[0];
        if (!arquivo) return;
        try {
          await DB.importAll(JSON.parse(await arquivo.text()));
          tela.remove();
          App.toast('Backup importado com sucesso!');
          // backup antigo ainda pode trazer o nome fixo: confirma se preciso
          if (await this.necessario()) await this.mostrarTela(aoConcluir);
          else await aoConcluir();
        } catch (err) {
          App.toast('Não foi possível importar: arquivo de backup inválido.');
          e.target.value = '';
        }
      });
    }
  },
};
