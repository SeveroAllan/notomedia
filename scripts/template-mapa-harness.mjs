/**
 * Gera a página HTML única auto-contida (`mapa-do-harness.html`) usando React 18.3.1
 * e React Flow 11.11.4 em UMD (zero bundler, sem JSX, CSS inline) com modos Mapa
 * e Ao Vivo estilo LangGraph Studio + resposta fluida até 400px e tema claro/escuro.
 */

export function escaparJsonParaScriptHtml(obj) {
  return JSON.stringify(obj)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026')
    .replace(/<\/script>/gi, '<\\/script>');
}

export function renderizarHtmlMapaHarness({
  dadosCheios,
  vendorCss,
  reactJs,
  reactDomJs,
  reactFlowJs
}) {
  const jsonEmbutido = escaparJsonParaScriptHtml(dadosCheios);
  const titulo = `${dadosCheios.harness?.nome || 'Mapa do Harness'}`;

  return `<!DOCTYPE html>
<html lang="pt-BR" data-theme="dark">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${titulo.replace(/</g, '&lt;')}</title>
  <style>
${vendorCss}
  </style>
  <style>
    :root, [data-theme="dark"] {
      --bg: #0b101b;
      --surface: #121927;
      --surface-alt: #182235;
      --border: #25324a;
      --text: #e6edf7;
      --muted: #93a4bd;
      --accent: #38bdf8;
      --accent-soft: rgba(56, 189, 248, 0.14);
      --ok: #22c55e;
      --err: #ef4444;
      --warn: #f59e0b;
      --edge: #64748b;
      --code-bg: #080d16;
      --var-bg: rgba(245, 158, 11, 0.22);
      --var-text: #fbbf24;
      --redacted-bg: rgba(239, 68, 68, 0.2);
      --redacted-text: #fca5a5;
    }
    [data-theme="light"] {
      --bg: #f6f8fb;
      --surface: #ffffff;
      --surface-alt: #eef2f7;
      --border: #d5deea;
      --text: #0f172a;
      --muted: #475569;
      --accent: #0284c7;
      --accent-soft: rgba(2, 132, 199, 0.12);
      --ok: #16a34a;
      --err: #dc2626;
      --warn: #d97706;
      --edge: #64748b;
      --code-bg: #f1f5f9;
      --var-bg: rgba(217, 119, 6, 0.16);
      --var-text: #92400e;
      --redacted-bg: rgba(220, 38, 38, 0.14);
      --redacted-text: #b91c1c;
    }
    * { box-sizing: border-box; }
    html, body, #root {
      margin: 0;
      padding: 0;
      width: 100%;
      height: 100%;
      background: var(--bg);
      color: var(--text);
      font-family: 'IBM Plex Sans', 'Segoe UI', system-ui, -apple-system, sans-serif;
      overflow: hidden;
    }
    .app-shell {
      display: flex;
      flex-direction: column;
      width: 100%;
      height: 100%;
      min-width: 0;
    }
    .topbar {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 8px;
      padding: 8px 12px;
      border-bottom: 1px solid var(--border);
      background: var(--surface);
      z-index: 20;
    }
    .brand {
      font-size: 13px;
      font-weight: 700;
      letter-spacing: -0.01em;
      margin-right: 4px;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
      max-width: 260px;
    }
    .seg {
      display: inline-flex;
      border: 1px solid var(--border);
      border-radius: 6px;
      overflow: hidden;
      background: var(--bg);
    }
    .seg button {
      border: 0;
      background: transparent;
      color: var(--muted);
      padding: 5px 10px;
      font-size: 12px;
      font-weight: 600;
      cursor: pointer;
    }
    .seg button.ativo {
      background: var(--accent-soft);
      color: var(--accent);
    }
    .ctrl, select.ctrl, input.ctrl {
      background: var(--bg);
      color: var(--text);
      border: 1px solid var(--border);
      border-radius: 6px;
      padding: 5px 8px;
      font-size: 12px;
      font-family: inherit;
      max-width: 100%;
    }
    button.ctrl { cursor: pointer; font-weight: 500; }
    button.ctrl:hover { border-color: var(--accent); }
    button.ctrl.ativo { border-color: var(--accent); color: var(--accent); background: var(--accent-soft); }
    .pill-status {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      font-size: 11px;
      font-weight: 600;
      padding: 4px 8px;
      border-radius: 999px;
      border: 1px solid var(--border);
      background: var(--bg);
    }
    .dot {
      width: 7px;
      height: 7px;
      border-radius: 50%;
      display: inline-block;
      flex-shrink: 0;
    }
    .banner-aviso {
      background: rgba(245, 158, 11, 0.14);
      border-bottom: 1px solid var(--warn);
      color: var(--var-text);
      padding: 6px 12px;
      font-size: 12px;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      flex-wrap: wrap;
    }
    .main-grid {
      flex: 1;
      min-height: 0;
      display: flex;
      width: 100%;
      overflow: hidden;
    }
    .canvas-pane {
      flex: 1;
      min-width: 0;
      min-height: 0;
      position: relative;
      background: var(--bg);
    }
    .side-pane {
      width: 430px;
      max-width: 48vw;
      border-left: 1px solid var(--border);
      background: var(--surface);
      display: flex;
      flex-direction: column;
      min-height: 0;
      min-width: 0;
      overflow: hidden;
    }
    .side-scroll {
      flex: 1;
      overflow-y: auto;
      padding: 12px;
      min-height: 0;
    }
    .bloco-node {
      border-radius: 10px;
      border: 1px solid var(--border);
      padding: 8px 10px;
      width: 100%;
      height: 100%;
      pointer-events: all;
    }
    .bloco-titulo {
      font-size: 11px;
      font-weight: 700;
      text-transform: uppercase;
      letter-spacing: 0.04em;
      color: var(--muted);
      display: flex;
      justify-content: space-between;
      align-items: center;
      gap: 6px;
    }
    .bloco-sub {
      font-size: 11px;
      color: var(--muted);
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
      margin-top: 2px;
    }
    .peca-node {
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: 8px;
      padding: 7px 10px;
      width: 196px;
      color: var(--text);
      font-size: 12px;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 6px;
      cursor: pointer;
      transition: border-color 0.15s ease, opacity 0.15s ease;
    }
    .peca-node.selecionada {
      border-color: var(--accent);
      box-shadow: 0 0 0 1px var(--accent);
    }
    .peca-node.esmaecida { opacity: 0.28; }
    .peca-node.executando {
      border-color: var(--accent);
      animation: pulsoAnel 1.2s infinite ease-in-out;
    }
    .peca-node.sucesso { border-color: var(--ok); }
    .peca-node.erro {
      border-color: var(--err);
      background: rgba(239, 68, 68, 0.12);
    }
    @keyframes pulsoAnel {
      0% { box-shadow: 0 0 0 0 rgba(56, 189, 248, 0.55); }
      70% { box-shadow: 0 0 0 7px rgba(56, 189, 248, 0); }
      100% { box-shadow: 0 0 0 0 rgba(56, 189, 248, 0); }
    }
    .peca-nome {
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
      font-weight: 500;
      flex: 1;
      text-align: left;
    }
    .peca-meta {
      font-size: 10px;
      color: var(--muted);
      font-family: 'IBM Plex Mono', monospace;
      flex-shrink: 0;
    }
    .kv-box {
      border: 1px solid var(--border);
      border-radius: 8px;
      padding: 10px;
      background: var(--surface-alt);
      margin-bottom: 10px;
      font-size: 12px;
      line-height: 1.5;
    }
    .kv-row { margin-top: 6px; }
    .kv-row strong { color: var(--muted); font-size: 11px; text-transform: uppercase; margin-right: 4px; }
    .item-card {
      border: 1px solid var(--border);
      border-radius: 8px;
      margin-bottom: 8px;
      background: var(--bg);
      overflow: hidden;
    }
    .item-head {
      width: 100%;
      background: transparent;
      border: 0;
      color: var(--text);
      padding: 8px 10px;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      cursor: pointer;
      text-align: left;
      font-size: 12px;
    }
    .item-head:hover { background: var(--surface-alt); }
    .badge-tipo {
      font-size: 10px;
      font-weight: 700;
      text-transform: uppercase;
      padding: 2px 6px;
      border-radius: 4px;
      background: var(--accent-soft);
      color: var(--accent);
      flex-shrink: 0;
    }
    .code-box {
      background: var(--code-bg);
      border-top: 1px solid var(--border);
      font-family: 'IBM Plex Mono', 'Cascadia Code', ui-monospace, monospace;
      font-size: 11.5px;
      line-height: 1.45;
      max-height: 360px;
      overflow: auto;
      padding: 8px 0;
      margin: 0;
    }
    .code-line {
      display: flex;
      padding: 0 10px;
      white-space: pre-wrap;
      word-break: break-word;
    }
    .code-ln {
      width: 42px;
      flex-shrink: 0;
      color: var(--muted);
      user-select: none;
      text-align: right;
      padding-right: 10px;
    }
    .tok-var {
      background: var(--var-bg);
      color: var(--var-text);
      border-radius: 3px;
      padding: 0 2px;
      font-weight: 600;
    }
    .tok-red {
      background: var(--redacted-bg);
      color: var(--redacted-text);
      border-radius: 3px;
      padding: 0 3px;
      font-weight: 700;
    }
    .timeline-turn {
      border: 1px solid var(--border);
      border-radius: 8px;
      margin-bottom: 10px;
      background: var(--bg);
    }
    .timeline-turn-head {
      width: 100%;
      background: var(--surface-alt);
      color: var(--text);
      border: 0;
      padding: 7px 10px;
      font-size: 12px;
      font-weight: 700;
      text-align: left;
      cursor: pointer;
      display: flex;
      justify-content: space-between;
    }
    .timeline-bloco { padding: 6px 8px; border-top: 1px solid var(--border); }
    .timeline-bloco-title { font-size: 10px; text-transform: uppercase; font-weight: 700; color: var(--muted); margin-bottom: 4px; }
    .ev-row {
      border: 1px solid var(--border);
      border-radius: 6px;
      margin-bottom: 5px;
      background: var(--surface);
      font-size: 12px;
    }
    .ev-row.ev-erro { border-color: var(--err); }
    .ev-head {
      width: 100%;
      border: 0;
      background: transparent;
      color: var(--text);
      padding: 6px 8px;
      display: flex;
      align-items: center;
      gap: 6px;
      cursor: pointer;
      text-align: left;
      font-size: 12px;
    }
    .ev-body {
      border-top: 1px solid var(--border);
      padding: 6px 8px;
      font-size: 11px;
      background: var(--code-bg);
      font-family: 'IBM Plex Mono', monospace;
      overflow-x: auto;
    }
    .footer-bar {
      border-top: 1px solid var(--border);
      background: var(--surface);
      padding: 5px 12px;
      font-size: 11px;
      color: var(--muted);
      display: flex;
      flex-wrap: wrap;
      justify-content: space-between;
      align-items: center;
      gap: 8px;
    }
    .drawer-pendencias {
      border-top: 1px solid var(--border);
      background: var(--surface-alt);
      padding: 10px 12px;
      max-height: 220px;
      overflow-y: auto;
      font-size: 12px;
    }
    .react-flow__edge-path {
      stroke-width: 1px;
    }
    .react-flow__edge.selected .react-flow__edge-path {
      stroke: var(--accent) !important;
      stroke-width: 2px !important;
    }
    @media (max-width: 760px) {
      .main-grid { flex-direction: column; }
      .canvas-pane { height: 50%; flex: none; }
      .side-pane {
        width: 100%;
        max-width: 100%;
        height: 50%;
        border-left: 0;
        border-top: 1px solid var(--border);
      }
      .brand { max-width: 160px; }
    }
  </style>
</head>
<body>
  <div id="root"></div>
  <script id="harness-map-data" type="application/json">${jsonEmbutido}</script>
  <script>${reactJs}</script>
  <script>${reactDomJs}</script>
  <script>${reactFlowJs}</script>
  <script>
    (function () {
      var h = React.createElement;
      var useState = React.useState;
      var useEffect = React.useEffect;
      var useMemo = React.useMemo;
      var useRef = React.useRef;
      var useCallback = React.useCallback;

      var RF = window.ReactFlow || {};
      var ReactFlowComp = RF.default || RF.ReactFlow;
      var Background = RF.Background;
      var Controls = RF.Controls;
      var Handle = RF.Handle;
      var Position = RF.Position;
      var MarkerType = RF.MarkerType;
      var applyNodeChanges = RF.applyNodeChanges;
      var applyEdgeChanges = RF.applyEdgeChanges;
      var addEdge = RF.addEdge;

      var COR_TIPO_PECA = {
        codigo: '#38bdf8',
        llm: '#a855f7',
        estado: '#06b6d4',
        limite: '#ef4444',
        humano: '#f59e0b'
      };

      var COR_BLOCO_FUNDO = {
        azul: 'rgba(56, 189, 248, 0.08)',
        roxo: 'rgba(168, 85, 247, 0.08)',
        verde: 'rgba(34, 197, 94, 0.08)',
        indigo: 'rgba(99, 102, 241, 0.08)',
        ambar: 'rgba(245, 158, 11, 0.08)',
        teal: 'rgba(20, 184, 166, 0.08)',
        ciano: 'rgba(6, 182, 212, 0.08)',
        vermelho: 'rgba(239, 68, 68, 0.09)',
        cinza: 'rgba(148, 163, 184, 0.09)'
      };

      var ROTULO_TIPO_ITEM = {
        codigo: 'Código',
        prompt: 'Prompt',
        texto: 'Texto',
        config: 'Config'
      };

      function carregarDadosEmbutidos() {
        var el = document.getElementById('harness-map-data');
        return JSON.parse(el ? el.textContent : '{}');
      }

      function lerStorage(chave, padrao) {
        try {
          var v = window.localStorage.getItem(chave);
          return v ? JSON.parse(v) : padrao;
        } catch (_e) {
          return padrao;
        }
      }

      function salvarStorage(chave, valor) {
        try {
          window.localStorage.setItem(chave, JSON.stringify(valor));
        } catch (_e) {}
      }

      function calcularLayoutInicial(dados) {
        var blocos = dados.blocos || [];
        var pecas = dados.pecas || [];
        var salvo = lerStorage('noto-harness-layout-v1', null);
        var cols = 3;
        var larguraGrupo = 460;
        var gapX = 36;
        var gapY = 34;

        var pecasPorBloco = {};
        blocos.forEach(function (b) { pecasPorBloco[b.id] = []; });
        pecas.forEach(function (p) {
          if (!pecasPorBloco[p.bloco]) pecasPorBloco[p.bloco] = [];
          pecasPorBloco[p.bloco].push(p);
        });

        var alturaLinha = [0, 0, 0];
        var gruposMeta = blocos.map(function (b, idx) {
          var col = idx % cols;
          var row = Math.floor(idx / cols);
          var qtd = (pecasPorBloco[b.id] || []).length;
          var subCols = 2;
          var subRows = Math.max(1, Math.ceil(qtd / subCols));
          var alt = 58 + subRows * 56;
          if (alt > (alturaLinha[row] || 0)) alturaLinha[row] = alt;
          return { bloco: b, col: col, row: row, alt: alt };
        });

        var yOffsets = [20];
        for (var r = 1; r < alturaLinha.length; r++) {
          yOffsets[r] = yOffsets[r - 1] + (alturaLinha[r - 1] || 220) + gapY;
        }

        var nodes = [];
        gruposMeta.forEach(function (gm) {
          var gx = 20 + gm.col * (larguraGrupo + gapX);
          var gy = yOffsets[gm.row] || 20;
          var posGrupo = (salvo && salvo.pos && salvo.pos[gm.bloco.id]) || { x: gx, y: gy };
          nodes.push({
            id: gm.bloco.id,
            type: 'blocoNode',
            position: posGrupo,
            style: { width: larguraGrupo, height: gm.alt },
            data: { bloco: gm.bloco }
          });

          var lista = pecasPorBloco[gm.bloco.id] || [];
          lista.forEach(function (p, i) {
            var pCol = i % 2;
            var pRow = Math.floor(i / 2);
            var px = 16 + pCol * 218;
            var py = 44 + pRow * 54;
            var salvoP = salvo && salvo.pos && salvo.pos[p.id];
            var parentSalvo = salvo && salvo.parent && salvo.parent[p.id];
            nodes.push({
              id: p.id,
              type: 'pecaNode',
              parentNode: parentSalvo || gm.bloco.id,
              position: salvoP || { x: px, y: py },
              data: { peca: p }
            });
          });
        });

        var edges = (dados.ligacoes || []).map(function (l, i) {
          return {
            id: 'e-' + l.de + '-' + l.para + '-' + i,
            source: l.de,
            target: l.para,
            label: l.rotulo || '',
            type: 'smoothstep',
            style: { stroke: 'var(--edge)', strokeWidth: 1 },
            labelStyle: { fontSize: 10, fill: 'var(--muted)' },
            labelBgStyle: { fill: 'var(--bg)', fillOpacity: 0.85 },
            markerEnd: { type: MarkerType.ArrowClosed, width: 14, height: 14, color: 'var(--edge)' }
          };
        });

        if (salvo && Array.isArray(salvo.customEdges)) {
          edges = edges.concat(salvo.customEdges);
        }
        return { nodes: nodes, edges: edges };
      }

      function renderizarLinhaCodigo(linha, idx, primeiraLinha) {
        var partes = [];
        var regex = /(\\{\\{[A-Za-z0-9_.]+\\}\\}|\\$\\{[A-Za-z0-9_.?()\\[\\]]+\\}|▮▮▮)/g;
        var ultimo = 0;
        var m;
        while ((m = regex.exec(linha)) !== null) {
          if (m.index > ultimo) partes.push(linha.slice(ultimo, m.index));
          var tok = m[0];
          partes.push(
            h(
              'span',
              { key: idx + '-' + m.index, className: tok === '▮▮▮' ? 'tok-red' : 'tok-var' },
              tok
            )
          );
          ultimo = m.index + tok.length;
        }
        if (ultimo < linha.length) partes.push(linha.slice(ultimo));
        return h(
          'div',
          { key: idx, className: 'code-line' },
          h('span', { className: 'code-ln' }, String(primeiraLinha + idx)),
          h('span', null, partes.length ? partes : ' ')
        );
      }

      function BlocoNode(props) {
        var b = props.data.bloco;
        var aoVivo = props.data.aoVivo;
        var stats = props.data.stats;
        var bg = COR_BLOCO_FUNDO[b.cor] || COR_BLOCO_FUNDO.cinza;
        return h(
          'div',
          { className: 'bloco-node', style: { background: bg } },
          h(
            'div',
            { className: 'bloco-titulo' },
            h('span', null, b.nome),
            aoVivo && stats ? h('span', null, stats.acoes + (stats.acoes === 1 ? ' ação' : ' ações')) : null
          ),
          aoVivo && stats && stats.ultima
            ? h('div', { className: 'bloco-sub' }, stats.ultima)
            : null
        );
      }

      function PecaNode(props) {
        var p = props.data.peca;
        var selec = props.data.selecionada;
        var esmaecida = props.data.esmaecida;
        var aoVivo = props.data.aoVivo;
        var estadoLive = props.data.estadoLive;
        var cls = 'peca-node';
        if (selec) cls += ' selecionada';
        if (esmaecida) cls += ' esmaecida';
        if (aoVivo && estadoLive) {
          if (estadoLive.rodando) cls += ' executando';
          else if (estadoLive.ultimoStatus === 'erro') cls += ' erro';
          else if (estadoLive.vezes > 0) cls += ' sucesso';
        }
        var corDot = COR_TIPO_PECA[p.tipo] || '#94a3b8';
        return h(
          'div',
          {
            className: cls,
            tabIndex: 0,
            role: 'button',
            onKeyDown: function (e) {
              if (e.key === 'Enter' && props.data.aoAbrir) props.data.aoAbrir(p.id);
            }
          },
          h(Handle, { type: 'target', position: Position.Left, style: { width: 6, height: 6, background: 'var(--border)' } }),
          h('span', { className: 'dot', style: { background: corDot } }),
          h('span', { className: 'peca-nome', title: p.nome }, p.nome),
          aoVivo && estadoLive && estadoLive.vezes > 0
            ? h(
                'span',
                { className: 'peca-meta' },
                (estadoLive.ultimoStatus === 'erro' ? '! ' : estadoLive.rodando ? '… ' : '✓ ') +
                  (estadoLive.duracaoMs != null ? estadoLive.duracaoMs + 'ms ' : '') +
                  '×' +
                  estadoLive.vezes
              )
            : null,
          h(Handle, { type: 'source', position: Position.Right, style: { width: 6, height: 6, background: 'var(--border)' } })
        );
      }

      var NODE_TYPES = { blocoNode: BlocoNode, pecaNode: PecaNode };

      function BlocoCampoJson(props) {
        var [aberto, setAberto] = useState(false);
        return h(
          'div',
          { style: { marginTop: 4 } },
          h(
            'button',
            {
              className: 'ctrl',
              style: { fontSize: 11, padding: '2px 6px' },
              onClick: function () { setAberto(!aberto); }
            },
            (aberto ? '▾ ' : '▸ ') + props.rotulo
          ),
          aberto
            ? h(
                'pre',
                { style: { margin: '4px 0 0', whiteSpace: 'pre-wrap', wordBreak: 'break-word', color: 'var(--text)' } },
                JSON.stringify(props.valor, null, 2)
              )
            : null
        );
      }

      function App() {
        var [dados, setDados] = useState(carregarDadosEmbutidos);
        var [tema, setTema] = useState(function () { return lerStorage('noto-harness-tema', 'dark'); });
        var [modo, setModo] = useState('mapa');
        var [busca, setBusca] = useState('');
        var [filtroBloco, setFiltroBloco] = useState('');
        var [pecaSelecionadaId, setPecaSelecionadaId] = useState(null);
        var [itemAbertoIdx, setItemAbertoIdx] = useState(null);
        var [copiadoKey, setCopiadoKey] = useState('');
        var [mostrarPendencias, setMostrarPendencias] = useState(false);
        var [desatualizados, setDesatualizados] = useState({});
        var [commitRuntime, setCommitRuntime] = useState(null);

        // Estado Ao vivo
        var [sseConectado, setSseConectado] = useState(false);
        var [execucoes, setExecucoes] = useState([]);
        var [execucaoAtivaId, setExecucaoAtivaId] = useState('');
        var [eventosExecucao, setEventosExecucao] = useState([]);
        var [seguirAoVivo, setSeguirAoVivo] = useState(true);
        var [pausado, setPausado] = useState(false);
        var [velocidadeReplay, setVelocidadeReplay] = useState(1);
        var [replayLimite, setReplayLimite] = useState(null);
        var [filtroPecaAoVivo, setFiltroPecaAoVivo] = useState('');
        var [eventoExpandidoId, setEventoExpandidoId] = useState('');
        var [arestasAnimadas, setArestasAnimadas] = useState({});
        var [edgeSelecionadaId, setEdgeSelecionadaId] = useState(null);

        var inicial = useMemo(function () { return calcularLayoutInicial(dados); }, [dados]);
        var [nodes, setNodes] = useState(inicial.nodes);
        var [edges, setEdges] = useState(inicial.edges);
        var timelineRef = useRef(null);
        var replayTimerRef = useRef(null);

        useEffect(function () {
          document.documentElement.setAttribute('data-theme', tema);
          salvarStorage('noto-harness-tema', tema);
        }, [tema]);

        useEffect(function () {
          function aoTecla(e) {
            if (e.key === 'Escape') {
              setPecaSelecionadaId(null);
              setItemAbertoIdx(null);
              setMostrarPendencias(false);
            }
          }
          window.addEventListener('keydown', aoTecla);
          return function () { window.removeEventListener('keydown', aoTecla); };
        }, []);

        // Busca status opcional /estado + /execucoes se servido pelo coletor HTTP
        useEffect(function () {
          var cancelado = false;
          if (window.location.protocol === 'file:') return;
          fetch('/estado')
            .then(function (r) { return r.ok ? r.json() : null; })
            .then(function (est) {
              if (cancelado || !est) return;
              if (est.commitAtual) setCommitRuntime(est.commitAtual);
              if (Array.isArray(est.itensDesatualizados)) {
                var mapaDes = {};
                est.itensDesatualizados.forEach(function (k) { mapaDes[k] = true; });
                setDesatualizados(mapaDes);
              }
            })
            .catch(function () {});

          fetch('/execucoes')
            .then(function (r) { return r.ok ? r.json() : null; })
            .then(function (lista) {
              if (cancelado || !Array.isArray(lista)) return;
              setExecucoes(lista);
              if (lista.length > 0 && !execucaoAtivaId) {
                setExecucaoAtivaId(lista[0].execucao);
              }
            })
            .catch(function () {});
          return function () { cancelado = true; };
        }, []);

        useEffect(function () {
          if (!execucaoAtivaId || window.location.protocol === 'file:') return;
          var cancelado = false;
          fetch('/execucoes/' + encodeURIComponent(execucaoAtivaId))
            .then(function (r) { return r.ok ? r.json() : null; })
            .then(function (evs) {
              if (!cancelado && Array.isArray(evs)) {
                setEventosExecucao(evs);
                setReplayLimite(null);
              }
            })
            .catch(function () {});
          return function () { cancelado = true; };
        }, [execucaoAtivaId]);

        useEffect(function () {
          if (window.location.protocol === 'file:') return;
          var es = new EventSource('/eventos');
          es.onopen = function () { setSseConectado(true); };
          es.onerror = function () { setSseConectado(false); };
          es.onmessage = function (msg) {
            try {
              var ev = JSON.parse(msg.data);
              if (!ev || !ev.execucao) return;
              setExecucoes(function (prev) {
                var existe = prev.some(function (x) { return x.execucao === ev.execucao; });
                if (existe) {
                  return prev.map(function (x) {
                    return x.execucao === ev.execucao ? { execucao: ev.execucao, emExecucao: true, ultimoTs: ev.ts } : x;
                  });
                }
                return [{ execucao: ev.execucao, emExecucao: true, ultimoTs: ev.ts }].concat(prev).slice(0, 200);
              });
              setExecucaoAtivaId(function (atual) {
                if (!atual) return ev.execucao;
                return atual;
              });
              if (!pausado) {
                setEventosExecucao(function (prev) {
                  if (execucaoAtivaId && ev.execucao !== execucaoAtivaId) return prev;
                  if (prev.some(function (x) { return x.id === ev.id; })) return prev;
                  return prev.concat([ev]);
                });
                if (ev.de && ev.pecaId) {
                  var keyAresta = ev.de + '->' + ev.pecaId;
                  setArestasAnimadas(function (prev) {
                    var n = Object.assign({}, prev);
                    n[keyAresta] = Date.now() + 1500;
                    return n;
                  });
                  setTimeout(function () {
                    setArestasAnimadas(function (prev) {
                      var n = Object.assign({}, prev);
                      delete n[keyAresta];
                      return n;
                    });
                  }, 1550);
                }
              }
            } catch (_e) {}
          };
          return function () { es.close(); };
        }, [pausado, execucaoAtivaId]);

        useEffect(function () {
          if (seguirAoVivo && timelineRef.current && modo === 'ao-vivo') {
            timelineRef.current.scrollTop = timelineRef.current.scrollHeight;
          }
        }, [eventosExecucao.length, seguirAoVivo, modo, replayLimite]);

        var eventosVisiveis = useMemo(function () {
          var base = replayLimite != null ? eventosExecucao.slice(0, replayLimite) : eventosExecucao;
          if (!filtroPecaAoVivo) return base;
          return base.filter(function (ev) { return ev.pecaId === filtroPecaAoVivo; });
        }, [eventosExecucao, replayLimite, filtroPecaAoVivo]);

        var estadoPorPeca = useMemo(function () {
          var map = {};
          var fonte = replayLimite != null ? eventosExecucao.slice(0, replayLimite) : eventosExecucao;
          fonte.forEach(function (ev) {
            if (!map[ev.pecaId]) map[ev.pecaId] = { vezes: 0, rodando: false, ultimoStatus: null, duracaoMs: null, pecaDe: null };
            var st = map[ev.pecaId];
            if (ev.tipo === 'inicio') {
              st.rodando = true;
              st.vezes += 1;
            } else {
              st.rodando = false;
              st.ultimoStatus = ev.tipo === 'erro' ? 'erro' : 'ok';
              if (ev.duracaoMs != null) st.duracaoMs = ev.duracaoMs;
              if (ev.tipo !== 'fim' && st.vezes === 0) st.vezes = 1;
            }
          });
          return map;
        }, [eventosExecucao, replayLimite]);

        var mapaPeca = useMemo(function () {
          var m = {};
          (dados.pecas || []).forEach(function (p) { m[p.id] = p; });
          return m;
        }, [dados]);

        var mapaBloco = useMemo(function () {
          var m = {};
          (dados.blocos || []).forEach(function (b) { m[b.id] = b; });
          return m;
        }, [dados]);

        var pecasForaDoMapa = useMemo(function () {
          var fora = [];
          var vistos = {};
          eventosVisiveis.forEach(function (ev) {
            if (!mapaPeca[ev.pecaId] && !vistos[ev.pecaId]) {
              vistos[ev.pecaId] = true;
              fora.push(ev.pecaId);
            }
          });
          return fora;
        }, [eventosVisiveis, mapaPeca]);

        var statsPorBloco = useMemo(function () {
          var st = {};
          eventosVisiveis.forEach(function (ev) {
            var p = mapaPeca[ev.pecaId];
            var bId = p ? p.bloco : 'fora-do-mapa';
            if (!st[bId]) st[bId] = { acoes: 0, ultima: '' };
            st[bId].acoes += 1;
            st[bId].ultima = (p ? p.nome : ev.pecaId) + ' (' + ev.tipo + ')';
          });
          return st;
        }, [eventosVisiveis, mapaPeca]);

        var arestasPercorridas = useMemo(function () {
          var m = {};
          eventosVisiveis.forEach(function (ev) {
            if (ev.de && ev.pecaId) m[ev.de + '->' + ev.pecaId] = true;
          });
          return m;
        }, [eventosVisiveis]);

        var nosDecorados = useMemo(function () {
          var q = busca.trim().toLowerCase();
          var base = nodes.map(function (n) {
            if (n.type === 'blocoNode') {
              return Object.assign({}, n, {
                data: { bloco: n.data.bloco, aoVivo: modo === 'ao-vivo', stats: statsPorBloco[n.id] }
              });
            }
            var p = n.data.peca;
            var bateBusca = !q || p.nome.toLowerCase().includes(q) || p.id.toLowerCase().includes(q);
            var bateBloco = !filtroBloco || p.bloco === filtroBloco;
            return Object.assign({}, n, {
              data: {
                peca: p,
                selecionada: pecaSelecionadaId === p.id || (modo === 'ao-vivo' && filtroPecaAoVivo === p.id),
                esmaecida: !(bateBusca && bateBloco),
                aoVivo: modo === 'ao-vivo',
                estadoLive: estadoPorPeca[p.id],
                aoAbrir: function (id) {
                  setPecaSelecionadaId(id);
                  setItemAbertoIdx(null);
                }
              }
            });
          });

          if (modo === 'ao-vivo' && pecasForaDoMapa.length > 0) {
            base.push({
              id: 'fora-do-mapa',
              type: 'blocoNode',
              position: { x: 20, y: 880 },
              style: { width: 460, height: 60 + pecasForaDoMapa.length * 52 },
              data: {
                bloco: { id: 'fora-do-mapa', nome: 'Fora do mapa (aviso: mapa desatualizado)', cor: 'vermelho' },
                aoVivo: true,
                stats: statsPorBloco['fora-do-mapa']
              }
            });
            pecasForaDoMapa.forEach(function (fid, idx) {
              base.push({
                id: fid,
                type: 'pecaNode',
                parentNode: 'fora-do-mapa',
                position: { x: 16 + (idx % 2) * 218, y: 44 + Math.floor(idx / 2) * 52 },
                data: {
                  peca: { id: fid, nome: fid, tipo: 'humano', bloco: 'fora-do-mapa' },
                  selecionada: filtroPecaAoVivo === fid,
                  esmaecida: false,
                  aoVivo: true,
                  estadoLive: estadoPorPeca[fid]
                }
              });
            });
          }
          return base;
        }, [nodes, busca, filtroBloco, pecaSelecionadaId, modo, statsPorBloco, estadoPorPeca, filtroPecaAoVivo, pecasForaDoMapa]);

        var arestasDecoradas = useMemo(function () {
          return edges.map(function (e) {
            var k = e.source + '->' + e.target;
            var animada = modo === 'ao-vivo' && Boolean(arestasAnimadas[k]);
            var percorrida = modo === 'ao-vivo' && Boolean(arestasPercorridas[k]);
            var cor = e.id === edgeSelecionadaId ? 'var(--accent)' : animada ? '#38bdf8' : percorrida ? '#22c55e' : 'var(--edge)';
            return Object.assign({}, e, {
              animated: animada,
              style: { stroke: cor, strokeWidth: e.id === edgeSelecionadaId ? 2 : 1 },
              markerEnd: { type: MarkerType.ArrowClosed, width: 14, height: 14, color: cor }
            });
          });
        }, [edges, modo, arestasAnimadas, arestasPercorridas, edgeSelecionadaId]);

        var aoMudarNodes = useCallback(function (changes) {
          setNodes(function (nds) { return applyNodeChanges(changes, nds); });
        }, []);

        var aoMudarEdges = useCallback(function (changes) {
          setEdges(function (eds) { return applyEdgeChanges(changes, eds); });
        }, []);

        var aoPararArraste = useCallback(function (_ev, node) {
          setNodes(function (atual) {
            var salvo = lerStorage('noto-harness-layout-v1', { pos: {}, parent: {}, customEdges: [] });
            salvo.pos = salvo.pos || {};
            salvo.parent = salvo.parent || {};
            if (node.type === 'pecaNode') {
              var grupoAtual = atual.find(function (n) { return n.id === node.parentNode; });
              var absX = node.position.x + (grupoAtual ? grupoAtual.position.x : 0);
              var absY = node.position.y + (grupoAtual ? grupoAtual.position.y : 0);
              var novoGrupo = atual.find(function (g) {
                return g.type === 'blocoNode' &&
                  absX >= g.position.x && absX <= g.position.x + (g.style?.width || 460) &&
                  absY >= g.position.y && absY <= g.position.y + (g.style?.height || 220);
              });
              if (novoGrupo && novoGrupo.id !== node.parentNode) {
                var novaRel = { x: absX - novoGrupo.position.x, y: absY - novoGrupo.position.y };
                salvo.parent[node.id] = novoGrupo.id;
                salvo.pos[node.id] = novaRel;
                salvarStorage('noto-harness-layout-v1', salvo);
                return atual.map(function (n) {
                  return n.id === node.id ? Object.assign({}, n, { parentNode: novoGrupo.id, position: novaRel }) : n;
                });
              }
            }
            salvo.pos[node.id] = node.position;
            salvarStorage('noto-harness-layout-v1', salvo);
            return atual;
          });
        }, []);

        var aoConectar = useCallback(function (params) {
          var nova = Object.assign({}, params, {
            id: 'e-custom-' + Date.now(),
            type: 'smoothstep',
            style: { stroke: 'var(--edge)', strokeWidth: 1 },
            markerEnd: { type: MarkerType.ArrowClosed, width: 14, height: 14, color: 'var(--edge)' }
          });
          setEdges(function (eds) {
            var prox = addEdge(nova, eds);
            var salvo = lerStorage('noto-harness-layout-v1', { pos: {}, parent: {}, customEdges: [] });
            salvo.customEdges = (salvo.customEdges || []).concat([nova]);
            salvarStorage('noto-harness-layout-v1', salvo);
            return prox;
          });
        }, []);

        function copiarTexto(texto, key) {
          var finalizar = function () {
            setCopiadoKey(key);
            setTimeout(function () { setCopiadoKey(''); }, 1600);
          };
          if (navigator.clipboard && navigator.clipboard.writeText) {
            navigator.clipboard.writeText(texto).then(finalizar).catch(function () {
              fallbackSelecao(texto);
              finalizar();
            });
            return;
          }
          fallbackSelecao(texto);
          finalizar();
        }

        function fallbackSelecao(texto) {
          var ta = document.createElement('textarea');
          ta.value = texto;
          ta.style.position = 'fixed';
          ta.style.opacity = '0';
          document.body.appendChild(ta);
          ta.select();
          try { document.execCommand('copy'); } catch (_e) {}
          document.body.removeChild(ta);
        }

        function iniciarReplay() {
          if (replayTimerRef.current) clearInterval(replayTimerRef.current);
          if (!eventosExecucao.length) return;
          setReplayLimite(1);
          var passo = 1;
          replayTimerRef.current = setInterval(function () {
            passo += 1;
            if (passo >= eventosExecucao.length) {
              setReplayLimite(null);
              clearInterval(replayTimerRef.current);
              return;
            }
            setReplayLimite(passo);
          }, Math.max(90, Math.round(520 / velocidadeReplay)));
        }

        function exportarExecucaoJson() {
          var blob = new Blob([JSON.stringify(eventosExecucao, null, 2)], { type: 'application/json' });
          var url = URL.createObjectURL(blob);
          var a = document.createElement('a');
          a.href = url;
          a.download = (execucaoAtivaId || 'execucao') + '.json';
          a.click();
          URL.revokeObjectURL(url);
        }

        var pecaAtiva = pecaSelecionadaId ? mapaPeca[pecaSelecionadaId] : null;
        var mapaDesatualizado = commitRuntime && dados.commit && commitRuntime !== dados.commit;

        // Agrupa linha do tempo: Turno -> Bloco -> eventos
        var timelinePorTurno = useMemo(function () {
          var turnos = {};
          eventosVisiveis.forEach(function (ev) {
            var tKey = 'Turno ' + (ev.turno || 1);
            if (!turnos[tKey]) turnos[tKey] = {};
            var p = mapaPeca[ev.pecaId];
            var bNome = p && mapaBloco[p.bloco] ? mapaBloco[p.bloco].nome : 'Fora do mapa';
            if (!turnos[tKey][bNome]) turnos[tKey][bNome] = [];
            turnos[tKey][bNome].push(ev);
          });
          return turnos;
        }, [eventosVisiveis, mapaPeca, mapaBloco]);

        return h(
          'div',
          { className: 'app-shell' },
          h(
            'header',
            { className: 'topbar' },
            h('span', { className: 'brand', title: dados.harness?.nome }, dados.harness?.nome || 'Mapa do Harness'),
            h(
              'div',
              { className: 'seg', role: 'tablist' },
              h('button', { className: modo === 'mapa' ? 'ativo' : '', onClick: function () { setModo('mapa'); } }, 'Mapa'),
              h('button', { className: modo === 'ao-vivo' ? 'ativo' : '', onClick: function () { setModo('ao-vivo'); } }, 'Ao vivo')
            ),
            modo === 'mapa'
              ? h('input', {
                  className: 'ctrl',
                  type: 'search',
                  placeholder: 'Buscar peça...',
                  value: busca,
                  onChange: function (e) { setBusca(e.target.value); },
                  style: { width: 145 }
                })
              : null,
            modo === 'mapa'
              ? h(
                  'select',
                  {
                    className: 'ctrl',
                    value: filtroBloco,
                    onChange: function (e) { setFiltroBloco(e.target.value); }
                  },
                  h('option', { value: '' }, 'Todos os blocos'),
                  (dados.blocos || []).map(function (b) {
                    return h('option', { key: b.id, value: b.id }, b.nome);
                  })
                )
              : null,
            modo === 'ao-vivo'
              ? h(
                  'span',
                  { className: 'pill-status' },
                  h('span', { className: 'dot', style: { background: sseConectado ? 'var(--ok)' : 'var(--err)' } }),
                  sseConectado ? 'Conectado' : 'Sem conexão'
                )
              : null,
            modo === 'ao-vivo'
              ? h(
                  'select',
                  {
                    className: 'ctrl',
                    value: execucaoAtivaId,
                    onChange: function (e) { setExecucaoAtivaId(e.target.value); setFiltroPecaAoVivo(''); }
                  },
                  execucoes.length === 0 ? h('option', { value: '' }, 'Sem execuções') : null,
                  execucoes.map(function (ex) {
                    return h(
                      'option',
                      { key: ex.execucao, value: ex.execucao },
                      ex.execucao + (ex.emExecucao ? ' (ao vivo)' : '')
                    );
                  })
                )
              : null,
            modo === 'ao-vivo'
              ? h(
                  'button',
                  { className: 'ctrl' + (pausado ? ' ativo' : ''), onClick: function () { setPausado(!pausado); } },
                  pausado ? 'Retomar' : 'Pausar'
                )
              : null,
            modo === 'ao-vivo'
              ? h('button', { className: 'ctrl', onClick: iniciarReplay }, 'Reproduzir')
              : null,
            modo === 'ao-vivo'
              ? h(
                  'select',
                  {
                    className: 'ctrl',
                    value: String(velocidadeReplay),
                    onChange: function (e) { setVelocidadeReplay(Number(e.target.value)); }
                  },
                  h('option', { value: '0.5' }, '0.5x'),
                  h('option', { value: '1' }, '1x'),
                  h('option', { value: '2' }, '2x'),
                  h('option', { value: '4' }, '4x')
                )
              : null,
            modo === 'ao-vivo'
              ? h(
                  'label',
                  { style: { display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 12, color: 'var(--muted)' } },
                  h('input', {
                    type: 'checkbox',
                    checked: seguirAoVivo,
                    onChange: function (e) { setSeguirAoVivo(e.target.checked); }
                  }),
                  'Seguir ao vivo'
                )
              : null,
            modo === 'ao-vivo'
              ? h('button', { className: 'ctrl', onClick: exportarExecucaoJson }, 'Exportar JSON')
              : null,
            h(
              'button',
              {
                className: 'ctrl' + (mostrarPendencias ? ' ativo' : ''),
                onClick: function () { setMostrarPendencias(!mostrarPendencias); }
              },
              'Pendências & Decisões (' + ((dados.pendencias || []).length + (dados.decisoes || []).length) + ')'
            ),
            h(
              'button',
              {
                className: 'ctrl',
                onClick: function () { setTema(tema === 'dark' ? 'light' : 'dark'); }
              },
              tema === 'dark' ? 'Tema Claro' : 'Tema Escuro'
            )
          ),
          mapaDesatualizado || Object.keys(desatualizados).length > 0
            ? h(
                'div',
                { className: 'banner-aviso' },
                h(
                  'span',
                  null,
                  'Mapa desatualizado: ' +
                    (mapaDesatualizado ? 'commit atual (' + commitRuntime + ') difere do mapa (' + dados.commit + '). ' : '') +
                    (Object.keys(desatualizados).length > 0 ? Object.keys(desatualizados).length + ' item(ns) com código alterado.' : '')
                ),
                h('code', null, 'node scripts/atualizar-mapa.mjs')
              )
            : null,
          h(
            'div',
            { className: 'main-grid' },
            h(
              'div',
              { className: 'canvas-pane' },
              h(
                ReactFlowComp,
                {
                  nodes: nosDecorados,
                  edges: arestasDecoradas,
                  nodeTypes: NODE_TYPES,
                  onNodesChange: aoMudarNodes,
                  onEdgesChange: aoMudarEdges,
                  onNodeDragStop: aoPararArraste,
                  onConnect: aoConectar,
                  onEdgeClick: function (_ev, edge) { setEdgeSelecionadaId(edge.id); },
                  onNodeClick: function (_ev, node) {
                    if (node.type === 'pecaNode') {
                      if (modo === 'ao-vivo') {
                        setFiltroPecaAoVivo(function (cur) { return cur === node.id ? '' : node.id; });
                      } else {
                        setPecaSelecionadaId(node.id);
                        setItemAbertoIdx(null);
                      }
                    }
                  },
                  fitView: true,
                  minZoom: 0.25,
                  maxZoom: 1.8
                },
                h(Background, { gap: 20, size: 1, color: 'var(--border)' }),
                h(Controls, null)
              )
            ),
            modo === 'mapa' && pecaAtiva
              ? h(
                  'aside',
                  { className: 'side-pane' },
                  h(
                    'div',
                    {
                      style: {
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                        padding: '10px 12px',
                        borderBottom: '1px solid var(--border)'
                      }
                    },
                    h(
                      'div',
                      null,
                      h('div', { style: { fontSize: 15, fontWeight: 700 } }, pecaAtiva.nome),
                      h(
                        'div',
                        { style: { fontSize: 11, color: 'var(--muted)' } },
                        (mapaBloco[pecaAtiva.bloco]?.nome || pecaAtiva.bloco) + ' · ' + pecaAtiva.tipo
                      )
                    ),
                    h(
                      'button',
                      { className: 'ctrl', onClick: function () { setPecaSelecionadaId(null); } },
                      'Fechar'
                    )
                  ),
                  h(
                    'div',
                    { className: 'side-scroll' },
                    h(
                      'div',
                      { className: 'kv-box' },
                      h('div', null, h('strong', null, 'Para que serve'), h('div', null, pecaAtiva.paraQueServe)),
                      h('div', { className: 'kv-row' }, h('strong', null, 'Entra:'), pecaAtiva.entra),
                      h('div', { className: 'kv-row' }, h('strong', null, 'Sai:'), pecaAtiva.sai),
                      h('div', { className: 'kv-row' }, h('strong', null, 'Se falhar:'), pecaAtiva.seFalhar)
                    ),
                    h('div', { style: { fontSize: 11, fontWeight: 700, color: 'var(--muted)', marginBottom: 6, textTransform: 'uppercase' } }, 'Itens'),
                    (pecaAtiva.itens || []).map(function (it, idx) {
                      var aberto = itemAbertoIdx === idx;
                      var linhasTxt = (it.conteudo || '').split(/\\r?\\n/);
                      var primeiraLinha = it.primeiraLinha || it.linhas?.[0] || 1;
                      var itemKey = pecaAtiva.id + ':' + it.arquivo + ':' + idx;
                      var itemVelho = Boolean(desatualizados[itemKey]);
                      return h(
                        'div',
                        { key: itemKey, className: 'item-card' },
                        h(
                          'button',
                          {
                            className: 'item-head',
                            onClick: function () { setItemAbertoIdx(aberto ? null : idx); }
                          },
                          h('span', { className: 'badge-tipo' }, ROTULO_TIPO_ITEM[it.tipo] || it.tipo),
                          h('span', { style: { flex: 1, fontWeight: 600 } }, it.titulo + (itemVelho ? ' ⚠' : '')),
                          h(
                            'span',
                            { style: { fontSize: 11, color: 'var(--muted)', fontFamily: "'IBM Plex Mono', monospace" } },
                            it.arquivo + ':' + (it.linhas ? it.linhas[0] + '-' + it.linhas[1] : '')
                          )
                        ),
                        aberto
                          ? h(
                              'div',
                              null,
                              h(
                                'div',
                                {
                                  style: {
                                    padding: '6px 10px',
                                    fontSize: 12,
                                    color: 'var(--muted)',
                                    borderTop: '1px solid var(--border)',
                                    display: 'flex',
                                    justifyContent: 'space-between',
                                    alignItems: 'center',
                                    gap: 8,
                                    flexWrap: 'wrap'
                                  }
                                },
                                h('span', null, it.explicacao || ''),
                                it.tipo === 'prompt'
                                  ? h('span', { style: { fontSize: 11 } }, String((it.conteudo || '').length) + ' chars')
                                  : null,
                                h(
                                  'button',
                                  {
                                    className: 'ctrl',
                                    onClick: function () { copiarTexto(it.conteudo || '', itemKey); }
                                  },
                                  copiadoKey === itemKey ? 'Copiado!' : 'Copiar'
                                )
                              ),
                              h(
                                'div',
                                { className: 'code-box' },
                                linhasTxt.map(function (ln, li) { return renderizarLinhaCodigo(ln, li, primeiraLinha); })
                              )
                            )
                          : null
                      );
                    })
                  )
                )
              : null,
            modo === 'ao-vivo'
              ? h(
                  'aside',
                  { className: 'side-pane' },
                  h(
                    'div',
                    {
                      style: {
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                        padding: '10px 12px',
                        borderBottom: '1px solid var(--border)'
                      }
                    },
                    h('strong', { style: { fontSize: 13 } }, 'Linha do tempo'),
                    filtroPecaAoVivo
                      ? h(
                          'button',
                          { className: 'ctrl', onClick: function () { setFiltroPecaAoVivo(''); } },
                          'Limpar filtro (' + (mapaPeca[filtroPecaAoVivo]?.nome || filtroPecaAoVivo) + ')'
                        )
                      : h('span', { style: { fontSize: 11, color: 'var(--muted)' } }, eventosVisiveis.length + ' evento(s)')
                  ),
                  h(
                    'div',
                    { className: 'side-scroll', ref: timelineRef },
                    Object.keys(timelinePorTurno).length === 0
                      ? h(
                          'div',
                          { style: { color: 'var(--muted)', fontSize: 12, padding: 12 } },
                          'Aguardando eventos ao vivo do harness ou selecione uma execução acima.'
                        )
                      : Object.keys(timelinePorTurno).map(function (tNome) {
                          var porBloco = timelinePorTurno[tNome];
                          return h(
                            'div',
                            { key: tNome, className: 'timeline-turn' },
                            h('div', { className: 'timeline-turn-head' }, h('span', null, tNome)),
                            Object.keys(porBloco).map(function (bNome) {
                              var listaEv = porBloco[bNome];
                              return h(
                                'div',
                                { key: tNome + ':' + bNome, className: 'timeline-bloco' },
                                h('div', { className: 'timeline-bloco-title' }, bNome),
                                listaEv.map(function (ev) {
                                  var exp = eventoExpandidoId === ev.id;
                                  var p = mapaPeca[ev.pecaId];
                                  var foraMapa = !p;
                                  return h(
                                    'div',
                                    { key: ev.id, className: 'ev-row' + (ev.tipo === 'erro' ? ' ev-erro' : '') },
                                    h(
                                      'button',
                                      {
                                        className: 'ev-head',
                                        onClick: function () { setEventoExpandidoId(exp ? '' : ev.id); }
                                      },
                                      h('span', {
                                        className: 'dot',
                                        style: {
                                          background:
                                            ev.tipo === 'erro'
                                              ? 'var(--err)'
                                              : ev.tipo === 'inicio'
                                                ? 'var(--accent)'
                                                : 'var(--ok)'
                                        }
                                      }),
                                      h('span', { style: { fontSize: 10, color: 'var(--muted)' } }, (ev.ts || '').slice(11, 19)),
                                      h('span', { style: { flex: 1, fontWeight: 600 } }, (p ? p.nome : ev.pecaId) + (foraMapa ? ' (Fora do mapa)' : '')),
                                      h('span', { style: { fontSize: 10, color: 'var(--muted)' } }, ev.tipo),
                                      ev.duracaoMs != null
                                        ? h('span', { style: { fontSize: 10, color: 'var(--muted)' } }, ev.duracaoMs + 'ms')
                                        : null
                                    ),
                                    exp
                                      ? h(
                                          'div',
                                          { className: 'ev-body' },
                                          ev.erro ? h('div', { style: { color: 'var(--redacted-text)' } }, 'Erro: ' + ev.erro) : null,
                                          ev.truncado ? h('div', { style: { color: 'var(--var-text)' } }, 'Payload truncado (> 8 KB)') : null,
                                          ev.entrada !== undefined ? h(BlocoCampoJson, { rotulo: 'entrada', valor: ev.entrada }) : null,
                                          ev.saida !== undefined ? h(BlocoCampoJson, { rotulo: 'saida', valor: ev.saida }) : null,
                                          ev.tokens !== undefined ? h(BlocoCampoJson, { rotulo: 'tokens', valor: ev.tokens }) : null
                                        )
                                      : null
                                  );
                                })
                              );
                            })
                          );
                        })
                  )
                )
              : null
          ),
          mostrarPendencias
            ? h(
                'section',
                { className: 'drawer-pendencias' },
                h('strong', null, 'Pendências'),
                h(
                  'ul',
                  { style: { margin: '4px 0 8px', paddingLeft: 18 } },
                  (dados.pendencias || []).map(function (p, i) { return h('li', { key: i }, p); })
                ),
                h('strong', null, 'Decisões registradas'),
                h(
                  'ul',
                  { style: { margin: '4px 0 0', paddingLeft: 18 } },
                  (dados.decisoes || []).map(function (d, i) { return h('li', { key: i }, d); })
                )
              )
            : null,
          h(
            'footer',
            { className: 'footer-bar' },
            h(
              'span',
              null,
              (dados.blocos || []).length + ' blocos · ' + (dados.pecas || []).length + ' peças · ' +
                (dados.redacoes || []).length + ' redação(ões)'
            ),
            h(
              'span',
              null,
              'geradoEm: ' + (dados.geradoEm || '-') + ' · commit: ' + (dados.commit || 'sem-git')
            )
          )
        );
      }

      ReactDOM.createRoot(document.getElementById('root')).render(h(App));
    })();
  </script>
</body>
</html>
`;
}
