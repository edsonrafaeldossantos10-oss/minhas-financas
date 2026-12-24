// ---------------------------------------------------------------------------
// Tema claro/escuro. Guardado em localStorage (só aparência; os dados
// financeiros ficam no IndexedDB). A aplicação antes da primeira pintura é o
// script do index.html; aqui fica a troca pelo botão em Configurações.
// V4: claro é o padrão. A chave mudou para todos verem a identidade nova.
// ---------------------------------------------------------------------------

const Theme = {
  CHAVE: 'mf_tema_v4',

  atual() {
    try {
      return localStorage.getItem(this.CHAVE) === 'escuro' ? 'escuro' : 'claro';
    } catch (e) {
      return 'claro';
    }
  },

  aplicar(tema) {
    const claro = tema === 'claro';
    if (claro) {
      document.documentElement.removeAttribute('data-theme');
    } else {
      document.documentElement.setAttribute('data-theme', 'escuro');
    }
    try {
      localStorage.setItem(this.CHAVE, claro ? 'claro' : 'escuro');
    } catch (e) {}
  },
};
