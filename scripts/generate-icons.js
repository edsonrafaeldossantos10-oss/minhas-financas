// Gera os PNGs do app a partir de icons/icon.svg e a imagem de prévia do link
// (WhatsApp). Uso: npm i playwright && node scripts/generate-icons.js
const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright');

const RAIZ = path.join(__dirname, '..');
const svg = fs.readFileSync(path.join(RAIZ, 'icons/icon.svg'), 'utf8');
const fonte = fs.readFileSync(path.join(RAIZ, 'fonts/archivo.woff2')).toString('base64');
const faixa = fs.readFileSync(path.join(RAIZ, 'js/icons.js'), 'utf8').match(/<svg class="grafismo"[\s\S]*?<\/svg>/)[0];

(async () => {
  const navegador = await chromium.launch();
  const foto = async (w, h, html, arquivo) => {
    const pagina = await navegador.newPage({ viewport: { width: w, height: h } });
    await pagina.setContent(`<style>*{margin:0}svg{display:block;width:100%}</style>${html}`);
    await pagina.evaluate(() => document.fonts.ready);
    await pagina.screenshot({ path: path.join(RAIZ, 'icons', arquivo) });
    await pagina.close();
  };
  await foto(192, 192, svg, 'icon-192.png');
  await foto(512, 512, svg, 'icon-512.png');
  await foto(512, 512, svg, 'icon-maskable-512.png');
  await foto(1200, 630, `
    <style>@font-face{font-family:A;src:url(data:font/woff2;base64,${fonte});font-weight:100 900;font-stretch:62% 125%}
    body{background:#2340C8;color:#fff;font-family:A;height:630px;display:flex;flex-direction:column;justify-content:space-between}
    h1{font-size:168px;line-height:.92;font-weight:800;font-stretch:104%;padding:56px 64px 0}p{font-size:36px;font-weight:500;padding:20px 64px 0}</style>
    <div><h1>Minhas<br>Finanças</h1><p>Receitas, despesas, cartões e metas no seu celular</p></div>${faixa.replace('480 60"', '480 60" preserveAspectRatio="xMinYMax slice" style="height:150px"')}`, 'compartilhar.png');
  await navegador.close();
})();
