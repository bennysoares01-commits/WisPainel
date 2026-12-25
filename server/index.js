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

function startBot(order) {
  if (running.has(order.id)) return running.get(order.id);
  const src = botFolder(order.bot);
  if (!src) throw new Error('Bot nao encontrado no servidor: ' + order.bot);
  const dir = path.join(CLIENTS_DIR, order.id);
  if (!fs.existsSync(dir)) {
    fs.cpSync(src, dir, { recursive: true,
      filter: (s) => !s.includes('node_modules') && !s.includes('qrCod') && !s.includes('QrCode') });
  }
  const entry = ['index.js', 'main.js', 'bot.js'].find(f => fs.existsSync(path.join(dir, f))) || 'index.js';
  const child = spawn('node', [entry], {
    cwd: dir,
    env: { ...process.env,
      WISPAINEL_NUMBER: order.number || '',
      WISPAINEL_OWNER_NAME: order.ownerName || 'Benny',
      WISPAINEL_PREFIX: order.prefix || '$',
      PAIRING_NUMBER: order.number || '' },
  });
  running.set(order.id, child);
  const onData = (buf) => {
    const text = buf.toString();
    fs.appendFileSync(path.join(dir, 'wispainel.log'), text);
    const m = text.match(/\b[A-Z0-9]{4}-[A-Z0-9]{4}\b/);
    if (m) { order.pairingCode = m[0]; save(); }
    if (/conectado|connected|open/i.test(text)) {
      order.connected = true; save();
      logEvent('bot-conectado', order.bot + ' ' + order.id);
    }
  };
  child.stdout.on('data', onData);
  child.stderr.on('data', onData);
  child.on('exit', (code) => {
    running.delete(order.id);
    order.connected = false; save();
    logEvent('bot-parou', order.bot + ' ' + order.id + ' codigo ' + code);
    // Mantem acordado: religa sozinho se o cliente continua liberado
    if (order.released && !order.stopped) {
      setTimeout(() => { try { startBot(order); } catch (_) {} }, 5000);
    }
  });
  logEvent('bot-ligado', order.bot + ' ' + order.id);
  return child;
}

function stopBot(order) {
  order.stopped = true; order.connected = false; save();
  const child = running.get(order.id);
  if (child) child.kill('SIGTERM');
  running.delete(order.id);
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
  number: o.number || null, ownerName: o.ownerName || null, prefix: o.prefix || null,
  createdAt: o.createdAt || null });

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  const parts = url.pathname.split('/').filter(Boolean);
  try {
    if (req.method === 'GET' && url.pathname === '/api/info') {
      return send(res, 200, { app: 'WisPainel', version: '0.2.3', price: db.price,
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
        order.number = String(body.number || '').replace(/\D/g, '');
        order.ownerName = body.ownerName || 'Benny';
        order.prefix = body.prefix || '$';
        order.stopped = false; order.pairingCode = null; save();
        logEvent('conexao-pedida', order.bot + ' ' + order.number);
        startBot(order);
        // Aguarda o codigo de pareamento aparecer no log do bot
        for (let i = 0; i < 30 && !order.pairingCode && !order.connected; i++) {
          await new Promise(r => setTimeout(r, 1000));
        }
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
