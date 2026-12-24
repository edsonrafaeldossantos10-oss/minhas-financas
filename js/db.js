// ---------------------------------------------------------------------------
// Camada de armazenamento local (IndexedDB). Tudo fica no aparelho.
//
// Regra de ouro deste arquivo: NUNCA apagar dados existentes durante um
// upgrade de versão. onupgradeneeded só cria object stores/índices que ainda
// não existem — nunca faz db.deleteObjectStore nem limpa dados. Se um dia for
// necessário migrar o formato de um registro, isso deve ser feito com uma
// rotina de migração explícita que LÊ e RE-GRAVA os dados, nunca apagando
// antes de confirmar que a gravação funcionou.
// ---------------------------------------------------------------------------

// Marca de "reset único" da V3: na primeira abertura da V3 o app apaga os
// dados antigos (pedido do dono do app, para começar do zero). Depois disso
// esta marca fica gravada e o reset nunca mais acontece sozinho.
// ATENÇÃO: só troque este valor se quiser zerar o app de novo em TODOS os
// aparelhos na próxima atualização.
const RESET_UNICO_ID = 'v3-recomeco-2026-11';

const DB_NAME = 'minhas-financas-db';
const DB_VERSION = 1;

const STORES = {
  transacoes: 'id',
  contas: 'id',
  cartoes: 'id',
  recorrentes: 'id',
  metas: 'id',
  categorias: 'id',
  configuracoes: 'chave',
};

let dbPromise = null;

function openDB() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);

    req.onupgradeneeded = (event) => {
      const db = req.result;

      if (!db.objectStoreNames.contains('transacoes')) {
        const s = db.createObjectStore('transacoes', { keyPath: 'id' });
        s.createIndex('data', 'data');
        s.createIndex('tipo', 'tipo');
        s.createIndex('contaId', 'contaId');
        s.createIndex('cartaoId', 'cartaoId');
        s.createIndex('categoria', 'categoria');
        s.createIndex('compraId', 'compraId');
        s.createIndex('recorrenteId', 'recorrenteId');
      }
      if (!db.objectStoreNames.contains('contas')) {
        db.createObjectStore('contas', { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains('cartoes')) {
        db.createObjectStore('cartoes', { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains('recorrentes')) {
        db.createObjectStore('recorrentes', { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains('metas')) {
        db.createObjectStore('metas', { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains('categorias')) {
        const s = db.createObjectStore('categorias', { keyPath: 'id' });
        s.createIndex('tipo', 'tipo');
      }
      if (!db.objectStoreNames.contains('configuracoes')) {
        db.createObjectStore('configuracoes', { keyPath: 'chave' });
      }
    };

    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
    req.onblocked = () => console.warn('Abertura do banco bloqueada por outra aba aberta.');
  });
  return dbPromise;
}

function tx(storeName, mode) {
  return openDB().then((db) => db.transaction(storeName, mode).objectStore(storeName));
}

const DB = {
  async put(storeName, value) {
    const store = await tx(storeName, 'readwrite');
    return new Promise((resolve, reject) => {
      const req = store.put(value);
      req.onsuccess = () => resolve(value);
      req.onerror = () => reject(req.error);
    });
  },

  async bulkPut(storeName, values) {
    const store = await tx(storeName, 'readwrite');
    return new Promise((resolve, reject) => {
      values.forEach((v) => store.put(v));
      store.transaction.oncomplete = () => resolve();
      store.transaction.onerror = () => reject(store.transaction.error);
    });
  },

  async get(storeName, key) {
    const store = await tx(storeName, 'readonly');
    return new Promise((resolve, reject) => {
      const req = store.get(key);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  },

  async getAll(storeName) {
    const store = await tx(storeName, 'readonly');
    return new Promise((resolve, reject) => {
      const req = store.getAll();
      req.onsuccess = () => resolve(req.result || []);
      req.onerror = () => reject(req.error);
    });
  },

  async delete(storeName, key) {
    const store = await tx(storeName, 'readwrite');
    return new Promise((resolve, reject) => {
      const req = store.delete(key);
      req.onsuccess = () => resolve();
      req.onerror = () => reject(req.error);
    });
  },

  async deleteWhere(storeName, predicate) {
    const all = await this.getAll(storeName);
    const toDelete = all.filter(predicate);
    const store = await tx(storeName, 'readwrite');
    return new Promise((resolve, reject) => {
      toDelete.forEach((item) => store.delete(item.id));
      store.transaction.oncomplete = () => resolve(toDelete.length);
      store.transaction.onerror = () => reject(store.transaction.error);
    });
  },

  async clear(storeName) {
    const store = await tx(storeName, 'readwrite');
    return new Promise((resolve, reject) => {
      const req = store.clear();
      req.onsuccess = () => resolve();
      req.onerror = () => reject(req.error);
    });
  },

  async exportAll() {
    const data = {};
    for (const storeName of Object.keys(STORES)) {
      data[storeName] = await this.getAll(storeName);
    }
    // O PIN não sai no arquivo: o backup costuma ir por WhatsApp ou e-mail.
    data.configuracoes = data.configuracoes.filter((c) => !String(c.chave).startsWith('pin_'));
    return {
      appId: 'minhas-financas',
      exportVersion: 1,
      dbVersion: DB_VERSION,
      exportadoEm: new Date().toISOString(),
      dados: data,
    };
  },

  // Apaga TODOS os dados do app (lançamentos, contas, cartões, metas,
  // categorias, PIN…). Só é chamado por ação explícita da pessoa, com
  // confirmação digitada — nunca automaticamente em atualização.
  async wipeAll() {
    for (const storeName of Object.keys(STORES)) {
      await this.clear(storeName);
    }
    try { localStorage.removeItem('mf_ocultar'); } catch (e) {}
  },

  async importAll(payload) {
    if (!payload || payload.appId !== 'minhas-financas' || !payload.dados) {
      throw new Error('Arquivo de backup inválido.');
    }
    const configPin = (c) => String(c.chave || '').startsWith('pin_');
    const pinDoAparelho = (await this.getAll('configuracoes')).filter(configPin);
    const dados = {};
    for (const [storeName, chave] of Object.entries(STORES)) {
      const items = payload.dados[storeName];
      if (items !== undefined && !Array.isArray(items)) throw new Error('Arquivo de backup inválido.');
      dados[storeName] = items || [];
      if (dados[storeName].some((i) => !i || !i[chave])) throw new Error('Arquivo de backup inválido.');
    }
    if (!dados.contas.length || !dados.categorias.length) throw new Error('Arquivo de backup incompleto.');
    // O PIN é do aparelho, não do backup: mantém o atual.
    dados.configuracoes = dados.configuracoes.filter((c) => !configPin(c)).concat(pinDoAparelho);

    // V3.1 (correção): tudo numa transação só. Se algo falhar no meio, o banco
    // desfaz e os dados atuais continuam como estavam.
    const db = await openDB();
    await new Promise((resolve, reject) => {
      const t = db.transaction(Object.keys(STORES), 'readwrite');
      t.oncomplete = () => resolve();
      t.onerror = t.onabort = () => reject(t.error || new Error('Falha ao gravar o backup.'));
      for (const storeName of Object.keys(STORES)) {
        const store = t.objectStore(storeName);
        store.clear();
        dados[storeName].forEach((i) => store.put(i));
      }
    });
    // um backup importado nunca deve ser apagado pelo reset único
    await this.marcarResetUnicoFeito();
  },

  async marcarResetUnicoFeito() {
    await this.put('configuracoes', { chave: 'reset_unico', valor: RESET_UNICO_ID });
  },

  // Roda no início do app. Se esta instalação ainda não passou pelo reset
  // da V3, apaga tudo (dados antigos) uma única vez.
  async resetUnicoSeNecessario() {
    const marca = await this.get('configuracoes', 'reset_unico');
    if (marca && marca.valor === RESET_UNICO_ID) return false;
    await this.wipeAll();
    try { localStorage.removeItem('mf_tema_v4'); } catch (e) {}
    await this.marcarResetUnicoFeito();
    return true;
  },
};

function uid() {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 9)}`;
}

function nowISO() {
  return new Date().toISOString();
}
