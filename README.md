<p align="center">
  <img src="assets/banner.png" alt="Lurkerino — a preguiça espiando entre duas moitas, um olho aberto" width="340">
</p>

<h1 align="center">🌿 Lurkerino 🦥</h1>

<p align="center"><strong>Lurk automático na Twitch — a preguiça vigia da moita pra tu não perder nenhuma live.</strong></p>

<p align="center">
  <img alt="Versão" src="https://img.shields.io/badge/vers%C3%A3o-v3.8.3-71904c">
  <img alt="Navegadores" src="https://img.shields.io/badge/Chrome%20%C2%B7%20Vivaldi%20%C2%B7%20Brave%20%C2%B7%20Edge-325f32">
  <img alt="Licença MIT" src="https://img.shields.io/badge/licen%C3%A7a-MIT-d3a977">
</p>

Extensão Chromium (Manifest V3) que vigia uma **lista de canais** da Twitch e
abre o **lurk sozinho** quando a live de algum deles começa — aba mutada,
player com som, menor qualidade da live, sem roubar o foco do que tu tá
fazendo. Visual verde-moita, botões em forma de folha e a preguiça de um
olho só vigiando no ícone.

📦 **[Baixar a versão mais nova (Releases)](https://github.com/BioSlifer/lurkerino/releases/latest)** — extrai o zip, carrega a pasta `lurkerino` em `vivaldi://extensions` (ou `chrome://extensions`) com o Modo do desenvolvedor ligado. Passo a passo em [Como instalar / atualizar](#como-instalar--atualizar).

<p align="center">
  <img src="assets/popup.png" alt="Popup do Lurkerino: cartões verde-moita com selo AO VIVO/OFFLINE e botões em forma de folha" width="360">
  <img src="assets/painel.png" alt="Painel do Lurkerino: lista de canais, modos Lurk/Só notificar/Principal e configurações" width="560">
</p>

## Como funciona

1. No intervalo que tu escolher (padrão: 30 segundos; de 5s até 4h no
   slider das configurações), o Lurkerino pergunta se cada canal da lista
   está ao vivo.
2. Um canal entrou ao vivo → a live carrega numa **janelinha pequena, atrás
   da janela principal** (não minimizada, pra página e o player carregarem de
   verdade), **sem roubar o foco** do que tu tá fazendo.
3. Carregou → a aba é **movida pra janela principal**, em segundo plano, com a
   **aba mutada** (o player fica com som, pra Twitch contar como espectador)
   e na **menor qualidade que aquela live tiver**: o Lurkerino lê as opções
   do menu de qualidade do player e escolhe a menor, seja 160p, 360p ou a
   que houver (live sem transcodificação fica na qualidade da fonte, que é
   a única).
4. Se vários canais entrarem ao vivo juntos, as janelinhas abrem **uma de cada
   vez**, em fila.
5. Se a aba do canal já estiver aberta, ele não abre outra nem mexe nela.
6. Fechou uma aba de lurk na mão? Aquele canal **só volta a abrir amanhã**,
   mesmo se a live cair e voltar hoje — ele entende que tu não quer o lurk
   hoje. Abrir o lurk na mão pelo painel/popup ignora isso.

## Onde organizar a lista

- **Popup** (ícone da extensão): lista rápida só com avatar (nome no hover/foco,
  borda vermelha quando online), adicionar canal, botão **Abrir** (abre o canal
  numa aba nova, mesmo offline) ou **Ir** (pra aba de lurk já aberta), pausar e remover.
- **Painel** (botão "Painel" no popup): abre numa **aba do navegador**, com um
  cartão pra cada canal — status, há quanto tempo tá ao vivo, botões de abrir
  lurk / ir pra aba / fechar aba, pausar e remover — além das configurações.

Na lista, cada canal aparece com o **nome como está na Twitch** (com as
maiúsculas que o canal usa, ex.: NomeDoCanal) e a **foto do avatar** — o
Lurkerino busca os dois uma vez e guarda em cache por 7 dias.

Pra adicionar, vale nome do canal (`nomedocanal`), link (`twitch.tv/nomedocanal`)
ou vários de uma vez separados por vírgula. Se o canal já estiver ao vivo, o
lurk abre na hora.

Cada canal tem um **modo**, que tu troca no cartão dele no painel (ou no
ícone 👀/🔔 da lista do popup):

- **👀 Lurk** — abre a aba sozinho quando a live começa, escondida.
- **🔔 Só notificar** — não abre nada; tu recebe a notificação de que a live
  tá online. Clicar nela abre a live pra assistir, e o botão **Abrir lurk**
  da notificação abre o lurk na hora.
- **⭐ Principal** — abre na janela principal como aba ativa, com som e
  qualidade automática, pra assistir de verdade.

## Configurações

- Monitorar os canais (liga/desliga tudo)
- Carregar primeiro na janelinha atrás da janela principal (dá pra desligar
  e abrir direto em segundo plano)
- Fixar as abas de lurk
- Fechar a aba de lurk quando a live acabar
- Avisar também quando abrir um lurk (o modo 🔔 sempre avisa, é a função dele)
- Modo dos canais novos (👀 Lurk, 🔔 Só notificar, ⭐ Principal)
- Mensagem no chat ao abrir a live — **só no modo 👀 Lurk**, desligada por
  padrão, com o texto já escrito no campo ("Oi, {canal}! Passando pra deixar
  o lurk 💜", no idioma do navegador) pra tu só alterar se quiser:
  **Desligada**, **Só preencher** (digita na caixa e tu envia) ou **Enviar
  automaticamente** (manda e confere se apareceu no chat; reenvia depois de
  24h se a aba continuar aberta). Variáveis aceitas: `{canal}` e `{nome}`
  viram o nome do canal como aparece na Twitch; `{login}` vira o login (nome
  da URL, em minúsculas). Vai junto no backup. Nunca apaga rascunho teu da
  caixa do chat.

Abrir o lurk na mão (botão no popup/painel) já clica em "Chat" e abre o
player junto com o chat, mesmo se o canal estiver offline. Exportar e
importar backup ficam no painel e também na parte de baixo do popup.

A extensão detecta o idioma do navegador e traduz os textos dela
(português, inglês e espanhol; outros idiomas caem no inglês), incluindo
a mensagem sugerida.
- Checar lives a cada: slider de 5s até 4h (padrão 30s). Abaixo de 30s
  percebe a live mais rápido, mas consulta o serviço de status mais vezes —
  com muitos canais, pode esbarrar no limite dele
- Esperar sair do fullscreen pra abrir (ligado por padrão): com algo em
  tela cheia no navegador, as aberturas automáticas e notificações esperam
  numa fila e são disparadas uma por vez quando tu sair do fullscreen. Ele
  só pergunta ao navegador se alguma janela está em tela cheia — não lê
  outras abas, não coleta dados e não pede permissão nova. Jogo fora do
  navegador ele não tem como ver.
- Máximo de lurks abertos ao mesmo tempo (0 = sem limite; quem passar do
  limite espera uma vaga)
- Horário de silêncio (painel): não abre nem notifica na faixa escolhida;
  aviso pendente sai quando o silêncio acaba
- Favoritos ❤️ ficam no topo da lista; painel tem dashboard, histórico,
  busca/filtros e ações em massa (pausar/retomar todos, fechar todos os lurks)
- Atalhos de teclado (Alt+Shift+L verifica agora; os outros são
  configuráveis em chrome://extensions/shortcuts) e menu de contexto
  "Adicionar ao Lurkerino" no botão direito em links/páginas da Twitch

Cada canal também pode ser **pausado** individualmente, sem sair da lista.

## Backup

No painel, a seção **Backup** exporta tua lista (com modo e pausa de cada
canal) e tuas configurações pra um arquivo `lurkerino-backup-AAAA-MM-DD.json`
na pasta **Downloads** do navegador (sem escolher arquivo; se já existir um
com o mesmo nome, o novo ganha " (1)", " (2)"… e nada é sobrescrito). O
mesmo vale pro **Baixar log** (`lurkerino-log.txt`). A tela só diz que
exportou/baixou depois que o navegador confirma o download completo; se
falhar, ela diz que falhou. Pra restaurar, **Importar** troca lista e
configurações pelas do arquivo: a confirmação mostra quantos canais
atuais serão substituídos por quantos do arquivo antes de confirmar.
O arquivo exportado leva `schemaVersion`; backups
antigos sem esse campo continuam importando.
O número no ícone da extensão mostra quantos canais da lista estão ao vivo.

## Como instalar / atualizar

1. Extrai o `.zip` — dentro dele vem a pasta **`lurkerino`**. Guarda ela num
   lugar que tu não vai apagar depois, porque a extensão roda direto dela.
2. Abre `vivaldi://extensions` (ou `chrome://extensions`).
3. Liga o **Modo do desenvolvedor**.
4. **Carregar sem compactação** e escolhe a pasta `lurkerino`.
5. Se tu tinha a versão antiga instalada (pasta com outro nome): abre o
   painel dela, anota os canais da lista, cola os nomes no painel da nova
   pra importar, e depois remove a extensão antiga. (Nas próximas trocas, o
   botão **Copiar lista** do painel faz isso num clique.) Pra atualizar
   no futuro, extrai por cima da pasta `lurkerino` e clica em **recarregar**
   no card da extensão.

## Avisos honestos

- A aba abre no máximo um intervalo de verificação depois que a live
  começa (padrão: 30 segundos).
- A janelinha carrega **atrás da janela principal**, então tu nem vê ela —
  pode piscar por um instante ao abrir, antes de ir pra trás. Se a janela do
  navegador não for a que está em foco (tu tá no jogo, por exemplo), ela não
  puxa o navegador pra frente.
- Como a extensão não está publicada na Chrome Web Store, o navegador pode
  mostrar um aviso sobre "extensões em modo desenvolvedor" de vez em quando.
  É normal pra extensão instalada na mão assim.

## Permissões — pra que serve cada uma

- **`storage`** — guardar tua lista de canais e configurações, só no teu navegador.
- **`alarms`** — acordar a extensão no intervalo de checagem e nos horários de varredura do inventário de Drops.
- **`tabs`** — abrir/mover/fechar as abas de lurk e saber se já existe aba aberta do canal (pra nunca duplicar).
- **`notifications`** — avisar quando um canal 🔔 entra ao vivo e os avisos de recompensas.
- **`contextMenus`** — o botão direito "Adicionar ao Lurkerino" em links/páginas da Twitch.
- **`downloads`** (nova na v3.8.1) — salvar o backup e o log que tu pediu clicando no botão, direto na pasta Downloads, e confirmar se o download terminou. Não lê nem mexe em nenhum outro download teu.
- **Hosts `decapi.me` e `api.ivr.fi`** — consultar se o canal está ao vivo e buscar nome/avatar (só o login dos canais da tua lista vai pra eles).
- **Content script em `twitch.tv`** — preparar o player da aba de lurk (qualidade/mute da aba), a mensagem opcional no chat e os resgates opt-in de recompensas.

Sem `<all_urls>`, sem API oficial da Twitch, sem login, sem senha, sem coleta de dados de uso.

## Privacidade

A lista de canais e as configurações ficam **só no teu navegador**. Pra
saber se um canal está ao vivo e buscar nome/avatar, a extensão consulta
dois serviços públicos da comunidade — DecAPI (decapi.me) e api.ivr.fi —
enviando apenas o nome (login) dos canais da tua lista. Ela não usa a API
oficial da Twitch, não pede login nem senha, e não coleta dados de uso.

## Limitações conhecidas

- O status ao vivo usa o DecAPI com fallback pra api.ivr.fi; se os dois
  falharem várias vezes, o canal aparece como "status desconhecido".
- A menor qualidade é escolhida pelo menu do player da Twitch; se a
  Twitch mudar o player, essa parte pode precisar de ajuste.
- No Vivaldi, o popup da extensão nem sempre fecha ao clicar fora (bug
  conhecido do navegador); ele recolhe visualmente.

## Compatibilidade Chromium

Funciona em Chrome, Vivaldi, Brave e Edge. Se as notificações não
aparecerem no Brave, ative "Usar serviços do Google para mensagens
push" em brave://settings/privacy. Pra depurar no Vivaldi:
vivaldi://extensions → cartão do Lurkerino → Inspecionar o Service
Worker.

## v3.0 — reformulação

Motor de status rápido (consultas em paralelo, timeouts curtos,
DecAPI validado com fallback api.ivr.fi), log enxuto (só checagens
lentas ou resumo a cada 10), cartões com jogo/título/espectadores
quando a fonte secundária responde, instalação nova com lista vazia
e painel como central (dashboard, histórico, busca, filtros, ações
em massa). Zip sempre com a versão no nome; pasta interna: lurkerino.

## v3.2 — correções do terceiro escrutínio (histórico; modo 🤩 removido na v3.5)

Pool de 8 consultas simultâneas, metadado do cartão sempre fresco
(jogo/título/espectadores buscados pros canais ao vivo), link com
query aceito ao adicionar, fila serial de atualização da lista,
menu de contexto com retorno (link ou página do canal), diagnóstico
desligado por padrão em instalação nova, atalho de pausar/retomar
todos (Alt+Shift+L verifica agora; os outros são configuráveis em
chrome://extensions/shortcuts), textos novos traduzidos e modo 🤩
com rodízio: vários emotes separados por vírgula alternam a cada
envio. Regras do modo 🤩: nada nos primeiros 10 minutos de live,
teto de 24 envios por live, variação de até 20% no intervalo e
respeito ao horário de silêncio. A permissão `contextMenus` serve
só pro botão direito "Adicionar ao Lurkerino".

## v3.5

Modo 🤩 removido por enquanto; backup só exportar/importar (importar substitui); checador de áudio do player na janelinha antes de mover pra janela principal.

## v3.6.0

Popup só-avatar: botão só "Abrir", nome no hover do avatar, borda
vermelha no avatar quando online, ⭐ Principal sem mensagem no chat
(mensagem é só do 👀 Lurk) e reenvio da mensagem automática depois
de 1 dia.

## v3.6.1

Fail-safe de mute: o player só é desmutado depois de confirmar que a
aba está mutada; se o mute falhar, a janelinha fecha com segurança sem
vazar som e o fato fica registrado. Backup pré-import automático com
prévia na confirmação e `schemaVersion` no export. Estado
"❓ Sem resposta" (status desconhecido) visível no popup e no painel,
distinto de offline e fora do número do ícone. Popup só-avatar com
nome+status em `aria-label`/`title` e nome aparecendo também no foco
de teclado.

## v3.6.2 — revisão profunda

Corridas de estado corrigidas (supressão manual não é mais desfeita
por checagem concorrente; trava de abertura/move; fila de fullscreen
religa sozinha e não perde item em falha de rede; supressão que
expira com a live no ar reabre). Chat nunca apaga rascunho, envio
serializado e validado no canal certo; reenvio de 24h só depois de
envio real confirmado. Circuit-breaker nas fontes de status
(429/Retry-After), perfil/metadado com timeout, cache negativo e
rotação. Import validado também no background, com tetos, prévia de
canais válidos e aviso se o backup ligar envio automático; avatar só
da CDN da Twitch. Painel/popup traduzidos por completo (PT/EN/ES),
foco de teclado preservado, contraste e rótulos de acessibilidade.
Testes puros ampliados (14).

## v3.6.3 — aba assumida pra assistir

Se você decide assistir uma aba que abriu em lurk (ativa a aba,
desmuta ela na mão, clica na página ou usa "Ir pra aba"), ela vira
sua: a extensão marca a aba como assumida e não remuta, não muda a
qualidade, não fecha quando a live acaba, não fecha no "fechar todos
os lurks" e não reenvia a mensagem de 24h nela. O marcador sai da
URL, então recarregar a aba também não reprepara o lurk. A marca vale
até a aba fechar ou a live acabar; o próximo lurk abre outra aba.
Antes, a checagem periódica remutava a aba desmutada pra assistir.

## v3.7.0 — Recompensas: baú de pontos + Drops 🎁

Resgates automáticos **opt-in, desligados por padrão**, na seção
**Recompensas** do painel (ligar cada um pede confirmação com aviso):

- **Baú de pontos**: detecta o bônus resgatável no resumo de pontos do
  chat das abas de lurk e clica uma vez, confirmando que o baú sumiu.
  Nunca clica em botão de gastar pontos. Não gera notificação.
- **Drops na live**: detecta botão de resgatar Drop na aba da live,
  resgata e notifica (resgatado/falha).
- **Inventário de Drops**: varredura espaçada (ao abrir o navegador e a
  cada ~45 min) **só se já houver aba da Twitch aberta**; resgata
  pendentes, avisa Drop perto de expirar e lê o progresso visível
  quando a página mostra. Com o navegador fechado, nada acontece.
- **Pausa geral** das recompensas (painel e popup) e **exceção por
  canal** no cartão: seguir o global / ligadas / desligadas. Aba que tu
  assumiu pra assistir só resgata se o canal estiver em "ligadas".
- Histórico local de resgates com totais do dia, "último baú detectado
  há X" e botão **Testar seletores** (sem clicar) pra diagnosticar se a
  Twitch mudar a página.

⚠️ **Risco honesto**: automatizar cliques de resgate pode ir contra os
Termos da Twitch — a conta é tua, liga só se tu aceita o risco. Sem API
privada, sem tokens, sem truque pra esconder a automação. As configs de
recompensas vão no backup (importar um backup com resgates ligados avisa
antes de substituir).

## v3.7.1 — cartão do painel + import sem pré-import

Rodapé do cartão do canal reorganizado: o seletor de recompensas
("🎁 Seguir o global / ligadas / desligadas") fica em linha própria,
largura total, e Favoritar / Vigiar este canal / Remover ficam numa
linha de ações dentro do cartão, sem vazar pra fora em nenhuma
largura do painel. Importar backup não baixa mais o arquivo de
segurança pré-import automático — continua só Exportar/Importar
substituindo, com a prévia de quantos canais serão substituídos na
confirmação.

## v3.7.2 — rede de testes + consertos P0

Versão de fundação, saída da análise completa + debate com IAs amigas
(2026-12-24). Nada de recurso novo chamativo — é conserto de borda e
rede de segurança:

- **Rede de testes de verdade**: coração da extensão (background) com
  cenários automáticos, contratos popup/painel/idiomas e trava que
  impede gerar zip com teste vermelho.
- **Canal não bloqueia mais pra sempre** depois de tu assumir um lurk
  e a live acabar com a aba aberta: o próximo lurk abre outra aba, a
  tua fica intocada.
- **Mute que falha tenta de novo** com espera crescente (teto de 5
  por live), em vez de perder o lurk em silêncio.
- **Drop que falhou continua pendente** na lista — o aviso de
  "perto de expirar" volta a valer pra ele.
- **Aba assumida para de resgatar na hora** (sem janela de config
  velha), salvo exceção explícita "ligadas neste canal".
- **Importar backup é forte**: recompensas e mensagem de chat entram
  **desligadas** sempre (texto preservado), a prévia lista tudo que é
  sensível no arquivo, e ligar recompensa por canal pede a mesma
  confirmação de Termos dos globais. Sem backup pré-import.
- **Migração antiga da mensagem de chat** consertada (upgrade antigo
  não perde mais o envio em silêncio).
- **Popup recolhido do Vivaldi** não vaza mais botão clicável;
  textos de acessibilidade e dois textos visíveis agora traduzem
  de verdade em inglês/espanhol.
- **Instrumentação do Drops** (só observar): o log de diagnóstico
  passa a registrar o estado do botão, tempos e o motivo de cada
  desfecho, pra caçar a causa do resgate que não confirma — sem
  mudar clique nenhum e sem tentativa cega.

## v3.7.3 — mensagem já escrita + log sem escolher arquivo

O campo "Mensagem no chat ao abrir a live" agora já vem preenchido com
"Oi, {canal}! Passando pra deixar o lurk 💜" (no idioma do navegador) —
é só alterar se quiser. O modo continua **desligado** por padrão e quem
já tinha mensagem própria não perde nada; apagar o campo volta pra frase
padrão. O texto explicativo abaixo do campo lista as variáveis aceitas:
`{canal}` e `{nome}` (nome do canal como aparece na Twitch) e `{login}`
(login, nome da URL em minúsculas) — `{nome}` é novo, apelido de
`{canal}`.

O log de diagnóstico também simplificou: acabou o passo de escolher
um arquivo antes. O log fica guardado dentro da extensão (últimos
1000 eventos, os velhos são descartados) e o botão **📄 Baixar log**
no painel gera o `lurkerino-log.txt` na hora. Ligar/desligar o
registro e o formato das linhas continuam os mesmos.

## v3.7.4 — recompensas em toda aba + Drop expirado ignorado

Dois pedidos do Bio depois do teste real de 25/12:

- **Baú/Drops em qualquer aba da Twitch**: com os interruptores de
  recompensas ligados, o resgate vale em **toda aba da Twitch
  aberta** — aba manual que tu abriu, aba que tu assumiu pra
  assistir e canal fora da lista também. Quem manda é o global +
  pausa geral + exceção por canal ("desligadas neste canal"
  bloqueia, "ligadas neste canal" força mesmo com o global
  desligado; fora da lista segue o global). Na aba assumida, **só a
  recompensa** é mexida: mute, qualidade, fechar e mensagem
  continuam intocados. Nunca gasta teus pontos. (Isso substitui a
  regra da v3.7.0 de que a aba assumida só resgatava com exceção
  explícita.)
- **Drop expirado não tenta de novo**: se o cartão do inventário já
  disser que a recompensa expirou/está indisponível, nem clica. Se
  o clique abrir o modal "Esta recompensa expirou… não está mais
  disponível", fecha o modal e marca aquela campanha/recompensa
  como **ignorada pra sempre** (guardado na extensão): não tenta
  de novo, não conta pendente, não conta falha e não notifica.
  Modal pedindo **vincular/conectar conta** nunca é clicado
  ("Conectar/Connect/Conectar cuenta" jamais) e entra em espera
  longa antes de qualquer nova tentativa. Modal de confirmação de
  resgate de verdade é confirmado uma vez e conferido.
- O painel mostra quantos Drops expirados/indisponíveis estão
  ignorados, e o log de diagnóstico registra o texto sanitizado do
  modal e o canal (login da URL) de cada detecção/resgate.
## v3.7.5 — log enxuto, mensagem honesta e inventário paciente

Quatro pontos do log real de 26/12, pesquisados e debatidos com as
IAs amigas antes de implementar:

- **Log sem spam de scan**: o alarme de 1 minuto que acorda as abas
  continua igual, mas o log só registra quando o estado muda
  (número de abas elegíveis, pausado, desligado) + um resumo a cada
  15 minutos. O teto continua 1000 eventos — agora eles cobrem
  muito mais tempo. O painel mostra o tamanho guardado por tipo de
  dado (log, históricos, canais…), sem permissão nova.
- **Mensagem no chat em 3 estados**: antes de clicar em enviar, a
  extensão grava a intenção; depois classifica **confirmada**,
  **incerta** (clicou mas não deu pra confirmar — nunca reenvia pra
  não duplicar, bloqueia nova tentativa por 24h e avisa com texto
  honesto) ou **não enviada** (rascunho teu, aba assumida, recusa
  explícita da Twitch tipo modo lento/só seguidores). Confirmação
  tardia só de leitura pode promover incerta pra confirmada.
  Rascunho nunca é apagado e aba assumida não é tocada.
- **Inventário paciente**: se a varredura de Drops não conseguir
  entregar o pedido pra aba, o erro entra classificado no log, ela
  tenta de novo uma vez em ~10 minutos e só te avisa na segunda
  falha seguida ou se ficar mais de ~2 horas sem varredura boa
  (varredura manual que falha avisa na hora). Cada varredura tem
  identidade própria pra nunca clicar duas vezes no mesmo Drop, e
  a aba criada pela extensão é fechada por alarme — aba tua nunca
  é fechada.

## v3.7.6 — aba do inventário não fica mais aberta

Correção do bug reportado em 26/12: a varredura do inventário de
Drops abria uma aba e deixava ela aberta quando não tinha nada pra
resgatar. A causa: a limpeza só fechava a aba criada se a URL ainda
tivesse o marcador `?lurkerino_ext=inventory`, mas a Twitch remove
essa query ao carregar a página — a aba era desanexada e, na
varredura seguinte, reutilizada como se fosse tua, pra sempre.

Agora a aba criada pela extensão fecha **sempre** ao fim da
varredura — sem candidatos, só Drops ignorados, com resgate, em
falha, no watchdog e quando o pedido nem entrega (mesmo com retry
agendado) — desde que ainda esteja na página do inventário. Se tu
**ativar** a aba criada durante a varredura, ela vira tua e nunca
fecha, mesmo trocando de aba depois. Se ela navegar pra fora do
inventário, também fica. Aba de inventário que tu já tinha aberta
continua nunca sendo fechada; se ela ainda tiver o marcador da
extensão (sobra de varredura anterior), é tratada como nossa e
fecha ao fim. O log de diagnóstico registra cada limpeza
(`inventario-limpeza`) com o resultado e o motivo.

## v3.7.7 — sem lurk duplicado e inventário sem aba presa

Dois bugs do log real de 27/12:

**Lurk duplicado**: se a aba de um canal já estava aberta — tu
abriu na mão, assumiu pra assistir ou ela ficou da live anterior —
o Lurkerino podia abrir outra do mesmo canal ao lado. Agora, antes
de abrir, ele varre **todas as abas de todas as janelas** pelo
endereço do canal (aceita barra final, `/chat`, popout do chat e
aba ainda carregando): achou uma, ela conta como presente, nada
novo abre e o log registra `abrir-dedupe` com o motivo. A aba
assumida/manual continua tua — não é remutada, não fecha no fim da
live e não recebe mensagem; ela só impede a duplicada. Subpágina
do canal (ex.: `/videos`) não conta como presença.

**Aba do inventário presa**: a varredura de Drops criava a aba e a
primeira entrega respondia "página errada" na hora (a Twitch ainda
estava roteando a página), a aba ficava aberta e só o retry de
10 minutos depois varria e fechava. Agora "página errada"/"ocupado"
em aba criada pela extensão são tratados como transitórios: a
entrega repete por até 30 segundos até a página assentar, e a
varredura conclui em segundos. Se mesmo assim falhar de verdade, a
aba criada fecha na hora (mesmo fora da página do inventário, desde
que dentro da Twitch) e o retry de 10 minutos acontece sem aba
esperando aberta. Se tu ativar a aba criada durante a varredura,
ela vira tua e não fecha; aba de inventário que tu já tinha aberta
continua nunca sendo fechada.

## v3.7.8 — sem abertura repetida do mesmo canal

Bug do log real de 27/12: um canal apareceu como "abrir" 7 vezes
em 22 segundos. Na prática só 1 aba abriu — as outras tentativas
aconteceram com a janelinha de pré-carregamento ocupada por outro
canal: cada tentativa entrava na fila e logava "abrir" de novo,
sem trava por canal.

Agora existe uma trava de abertura por canal, guardada na extensão
com horário: já na fila, pré-carregando ou com abertura em
andamento, nenhuma tentativa nova reentra — ela registra
`abertura-bloqueada` com o motivo (no máximo 1 vez por minuto por
canal) e espera a vez. O log `abrir` só aparece quando a aba é
criada de verdade. A fila de aberturas adiadas (fullscreen) também
não aceita mais o mesmo canal duas vezes, nem com chamadas ao
mesmo tempo, e entradas duplicadas antigas são limpas na leitura.
Trava velha (mais de 2 minutos, ex.: o navegador dormiu no meio)
expira sozinha e não prende o canal.

## v3.8.0 — visual novo: vigia noturno

Identidade própria, sem o roxo da Twitch: fundo sólido escuro esverdeado,
verde-farol (`#3fae7a`) na ação principal e no sinal de "monitorando",
sem gradiente, sem glow e sem vidro fosco nos cartões. Popup e painel
usam os mesmos tokens de cor (ver `DESIGN.md`).

Cada canal agora mostra um selo de estado com cor, forma e nome escrito:
**AO VIVO** (círculo cheio), **OFFLINE** (círculo vazado), **PAUSADO**
(duas barras), **SEM RESPOSTA** (losango tracejado) e **VERIFICANDO**
(arco aberto) — dá pra distinguir sem depender só da cor. No topo, um
pontinho verde cheio indica monitoramento ligado; vazado, desligado.

Nenhuma função mudou: mesma vigilância, mesmos modos, mesmas
recompensas (continuam desligadas por padrão).

## v3.8.1 — backup e log baixam de verdade

Clicar **Exportar backup** ou **Baixar log** mostrava "exportado/baixado"
mas nenhum arquivo aparecia no Vivaldi. O download antigo era um link
invisível clicado por código (o do log ainda era cancelado na mesma hora
pela própria extensão) e o sucesso era exibido sem confirmação nenhuma.

Agora quem baixa é o navegador, pela API oficial de downloads
(`chrome.downloads`): o arquivo vai direto pra pasta Downloads, com o
mesmo nome de sempre, sem sobrescrever um anterior, e a tela só confirma
depois que o navegador avisa que o download terminou. Se falhar, a tela
diz que falhou (com o motivo), em vez de fingir sucesso.

Permissão nova: **`downloads`** — serve só pra salvar o backup
(`lurkerino-backup-AAAA-MM-DD.json`) e o log (`lurkerino-log.txt`) que tu
pediu clicando no botão, e pra saber se o download terminou ou falhou.
Ela não lê nem mexe em nenhum outro download teu. Visual e resto das
funções iguais aos da v3.8.0.

## v3.8.2 — visual novo: a preguiça na moita

A cara do Lurkerino agora é a arte aprovada: a preguiça tan espiando
entre duas moitas, um olho aberto e o outro fechado. Essa arte virou
o ícone oficial (16, 48 e 128px, com o rosto bem de perto pra dar pra
reconhecer até no tamanho menorzinho da barra do navegador) e a
referência de todas as cores e formas da interface — ver `DESIGN.md`.

O fundo virou verde-floresta profundo (`#00261c`), os cartões são
verde-moita com contorno escuro grosso e sombra sólida, igual ao
traço da ilustração. Os botões têm forma de folha: o principal é
folha clara (`#71904c`) apontando pra um lado, o secundário é
verde-moita (`#325f32`) apontando pro outro, como as duas moitas da
arte. Passar o mouse levanta o botão e clareia; clicar afunda;
desabilitado apaga e perde a sombra. O tan da preguiça (`#d3a977`)
marca o título, o modo ativo do canal e o foco do teclado. No topo,
o pontinho de "monitorando" virou o olho dela: aberto quando está
vigiando, fechado quando está desligado — e o texto do resumo
continua dizendo o mesmo em palavras.

Os selos de estado (AO VIVO, OFFLINE, PAUSADO, SEM RESPOSTA,
VERIFICANDO) continuam com cor, forma e nome escrito, e o contraste
dos textos foi medido pra ficar legível (AA). Nenhuma função mudou:
mesma vigilância, mesmos modos, mesmas recompensas (continuam
desligadas por padrão).

## v3.8.3 — cartões com respiro, sem texto cortado

O visual moita da v3.8.2 ficou, mas no popup os cartões estavam
apertados: o selo OFFLINE/AO VIVO vazava por baixo dos botões e a
linha de status cortava no meio ("Ao vivo ..."). Agora cada cartão do
popup tem duas linhas — avatar, selo e status em cima (status quebra
em até duas linhas, elipse só se passar disso) e os botões embaixo,
alinhados à direita, sem espremer o texto. O popup ficou um pouco
mais largo (400px). No painel, nome do canal, status e a linha de
jogo/título/espectadores também quebram em linhas em vez de cortar,
e o texto completo aparece ao passar o mouse. Nenhuma função mudou.
