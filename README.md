# WisPainel

Versao 0.2.4 - painel de bots do Benny. App azul e roxo, estilo
programador, para Android e iOS (base unica em Flutter). A pessoa
escolhe o bot (DustBot-md ou AckermanBot-md), paga a mensalidade no
Pix, o dono libera no painel, ela informa numero, nome de dono e
prefixo, recebe o codigo de conexao do WhatsApp e o bot fica online
24 horas no servidor. A pessoa nao ve os bastidores.

## Estrutura

- `lib/` - app (telas da pessoa + painel do dono)
- `lib/config.dart` - configuracao (Pix, preco padrao, servidor padrao)
- `server/` - servidor proprio em Node.js (sem Firebase): roda os
  bots separados por cliente, mantem acordado, gera o codigo de
  pareamento a partir do bot e registra a atividade
- `server/bots/` - coloque aqui as pastas `DustBot-md` e
  `AckermanBot-md` (sem sessao e sem node_modules). Novos bots:
  nova pasta aqui
- `.github/workflows/build.yml` - compila o APK no GitHub Actions

## App (Android agora, iOS depois)

1. Crie um repositorio vazio chamado WisPainel no GitHub.
2. Envie este projeto pelo terminal (git add, commit, push).
3. No Actions, baixe o artefato WisPainel-APK e instale.
4. iOS: a mesma base compila para iPhone; publicar exige conta de
   desenvolvedor Apple e um Mac/CI com macOS (passo futuro).

## Servidor (VPS ou Oracle gratuito)

1. Instale Node.js 18+ e as dependencias dos bots (ffmpeg, yt-dlp).
2. Copie a pasta `server/` para o servidor e coloque os bots em
   `server/bots/DustBot-md` e `server/bots/AckermanBot-md`.
3. Rode definindo a senha do dono (so voce sabe, nao vai no codigo):
   `OWNER_PASSWORD=sua-senha-secreta node index.js`
   (use um gerenciador como pm2 para manter ligado:
   `OWNER_PASSWORD=sua-senha-secreta pm2 start index.js --name wispainel`)
4. Libere a porta 8787 e coloque o endereco `http://IP:8787` no
   painel do dono dentro do app. Para trocar de servidor no futuro,
   e so mudar esse endereco.

## Contas e painel do dono

Todo mundo faz cadastro e login com e-mail e senha no app (com
botao de mostrar/esconder a senha). As senhas ficam guardadas no
servidor com hash seguro, nunca em texto puro. Somente o e-mail do
dono (configurado no servidor) ve e abre o painel do dono; para as
outras pessoas ele nem aparece. La voce libera cliente que pagou,
libera gratis para amigos, troca o valor da mensalidade, ve
pedidos/conexoes/atividade, desliga bot e troca o endereco do
servidor. Extrair os arquivos de um bot: copie a pasta
`server/bots/<nome>` do servidor.

## Observacoes honestas da v0.2

- O app e o servidor estao completos, mas nada esta no ar ainda:
  precisa do repositorio/Actions para o APK e de um servidor ligado
  para os bots dos clientes rodarem.
- O codigo de pareamento: o servidor passa numero, nome de dono e
  prefixo para a copia de cada cliente (variaveis WISPAINEL_NUMBER,
  WISPAINEL_OWNER_NAME e WISPAINEL_PREFIX, mais a config do bot) e
  captura o marcador WISPAINEL_PAIRING_CODE do log. As dependencias
  do bot precisam estar instaladas em server/bots/<bot> (npm install);
  se faltarem ou o bot der erro, o erro real aparece no app e no
  painel do dono.
- Pagamento Pix e manual nesta versao: a pessoa paga, voce confere
  e libera no painel. Confirmacao automatica e passo futuro.
- Bot de WhatsApp nao-oficial tem risco de banimento do numero;
  avise os clientes e recomende numero secundario.

Creditos: Benny.
