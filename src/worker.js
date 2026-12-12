'use strict';
import '../public/regras-cartas.js'; // as mesmas regras usadas no aparelho
import '../public/regras-arremesso.js';
import '../public/regras-adedonha.js';
import { PALAVRAS, PROIBIDAS } from './banco-adedonha.js';

const R = globalThis.RegrasCartas;
const A = globalThis.RegrasArremesso;
const D = globalThis.RegrasAdedonha;
const BANCO_AD = D.adMontarBanco(PALAVRAS, PROIBIDAS);
const JOGOS_CARTAS = ['maumau', 'pif'];

const COLS = 7;
const LINS = 6;
const CODIGOS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const MAX_JOGADORES_PADRAO = 4;
const MAX_JOGADORES_TETO = 6;
const JOGOS_CORRIDA = ['quiz', 'tabuada'];
const CONTAGEM_MS = 3000;
const MAX_PERGUNTAS = 15;
const TEMPOS_XADREZ = [0, 3, 5, 10]; // minutos; 0 = sem relógio
const CASA_XADREZ = /^[a-h][1-8]$/;

function gerarCodigo(tamanho = 4) {
  let saida = '';
  for (let i = 0; i < tamanho; i++) {
    saida += CODIGOS[Math.floor(Math.random() * CODIGOS.length)];
  }
  return saida;
}

function normalizarMaxJogadores(valor) {
  const n = Number(valor);
  if (!Number.isInteger(n)) return MAX_JOGADORES_PADRAO;
  return Math.max(2, Math.min(MAX_JOGADORES_TETO, n));
}

function soltarFicha(tab, col, quem) {
  if (!Number.isInteger(col) || col < 0 || col >= COLS) return null;
  for (let l = LINS - 1; l >= 0; l--) {
    const idx = l * COLS + col;
    if (!tab[idx]) {
      return tab.map((v, j) => (j === idx ? quem : v));
    }
  }
  return null;
}

function acharQuatro(tab) {
  for (let l = 0; l < LINS; l++) {
    for (let c = 0; c < COLS; c++) {
      const quem = tab[l * COLS + c];
      if (!quem) continue;
      for (const [dl, dc] of [[0, 1], [1, 0], [1, 1], [1, -1]]) {
        const casas = [0, 1, 2, 3].map(k => [l + dl * k, c + dc * k]);
        if (casas.every(([y, x]) => y >= 0 && y < LINS && x >= 0 && x < COLS && tab[y * COLS + x] === quem)) {
          return casas.map(([y, x]) => y * COLS + x);
        }
      }
    }
  }
  return null;
}

function criarEstadoLiga4() {
  return {
    tab: Array(COLS * LINS).fill(0),
    vez: 1,
    fim: false,
    vencedor: null,
    vencedoras: [],
  };
}

export class SalaDO {
  constructor(ctx, env) {
    this.ctx = ctx;
    this.env = env;
    this.configurado = false;
    this.jogo = 'linha4';
    this.maxJogadores = MAX_JOGADORES_PADRAO;
    this.estado = criarEstadoLiga4();

    // A sala hiberna quando fica parada e perde a memória: ao acordar, relê o que foi salvo.
    ctx.blockConcurrencyWhile(async () => {
      const salvo = await ctx.storage.get('sala');
      if (salvo) Object.assign(this, salvo);
    });
  }

  salvar() {
    const { configurado, jogo, maxJogadores, estado, segredo, respostas } = this;
    return this.ctx.storage.put('sala', { configurado, jogo, maxJogadores, estado, segredo, respostas });
  }

  aplicarConfigSePreciso(params) {
    if (this.configurado) return;
    if (params?.jogo) this.jogo = String(params.jogo);
    if (params?.maxJogadores !== undefined) {
      this.maxJogadores = normalizarMaxJogadores(params.maxJogadores);
    }
    if (this.jogo === 'linha4') {
      this.estado = criarEstadoLiga4();
    } else {
      this.estado = {
        jogo: this.jogo,
        fase: 'lobby',
        dados: {},
      };
    }
    this.configurado = true;
    this.salvar();
  }

  socketsAtivos() {
    // Ignora conexões que estão fechando, para não contar quem já saiu.
    return this.ctx.getWebSockets().filter(ws => ws.readyState === 1);
  }

  metaDoSocket(ws) {
    return ws.deserializeAttachment() || { jogador: 0, nome: '' };
  }

  jogadorDoSocket(ws) {
    const j = this.metaDoSocket(ws).jogador;
    return Number.isInteger(j) ? j : 0;
  }

  enviar(ws, payload) {
    try {
      ws.send(JSON.stringify(payload));
    } catch {
      // ignora socket já fechado
    }
  }

  broadcast(payload) {
    const raw = JSON.stringify(payload);
    for (const ws of this.socketsAtivos()) {
      try {
        // nas cartas, cada aparelho recebe só a própria mão
        ws.send(this.segredo ? JSON.stringify({ ...payload, visao: this.visaoCartas(this.jogadorDoSocket(ws)) }) : raw);
      } catch {
        // ignora socket já fechado
      }
    }
  }

  jogadoresConectados() {
    const lista = [];
    for (const ws of this.socketsAtivos()) {
      const meta = this.metaDoSocket(ws);
      if (meta.jogador >= 1 && meta.jogador <= this.maxJogadores) {
        lista.push({
          jogador: meta.jogador,
          nome: meta.nome || `Jogador ${meta.jogador}`,
        });
      }
    }
    return lista.sort((a, b) => a.jogador - b.jogador);
  }

  assentosOcupados() {
    return new Set(this.jogadoresConectados().map(j => j.jogador));
  }

  anfitriaoAtual() {
    const conectados = this.jogadoresConectados();
    return conectados.length ? conectados[0].jogador : 1;
  }

  payloadSala(extra = {}) {
    return {
      tipo: 'estado',
      jogo: this.jogo,
      maxJogadores: this.maxJogadores,
      anfitriao: this.anfitriaoAtual(),
      estado: this.estado,
      relogio: this.relogio(),
      jogadoresConectados: this.jogadoresConectados(),
      ...(this.jogo === 'adedonha' ? { resta: Math.max(0, (this.estado.prazo ?? 0) - Date.now()) } : {}),
      ...extra,
    };
  }

  async fetch(request) {
    const url = new URL(request.url);

    if (url.pathname === '/init' && request.method === 'POST') {
      let body = {};
      try { body = await request.json(); } catch {}
      this.aplicarConfigSePreciso(body);
      return Response.json({
        ok: true,
        jogo: this.jogo,
        maxJogadores: this.maxJogadores,
      });
    }

    if (url.pathname === '/info') {
      this.aplicarConfigSePreciso({});
      return Response.json({
        existe: true,
        jogo: this.jogo,
        maxJogadores: this.maxJogadores,
        jogadoresConectados: this.jogadoresConectados().length,
      });
    }

    if (url.pathname !== '/ws') {
      return new Response('Rota inválida na sala', { status: 400 });
    }

    if (request.headers.get('Upgrade')?.toLowerCase() !== 'websocket') {
      return new Response('Esperado WebSocket', { status: 426 });
    }

    this.aplicarConfigSePreciso({
      jogo: url.searchParams.get('jogo') || undefined,
      maxJogadores: url.searchParams.get('max') || undefined,
    });

    const ocupados = this.assentosOcupados();
    let papel = 0; // 0 = espectador
    for (let vaga = 1; vaga <= this.maxJogadores; vaga++) {
      if (!ocupados.has(vaga)) {
        papel = vaga;
        break;
      }
    }

    const nomeBruto = (url.searchParams.get('nome') || '').trim().slice(0, 24);
    const nome = nomeBruto || (papel > 0 ? `Jogador ${papel}` : 'Espectador');

    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair);

    this.ctx.acceptWebSocket(server);
    server.serializeAttachment({ jogador: papel, nome });

    this.enviar(server, {
      tipo: 'boas_vindas',
      jogador: papel,
      nome,
      jogo: this.jogo,
      maxJogadores: this.maxJogadores,
      anfitriao: this.anfitriaoAtual(),
      estado: this.estado,
      jogadoresConectados: this.jogadoresConectados(),
    });

    this.broadcast(this.payloadSala());
    return new Response(null, { status: 101, webSocket: client });
  }

  tratarMensagemLiga4(ws, quem, msg) {
    const totalJogadores = this.jogadoresConectados().length;

    if (msg?.tipo === 'jogar') {
      if (quem < 1 || quem > 2) {
        this.enviar(ws, { tipo: 'erro', mensagem: 'Apenas os 2 jogadores da partida podem jogar.' });
        return;
      }
      if (totalJogadores < 2) {
        this.enviar(ws, { tipo: 'erro', mensagem: 'Espere a outra pessoa entrar na sala.' });
        return;
      }
      if (this.estado.fim || this.estado.vez !== quem) {
        this.enviar(ws, { tipo: 'erro', mensagem: 'Não é a sua vez.' });
        return;
      }

      const novoTab = soltarFicha(this.estado.tab, Number(msg.col), quem);
      if (!novoTab) return;

      const vencedoras = acharQuatro(novoTab) ?? [];
      const empatou = !vencedoras.length && novoTab.every(Boolean);
      const fim = Boolean(vencedoras.length) || empatou;

      this.estado = {
        tab: novoTab,
        vez: fim ? this.estado.vez : 3 - this.estado.vez,
        fim,
        vencedor: vencedoras.length ? quem : null,
        vencedoras,
      };

      this.salvar();
      this.broadcast(this.payloadSala({ ultimaColuna: Number(msg.col) }));
      return;
    }

    if (msg?.tipo === 'reiniciar') {
      if (quem < 1 || quem > 2) return;
      this.estado = criarEstadoLiga4();
      this.salvar();
      this.broadcast(this.payloadSala({ reiniciou: true }));
    }
  }

  // Corrida de perguntas (quiz e tabuada): a sala guarda o placar e marca o tempo.
  async tratarMensagemCorrida(ws, quem, msg) {
    const erro = mensagem => this.enviar(ws, { tipo: 'erro', mensagem });
    const conectados = this.jogadoresConectados();
    if (quem < 1 || quem > this.maxJogadores) return erro('Espectadores não alteram o jogo.');

    if (msg?.tipo === 'corrida_iniciar') {
      if (quem !== this.anfitriaoAtual()) return erro('Só quem criou a sala pode começar.');
      if (conectados.length < 2) return erro('Espere a outra pessoa entrar na sala.');
      const perguntas = (Array.isArray(msg.perguntas) ? msg.perguntas : [])
        .slice(0, MAX_PERGUNTAS)
        .map(p => ({
          texto: String(p?.texto ?? '').slice(0, 200),
          certa: String(p?.certa ?? '').slice(0, 80),
          ...(Array.isArray(p?.opcoes) ? { opcoes: p.opcoes.slice(0, 4).map(o => String(o).slice(0, 80)) } : {}),
        }));
      if (!perguntas.length) return erro('Não recebi as perguntas.');

      this.estado = {
        jogo: this.jogo,
        fase: 'jogando',
        rodada: (this.estado.rodada || 0) + 1,
        inicio: Date.now() + CONTAGEM_MS,
        perguntas,
        placar: Object.fromEntries(conectados.map(j => [j.jogador, { nome: j.nome, n: 0, acertos: 0, tempo: 0 }])),
      };
      await this.salvar();
      this.broadcast(this.payloadSala({ faltam: CONTAGEM_MS }));
      return;
    }

    if (msg?.tipo === 'corrida_resposta') {
      const e = this.estado;
      const eu = e.placar?.[quem];
      // n confere a ordem: resposta repetida ou atrasada é ignorada
      if (!eu || msg.rodada !== e.rodada || msg.n !== eu.n || eu.n >= e.perguntas.length) return;
      if (Date.now() < e.inicio - 500) return;
      if (String(msg.resposta) === e.perguntas[eu.n].certa) eu.acertos++;
      eu.n++;
      eu.tempo = Math.max(0, Date.now() - e.inicio);
      await this.salvar();
      this.broadcast(this.payloadSala({ faltam: Math.max(0, e.inicio - Date.now()) }));
    }
  }

  // Quanto resta para cada lado agora (xadrez com relógio).
  relogio() {
    const e = this.estado;
    if (this.jogo !== 'xadrez' || !e.tempoMs) return undefined;
    const resta = { ...e.resta };
    if (e.fase === 'jogando') {
      const vez = e.lances.length % 2 ? 'b' : 'w';
      resta[vez] = Math.max(0, resta[vez] - (Date.now() - e.desde));
    }
    return resta;
  }

  async encerrarPorTempo(cor) {
    this.estado.resta[cor] = 0;
    Object.assign(this.estado, { fase: 'fim', vencedor: cor === 'w' ? 'b' : 'w', motivo: 'tempo' });
    await this.salvar();
    this.broadcast(this.payloadSala());
  }

  // O alarme acorda a sala quando o tempo de quem está na vez acaba, mesmo hibernada.
  async alarm() {
    if (this.jogo === 'adedonha') return this.alarmeAdedonha();
    const e = this.estado;
    if (this.jogo !== 'xadrez' || e.fase !== 'jogando' || !e.tempoMs) return;
    const vez = e.lances.length % 2 ? 'b' : 'w';
    const resta = this.relogio()[vez];
    if (resta > 0) return this.ctx.storage.setAlarm(Date.now() + resta);
    return this.encerrarPorTempo(vez);
  }

  // Xadrez: a sala cuida da vez, da ordem dos lances e do relógio. As regras são conferidas nos aparelhos (chess.js).
  async tratarMensagemXadrez(ws, quem, msg) {
    const erro = mensagem => this.enviar(ws, { tipo: 'erro', mensagem });
    if (quem < 1 || quem > this.maxJogadores) return erro('Espectadores não alteram o jogo.');

    if (msg?.tipo === 'xadrez_iniciar') {
      const ids = this.jogadoresConectados().map(j => j.jogador);
      if (quem !== this.anfitriaoAtual()) return erro('Só quem criou a sala pode começar.');
      if (ids.length < 2) return erro('Espere a outra pessoa entrar na sala.');
      const minutos = TEMPOS_XADREZ.includes(msg.minutos) ? msg.minutos : 0;
      const rodada = (this.estado.rodada || 0) + 1;
      const [a, b] = rodada % 2 ? ids : [ids[1], ids[0]]; // a cada partida troca de cor
      const tempoMs = minutos * 60000;
      this.estado = {
        jogo: 'xadrez', fase: 'jogando', rodada, tempoMs, brancas: a, pretas: b, lances: [],
        resta: { w: tempoMs, b: tempoMs }, desde: Date.now(), vencedor: null, motivo: null,
      };
      if (tempoMs) await this.ctx.storage.setAlarm(Date.now() + tempoMs);
      else await this.ctx.storage.deleteAlarm();
    } else if (msg?.tipo === 'xadrez_jogada') {
      const e = this.estado;
      if (e.fase !== 'jogando' || msg.rodada !== e.rodada || msg.n !== e.lances.length) return;
      const vez = e.lances.length % 2 ? 'b' : 'w';
      if (quem !== (vez === 'w' ? e.brancas : e.pretas)) return erro('Não é a sua vez.');
      if (!CASA_XADREZ.test(msg.de) || !CASA_XADREZ.test(msg.para)) return;
      if (e.tempoMs) {
        const resta = this.relogio()[vez];
        if (resta <= 0) return this.encerrarPorTempo(vez);
        e.resta[vez] = resta;
      }
      e.lances.push({ de: msg.de, para: msg.para });
      e.desde = Date.now();
      if (msg.fim === 'mate' || msg.fim === 'empate') {
        Object.assign(e, { fase: 'fim', vencedor: msg.fim === 'mate' ? vez : 'empate', motivo: msg.fim });
        await this.ctx.storage.deleteAlarm();
      } else if (e.tempoMs) {
        await this.ctx.storage.setAlarm(Date.now() + e.resta[vez === 'w' ? 'b' : 'w']);
      }
    } else return;

    await this.salvar();
    this.broadcast(this.payloadSala());
  }

  /* ---------- Cartas (mau-mau e pif): o baralho e as mãos ficam em "segredo", que nunca é enviado inteiro ---------- */
  visaoCartas(assento) {
    const s = this.segredo, j = s.jogo, eu = s.assentos.indexOf(assento);
    const mao = j.maos[eu] ?? [];
    const comum = { eu, mao, qtd: j.maos.map(m => m.length), nomes: s.nomes, assentos: s.assentos,
      vez: j.vez, vencedor: j.vencedor, monteQtd: j.monte.length, n: s.n, historico: s.historico };
    return this.jogo === 'maumau'
      ? { ...comum, topo: j.mesa.at(-1), mesaQtd: j.mesa.length, naipe: j.naipe, acumulado: j.acumulado, comprouI: mao.indexOf(j.comprou) }
      : { ...comum, topoLixo: j.lixo.at(-1) ?? null, fase: j.fase, doLixoI: mao.indexOf(j.doLixo),
          maoVencedora: j.vencedor === null ? null : j.maos[j.vencedor] };
  }

  // Devolve [novoEstado, frase] ou null se a jogada não for permitida
  jogadaMau(e, msg, nome) {
    const carta = e.maos[e.vez][msg.i];
    let novo = null, jogada = null;
    if (msg.acao === 'jogar' && carta) {
      jogada = { carta, avisou: msg.avisou === true, naipe: Object.hasOwn(R.NAIPES, msg.naipe) ? msg.naipe : undefined };
      novo = R.jogarCarta(e, carta, jogada);
    } else if (msg.acao === 'comprar') novo = R.comprar(e);
    else if (msg.acao === 'passar' && e.comprou) novo = R.passarVez(e);
    return novo && [novo, R.fraseMau(e, novo, jogada, nome)];
  }

  jogadaPif(e, msg, nome) {
    if (msg.acao === 'comprar' && ['monte', 'lixo'].includes(msg.origem)) {
      const topo = e.lixo.at(-1), novo = R.comprarPif(e, msg.origem);
      return novo && [novo, msg.origem === 'lixo' ? `${nome(e.vez)} pegou ${R.nomeCarta(topo)} do lixo.` : `${nome(e.vez)} comprou do monte.`];
    }
    const carta = e.maos[e.vez][msg.i];
    if (msg.acao !== 'descartar' || !carta) return null;
    const novo = R.descartarPif(e, carta);
    return novo && [novo, `${nome(e.vez)} descartou ${R.nomeCarta(carta)}.`];
  }

  async tratarMensagemCartas(ws, quem, msg) {
    const erro = mensagem => this.enviar(ws, { tipo: 'erro', mensagem });
    if (quem < 1 || quem > this.maxJogadores) return erro('Espectadores não alteram o jogo.');

    if (msg?.tipo === 'cartas_iniciar') {
      const conectados = this.jogadoresConectados();
      if (quem !== this.anfitriaoAtual()) return erro('Só quem criou a sala pode começar.');
      if (conectados.length < 2) return erro('Espere a outra pessoa entrar na sala.');
      const rodada = (this.estado.rodada || 0) + 1, total = conectados.length;
      const baralho = this.jogo === 'pif' ? Array.from({ length: R.REGRAS_PIF.baralhos }, R.criarBaralho).flat() : R.criarBaralho();
      const criar = this.jogo === 'pif' ? R.novoEstadoPif : R.novoEstadoMau;
      this.segredo = {
        jogo: { ...criar(total, R.misturarCartas(baralho)), vez: (rodada - 1) % total }, // cada partida começa um diferente
        assentos: conectados.map(j => j.jogador), nomes: conectados.map(j => j.nome), n: 0,
        historico: ['Cartas distribuídas. Boa sorte!'],
      };
      this.estado = { jogo: this.jogo, fase: 'jogando', rodada };
    } else if (msg?.tipo === 'cartas_jogada') {
      const s = this.segredo;
      // rodada e n impedem que um toque repetido vire duas jogadas
      if (!s || msg.rodada !== this.estado.rodada || msg.n !== s.n || s.jogo.vencedor !== null) return;
      if (s.assentos[s.jogo.vez] !== quem) return erro('Não é a sua vez.');
      const nome = i => s.nomes[i];
      const resultado = this.jogo === 'pif' ? this.jogadaPif(s.jogo, msg, nome) : this.jogadaMau(s.jogo, msg, nome);
      if (!resultado) return erro('Essa jogada não vale.');
      const [novo, frase] = resultado;
      Object.assign(s, { jogo: novo, n: s.n + 1, historico: [...s.historico, frase].slice(-3) });
    } else return;

    await this.salvar();
    this.broadcast(this.payloadSala());
  }

  /* ---------- Adedonha: a sala sorteia a letra, guarda as respostas escondidas, abre a votação e conta os pontos ---------- */
  async tratarMensagemAdedonha(ws, quem, msg) {
    const erro = mensagem => this.enviar(ws, { tipo: 'erro', mensagem });
    if (quem < 1 || quem > this.maxJogadores) return erro('Espectadores não alteram o jogo.');
    const e = this.estado, participa = e.jogadores?.includes(quem);

    if (msg?.tipo === 'ad_iniciar') {
      if (e.fase === 'escrevendo' || e.fase === 'validando' || e.fase === 'resultado') return;
      if (e.fase !== 'fim' && quem !== this.anfitriaoAtual()) return erro('Só quem criou a sala pode começar.');
      const conectados = this.jogadoresConectados();
      if (conectados.length < 2) return erro('Espere pelo menos mais 1 pessoa entrar na sala.');
      const pedido = msg.config ?? e.config ?? {};
      const temas = (Array.isArray(pedido.temas) ? pedido.temas : []).filter((t, i, l) => D.AD_TEMAS[t] && l.indexOf(t) === i);
      if (temas.length < D.AD.minTemas) return erro(`Escolha pelo menos ${D.AD.minTemas} temas.`);
      if (!D.adLetrasPossiveis(BANCO_AD, temas).length) return erro('Nenhuma letra serve para todos esses temas. Tire algum tema.');
      const config = { temas, rodadas: D.AD.rodadasPermitidas.includes(pedido.rodadas) ? pedido.rodadas : 5,
        tempo: D.AD.temposPermitidosS.includes(pedido.tempo) ? pedido.tempo : 90 };
      this.estado = { jogo: 'adedonha', fase: 'escrevendo', rodada: (e.rodada || 0), numero: 0, config,
        jogadores: conectados.map(j => j.jogador), nomes: Object.fromEntries(conectados.map(j => [j.jogador, j.nome])),
        pontos: Object.fromEntries(conectados.map(j => [j.jogador, 0])), usadas: [] };
      this.novaRodadaAdedonha();
    } else if (msg?.tipo === 'ad_lobby') {
      if (quem !== this.anfitriaoAtual() || (e.fase !== 'fim' && e.fase !== 'lobby')) return;
      this.estado = { jogo: 'adedonha', fase: 'lobby', rodada: e.rodada || 0, config: e.config };
      this.respostas = {};
    } else if (msg?.tipo === 'ad_campo') {
      if (e.fase !== 'escrevendo' || !participa || msg.rodada !== e.rodada || !e.config.temas.includes(msg.tema)) return;
      const antes = Object.values(this.respostas[quem] ?? {}).filter(t => D.adNorm(t)).length;
      (this.respostas[quem] ??= {})[msg.tema] = String(msg.texto ?? '').slice(0, D.AD.maxTexto);
      const depois = Object.values(this.respostas[quem]).filter(t => D.adNorm(t)).length;
      e.preenchidos[quem] = depois;
      await this.salvar();
      if (antes !== depois) this.broadcast(this.payloadSala());   // só avisa quando muda quantos campos a pessoa já preencheu
      return;
    } else if (msg?.tipo === 'ad_stop') {
      if (e.fase !== 'escrevendo' || !participa || msg.rodada !== e.rodada || e.stopPor) return;
      if (e.preenchidos[quem] < e.config.temas.length) return erro('Preencha todos os temas para apertar STOP.');
      e.stopPor = quem;
      e.prazo = Math.min(e.prazo, Date.now() + D.AD.tempoStopS * 1000);
      await this.ctx.storage.setAlarm(e.prazo);
    } else if (msg?.tipo === 'ad_voto') {
      if (e.fase !== 'validando' || !participa || msg.rodada !== e.rodada) return;
      const alvo = Number(msg.alvo), chave = `${alvo}|${msg.tema}`;
      if (alvo === quem || e.janelas[alvo]?.[msg.tema]?.estado !== 'duvidosa') return;
      const votos = new Set(e.votos[chave] ?? []);
      msg.rejeita ? votos.add(quem) : votos.delete(quem);
      e.votos[chave] = [...votos];
    } else if (msg?.tipo === 'ad_pronto') {
      if (e.fase !== 'validando' || !participa || msg.rodada !== e.rodada) return;
      if (!e.prontos.includes(quem)) e.prontos.push(quem);
      const online = new Set(this.jogadoresConectados().map(j => j.jogador));
      if (e.jogadores.filter(j => online.has(j)).every(j => e.prontos.includes(j))) this.apurarAdedonha();
    } else if (msg?.tipo === 'ad_proxima') {
      if (e.fase !== 'resultado' || !participa || msg.rodada !== e.rodada) return;
      if (e.ultima) e.fase = 'fim';
      else this.novaRodadaAdedonha();
    } else return;

    await this.salvar();
    this.broadcast(this.payloadSala());
  }

  novaRodadaAdedonha() {
    const e = this.estado, letras = D.adLetrasPossiveis(BANCO_AD, e.config.temas, e.usadas);
    const lista = letras.length ? letras : D.adLetrasPossiveis(BANCO_AD, e.config.temas);   // acabaram as letras: recomeça a lista
    if (!letras.length) e.usadas = [];
    const letra = lista[Math.floor(Math.random() * lista.length)];
    e.usadas.push(letra);
    Object.assign(e, { fase: 'escrevendo', rodada: e.rodada + 1, numero: e.numero + 1, letra, stopPor: null,
      preenchidos: Object.fromEntries(e.jogadores.map(j => [j, 0])), janelas: null, votos: {}, prontos: [], resultado: null, ultima: false,
      prazo: Date.now() + e.config.tempo * 1000 });
    this.respostas = {};
    this.ctx.storage.setAlarm(e.prazo);
  }

  // Fim da escrita: classifica cada palavra. Só as "duvidosas" (fora do banco) precisam de voto.
  validarAdedonha() {
    const e = this.estado, janelas = {};
    let duvidosas = 0;
    for (const a of e.jogadores) {
      janelas[a] = {};
      for (const t of e.config.temas) {
        const texto = String(this.respostas[a]?.[t] ?? '').trim();
        const estado = D.adClassificar(texto, t, e.letra, BANCO_AD);
        if (estado === 'duvidosa') duvidosas++;
        janelas[a][t] = { texto: estado === 'proibida' ? null : texto, estado };
      }
    }
    Object.assign(e, { janelas, votos: {}, prontos: [], stopPor: e.stopPor });
    if (!duvidosas) return this.apurarAdedonha();   // nada para votar: vai direto ao resultado
    e.fase = 'validando';
    e.prazo = Date.now() + D.AD.tempoValidacaoS * 1000;
    this.ctx.storage.setAlarm(e.prazo);
  }

  apurarAdedonha() {
    const e = this.estado, { temas } = e.config, online = new Set(this.jogadoresConectados().map(j => j.jogador));
    const entrada = {}, resultado = {};
    for (const a of e.jogadores) {
      entrada[a] = {}; resultado[a] = {};
      for (const t of temas) {
        const j = e.janelas[a][t], votantes = e.jogadores.filter(b => b !== a && online.has(b));
        const rejeitos = (e.votos[`${a}|${t}`] ?? []).filter(b => votantes.includes(b)).length;
        const rejeitada = j.estado === 'duvidosa' && rejeitos * 2 > votantes.length;   // maioria recusa; empate aceita
        entrada[a][t] = { n: D.adNorm(j.texto), valida: j.estado === 'banco' || (j.estado === 'duvidosa' && !rejeitada), proibida: j.estado === 'proibida' };
        resultado[a][t] = { texto: j.texto, estado: rejeitada ? 'rejeitada' : j.estado };
      }
    }
    const pontos = D.adPontuar(temas, e.jogadores, entrada);
    for (const a of e.jogadores) {
      let soma = 0;
      for (const t of temas) { resultado[a][t].pontos = pontos[a][t]; soma += pontos[a][t]; }
      resultado[a].total = soma;
      e.pontos[a] += soma;
    }
    Object.assign(e, { fase: 'resultado', resultado, ultima: e.numero >= e.config.rodadas, prazo: 0 });
  }

  async alarmeAdedonha() {
    const e = this.estado;
    if (e.fase !== 'escrevendo' && e.fase !== 'validando') return;
    if (Date.now() < e.prazo - 50) return this.ctx.storage.setAlarm(e.prazo);
    if (e.fase === 'escrevendo') this.validarAdedonha();
    else this.apurarAdedonha();
    await this.salvar();
    this.broadcast(this.payloadSala());
  }

  /* ---------- Arremesso 1x1: a sala sorteia mundo e vento, calcula cada voo e guarda o placar ---------- */
  novoRoundArremesso(e, comeca) {
    const nomes = Object.keys(A.ARR_CENARIOS);
    const cenario = e.cenarioFixo ?? nomes[(e.primeiro + e.rounds[0] + e.rounds[1]) % nomes.length];
    const estoque = () => Object.fromEntries(Object.entries(A.ARR_ITENS).map(([id, i]) => [id, Number.isFinite(i.usos) ? i.usos : null]));
    Object.assign(e, { round: e.rounds[0] + e.rounds[1], mundo: A.arrNovoMundo(cenario), sujeira: [0, 0], pintas: [[], []],
      estoque: [estoque(), estoque()], vez: comeca });
    this.sortearVentoArremesso(e);
  }

  sortearVentoArremesso(e) {
    e.vento = A.arrSorteio(0, 7) ? (Math.random() < .5 ? -1 : 1) * A.arrSorteio(3, A.ARR.ventoMax) : 0;
  }

  // Chave de 4: guarda quem ganhou e perdeu, monta a disputa do 3º lugar e a final e, no fim, o pódio
  fecharEtapaArremesso(e) {
    const ch = e.chave;
    if (!ch) return;
    const et = ch.etapas[ch.atual];
    et.vencedor = e.duelo[e.vencedor];
    et.perdedor = e.duelo[1 - e.vencedor];
    const [s1, s2, terceiro, final] = ch.etapas;
    if (ch.atual === 1) {
      terceiro.duelo = [s1.perdedor, s2.perdedor];
      final.duelo = [s1.vencedor, s2.vencedor];
    }
    if (ch.atual === 3) Object.assign(ch, { fim: true, podio: [final.vencedor, final.perdedor, terceiro.vencedor, terceiro.perdedor] });
  }

  async tratarMensagemArremesso(ws, quem, msg) {
    const erro = mensagem => this.enviar(ws, { tipo: 'erro', mensagem });
    if (quem < 1 || quem > this.maxJogadores) return erro('Espectadores não alteram o jogo.');
    const e = this.estado;

    if (msg?.tipo === 'arr_iniciar') {
      const ids = this.jogadoresConectados().map(j => j.jogador);
      if (e.fase === 'jogando') return;
      const ch = e.chave, proxima = e.fase === 'fim' && ch && !ch.fim;
      const recomeco = e.fase === 'fim';   // depois de uma partida, qualquer jogadora da sala pode seguir
      if (!recomeco && quem !== this.anfitriaoAtual()) return erro('Só quem criou a sala pode começar.');
      const chave = proxima || msg.modo === 'chave';
      if (ids.length < (chave ? 4 : 2)) return erro(chave ? 'A chave precisa de 4 pessoas na sala.' : 'Espere a outra pessoa entrar na sala.');
      let duelo, chaveNova = null;
      if (proxima) {
        chaveNova = ch; ch.atual++;
        duelo = ch.etapas[ch.atual].duelo;
        if (!duelo.every(a => ids.includes(a))) { ch.atual--; return erro('Falta uma das jogadoras desta partida voltar para a sala.'); }
      } else if (chave) {
        const sorteio = ids.slice(0, 4).sort(() => Math.random() - .5);
        const etapa = (nome, duelo = null) => ({ nome, duelo, vencedor: null, perdedor: null });
        chaveNova = { atual: 0, fim: false, podio: null,
          etapas: [etapa('Semifinal 1', sorteio.slice(0, 2)), etapa('Semifinal 2', sorteio.slice(2)), etapa('Disputa do 3º lugar'), etapa('Final')] };
        duelo = chaveNova.etapas[0].duelo;
      } else {
        const rodadaAnterior = e.rodada || 0;
        duelo = ((rodadaAnterior + 1) % 2 ? ids : [ids[1], ids[0]]).slice(0, 2);   // a cada partida troca de lado
      }
      const novo = { jogo: 'arremesso', fase: 'jogando', rodada: (e.rodada || 0) + 1, duelo, rounds: [0, 0], n: 0, ultimo: null, chave: chaveNova,
        primeiro: A.arrSorteio(0, 2), cenarioFixo: Object.hasOwn(A.ARR_CENARIOS, msg.cenario) ? msg.cenario : null };
      this.novoRoundArremesso(novo, 0);
      this.estado = novo;
    } else if (msg?.tipo === 'arr_tiro') {
      const vez = e.vez;
      // rodada e n impedem que um toque repetido vire dois arremessos
      if (e.fase !== 'jogando' || msg.rodada !== e.rodada || msg.n !== e.n) return;
      if (e.duelo[vez] !== quem) return erro('Não é a sua vez.');
      const item = A.ARR_ITENS[msg.item] ? msg.item : null;
      const angulo = Math.round(Number(msg.angulo)), forca = Math.round(Number(msg.forca));
      if (!item || !(angulo >= 5 && angulo <= 85) || !(forca >= 10 && forca <= 100)) return erro('Arremesso inválido.');
      const resta = e.estoque[vez][item];
      if (resta !== null && resta <= 0) return erro('Esse item acabou.');

      const tiro = { quem: vez, item, angulo, forca, vento: e.vento }, alvo = 1 - vez;
      const { ovo, bateu } = A.arrSimular(e.mundo, tiro);
      const dano = A.arrDano(e.mundo, tiro, ovo, bateu);
      if (resta !== null) e.estoque[vez][item]--;
      const pintas = e.pintas[alvo], total = Math.min(100, e.sujeira[alvo] + dano);
      while (dano && pintas.length < Math.ceil(total / 17)) pintas.push(A.ARR_ITENS[item].cor);
      e.sujeira[alvo] = total;
      e.ultimo = { n: e.n, tiro, bateu, dano };
      e.n++;
      if (total < 100) {
        e.vez = alvo;
        this.sortearVentoArremesso(e);
      } else {
        e.rounds[vez]++;
        e.ultimo.fimRound = true;
        if (e.rounds[vez] >= A.ARR.roundsParaVencer) { Object.assign(e, { fase: 'fim', vencedor: vez }); this.fecharEtapaArremesso(e); }
        else this.novoRoundArremesso(e, alvo);   // quem perdeu começa o próximo round
      }
    } else return;

    await this.salvar();
    this.broadcast(this.payloadSala());
  }

  webSocketMessage(ws, message) {
    let msg;
    try {
      msg = JSON.parse(typeof message === 'string' ? message : new TextDecoder().decode(message));
    } catch {
      this.enviar(ws, { tipo: 'erro', mensagem: 'Mensagem inválida.' });
      return;
    }

    const quem = this.jogadorDoSocket(ws);

    if (JOGOS_CARTAS.includes(this.jogo)) return this.tratarMensagemCartas(ws, quem, msg);

    if (this.jogo === 'xadrez') return this.tratarMensagemXadrez(ws, quem, msg);

    if (this.jogo === 'arremesso') return this.tratarMensagemArremesso(ws, quem, msg);

    if (this.jogo === 'adedonha') return this.tratarMensagemAdedonha(ws, quem, msg);

    if (JOGOS_CORRIDA.includes(this.jogo)) return this.tratarMensagemCorrida(ws, quem, msg);

    if (msg?.tipo === 'atualizar_estado_jogo' && this.jogo !== 'linha4') {
      if (quem < 1 || quem > this.maxJogadores) {
        this.enviar(ws, { tipo: 'erro', mensagem: 'Espectadores não alteram o jogo.' });
        return;
      }
      if (msg.estado && typeof msg.estado === 'object') {
        this.estado = msg.estado;
        this.salvar();
        this.broadcast(this.payloadSala({ autor: quem, acao: msg.acao || null }));
      }
      return;
    }

    if (this.jogo === 'linha4') {
      this.tratarMensagemLiga4(ws, quem, msg);
    }
  }

  webSocketClose(ws) {
    try { ws.close(); } catch {}
    this.broadcast(this.payloadSala());
  }

  webSocketError(ws) {
    try { ws.close(); } catch {}
    this.broadcast(this.payloadSala());
  }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (url.pathname === '/api/sala/criar' && request.method === 'POST') {
      let body = {};
      try { body = await request.json(); } catch {}

      const jogo = String(body.jogo || 'linha4');
      const maxJogadores = normalizarMaxJogadores(body.maxJogadores ?? (jogo === 'linha4' ? 2 : 4));
      const codigo = gerarCodigo(4);
      const id = env.SALAS.idFromName(codigo);
      const stub = env.SALAS.get(id);

      await stub.fetch(new Request('https://sala.internal/init', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ jogo, maxJogadores }),
      }));

      return Response.json({ codigo, jogo, maxJogadores });
    }

    if (url.pathname === '/ws/sala') {
      const codigo = (url.searchParams.get('codigo') || '').trim().toUpperCase();
      if (!/^[A-Z0-9]{4,8}$/.test(codigo)) {
        return new Response('Código de sala inválido.', { status: 400 });
      }
      const id = env.SALAS.idFromName(codigo);
      const stub = env.SALAS.get(id);
      const proxUrl = new URL(request.url);
      proxUrl.pathname = '/ws';
      return stub.fetch(new Request(proxUrl.toString(), request));
    }

    return env.ASSETS.fetch(request);
  },
};
