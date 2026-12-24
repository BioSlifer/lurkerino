# Lurkerino 👀

**Não perca o começo das lives que você acompanha.** O Lurkerino é uma
extensão para navegadores Chromium (Chrome, Vivaldi, Brave e Edge) que
vigia uma lista de canais da Twitch e, quando uma live começa, abre ela
automaticamente em segundo plano — sem roubar seu foco, sem som vazando
e na menor qualidade disponível, pra pesar o mínimo no seu PC.

> Projeto independente e não-oficial, sem afiliação com a Twitch.

## Como funciona

1. No intervalo que você escolher (padrão: 30 segundos), o Lurkerino
   pergunta se cada canal da sua lista está ao vivo.
2. Um canal entrou ao vivo → a live carrega numa janelinha pequena,
   atrás da janela principal, sem roubar o foco do que você está fazendo.
3. Carregou → a aba é movida pra janela principal, em segundo plano,
   com a **aba mutada** (o player fica com som) e na **menor qualidade
   que aquela live tiver**.
4. Vários canais ao vivo juntos? As aberturas entram em fila, uma de
   cada vez. Se a aba do canal já estiver aberta, ele não duplica nem
   mexe nela.
5. Fechou uma aba de lurk na mão? Aquele canal só volta a abrir amanhã —
   ele entende que hoje você não quer.
6. Decidiu assistir uma aba que abriu em lurk? Ela vira sua: a extensão
   não remuta, não muda a qualidade e não fecha a aba.

## Modos por canal

- **👀 Lurk** — abre a aba sozinho quando a live começa, escondida.
- **🔔 Só notificar** — não abre nada; você recebe a notificação de que
  a live começou e decide se entra.
- **⭐ Principal** — abre como aba ativa, com som e qualidade automática,
  pra assistir de verdade.

Favoritos ❤️ ficam no topo da lista. Cada canal pode ser pausado
individualmente, sem sair da lista.

## Recursos

- Popup rápido só com avatar (nome no hover/foco, borda vermelha quando
  online) e painel completo em aba do navegador: dashboard, histórico,
  busca, filtros e ações em massa.
- Espera você sair do fullscreen do navegador pra abrir/notificar.
- Horário de silêncio configurável; aviso pendente sai quando ele acaba.
- Limite opcional de lurks simultâneos.
- Mensagem no chat ao abrir a live (só no modo 👀 Lurk, **desligada por
  padrão**): desligada, só preencher ou enviar automaticamente com
  confirmação. Nunca apaga rascunho seu da caixa do chat.
- Backup exportar/importar (importar substitui lista e configurações,
  com prévia do que é sensível no arquivo; recompensas e mensagem de
  chat importam desligadas, pra religar na mão).
- Atalhos de teclado e menu de contexto "Adicionar ao Lurkerino".
- Interface em português, inglês e espanhol (segue o idioma do navegador).

## Instalação

1. Baixe o `lurkerino-vX.Y.Z.zip` na aba **Releases** deste repositório.
2. Extraia o zip — dentro vem a pasta **`lurkerino`**. Guarde ela num
   lugar que você não vai apagar, porque a extensão roda direto dela.
3. Abra `chrome://extensions` (ou `vivaldi://extensions`,
   `brave://extensions`, `edge://extensions`).
4. Ligue o **Modo do desenvolvedor**.
5. Clique em **Carregar sem compactação** e escolha a pasta `lurkerino`.

Pra atualizar: extraia a versão nova por cima da mesma pasta e clique em
**recarregar** no cartão da extensão. Sua lista e configurações ficam.

> Como a extensão ainda não está publicada na Chrome Web Store, o
> navegador pode mostrar um aviso sobre extensões em modo desenvolvedor
> de vez em quando. É normal pra extensão instalada na mão.

## Privacidade

Sua lista de canais e configurações ficam **só no seu navegador**. Pra
saber se um canal está ao vivo e buscar nome/avatar, a extensão consulta
dois serviços públicos da comunidade — [DecAPI](https://decapi.me) e
[api.ivr.fi](https://api.ivr.fi) — enviando apenas o login dos canais da
sua lista. Não usa a API oficial da Twitch, não pede login nem senha e
não coleta dados de uso.

## Permissões

| Permissão | Pra quê |
|---|---|
| `storage` | Guardar lista e configurações no navegador |
| `alarms` | Checar as lives no intervalo escolhido |
| `tabs` | Abrir, mover, mutar e fechar as abas de lurk |
| `notifications` | Avisar quando uma live começa |
| `contextMenus` | Botão direito "Adicionar ao Lurkerino" |
| `decapi.me`, `api.ivr.fi` | Status ao vivo, nome e avatar dos canais |
| `twitch.tv` | Preparar a aba de lurk (qualidade, som, chat) |

## Limitações honestas

- A aba abre no máximo um intervalo de verificação depois que a live
  começa (padrão: 30 segundos).
- A menor qualidade é escolhida pelo menu do player da Twitch; se a
  Twitch mudar o player, essa parte pode precisar de ajuste.
- Jogo em fullscreen fora do navegador não é detectável — a espera de
  fullscreen vale pro navegador.
- No Vivaldi, o popup nem sempre fecha ao clicar fora (bug conhecido do
  navegador); ele recolhe visualmente.

## Recompensas: baú de pontos + Drops 🎁 (v3.7.0; v3.7.2: import forte + instrumentação)

Resgates automáticos **opt-in, desligados por padrão**, na seção
**Recompensas** do painel: baú de pontos do canal, Drops na aba da live
e varredura do inventário de Drops (só com aba da Twitch aberta), com
pausa geral, exceção por canal e histórico local. Aba assumida pra
assistir só resgata se o canal estiver com recompensas ligadas
explicitamente — e para de resgatar na hora ao ser assumida. Drop que
falha continua pendente. A v3.7.2 também traz rede de testes do
background, retry com espera quando o mute da aba falha e log de
diagnóstico detalhado dos resgates (só observar, sem mudar o clique).

⚠️ Automatizar cliques de resgate pode ir contra os Termos da Twitch —
a conta é tua, liga só se tu aceita o risco. Sem API privada, sem
tokens, sem truque pra esconder a automação.

## Licença

[MIT](LICENSE)
