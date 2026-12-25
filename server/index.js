// WisPainel - servidor proprio (sem Firebase)
// Roda os bots separados por cliente e conversa com o app por API.
// Uso: OWNER_KEY=sua-chave node index.js   (porta padrao 8787)
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { spawn, execFile } = require('child_process');

const PORT = process.env.PORT || 8787;
const OWNER_KEY = process.env.OWNER_KEY || 'troque-esta-chave';
const DATA = path.join(__dirname, 'data.json');
const BOTS_DIR = path.join(__dirname, 'bots');
const CLIENTS_DIR = path.join(__dirname, 'clients');
fs.mkdirSync(BOTS_DIR, { recursive: true });
fs.mkdirSync(CLIENTS_DIR, { recursive: true });

let db = { price: 15.0, orders: [], events: [] };
try { db = JSON.parse(fs.readFileSync(DATA, 'utf8')); } catch (_) {}
const save = () => fs.writeFileSync(DATA, JSON.stringify(db, null, 2));
const logEvent = (type, detail) => {
  db.events.unshift({ type, detail, at: new Date().toISOString() });
  db.events = db.events.slice(0, 500); save();
};
const running = new Map(); // orderId -> child process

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
const isOwner = (req) => req.headers['x-owner-key'] === OWNER_KEY;
const publicOrder = (o) => ({ id: o.id, bot: o.bot, released: !!o.released,
  connected: !!o.connected, pairingCode: o.pairingCode || null,
  number: o.number || null, ownerName: o.ownerName || null, prefix: o.prefix || null });

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  const parts = url.pathname.split('/').filter(Boolean);
  try {
    if (req.method === 'GET' && url.pathname === '/api/info') {
      return send(res, 200, { app: 'WisPainel', version: '0.1.0', price: db.price,
        bots: fs.readdirSync(BOTS_DIR) });
    }
    if (req.method === 'POST' && url.pathname === '/api/orders') {
      const body = await readBody(req);
      const order = { id: crypto.randomBytes(4).toString('hex'),
        bot: body.bot || 'DustBot-md', released: false, connected: false,
        createdAt: new Date().toISOString() };
      db.orders.unshift(order); save();
      logEvent('novo-pedido', order.bot + ' ' + order.id);
      return send(res, 200, publicOrder(order));
    }
    if (parts[0] === 'api' && parts[1] === 'orders' && parts[2]) {
      const order = db.orders.find(o => o.id === parts[2]);
      if (!order) return send(res, 404, { error: 'pedido nao encontrado' });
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
      if (!isOwner(req)) return send(res, 401, { error: 'chave do dono invalida' });
      if (req.method === 'GET' && parts[2] === 'overview') {
        return send(res, 200, { price: db.price,
          orders: db.orders.map(publicOrder), events: db.events.slice(0, 100),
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
        if (parts[4] === 'release') {
          order.released = true; order.free = !!body.free; order.stopped = false;
          save(); logEvent(body.free ? 'liberado-gratis' : 'liberado-pago',
            order.bot + ' ' + order.id);
          return send(res, 200, publicOrder(order));
        }
        if (parts[4] === 'stop') {
          stopBot(order); logEvent('bot-desligado-dono', order.id);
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

server.listen(PORT, () => console.log('WisPainel servidor na porta ' + PORT));
