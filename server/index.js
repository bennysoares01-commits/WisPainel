// WisPainel - servidor proprio (sem Firebase)
// Roda os bots separados por cliente e conversa com o app por API.
// Uso: OWNER_PASSWORD=sua-senha node index.js   (porta padrao 8787)
// Todo mundo faz cadastro/login com e-mail e senha; somente o
// OWNER_EMAIL tem acesso ao painel do dono.
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { spawn, execFile } = require('child_process');

const PORT = process.env.PORT || 8787;
const OWNER_EMAIL = (process.env.OWNER_EMAIL || 'benilsonmartins662@gmail.com').toLowerCase();
const OWNER_PASSWORD = process.env.OWNER_PASSWORD || '';
const DATA = path.join(__dirname, 'data.json');
const BOTS_DIR = path.join(__dirname, 'bots');
const CLIENTS_DIR = path.join(__dirname, 'clients');
fs.mkdirSync(BOTS_DIR, { recursive: true });
fs.mkdirSync(CLIENTS_DIR, { recursive: true });

let db = { price: 15.0, orders: [], events: [], users: [], sessions: [] };
try { db = JSON.parse(fs.readFileSync(DATA, 'utf8')); } catch (_) {}
if (!Array.isArray(db.orders)) db.orders = [];
if (!Array.isArray(db.events)) db.events = [];
if (!Array.isArray(db.users)) db.users = [];
if (!Array.isArray(db.sessions)) db.sessions = [];
if (db.price == null) db.price = 15.0;
const save = () => fs.writeFileSync(DATA, JSON.stringify(db, null, 2));
const logEvent = (type, detail) => {
  db.events.unshift({ type, detail, at: new Date().toISOString() });
  db.events = db.events.slice(0, 500); save();
};
const running = new Map(); // orderId -> child process
const normEmail = (e) => String(e || '').trim().toLowerCase();

// Um pedido por usuario+bot: versoes antigas criavam um pedido novo a
// cada entrada na tela do Pix, e liberar um nao liberava o outro.
// Mescla duplicados no melhor deles (rodando > liberado > conectado >
// com numero > mais recente) e apaga os restantes.
const orderKey = (o) => (o.userId || normEmail(o.email)) + '|' + o.bot;
function dedupeOrders() {
  const groups = new Map();
  for (const o of db.orders) {
    const k = orderKey(o);
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(o);
  }
  const score = (o) => (running.has(o.id) ? 100 : 0) + (o.released ? 10 : 0)
    + (o.connected ? 5 : 0) + (o.number ? 2 : 0);
  const kept = [];
  let removed = 0;
  for (const list of groups.values()) {
    list.sort((a, b) => score(b) - score(a)
      || String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
    const best = list[0];
    for (const dup of list.slice(1)) {
      if (dup.released && !best.released) { best.released = true; best.free = dup.free; }
      for (const f of ['number', 'ownerName', 'prefix', 'pairingCode']) {
        if (!best[f] && dup[f]) best[f] = dup[f];
      }
      removed++;
    }
    kept.push(best);
  }
  kept.sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
  db.orders = kept;
  if (removed) save();
  return removed;
}

// --- Contas: senha com hash scrypt (nunca texto puro) ---
function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(password, salt, 64).toString('hex');
  return salt + ':' + hash;
}
function checkPassword(password, stored) {
  const [salt, hash] = String(stored || '').split(':');
  if (!salt || !hash) return false;
  const calc = crypto.scryptSync(password, salt, 64);
  return crypto.timingSafeEqual(calc, Buffer.from(hash, 'hex'));
}
const isOwnerUser = (u) => !!u && normEmail(u.email) === OWNER_EMAIL;
function publicUser(u) { return { id: u.id, email: u.email, isOwner: isOwnerUser(u) }; }
function createSession(user) {
  const token = crypto.randomBytes(32).toString('hex');
  const tokenHash = crypto.createHash('sha256').update(token).digest('hex');
  db.sessions = db.sessions.filter(x => x.userId !== user.id);
  db.sessions.push({ tokenHash, userId: user.id, createdAt: new Date().toISOString() });
  save();
  return token;
}
function authUser(req) {
  const h = req.headers['authorization'] || '';
  const token = h.startsWith('Bearer ') ? h.slice(7) : '';
  if (!token) return null;
  const tokenHash = crypto.createHash('sha256').update(token).digest('hex');
  const sess = db.sessions.find(x => x.tokenHash === tokenHash);
  if (!sess) return null;
  return db.users.find(u => u.id === sess.userId) || null;
}
// Conta do dono: criada/atualizada a partir da senha definida no servidor
if (OWNER_PASSWORD) {
  let owner = db.users.find(u => normEmail(u.email) === OWNER_EMAIL);
  if (!owner) {
    owner = { id: crypto.randomBytes(6).toString('hex'), email: OWNER_EMAIL,
      passwordHash: hashPassword(OWNER_PASSWORD), createdAt: new Date().toISOString() };
    db.users.push(owner);
  } else if (!checkPassword(OWNER_PASSWORD, owner.passwordHash)) {
    owner.passwordHash = hashPassword(OWNER_PASSWORD);
  }
  save();
}

function botFolder(botName) {
  // server/bots/DustBot-md e server/bots/AckermanBot-md
  const p = path.join(BOTS_DIR, botName);
  return fs.existsSync(p) ? p : null;
}

// --- Integracao servidor -> bot ---
// Bugs corrigidos na v0.2.4:
// 1) A copia do cliente EXCLUIA node_modules e o bot nem abria
//    ("Cannot find module"). Agora as dependencias sao resolvidas
//    da pasta do bot via NODE_PATH, sem copiar a pasta gigante.
// 2) O codigo de pareamento vinha com cor ANSI colada
//    ("\x1b[32mXXXX-XXXX") e a regex com \b nao casava. Agora o
//    servidor tira o ANSI, junta pedacos de linha e captura o
//    marcador claro WISPAINEL_PAIRING_CODE=XXXX-XXXX.
// 3) A copia do cliente so era feita na primeira vez: tentativa
//    antiga quebrada ficava para sempre. Agora os arquivos do bot
//    sao atualizados a cada ligacao, preservando sessao e dados.
// 4) Numero/nome/prefixo escolhidos sao aplicados na copia do
//    cliente (config + database + variaveis de ambiente).
const stripAnsi = (t) => String(t).replace(/\x1b\[[0-9;]*m/g, '');
const logTails = new Map(); // orderId -> ultimas linhas do bot
const restartCounts = new Map();

const PRELOAD = `'use strict';
// WisPainel: ponte entre o bot e o servidor (injetado na copia do cliente).
// Nao muda comandos nem dados: so avisa o servidor do codigo de
// pareamento e da conexao, num formato claro de capturar.
const numero = String(process.env.WISPAINEL_NUMBER || '').replace(/\\D/g, '');
let codigoAvisado = false;
function avisarCodigo(codigo) {
  const limpo = String(codigo || '').replace(/[^A-Z0-9]/gi, '').toUpperCase();
  if (limpo.length !== 8 || codigoAvisado) return;
  codigoAvisado = true;
  process.stdout.write('\\nWISPAINEL_PAIRING_CODE=' +
    limpo.slice(0, 4) + '-' + limpo.slice(4) + '\\n');
}
// Se o proprio bot imprimir o codigo (com ou sem cor), reemite o marcador.
for (const metodo of ['log', 'error']) {
  const original = console[metodo].bind(console);
  console[metodo] = (...args) => {
    original(...args);
    try {
      const texto = args.map(String).join(' ')
        .replace(/\\x1b\\[[0-9;]*m/g, '');
      const m = texto.match(/([A-Z0-9]{4})-([A-Z0-9]{4})/i);
      if (m && /pareamento|pairing|codigo de conex/i.test(texto)) {
        avisarCodigo(m[1] + m[2]);
      }
    } catch (_) {}
  };
}
// Se o bot so mostrar QR (nao pedir codigo), pede o codigo pelo
// numero que a pessoa informou no app, depois de dar chance ao bot.
try {
  const Module = require('module');
  const loadOriginal = Module._load;
  Module._load = function (request, ...rest) {
    const mod = loadOriginal.call(this, request, ...rest);
    if (request === '@whiskeysockets/baileys' && mod && !mod.__wispainel) {
      const criarOriginal = mod.default || mod;
      if (typeof criarOriginal === 'function') {
        const criar = function (...args) {
          const sock = criarOriginal.apply(this, args);
          try {
            let pedido = false;
            sock.ev.on('connection.update', (u) => {
              if (u && u.connection === 'open') {
                process.stdout.write('\\nWISPAINEL_CONNECTED\\n');
              }
              if (u && u.qr && numero && !pedido && !codigoAvisado) {
                pedido = true;
                setTimeout(async () => {
                  if (codigoAvisado) return;
                  try { avisarCodigo(await sock.requestPairingCode(numero)); }
                  catch (e) {
                    process.stdout.write('\\nWISPAINEL_ERROR=' +
                      String((e && e.message) || e) + '\\n');
                  }
                }, 8000);
              }
            });
          } catch (_) {}
          return sock;
        };
        if (mod.default) mod.default = criar;
        try { mod.__wispainel = true; } catch (_) {}
      }
    }
    return mod;
  };
} catch (_) {}
`;

function applyClientConfig(dir, order) {
  const numero = String(order.number || '').replace(/\D/g, '');
  const nome = order.ownerName || 'Benny';
  const prefixo = order.prefix || '$';
  fs.writeFileSync(path.join(dir, 'wispainel.json'),
    JSON.stringify({ number: numero, ownerName: nome, prefix: prefixo,
      bot: order.bot }, null, 2));
  // Config do bot (DustBot: dono/config.js): troca so as chaves
  // conhecidas, sem tocar no resto do arquivo.
  const swaps = [
    [/(prefixo\s*:\s*)'[^']*'/, '$1' + JSON.stringify(prefixo)],
    [/(prefix\s*:\s*)'[^']*'/, '$1' + JSON.stringify(prefixo)],
    [/(donoNome\s*:\s*)'[^']*'/, '$1' + JSON.stringify(nome)],
    [/(nomeDono\s*:\s*)'[^']*'/, '$1' + JSON.stringify(nome)],
    [/(ownerName\s*:\s*)'[^']*'/, '$1' + JSON.stringify(nome)],
    [/(numeroBot\s*:\s*)'[^']*'/, '$1' + JSON.stringify(numero)],
    [/(botNumber\s*:\s*)'[^']*'/, '$1' + JSON.stringify(numero)],
  ];
  for (const rel of ['dono/config.js', 'config.js', 'dono/settings.js', 'settings.js']) {
    const f = path.join(dir, rel);
    if (!fs.existsSync(f)) continue;
    let txt = fs.readFileSync(f, 'utf8');
    for (const [re, rep] of swaps) txt = txt.replace(re, rep);
    fs.writeFileSync(f, txt);
  }
  // DustBot guarda prefixo tambem no database.json do cliente.
  const dbFile = path.join(dir, 'database.json');
  if (fs.existsSync(dbFile)) {
    try {
      const dados = JSON.parse(fs.readFileSync(dbFile, 'utf8'));
      dados.config = dados.config || {};
      dados.config.prefixo = prefixo;
      fs.writeFileSync(dbFile, JSON.stringify(dados, null, 2));
    } catch (_) {}
  }
}

function prepareClient(order) {
  const src = botFolder(order.bot);
  if (!src) throw new Error('Bot nao encontrado no servidor: ' + order.bot);
  const entry = ['index.js', 'main.js', 'bot.js']
    .find(f => fs.existsSync(path.join(src, f)));
  if (!entry) {
    throw new Error('O bot ' + order.bot + ' nao esta instalado no servidor ' +
      '(falta o index.js em server/bots/' + order.bot + ').');
  }
  const dir = path.join(CLIENTS_DIR, order.id);
  fs.mkdirSync(dir, { recursive: true });
  const preservar = new Set(['node_modules', 'qrCod', 'QrCode',
    'session_auth', 'auth_info_baileys', 'database.json',
    'wispainel.log', 'wispainel.json', 'wispainel-preload.js']);
  fs.cpSync(src, dir, { recursive: true, force: true,
    filter: (s) => !preservar.has(path.basename(s)) });
  applyClientConfig(dir, order);
  fs.writeFileSync(path.join(dir, 'wispainel-preload.js'), PRELOAD);
  // Dependencias: da pasta do bot, via NODE_PATH (sem copiar).
  let nodePath = process.env.NODE_PATH || '';
  if (fs.existsSync(path.join(src, 'node_modules'))) {
    nodePath = path.join(src, 'node_modules') +
      (nodePath ? path.delimiter + nodePath : '');
  } else if (!fs.existsSync(path.join(dir, 'node_modules'))) {
    let deps = [];
    try {
      deps = Object.keys(JSON.parse(fs.readFileSync(
        path.join(src, 'package.json'), 'utf8')).dependencies || {});
    } catch (_) {}
    if (deps.length) {
      throw new Error('Dependencias do ' + order.bot + ' nao instaladas no ' +
        'servidor. Rode: cd server/bots/' + order.bot +
        ' && npm install --no-bin-links');
    }
  }
  return { dir, entry, nodePath };
}

function startBot(order) {
  const atual = running.get(order.id);
  if (atual) return atual.child;
  const { dir, entry, nodePath } = prepareClient(order);
  order.lastError = null; save();
  const child = spawn('node', ['-r', './wispainel-preload.js', entry], {
    cwd: dir,
    env: { ...process.env, NODE_PATH: nodePath,
      WISPAINEL_NUMBER: order.number || '',
      WISPAINEL_OWNER_NAME: order.ownerName || 'Benny',
      WISPAINEL_PREFIX: order.prefix || '$',
      PAIRING_NUMBER: order.number || '' },
  });
  const info = { child, intentionalStop: false, startedAt: Date.now() };
  running.set(order.id, info);
  let resto = '';
  const onData = (buf) => {
    const texto = stripAnsi(buf.toString());
    try { fs.appendFileSync(path.join(dir, 'wispainel.log'), texto); } catch (_) {}
    resto += texto;
    const linhas = resto.split('\n');
    resto = linhas.pop();
    const tail = logTails.get(order.id) || [];
    for (const linha of linhas) {
      const l = linha.trim();
      if (!l) continue;
      tail.push(l);
      const cod = l.match(/WISPAINEL_PAIRING_CODE=([A-Z0-9]{4})-?([A-Z0-9]{4})/i)
        || (/(pareamento|pairing)/i.test(l) && l.match(/([A-Z0-9]{4})-([A-Z0-9]{4})/));
      if (cod && !order.pairingCode) {
        order.pairingCode = (cod[1] + '-' + cod[2]).toUpperCase();
        order.lastError = null; save();
        logEvent('codigo-gerado', order.bot + ' ' + order.id);
      }
      if (/WISPAINEL_CONNECTED/.test(l) || /CONECTADO/.test(l)) {
        if (!order.connected) logEvent('bot-conectado', order.bot + ' ' + order.id);
        order.connected = true; order.lastError = null;
        restartCounts.set(order.id, 0); save();
      }
      const erro = l.match(/WISPAINEL_ERROR=(.+)/);
      if (erro) { order.lastError = erro[1].trim(); save(); }
    }
    logTails.set(order.id, tail.slice(-30));
  };
  child.stdout.on('data', onData);
  child.stderr.on('data', onData);
  child.on('error', (e) => {
    order.lastError = 'Nao consegui ligar o bot: ' + e.message; save();
  });
  child.on('exit', (code) => {
    if (running.get(order.id) === info) running.delete(order.id);
    const estavaConectado = order.connected;
    order.connected = false;
    if (!info.intentionalStop && !order.stopped) {
      const tail = (logTails.get(order.id) || [])
        .filter(l => /error|erro|cannot|not found|falha/i.test(l));
      order.lastError = tail.length ? tail[tail.length - 1]
        : 'O bot parou (codigo ' + code + '). Veja o log no painel do dono.';
    }
    save();
    logEvent('bot-parou', order.bot + ' ' + order.id + ' codigo ' + code);
    // Mantem acordado, mas sem loop infinito de processo zumbi:
    // no maximo 5 religacoes seguidas, com espera crescente.
    if (order.released && !order.stopped && !info.intentionalStop) {
      const n = (restartCounts.get(order.id) || 0) + 1;
      restartCounts.set(order.id, n);
      if (n <= 5) {
        const espera = estavaConectado ? 5000 : Math.min(60000, 5000 * n);
        setTimeout(() => {
          if (order.released && !order.stopped && !running.has(order.id)) {
            try { startBot(order); } catch (e) {
              order.lastError = e.message; save();
            }
          }
        }, espera);
      } else {
        order.lastError = (order.lastError || 'O bot parou.') +
          ' (parou de religar apos 5 tentativas; toque em gerar codigo de novo)';
        save();
        logEvent('bot-desistiu', order.bot + ' ' + order.id);
      }
    }
  });
  logEvent('bot-ligado', order.bot + ' ' + order.id);
  return child;
}

function stopBot(order, intentional = true) {
  if (intentional) order.stopped = true;
  order.connected = false; save();
  const info = running.get(order.id);
  if (info) {
    info.intentionalStop = true;
    running.delete(order.id);
    try { info.child.kill('SIGTERM'); } catch (_) {}
    setTimeout(() => { try { info.child.kill('SIGKILL'); } catch (_) {} }, 3000);
  }
  restartCounts.set(order.id, 0);
}

const send = (res, code, obj) => {
  res.writeHead(code, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(obj));
};
const readBody = (req) => new Promise((resolve) => {
  let b = ''; req.on('data', c => b += c);
  req.on('end', () => { try { resolve(JSON.parse(b || '{}')); } catch (_) { resolve({}); } });
});
const isOwner = (req) => isOwnerUser(authUser(req));
const publicOrder = (o) => ({ id: o.id, bot: o.bot, email: o.email || null, released: !!o.released,
  connected: !!o.connected, pairingCode: o.pairingCode || null,
  running: running.has(o.id), lastError: o.lastError || null,
  logTail: (logTails.get(o.id) || []).slice(-8),
  number: o.number || null, ownerName: o.ownerName || null, prefix: o.prefix || null,
  createdAt: o.createdAt || null });

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  const parts = url.pathname.split('/').filter(Boolean);
  try {
    if (req.method === 'GET' && url.pathname === '/api/info') {
      return send(res, 200, { app: 'WisPainel', version: '0.2.4', price: db.price,
        bots: fs.readdirSync(BOTS_DIR) });
    }
    if (req.method === 'POST' && url.pathname === '/api/auth/register') {
      const body = await readBody(req);
      const email = normEmail(body.email);
      const password = String(body.password || '');
      if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email) || password.length < 6) {
        return send(res, 400, { error: 'e-mail invalido ou senha curta (minimo 6)' });
      }
      if (email === OWNER_EMAIL) {
        return send(res, 403, { error: 'este e-mail e do dono; faca login' });
      }
      if (db.users.some(u => normEmail(u.email) === email)) {
        return send(res, 409, { error: 'e-mail ja cadastrado; faca login' });
      }
      const user = { id: crypto.randomBytes(6).toString('hex'), email,
        passwordHash: hashPassword(password), createdAt: new Date().toISOString() };
      db.users.push(user); save();
      logEvent('cadastro', email);
      return send(res, 200, { token: createSession(user), user: publicUser(user) });
    }
    if (req.method === 'POST' && url.pathname === '/api/auth/login') {
      const body = await readBody(req);
      const email = normEmail(body.email);
      const user = db.users.find(u => normEmail(u.email) === email);
      if (!user || !checkPassword(String(body.password || ''), user.passwordHash)) {
        return send(res, 401, { error: 'e-mail ou senha incorretos' });
      }
      logEvent('login', email);
      return send(res, 200, { token: createSession(user), user: publicUser(user) });
    }
    if (req.method === 'GET' && url.pathname === '/api/auth/me') {
      const user = authUser(req);
      if (!user) return send(res, 401, { error: 'faca login' });
      return send(res, 200, { user: publicUser(user) });
    }
    if (req.method === 'POST' && url.pathname === '/api/auth/logout') {
      const user = authUser(req);
      if (user) { db.sessions = db.sessions.filter(x => x.userId !== user.id); save(); }
      return send(res, 200, { ok: true });
    }
    if (req.method === 'POST' && url.pathname === '/api/orders') {
      const user = authUser(req);
      if (!user) return send(res, 401, { error: 'faca login para continuar' });
      const body = await readBody(req);
      const bot = body.bot || 'DustBot-md';
      dedupeOrders();
      let order = db.orders.find(o => o.userId === user.id && o.bot === bot);
      if (!order) {
        order = { id: crypto.randomBytes(4).toString('hex'),
          bot, userId: user.id, email: user.email,
          released: false, connected: false,
          createdAt: new Date().toISOString() };
        db.orders.unshift(order); save();
        logEvent('novo-pedido', order.bot + ' ' + order.id + ' ' + user.email);
      }
      return send(res, 200, publicOrder(order));
    }
    if (parts[0] === 'api' && parts[1] === 'orders' && parts[2]) {
      const order = db.orders.find(o => o.id === parts[2]);
      if (!order) return send(res, 404, { error: 'pedido nao encontrado' });
      const user = authUser(req);
      if (!user) return send(res, 401, { error: 'faca login para continuar' });
      if (!isOwnerUser(user) && order.userId !== user.id) {
        return send(res, 403, { error: 'pedido de outra conta' });
      }
      if (req.method === 'GET' && parts.length === 3) {
        return send(res, 200, publicOrder(order));
      }
      if (req.method === 'POST' && parts[3] === 'connect') {
        if (!order.released) return send(res, 403, { error: 'aguardando liberacao' });
        const body = await readBody(req);
        const numero = String(body.number || '').replace(/\D/g, '');
        if (numero.length < 12) {
          return send(res, 400, { error: 'Digite o numero com DDD, ex.: 5591988887777' });
        }
        const mudou = order.number !== numero;
        order.number = numero;
        order.ownerName = body.ownerName || 'Benny';
        order.prefix = body.prefix || '$';
        order.stopped = false; order.lastError = null;
        if (mudou) order.pairingCode = null;
        save();
        logEvent('conexao-pedida', order.bot + ' ' + order.number);
        restartCounts.set(order.id, 0);
        // Processo antigo com outro numero/config: desliga e religa limpo.
        const rodando = running.get(order.id);
        if (rodando && (mudou || (!order.pairingCode && !order.connected &&
            Date.now() - rodando.startedAt > 45000))) {
          stopBot(order, false);
          order.stopped = false; save();
          await new Promise(r => setTimeout(r, 600));
        }
        try {
          startBot(order);
        } catch (e) {
          order.lastError = e.message; save();
          logEvent('bot-erro', order.bot + ' ' + e.message);
          return send(res, 200, publicOrder(order));
        }
        // Responde rapido: o app acompanha pelo GET do pedido ate o
        // codigo aparecer (antes segurava 30s e o app desistia em 20s).
        return send(res, 200, publicOrder(order));
      }
    }
    if (parts[0] === 'api' && parts[1] === 'owner') {
      if (!isOwner(req)) return send(res, 403, { error: 'somente o dono' });
      if (req.method === 'GET' && parts[2] === 'overview') {
        dedupeOrders();
        return send(res, 200, { price: db.price,
          orders: db.orders.map(publicOrder), events: db.events.slice(0, 100),
          users: db.users.map(publicUser),
          bots: fs.readdirSync(BOTS_DIR) });
      }
      if (req.method === 'POST' && parts[2] === 'config') {
        const body = await readBody(req);
        if (body.price != null) db.price = Number(body.price);
        save(); logEvent('preco-alterado', String(db.price));
        return send(res, 200, { ok: true, price: db.price });
      }
      if (req.method === 'POST' && parts[2] === 'orders' && parts[3]) {
        const order = db.orders.find(o => o.id === parts[3]);
        if (!order) return send(res, 404, { error: 'pedido nao encontrado' });
        const body = await readBody(req);
        const siblings = db.orders.filter(o => orderKey(o) === orderKey(order));
        if (parts[4] === 'release') {
          for (const o of siblings) {
            o.released = true; o.free = !!body.free; o.stopped = false;
          }
          save(); dedupeOrders();
          const kept = db.orders.find(o => orderKey(o) === orderKey(order)) || order;
          logEvent(body.free ? 'liberado-gratis' : 'liberado-pago',
            kept.bot + ' ' + kept.id);
          return send(res, 200, publicOrder(kept));
        }
        if (parts[4] === 'stop') {
          for (const o of siblings) stopBot(o);
          logEvent('bot-desligado-dono', order.id);
          return send(res, 200, publicOrder(order));
        }
      }
      if (req.method === 'GET' && parts[2] === 'bots' && parts[3]) {
        // Extrair arquivos de um bot: baixa zip da pasta server/bots/<nome>
        const name = path.basename(parts[3]);
        const dir = path.join(BOTS_DIR, name);
        if (!fs.existsSync(dir)) return send(res, 404, { error: 'bot nao encontrado' });
        const zipPath = path.join(CLIENTS_DIR, name + '.zip');
        return execFile('zip', ['-r', '-q', zipPath, name],
          { cwd: BOTS_DIR }, (err) => {
            if (err) return send(res, 500, { error: 'zip nao disponivel no servidor' });
            res.writeHead(200, { 'Content-Type': 'application/zip' });
            fs.createReadStream(zipPath).pipe(res);
          });
      }
    }
    return send(res, 404, { error: 'rota nao encontrada' });
  } catch (e) {
    return send(res, 500, { error: String(e.message || e) });
  }
});

dedupeOrders();
server.listen(PORT, () => console.log('WisPainel servidor na porta ' + PORT));
