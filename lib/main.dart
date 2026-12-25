import 'dart:convert';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:http/http.dart' as http;
import 'package:shared_preferences/shared_preferences.dart';
import 'config.dart';
import 'pix.dart';

const blue = Color(0xFF2563EB);
const purple = Color(0xFF7C3AED);
const bg = Color(0xFF0B1026);
const card = Color(0xFF151B3D);

void main() => runApp(const WisPainelApp());

class WisPainelApp extends StatelessWidget {
  const WisPainelApp({super.key});
  @override
  Widget build(BuildContext context) => MaterialApp(
        title: 'WisPainel',
        debugShowCheckedModeBanner: false,
        theme: ThemeData.dark(useMaterial3: true).copyWith(
          scaffoldBackgroundColor: bg,
          colorScheme: const ColorScheme.dark(primary: blue, secondary: purple),
        ),
        home: const HomePage(),
      );
}

class Api {
  static Future<String> server() async {
    final p = await SharedPreferences.getInstance();
    return p.getString('server') ?? WispConfig.defaultServer;
  }
  static Future<Map<String, dynamic>?> post(String path, Map body,
      {String? ownerKey}) async {
    try {
      final r = await http.post(Uri.parse('${await server()}$path'),
          headers: {'Content-Type': 'application/json',
            if (ownerKey != null) 'x-owner-key': ownerKey},
          body: jsonEncode(body)).timeout(const Duration(seconds: 20));
      return jsonDecode(r.body) as Map<String, dynamic>;
    } catch (_) { return null; }
  }
  static Future<Map<String, dynamic>?> get(String path, {String? ownerKey}) async {
    try {
      final r = await http.get(Uri.parse('${await server()}$path'),
          headers: {if (ownerKey != null) 'x-owner-key': ownerKey})
          .timeout(const Duration(seconds: 20));
      return jsonDecode(r.body) as Map<String, dynamic>;
    } catch (_) { return null; }
  }
}

Widget gradientBtn(String label, VoidCallback? onTap, {IconData? icon}) =>
    Container(
      decoration: BoxDecoration(
        gradient: const LinearGradient(colors: [blue, purple]),
        borderRadius: BorderRadius.circular(16)),
      child: MaterialButton(
        onPressed: onTap, height: 54, minWidth: double.infinity,
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(16)),
        child: Row(mainAxisAlignment: MainAxisAlignment.center, children: [
          if (icon != null) ...[Icon(icon, color: Colors.white), const SizedBox(width: 8)],
          Text(label, style: const TextStyle(color: Colors.white,
              fontSize: 16, fontWeight: FontWeight.w600)),
        ])));

Widget glassCard(Widget child) => Container(
      padding: const EdgeInsets.all(18),
      decoration: BoxDecoration(color: card.withValues(alpha: .85),
          borderRadius: BorderRadius.circular(20),
          border: Border.all(color: Colors.white12)),
      child: child);

InputDecoration field(String label, IconData icon, {String? hint}) =>
    InputDecoration(labelText: label, hintText: hint, prefixIcon: Icon(icon),
        filled: true, fillColor: card,
        border: OutlineInputBorder(borderRadius: BorderRadius.circular(14),
            borderSide: BorderSide.none));

class HomePage extends StatefulWidget {
  const HomePage({super.key});
  @override State<HomePage> createState() => _HomePageState();
}

class _HomePageState extends State<HomePage> {
  double price = WispConfig.defaultPrice;
  @override void initState() { super.initState(); _load(); }
  Future<void> _load() async {
    final p = await SharedPreferences.getInstance();
    setState(() => price = p.getDouble('price') ?? WispConfig.defaultPrice);
    final r = await Api.get('/api/info');
    if (r != null && r['price'] != null && mounted) {
      setState(() => price = (r['price'] as num).toDouble());
    }
  }
  @override
  Widget build(BuildContext context) => Scaffold(
        body: Container(
          decoration: const BoxDecoration(gradient: LinearGradient(
              begin: Alignment.topLeft, end: Alignment.bottomRight,
              colors: [Color(0xFF0B1026), Color(0xFF1E1B4B), Color(0xFF0B1026)])),
          child: SafeArea(child: ListView(padding: const EdgeInsets.all(22), children: [
            Row(mainAxisAlignment: MainAxisAlignment.spaceBetween, children: [
              const Text('</> WisPainel', style: TextStyle(fontSize: 15,
                  color: Colors.white54, fontFamily: 'monospace')),
              IconButton(icon: const Icon(Icons.admin_panel_settings_outlined),
                  tooltip: 'Painel do dono',
                  onPressed: () => Navigator.push(context,
                      MaterialPageRoute(builder: (_) => const OwnerLoginPage()))),
            ]),
            const SizedBox(height: 18),
            ShaderMask(
              shaderCallback: (r) => const LinearGradient(colors: [blue, purple]).createShader(r),
              child: const Text('WisPainel', style: TextStyle(fontSize: 44,
                  fontWeight: FontWeight.w800, color: Colors.white))),
            const Text('Seu bot online 24 horas, sem complicacao.',
                style: TextStyle(color: Colors.white70, fontSize: 16)),
            const SizedBox(height: 8),
            const Text('by: Benny', style: TextStyle(color: Colors.white38)),
            const SizedBox(height: 28),
            _botCard(context, 'DustBot-md', 'Menu, play, figurinhas, zoeira e administracao.',
                Icons.smart_toy_outlined),
            const SizedBox(height: 14),
            _botCard(context, 'AckermanBot-md', 'Menu completo, play, idiomas e noticias.',
                Icons.shield_outlined),
            const SizedBox(height: 22),
            glassCard(Row(children: [
              const Icon(Icons.bolt, color: purple),
              const SizedBox(width: 10),
              Expanded(child: Text('Mensalidade: R\$ ${price.toStringAsFixed(2).replaceAll('.', ',')} / mes por bot',
                  style: const TextStyle(fontSize: 15))),
            ])),
            const SizedBox(height: 16),
            const Text('Escolha um bot para comecar. Depois do pagamento, '
                'voce conecta com o codigo no WhatsApp e ele fica online.',
                style: TextStyle(color: Colors.white54)),
          ])),
        ));

  Widget _botCard(BuildContext c, String name, String desc, IconData icon) =>
      InkWell(
        borderRadius: BorderRadius.circular(20),
        onTap: () => Navigator.push(c, MaterialPageRoute(
            builder: (_) => PayPage(bot: name, price: price))),
        child: glassCard(Row(children: [
          Container(padding: const EdgeInsets.all(14),
              decoration: BoxDecoration(
                  gradient: const LinearGradient(colors: [blue, purple]),
                  borderRadius: BorderRadius.circular(16)),
              child: Icon(icon, color: Colors.white, size: 28)),
          const SizedBox(width: 14),
          Expanded(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Text(name, style: const TextStyle(fontSize: 19, fontWeight: FontWeight.w700)),
            const SizedBox(height: 4),
            Text(desc, style: const TextStyle(color: Colors.white60)),
          ])),
          const Icon(Icons.chevron_right, color: Colors.white38),
        ])));
}

class PayPage extends StatefulWidget {
  final String bot; final double price;
  const PayPage({super.key, required this.bot, required this.price});
  @override State<PayPage> createState() => _PayPageState();
}

class _PayPageState extends State<PayPage> {
  String? orderId; bool busy = false; String status = '';
  String get payload => pixPayload(key: WispConfig.pixKey,
      name: WispConfig.pixName, city: WispConfig.pixCity, amount: widget.price);

  Future<void> _createOrder() async {
    setState(() { busy = true; status = 'Gerando seu pedido...'; });
    final r = await Api.post('/api/orders', {'bot': widget.bot});
    setState(() { busy = false;
      orderId = r?['id']?.toString();
      status = orderId != null
          ? 'Pedido criado. Pague o Pix e aguarde a liberacao.'
          : 'Servidor ainda nao respondeu. Voce pode pagar o Pix e tentar de novo.';
    });
  }

  Future<void> _check() async {
    if (orderId == null) { await _createOrder(); return; }
    setState(() { busy = true; status = 'Conferindo liberacao...'; });
    final r = await Api.get('/api/orders/$orderId');
    setState(() => busy = false);
    if (r != null && r['released'] == true && mounted) {
      Navigator.pushReplacement(context, MaterialPageRoute(
          builder: (_) => ConnectPage(bot: widget.bot, orderId: orderId!)));
    } else {
      setState(() => status = 'Ainda nao liberado. Assim que o pagamento '
          'for confirmado, toque em Ja paguei de novo.');
    }
  }

  @override
  Widget build(BuildContext context) => Scaffold(
        appBar: AppBar(title: Text(widget.bot), backgroundColor: Colors.transparent),
        body: ListView(padding: const EdgeInsets.all(22), children: [
          Text('Mensalidade', style: Theme.of(context).textTheme.titleMedium),
          Text('R\$ ${widget.price.toStringAsFixed(2).replaceAll('.', ',')}',
              style: const TextStyle(fontSize: 38, fontWeight: FontWeight.w800)),
          const SizedBox(height: 18),
          glassCard(Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            const Row(children: [Icon(Icons.pix, color: blue), SizedBox(width: 8),
              Text('Pagar com Pix', style: TextStyle(fontWeight: FontWeight.w700, fontSize: 16))]),
            const SizedBox(height: 12),
            SelectableText(payload, style: const TextStyle(
                fontFamily: 'monospace', fontSize: 12, color: Colors.white70)),
            const SizedBox(height: 14),
            gradientBtn('Copiar codigo Pix', () async {
              await Clipboard.setData(ClipboardData(text: payload));
              if (context.mounted) {
                ScaffoldMessenger.of(context).showSnackBar(const SnackBar(
                    content: Text('Codigo Pix copiado')));
              }
              if (orderId == null) _createOrder();
            }, icon: Icons.copy),
            const SizedBox(height: 10),
            OutlinedButton.icon(
              onPressed: () async {
                await Clipboard.setData(const ClipboardData(text: WispConfig.pixKey));
                if (context.mounted) {
                  ScaffoldMessenger.of(context).showSnackBar(const SnackBar(
                      content: Text('Chave Pix copiada')));
                }
              },
              icon: const Icon(Icons.key_outlined),
              label: const Text('Copiar chave Pix')),
          ])),
          const SizedBox(height: 18),
          if (status.isNotEmpty) Text(status, style: const TextStyle(color: Colors.white70)),
          const SizedBox(height: 12),
          gradientBtn(busy ? 'Aguarde...' : 'Ja paguei, continuar',
              busy ? null : _check, icon: Icons.check_circle_outline),
        ]));
}

class ConnectPage extends StatefulWidget {
  final String bot; final String orderId;
  const ConnectPage({super.key, required this.bot, required this.orderId});
  @override State<ConnectPage> createState() => _ConnectPageState();
}

class _ConnectPageState extends State<ConnectPage> {
  final number = TextEditingController();
  final ownerName = TextEditingController();
  final prefix = TextEditingController(text: r'$');
  bool busy = false; String? code; bool connected = false; String status = '';

  Future<void> _connect() async {
    final num = number.text.replaceAll(RegExp(r'\D'), '');
    if (num.length < 12) {
      setState(() => status = 'Digite o numero com DDD, ex.: 5591988887777');
      return;
    }
    setState(() { busy = true; status = 'Ligando seu bot...'; code = null; });
    final r = await Api.post('/api/orders/${widget.orderId}/connect', {
      'number': num, 'ownerName': ownerName.text.trim(),
      'prefix': prefix.text.trim().isEmpty ? r'$' : prefix.text.trim()});
    setState(() { busy = false;
      code = r?['pairingCode']?.toString();
      status = code != null
          ? 'No WhatsApp: Aparelhos conectados > Conectar com numero de telefone > digite o codigo.'
          : 'O servidor nao respondeu o codigo. Tente de novo em instantes.';
    });
    if (code != null) _poll();
  }

  Future<void> _poll() async {
    for (var i = 0; i < 60 && mounted && !connected; i++) {
      await Future.delayed(const Duration(seconds: 5));
      final r = await Api.get('/api/orders/${widget.orderId}');
      if (r != null && r['connected'] == true) {
        setState(() { connected = true; status = 'Conectado. Seu bot esta online.'; });
      }
    }
  }

  @override
  Widget build(BuildContext context) => Scaffold(
        appBar: AppBar(title: const Text('Conectar bot'), backgroundColor: Colors.transparent),
        body: ListView(padding: const EdgeInsets.all(22), children: [
          if (connected) ...[
            const Icon(Icons.check_circle, color: Colors.greenAccent, size: 72),
            const SizedBox(height: 14),
            const Text('Conectado', textAlign: TextAlign.center,
                style: TextStyle(fontSize: 28, fontWeight: FontWeight.w800)),
            Text('${widget.bot} online 24 horas.', textAlign: TextAlign.center,
                style: const TextStyle(color: Colors.white70)),
          ] else ...[
            TextField(controller: number, keyboardType: TextInputType.phone,
                decoration: field('Numero do WhatsApp', Icons.phone_outlined,
                    hint: '5591988887777')),
            const SizedBox(height: 12),
            TextField(controller: ownerName,
                decoration: field('Seu nome (dono do bot)', Icons.person_outline)),
            const SizedBox(height: 12),
            TextField(controller: prefix, maxLength: 3,
                decoration: field('Prefixo preferido', Icons.terminal, hint: r'$')),
            const SizedBox(height: 16),
            if (busy) const Center(child: Padding(padding: EdgeInsets.all(12),
                child: CircularProgressIndicator())),
            if (code != null) glassCard(Column(children: [
              const Text('Codigo de conexao', style: TextStyle(color: Colors.white60)),
              const SizedBox(height: 8),
              SelectableText(code!, style: const TextStyle(fontSize: 34,
                  fontWeight: FontWeight.w800, letterSpacing: 4,
                  fontFamily: 'monospace')),
              const SizedBox(height: 10),
              OutlinedButton.icon(
                onPressed: () => Clipboard.setData(ClipboardData(text: code!)),
                icon: const Icon(Icons.copy), label: const Text('Copiar codigo')),
            ])),
            const SizedBox(height: 14),
            if (status.isNotEmpty) Text(status,
                style: const TextStyle(color: Colors.white70)),
            const SizedBox(height: 14),
            gradientBtn(busy ? 'Carregando...' : 'Gerar codigo de conexao',
                busy ? null : _connect, icon: Icons.link),
          ],
        ]));
}

class OwnerLoginPage extends StatefulWidget {
  const OwnerLoginPage({super.key});
  @override State<OwnerLoginPage> createState() => _OwnerLoginPageState();
}

class _OwnerLoginPageState extends State<OwnerLoginPage> {
  final key = TextEditingController();
  @override
  Widget build(BuildContext context) => Scaffold(
        appBar: AppBar(title: const Text('Painel do dono'),
            backgroundColor: Colors.transparent),
        body: ListView(padding: const EdgeInsets.all(22), children: [
          const Icon(Icons.lock_outline, size: 48, color: purple),
          const SizedBox(height: 16),
          TextField(controller: key, obscureText: true,
              decoration: field('Chave do dono', Icons.key_outlined)),
          const SizedBox(height: 16),
          gradientBtn('Entrar', () {
            if (key.text.trim().isEmpty) return;
            Navigator.pushReplacement(context, MaterialPageRoute(
                builder: (_) => OwnerPage(ownerKey: key.text.trim())));
          }, icon: Icons.login),
          const SizedBox(height: 12),
          const Text('A chave fica no servidor (variavel OWNER_KEY).',
              style: TextStyle(color: Colors.white54)),
        ]));
}

class OwnerPage extends StatefulWidget {
  final String ownerKey;
  const OwnerPage({super.key, required this.ownerKey});
  @override State<OwnerPage> createState() => _OwnerPageState();
}

class _OwnerPageState extends State<OwnerPage> {
  List orders = []; List events = []; bool busy = false; String status = '';
  final priceCtrl = TextEditingController();
  final serverCtrl = TextEditingController();

  @override void initState() { super.initState(); _load(); }
  Future<void> _load() async {
    setState(() => busy = true);
    final p = await SharedPreferences.getInstance();
    serverCtrl.text = p.getString('server') ?? WispConfig.defaultServer;
    priceCtrl.text = (p.getDouble('price') ?? WispConfig.defaultPrice).toStringAsFixed(2);
    final r = await Api.get('/api/owner/overview', ownerKey: widget.ownerKey);
    setState(() { busy = false;
      if (r != null) { orders = r['orders'] ?? []; events = r['events'] ?? [];
        status = ''; }
      else status = 'Servidor nao respondeu (confira o endereco e a chave).';
    });
  }

  Future<void> _act(String path, Map body) async {
    await Api.post(path, body, ownerKey: widget.ownerKey);
    _load();
  }

  @override
  Widget build(BuildContext context) => Scaffold(
        appBar: AppBar(title: const Text('Painel do dono'),
            backgroundColor: Colors.transparent,
            actions: [IconButton(icon: const Icon(Icons.refresh), onPressed: _load)]),
        body: ListView(padding: const EdgeInsets.all(18), children: [
          if (busy) const LinearProgressIndicator(),
          if (status.isNotEmpty) Text(status,
              style: const TextStyle(color: Colors.orangeAccent)),
          const SizedBox(height: 8),
          glassCard(Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            const Text('Configuracoes', style: TextStyle(
                fontWeight: FontWeight.w700, fontSize: 16)),
            const SizedBox(height: 12),
            TextField(controller: priceCtrl, keyboardType: TextInputType.number,
                decoration: field('Valor da mensalidade (R\$)', Icons.payments_outlined)),
            const SizedBox(height: 10),
            TextField(controller: serverCtrl,
                decoration: field('Endereco do servidor', Icons.dns_outlined,
                    hint: 'http://IP:8787')),
            const SizedBox(height: 12),
            gradientBtn('Salvar', () async {
              final p = await SharedPreferences.getInstance();
              final v = double.tryParse(priceCtrl.text.replaceAll(',', '.'));
              if (v != null) await p.setDouble('price', v);
              await p.setString('server', serverCtrl.text.trim());
              await _act('/api/owner/config', {'price': v});
              if (context.mounted) {
                ScaffoldMessenger.of(context).showSnackBar(const SnackBar(
                    content: Text('Configuracoes salvas')));
              }
            }, icon: Icons.save_outlined),
          ])),
          const SizedBox(height: 18),
          const Text('Pedidos e clientes', style: TextStyle(
              fontWeight: FontWeight.w700, fontSize: 17)),
          const SizedBox(height: 8),
          if (orders.isEmpty) const Text('Nenhum pedido ainda.',
              style: TextStyle(color: Colors.white54)),
          ...orders.map((o) => Padding(padding: const EdgeInsets.only(bottom: 10),
              child: glassCard(Column(crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                Text('${o['bot']} - ${o['id']}',
                    style: const TextStyle(fontWeight: FontWeight.w700)),
                Text('Numero: ${o['number'] ?? '-'} | Dono: ${o['ownerName'] ?? '-'} | '
                    'Prefixo: ${o['prefix'] ?? '-'}',
                    style: const TextStyle(color: Colors.white60)),
                Text('Liberado: ${o['released'] == true ? 'sim' : 'nao'} | '
                    'Conectado: ${o['connected'] == true ? 'sim' : 'nao'}',
                    style: const TextStyle(color: Colors.white60)),
                const SizedBox(height: 10),
                Wrap(spacing: 8, children: [
                  FilledButton(onPressed: () =>
                      _act('/api/owner/orders/${o['id']}/release', {'free': false}),
                      child: const Text('Liberar (pagou)')),
                  OutlinedButton(onPressed: () =>
                      _act('/api/owner/orders/${o['id']}/release', {'free': true}),
                      child: const Text('Liberar gratis')),
                  OutlinedButton(onPressed: () =>
                      _act('/api/owner/orders/${o['id']}/stop', {}),
                      child: const Text('Desligar bot')),
                ]),
              ])))),
          const SizedBox(height: 18),
          const Text('Atividade no app', style: TextStyle(
              fontWeight: FontWeight.w700, fontSize: 17)),
          const SizedBox(height: 8),
          if (events.isEmpty) const Text('Nada ainda.',
              style: TextStyle(color: Colors.white54)),
          ...events.take(50).map((e) => ListTile(dense: true,
              leading: const Icon(Icons.circle, size: 8, color: purple),
              title: Text('${e['type']} - ${e['detail'] ?? ''}',
                  style: const TextStyle(fontSize: 13)),
              subtitle: Text('${e['at'] ?? ''}',
                  style: const TextStyle(fontSize: 11, color: Colors.white38)))),
          const SizedBox(height: 18),
          glassCard(const Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Text('Arquivos dos bots', style: TextStyle(fontWeight: FontWeight.w700)),
            SizedBox(height: 8),
            Text('Os bots ficam na pasta server/bots do servidor. '
                'Para extrair/atualizar, envie o zip do bot para essa pasta '
                'e reinicie o cliente no painel. Novos bots: adicione uma '
                'pasta em server/bots e cadastre no servidor.',
                style: TextStyle(color: Colors.white60)),
          ])),
        ]));
}
