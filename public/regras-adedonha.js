'use strict';
/* Regras do Adedonha (Stop): funções puras, sem tela.
   O MESMO arquivo roda no aparelho (só para listar os temas) e na sala (src/worker.js, que confere tudo). */

const AD = {
  pontosUnica: 10, pontosRepetida: 5, pontosProibida: -5,
  tempoValidacaoS: 60, tempoStopS: 10,
  minPalavrasPorLetra: 1,          // uma letra só é sorteada se TODOS os temas escolhidos tiverem pelo menos isto (suba quando os bancos crescerem)
  maxTexto: 30,
  rodadasPermitidas: [3, 5, 8], temposPermitidosS: [60, 90, 120],
  minTemas: 3,
};

// padrao: já vem marcado ao criar a partida. Para um tema novo: acrescente aqui e crie a lista em src/banco-adedonha.js
const AD_TEMAS = {
  nome:     { rotulo: 'Nome',                    icone: '🧑', padrao: true },
  animal:   { rotulo: 'Animal',                  icone: '🐶', padrao: true },
  fruta:    { rotulo: 'Fruta',                   icone: '🍎', padrao: true },
  cor:      { rotulo: 'Cor',                     icone: '🎨', padrao: true },
  cep:      { rotulo: 'CEP (cidade, estado, país)', icone: '🌎', padrao: true },
  objeto:   { rotulo: 'Objeto',                  icone: '🧸', padrao: false },
  alimento: { rotulo: 'Alimento',                icone: '🍕', padrao: false },
  profissao:{ rotulo: 'Profissão',               icone: '👩‍🔧', padrao: false },
};

// Sem acento, sem maiúscula, sem pontuação: "Maçã", "maca" e " MAÇA! " viram a mesma palavra
const adNorm = texto => String(texto ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
  .replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();

// "lista" é um texto com uma palavra por linha
const adLista = texto => [...new Set(String(texto).split('\n').map(adNorm).filter(Boolean))];

function adMontarBanco(palavras, proibidas) {
  const temas = {}, porLetra = {};
  for (const id of Object.keys(AD_TEMAS)) {
    const lista = adLista(palavras[id] ?? '');
    temas[id] = new Set(lista);
    porLetra[id] = {};
    for (const p of lista) porLetra[id][p[0]] = (porLetra[id][p[0]] ?? 0) + 1;
  }
  return { temas, porLetra, proibidas: new Set(adLista(proibidas)) };
}

// Letras que servem para todos os temas escolhidos (as "chatas" saem sozinhas), menos as já usadas
function adLetrasPossiveis(banco, temas, usadas = []) {
  return 'abcdefghijklmnopqrstuvwxyz'.split('').filter(l => !usadas.includes(l)
    && temas.every(t => (banco.porLetra[t]?.[l] ?? 0) >= AD.minPalavrasPorLetra));
}

// 'vazia' | 'proibida' (-5, nunca mostrada) | 'letra' (não começa com a letra) | 'banco' (aceita) | 'duvidosa' (vai à votação)
function adClassificar(texto, tema, letra, banco) {
  const n = adNorm(texto);
  if (!n) return 'vazia';
  if (banco.proibidas.has(n) || banco.proibidas.has(n.replace(/ /g, '')) || n.split(' ').some(p => banco.proibidas.has(p))) return 'proibida';
  if (n[0] !== letra) return 'letra';
  return banco.temas[tema]?.has(n) ? 'banco' : 'duvidosa';
}

// entradas: { assento: [{ tema, n (palavra normalizada), valida, proibida }] } -> { assento: { tema: pontos } }
function adPontuar(temas, assentos, entrada) {
  const saida = Object.fromEntries(assentos.map(a => [a, {}]));
  for (const t of temas) {
    const validas = assentos.filter(a => entrada[a]?.[t]?.valida);
    for (const a of assentos) {
      const e = entrada[a]?.[t];
      if (e?.proibida) saida[a][t] = AD.pontosProibida;
      else if (!e?.valida) saida[a][t] = 0;
      else saida[a][t] = validas.filter(b => entrada[b][t].n === e.n).length > 1 ? AD.pontosRepetida : AD.pontosUnica;
    }
  }
  return saida;
}

globalThis.RegrasAdedonha = { AD, AD_TEMAS, adNorm, adMontarBanco, adLetrasPossiveis, adClassificar, adPontuar };
