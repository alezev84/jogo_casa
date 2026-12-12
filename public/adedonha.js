'use strict';
/* Adedonha (Stop) online. A sala (src/worker.js) sorteia a letra, esconde as respostas até o fim,
   abre a votação das palavras fora do banco e conta os pontos. Aqui só escrevemos, votamos e mostramos. */

const Adedonha = (() => {
  let c = null; // sala aberta neste aparelho (null = fechada)
  const config = { temas: Object.entries(AD_TEMAS).filter(([, t]) => t.padrao).map(([id]) => id), rodadas: '5', tempo: '90' };   // texto, porque os botões de opção guardam texto

  const relogio = () => { const s = el('span', { role: 'timer' }); s.dataset.relogio = '1'; return s; };
  const botao = (textContent, onclick, extra = {}) => el('button', { type: 'button', textContent, onclick, ...extra });
  const estado = () => c.estado;
  const participa = () => estado()?.jogadores?.includes(c.eu);
  const nome = a => `${estado()?.nomes?.[a] ?? `Jogador ${a}`}${a === c.eu ? ' (você)' : ''}`;
  const rotulo = t => `${AD_TEMAS[t].icone} ${AD_TEMAS[t].rotulo}`;
  const enviar = msg => RedeJogos.enviar({ ...msg, rodada: estado()?.rodada }) || avisar('Sem conexão com a sala.');

  function meuApelido() {
    const p = Dados.perfis();
    return p.lista.find(x => x.id === p.ativo)?.apelido ?? '';
  }

  function abrir() {
    fechar();
    c = { sala: '', eu: 0, anfitriao: 1, conectados: [], estado: null, aviso: '', ocupado: false, prazo: 0, rodada: 0, refs: null };
    c.relogio = setInterval(tique, 250);
    desenhar();
  }

  function fechar() {
    if (!c) return;
    clearInterval(c.relogio);
    const conectada = c.sala || c.ocupado;
    c = null;
    $('ad-painel').replaceChildren();
    if (conectada) RedeJogos.desconectar();
  }

  function falhar(texto) {
    Object.assign(c, { sala: '', estado: null, ocupado: false, aviso: texto, refs: null });
    desenhar();
  }

  async function entrar(codigo) {
    const sessao = c, limpo = String(codigo || '').trim().toUpperCase();
    if (limpo && !/^[A-Z0-9]{4,8}$/.test(limpo)) return falhar('O código tem 4 letras ou números.');
    c.ocupado = true; c.aviso = ''; desenhar();
    try {
      const sala = limpo || (await RedeJogos.criarSala({ jogo: 'adedonha', maxJogadores: 6 })).codigo;
      if (sessao !== c) return;
      await RedeJogos.conectar(sala, {
        onMensagem: msg => { if (sessao === c) receber(sala, msg); },
        onFechar: () => { if (sessao === c && c.sala) falhar('A conexão caiu. Entre de novo com o código.'); },
      }, { jogo: 'adedonha', maxJogadores: 6, nome: meuApelido() });
    } catch (erro) {
      console.error(erro);
      if (sessao === c) falhar('Não deu para conectar. Confira a internet e o código.');
    }
  }

  function receber(sala, msg) {
    if (msg.tipo === 'erro') return avisar(msg.mensagem);
    if (msg.tipo !== 'boas_vindas' && msg.tipo !== 'estado') return;
    if (msg.jogo !== 'adedonha') { RedeJogos.desconectar(); c.sala = ''; return falhar('Esse código é de outro jogo.'); }
    if (msg.tipo === 'boas_vindas') c.eu = msg.jogador;
    Object.assign(c, { sala, ocupado: false, aviso: '', anfitriao: msg.anfitriao, conectados: msg.jogadoresConectados ?? [], estado: msg.estado });
    c.prazo = performance.now() + (msg.resta ?? 0);
    desenhar();
  }

  function tique() {
    const alvo = $('ad-painel').querySelector('[data-relogio]');
    if (alvo && c.estado?.prazo) alvo.textContent = `⏱️ ${Math.max(0, Math.ceil((c.prazo - performance.now()) / 1000))} s`;
  }

  /* ---------- Telas ---------- */
  function desenhar() {
    if (!c) return;
    const e = estado(), p = $('ad-painel');
    if (!c.sala) return p.replaceChildren(telaEntrada());
    if (!e || e.fase === 'lobby') { c.refs = null; return p.replaceChildren(telaLobby()); }
    if (e.fase === 'escrevendo') return telaEscrita();
    c.refs = null;
    p.replaceChildren(e.fase === 'validando' ? telaVotacao() : e.fase === 'resultado' ? telaResultado() : telaFim());
    tique();
  }

  function telaEntrada() {
    const campo = el('input', { maxLength: 8, autocomplete: 'off', ariaLabel: 'Código da sala', placeholder: 'CÓDIGO' });
    return el('div', { className: 'ad-bloco' },
      el('p', { role: 'status', textContent: c.ocupado ? 'Conectando…' : c.aviso || 'Crie uma sala ou digite o código de quem criou. Até 6 pessoas.' }),
      botao('✨ Criar sala', () => entrar(''), { disabled: c.ocupado }),
      el('form', { className: 'direcoes dois', onsubmit: ev => { ev.preventDefault(); campo.value.trim() ? entrar(campo.value) : campo.focus(); } },
        campo, el('button', { type: 'submit', textContent: '🔗 Entrar', disabled: c.ocupado })));
  }

  function telaLobby() {
    const lidero = c.eu === c.anfitriao, n = c.conectados.length;
    const marcar = (id, ligado) => { config.temas = ligado ? [...new Set([...config.temas, id])] : config.temas.filter(t => t !== id); };
    const temas = el('fieldset', { className: 'ad-temas' }, el('legend', { textContent: 'Temas (mínimo 3)' }),
      ...Object.entries(AD_TEMAS).map(([id, t]) => el('label', { className: 'ad-tema' },
        el('input', { type: 'checkbox', checked: config.temas.includes(id), onchange: ev => marcar(id, ev.target.checked) }),
        el('span', { textContent: `${t.icone} ${t.rotulo}` }))));
    const opcoes = (titulo, chave, valores, texto) => escolha(config, titulo, chave, valores.map(v => [String(v), texto(v)]));
    const ajustes = el('div', { className: 'pilha' }, temas,
      opcoes('Rodadas', 'rodadas', AD.rodadasPermitidas, v => String(v)),
      opcoes('Tempo para escrever', 'tempo', AD.temposPermitidosS, v => `${v} s`));
    return el('div', { className: 'ad-bloco' },
      el('p', { className: 'corrida-sala' }, 'Sala ', el('strong', { textContent: c.sala })),
      el('p', { role: 'status', textContent: n < 2 ? 'Passe o código. Esperando mais gente…' : `${n} na sala: ${c.conectados.map(x => x.nome).join(', ')}` }),
      ...(lidero ? [ajustes, botao('▶️ Começar', () => RedeJogos.enviar({ tipo: 'ad_iniciar', config: { ...config, rodadas: Number(config.rodadas), tempo: Number(config.tempo) } })
        || avisar('Sem conexão com a sala.'))]
        : [el('p', { textContent: 'Quem criou a sala escolhe os temas e começa.' })]),
      botao('🚪 Sair da sala', () => abrir()));
  }

  // O formulário é criado uma vez por rodada (senão o teclado fecha a cada novidade); depois só atualizamos o resto
  function telaEscrita() {
    const e = estado(), p = $('ad-painel');
    if (!c.refs || c.refs.rodada !== e.rodada) montarEscrita(e, p);
    const r = c.refs, tema = e.config.temas.length;
    r.stop.disabled = !participa() || e.stopPor !== null || r.campos.some(i => !i.value.trim());
    r.aviso.textContent = e.stopPor ? `⛔ ${nome(e.stopPor)} apertou STOP! Termine rápido!` : '';
    r.outros.replaceChildren(...e.jogadores.filter(a => a !== c.eu).map(a =>
      el('li', { textContent: `${nome(a)}: ${e.preenchidos[a] ?? 0}/${tema}${e.preenchidos[a] === tema ? ' ✅' : ''}` })));
    tique();
  }

  function montarEscrita(e, p) {
    const envio = {}, mandar = (t, v) => RedeJogos.enviar({ tipo: 'ad_campo', rodada: e.rodada, tema: t, texto: v });
    const campos = e.config.temas.map(t => {
      const input = el('input', { id: `ad-${t}`, maxLength: AD.maxTexto, autocomplete: 'off', autocapitalize: 'words', spellcheck: false,
        placeholder: `${e.letra.toUpperCase()}…`, disabled: !participa() });
      input.dataset.tema = t;
      input.addEventListener('input', () => { clearTimeout(envio[t]); envio[t] = setTimeout(() => mandar(t, input.value), 200); telaEscrita(); });
      input.addEventListener('blur', () => { clearTimeout(envio[t]); mandar(t, input.value); });
      return input;
    });
    const stop = botao('✋ STOP!', () => {
      campos.forEach(i => mandar(i.dataset.tema, i.value));   // garante que a sala tem tudo antes do STOP
      RedeJogos.enviar({ tipo: 'ad_stop', rodada: e.rodada });
    }, { className: 'ad-stop' });
    const aviso = el('p', { role: 'alert', className: 'ad-aviso' }), outros = el('ul', { className: 'ad-outros', ariaLabel: 'Quem já preencheu' });
    c.refs = { rodada: e.rodada, campos, stop, aviso, outros };
    p.replaceChildren(
      el('div', { className: 'ad-topo' },
        el('span', { textContent: `Rodada ${e.numero}/${e.config.rodadas}` }),
        el('strong', { className: 'ad-letra', textContent: e.letra.toUpperCase(), ariaLabel: `Letra ${e.letra.toUpperCase()}` }),
        relogio()),
      aviso,
      el('form', { className: 'ad-form', onsubmit: ev => ev.preventDefault() },
        ...campos.map((input, i) => el('label', { className: 'ad-campo', htmlFor: input.id }, el('span', { textContent: rotulo(e.config.temas[i]) }), input))),
      participa() ? stop : el('p', { textContent: 'Você está assistindo esta partida.' }),
      outros);
    campos[0]?.focus({ preventScroll: true });
  }

  const ESTADOS = {
    banco: ['✅', 'palavra conhecida'], duvidosa: ['❓', 'precisa de voto'], vazia: ['➖', 'em branco'],
    letra: ['🔤', 'não começa com a letra'], proibida: ['🚫', 'palavra não permitida (−5)'], rejeitada: ['👎', 'recusada pela maioria'],
  };

  // Uma "janela" por jogadora: as palavras de cada tema. Na votação, o 👎 aparece só nas palavras fora do banco
  function janelas(votacao) {
    const e = estado(), pontosDe = a => e.resultado?.[a];
    return el('div', { className: 'ad-janelas' }, ...e.jogadores.map(a => {
      const dados = votacao ? e.janelas[a] : e.resultado[a], usouProibida = e.config.temas.some(t => dados[t].estado === 'proibida');
      const linhas = e.config.temas.map(t => {
        const j = dados[t], [icone, legenda] = ESTADOS[j.estado], rejeitos = e.votos?.[`${a}|${t}`] ?? [];
        const voto = votacao && j.estado === 'duvidosa' && a !== c.eu && participa()
          ? el('button', { type: 'button', className: 'ad-votar', ariaPressed: String(rejeitos.includes(c.eu)), ariaLabel: `Recusar ${j.texto}`,
              textContent: `👎 ${rejeitos.length || ''}`, onclick: () => enviar({ tipo: 'ad_voto', alvo: a, tema: t, rejeita: !rejeitos.includes(c.eu) }) })
          : votacao && j.estado === 'duvidosa' ? el('span', { textContent: `👎 ${rejeitos.length || ''}` }) : '';
        return el('li', {},
          el('span', { className: 'ad-rot', textContent: rotulo(t) }),
          el('span', { className: 'ad-palavra', textContent: j.texto || '—' }),
          el('span', { title: legenda, ariaLabel: legenda, textContent: icone }),
          voto,
          votacao ? '' : el('strong', { className: 'ad-pts', textContent: j.pontos > 0 ? `+${j.pontos}` : String(j.pontos) }));
      });
      return el('section', { className: 'ad-janela' },
        el('h3', { textContent: nome(a) + (votacao ? '' : `: ${pontosDe(a).total > 0 ? '+' : ''}${pontosDe(a).total}`) }),
        el('ul', {}, ...linhas),
        usouProibida && a === c.eu ? el('p', { className: 'ad-aviso', role: 'alert',
          textContent: '⚠️ Você usou uma palavra não permitida: perde 5 pontos. Vamos manter o jogo amigável!' }) : '',
        usouProibida && a !== c.eu ? el('p', { className: 'ad-aviso', textContent: 'Uma palavra foi escondida por não ser permitida.' }) : '');
    }));
  }

  function telaVotacao() {
    const e = estado(), pronto = e.prontos.includes(c.eu);
    return el('div', { className: 'ad-bloco' },
      el('div', { className: 'ad-topo' }, el('span', { textContent: `Rodada ${e.numero}/${e.config.rodadas}` }),
        el('strong', { className: 'ad-letra', textContent: e.letra.toUpperCase() }), relogio()),
      el('p', { textContent: 'Toque em 👎 nas palavras ❓ que não existem ou não combinam. Se a maioria recusar, vale 0.' }),
      janelas(true),
      participa() ? botao(pronto ? '✅ Pronto! Esperando as outras…' : '✅ Terminei de votar', () => enviar({ tipo: 'ad_pronto' }), { disabled: pronto }) : '');
  }

  function ranking() {
    const e = estado(), ordem = [...e.jogadores].sort((a, b) => e.pontos[b] - e.pontos[a]);
    return el('ol', { className: 'ad-ranking' }, ...ordem.map((a, i) =>
      el('li', { textContent: `${['🥇', '🥈', '🥉'][i] ?? `${i + 1}º`} ${nome(a)}: ${e.pontos[a]} pontos` })));
  }

  function telaResultado() {
    const e = estado();
    return el('div', { className: 'ad-bloco' },
      el('h3', { textContent: `Resultado da rodada ${e.numero} (letra ${e.letra.toUpperCase()})` }),
      janelas(false),
      el('h3', { textContent: 'Pontos até agora' }), ranking(),
      participa() ? botao(e.ultima ? '🏁 Ver resultado final' : '▶️ Próxima rodada', () => enviar({ tipo: 'ad_proxima' })) : '');
  }

  function telaFim() {
    const e = estado(), melhor = Math.max(...e.jogadores.map(a => e.pontos[a])), vencedoras = e.jogadores.filter(a => e.pontos[a] === melhor);
    return el('div', { className: 'ad-bloco' },
      el('h3', { textContent: `🏆 ${vencedoras.map(nome).join(' e ')} ${vencedoras.length > 1 ? 'venceram' : 'venceu'}!` }),
      ranking(),
      botao('🔄 Jogar de novo', () => RedeJogos.enviar({ tipo: 'ad_iniciar' })),
      c.eu === c.anfitriao ? botao('⚙️ Mudar temas', () => RedeJogos.enviar({ tipo: 'ad_lobby' })) : '');
  }

  return { abrir, fechar };
})();

JOGOS.adedonha = {
  nome: 'Adedonha', icone: '✍️',
  ajuda: [
    'Online, de 2 a 6 pessoas: uma cria a sala e passa o código; as outras entram com ele.',
    'A sala sorteia uma letra. Escreva uma palavra com essa letra para cada tema. Acento e letra maiúscula não importam.',
    'Quando todos os temas estiverem preenchidos, toque em STOP! As outras pessoas têm 10 segundos para terminar.',
    'Todos revelam as palavras. Palavras que o jogo conhece valem sozinhas. Nas outras (❓), toque em 👎 se não existir ou não combinar.',
    'Palavra só sua vale 10 pontos; palavra igual à de outra pessoa vale 5. Em branco ou recusada vale 0.',
    'Palavra não permitida vale −5 e fica escondida. Vamos manter o jogo amigável!',
  ],
  iniciar() { Adedonha.abrir(); },
  parar() { Adedonha.fechar(); },
};
