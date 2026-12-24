// Idioma automático do Lurkerino: detecta o idioma do navegador e
// traduz os textos da extensão. Português, inglês e espanhol por
// enquanto; qualquer outro idioma cai no inglês.

const LURKERINO_LANG = (() => {
  let lang = "";
  try {
    lang =
      (typeof chrome !== "undefined" &&
        chrome.i18n &&
        chrome.i18n.getUILanguage()) ||
      (typeof navigator !== "undefined" && navigator.language) ||
      "";
  } catch {
    lang = "";
  }
  lang = String(lang).toLowerCase();
  if (lang.startsWith("pt")) return "pt";
  if (lang.startsWith("es")) return "es";
  return "en";
})();

const LURKERINO_STRINGS = {
  pt: {
    suggestedChatMessage: "Oi, {canal}! Passando pra deixar o lurk 💜",
    paused: "Pausado",
    loadingPreload: "Carregando na janelinha…",
    waitingFullscreen: "Ao vivo · esperando sair do fullscreen pra abrir",
    queuedLurk: "Na fila pra abrir o lurk",
    liveFor: "Ao vivo há {uptime}",
    live: "Ao vivo",
    lurkOpen: " · lurk aberto",
    notifyOnly: " · só notificação",
    mainMode: " · modo principal",
    closedToday: " · fechado por ti, só reabre amanhã",
    waitingSlot: " · esperando vaga",
    offline: "Offline",
    offlineTomorrow: "Offline · lurk só amanhã",
    checking: "Verificando…",
    monitoringOff: "Monitoramento desligado",
    noChannels: "Nenhum canal na lista ainda",
    summaryLive: "{live} ao vivo de {total} {canal}",
    channelSingular: "canal",
    channelPlural: "canais",
    goToTab: "Ir",
    goToTabTitle: "Ir pra aba do lurk",
    goToChannel: "Abrir",
    goToChannelTitle: "Abrir o canal numa aba nova, normalmente, mesmo offline",
    pauseChannel: "Pausar este canal",
    resumeChannel: "Voltar a vigiar este canal",
    remove: "Remover",
    removeTitle: "Remover da lista",
    modeLurkTitle:
      "Modo lurk: abre a aba sozinho, mutada e na menor qualidade. Clica pra só notificar.",
    modeNotifyTitle:
      "Modo notificação: só avisa quando entrar ao vivo. Clica pra virar principal.",
    statusUnknown: "❓ Sem resposta — status desconhecido ({count} falhas seguidas)",
    addedChannels: "Adicionados: {list}",
    duplicateChannels: "Já estavam na lista: {list}",
    rejectedChannels: "Ignorados (nome inválido): {list}",
    favoriteTitle: "Favorito: fica no topo da lista, online ou offline",
    modeMainTitle:
      "Modo principal: abre na frente, com som e qualidade automática. Clica pra virar lurk.",
    lastCheck: "Última verificação às {time}",
    notCheckedYet: "Ainda não verificado",
    goToTabFull: "Ir pra aba",
    closeTab: "Fechar aba",
    watchChannel: " Vigiar este canal",
    copied: "Copiado!",
    copyList: "Copiar lista",
    listInField: "Lista no campo acima",
    backupExported:
      "Backup exportado com {count} {canal} e tuas configurações. 💾",
    backupInvalid: "Esse arquivo não parece um backup do Lurkerino.",
    backupInvalidJson:
      "Esse arquivo não parece um backup do Lurkerino (não é um JSON válido).",
    backupReplaceConfirm:
      "Substituir tua lista e configurações atuais pelo backup?\n\nTeus {current} canais atuais serão substituídos pelos {count} canais do arquivo. Antes de importar, um backup de segurança do estado atual é baixado automaticamente.",
    backupRestored: "Backup restaurado: lista e configurações substituídas. ✅",
    backupFailed: "Não consegui importar esse backup.",
    notifyLiveTitle: "{name} entrou ao vivo! 👀",
    notifyOnlyTitle: "{name} entrou ao vivo! 🔔",
    notifyPreloading:
      "Lurk carregando numa janelinha atrás da janela principal; já movo a aba pra ela.",
    notifyLurkOpened:
      "Aba de lurk aberta (aba mutada, player com som, menor qualidade).",
    notifyOnlyBody: "A live tá online. Clica pra assistir ou abre o lurk.",
    goToTabButton: "Ir pra aba",
    watchButton: "Assistir",
    openLurkButton: "Abrir lurk",
    chatFailedTitle: "Mensagem não enviada no chat de {name}",
    chatFailedBody:
      "Tentei enviar e a mensagem não apareceu no chat. Pode ser chat só pra seguidores, modo lento ou login expirado.",
    contextAdd: "Adicionar ao Lurkerino",
    contextAdded: "Canal adicionado: {list}",
    contextDuplicate: "Já estava na lista: {list}",
    contextRejected: "Link não reconhecido como canal da Twitch.",
    allPaused: "Todos os canais pausados.",
    allResumed: "Todos os canais voltaram a ser vigiados.",
    backupChatSendWarning: "⚠️ Esse backup liga o envio automático de mensagem no chat.",
    backupConfirmAgain: "Clica em Importar de novo pra confirmar.",
    modeNotifyLabel: "🔔 Notificar",
    modeMainLabel: "⭐ Principal",
    favoriteOn: "❤️ Favorito",
    favoriteOff: "🤍 Favoritar",
    dashLive: "ao vivo", dashMonitored: "monitorados",
    dashTabs: "abas de lurk", dashQueue: "na fila",
    dashToday: "lurks hoje", dashWeek: "de lurk na semana",
    histLive: "🔴 entrou ao vivo", histOffline: "⚫ live acabou",
    histLurk: "👀 lurk aberto",
    histMuteFail: "🔇 mute da aba falhou — lurk fechado por segurança",
    histNotifyFail: "🔔 notificação falhou",
    notifyFallback: "Notificações do sistema indisponíveis neste navegador. Últimos avisos: ",
    logEvents: "Eventos registrados", logChecks: "Checagens",
    logAvg: "tempo médio", logHeap: "Heap JS da extensão",
    logStorage: "Armazenamento", logTabs: "Abas no navegador",
    logLurkTabs: "de lurk", logWindows: "janela(s)",
    logLast: "Último evento", logIn: "em",
    logChosen: "Arquivo escolhido: {name}. Cada evento novo entra nele automaticamente.",
    logCancelled: "Escolha cancelada ou não suportada neste navegador.",
    logNoPermission: "Sem permissão de escrita no arquivo; o log continua guardado aqui dentro.",
    noFilterResults: "Nenhum canal bate com a busca/filtro.",
    viewers: "espectadores",
    rewardDropGeneric: "Drop da Twitch",
    rewardDropClaimedTitle: "🎁 Drop resgatado!",
    rewardDropClaimedBody: "{campaign} foi resgatado e já tá no teu inventário.",
    rewardDropFailTitle: "🎁 Não consegui resgatar um Drop",
    rewardDropFailBody: "Tentei resgatar {campaign} e o botão continuou lá. Confere o inventário de Drops quando puder.",
    rewardDropExpiringTitle: "⏰ Drop perto de expirar",
    rewardDropExpiringBody: "{campaign} expira em menos de 24h e ainda não foi resgatado.",
    rewardInventoryFailBody: "Não consegui varrer o inventário de Drops desta vez. Tento de novo na próxima varredura.",
    rewardSelectorTitle: "⚠️ Resgate automático pode ter quebrado",
    rewardSelectorBody: "O resumo de pontos do chat não foi encontrado — a Twitch pode ter mudado a página. Usa o botão 'Testar seletores' no painel.",
    rewardsTitle: "Recompensas",
    rewardsPausedLabel: "Pausar todas as recompensas",
    claimBonusLabel: "Resgatar o baú de pontos do canal automaticamente",
    claimDropsLabel: "Resgatar Drops na aba da live automaticamente",
    claimInventoryLabel: "Varrer o inventário de Drops e resgatar pendentes",
    rewardsWarning: "⚠️ Automação de resgates pode ir contra os Termos da Twitch e a conta é tua — liga só se tu aceita o risco. Tudo desligado por padrão; o baú não gera notificação, Drop resgatado/falha/prazo sim. Com o navegador fechado, nada é resgatado nem varrido.",
    rewardsTermsConfirm: "Isso automatiza cliques de resgate na Twitch, o que pode ir contra os Termos dela. Ligar mesmo assim?",
    rewardsStatus: "Hoje: 🧰 {bonus} baú(s) · 🎁 {drops} Drop(s) · falhas: {failed}",
    rewardsLastBonus: "Último baú detectado: {when}",
    rewardsLastBonusNever: "Nenhum baú detectado ainda.",
    rewardsLastInventory: "Última varredura do inventário: {when}",
    rewardsProgress: "Progresso de Drops (última leitura):",
    rewardsHistoryTitle: "Histórico de resgates",
    rewardsHistoryEmpty: "Nenhum resgate registrado ainda.",
    rewardsTestSelectors: "🔍 Testar seletores (sem clicar)",
    rewardsScanInventory: "🎁 Varrer inventário agora",
    rewardsClearHistory: "Limpar histórico",
    rewardsTestResult: "Aba testada: {login} · resumo de pontos: {summary} · baú presente: {bonus} · botões de Drop: {drops} · progresso legível: {progress}",
    rewardsTestNoTab: "Nenhuma aba da Twitch aberta pra testar. Abre uma live e tenta de novo.",
    rewardsScanStarted: "Varredura do inventário pedida — se houver aba da Twitch aberta, ela roda em segundo plano.",
    rewardsScanSkipped: "Varredura não rodou: {reason}.",
    rewardsPerChannel: "Recompensas",
    rewardsInherit: "Seguir o global",
    rewardsOn: "Ligadas neste canal",
    rewardsOff: "Desligadas neste canal",
    rewardHistBonus: "🧰 baú de pontos",
    rewardHistDrop: "🎁 Drop",
    rewardHistOk: "resgatado",
    rewardHistFail: "falhou",
    rewardsPopupSummary: "🎁 Hoje: {bonus} baú(s) · {drops} Drop(s)",
    backupRewardsWarning: "⚠️ Esse backup liga resgates automáticos (baú/Drops).",
  },
  en: {
    suggestedChatMessage: "Hi, {canal}! Just dropping by to lurk 💜",
    paused: "Paused",
    loadingPreload: "Loading in the little window…",
    waitingFullscreen: "Live · waiting to leave fullscreen to open",
    queuedLurk: "Queued to open the lurk",
    liveFor: "Live for {uptime}",
    live: "Live",
    lurkOpen: " · lurk open",
    notifyOnly: " · notify only",
    mainMode: " · main mode",
    closedToday: " · closed by you, reopens tomorrow",
    waitingSlot: " · waiting for a slot",
    offline: "Offline",
    offlineTomorrow: "Offline · lurk tomorrow only",
    checking: "Checking…",
    monitoringOff: "Monitoring off",
    noChannels: "No channels in the list yet",
    summaryLive: "{live} live out of {total} {canal}",
    channelSingular: "channel",
    channelPlural: "channels",
    goToTab: "Go",
    goToTabTitle: "Go to the lurk tab",
    goToChannel: "Open",
    goToChannelTitle: "Open the channel in a new tab, normally, even offline",
    pauseChannel: "Pause this channel",
    resumeChannel: "Watch this channel again",
    remove: "Remove",
    removeTitle: "Remove from list",
    modeLurkTitle:
      "Lurk mode: opens the tab by itself, muted, lowest quality. Click for notify only.",
    modeNotifyTitle:
      "Notify mode: only alerts you when it goes live. Click for main mode.",
    statusUnknown: "❓ No response — status unknown ({count} failures in a row)",
    addedChannels: "Added: {list}",
    duplicateChannels: "Already in the list: {list}",
    rejectedChannels: "Ignored (invalid name): {list}",
    favoriteTitle: "Favorite: stays at the top of the list, online or offline",
    modeMainTitle:
      "Main mode: opens up front, with sound and auto quality. Click for lurk mode.",
    lastCheck: "Last checked at {time}",
    notCheckedYet: "Not checked yet",
    goToTabFull: "Go to tab",
    closeTab: "Close tab",
    watchChannel: " Watch this channel",
    copied: "Copied!",
    copyList: "Copy list",
    listInField: "List in the field above",
    backupExported: "Backup exported with {count} {canal} and your settings. 💾",
    backupInvalid: "This file doesn't look like a Lurkerino backup.",
    backupInvalidJson:
      "This file doesn't look like a Lurkerino backup (not valid JSON).",
    backupReplaceConfirm:
      "Replace your current list and settings with the backup?\n\nYour {current} current channels will be replaced by the {count} channels in the file. Before importing, a safety backup of the current state is downloaded automatically.",
    backupRestored: "Backup restored: list and settings replaced. ✅",
    backupFailed: "Couldn't import that backup.",
    notifyLiveTitle: "{name} is live! 👀",
    notifyOnlyTitle: "{name} is live! 🔔",
    notifyPreloading:
      "Lurk loading in a little window behind the main one; moving the tab over soon.",
    notifyLurkOpened:
      "Lurk tab open (tab muted, player with sound, lowest quality).",
    notifyOnlyBody: "The stream is online. Click to watch or open the lurk.",
    goToTabButton: "Go to tab",
    watchButton: "Watch",
    openLurkButton: "Open lurk",
    chatFailedTitle: "Message not sent in {name}'s chat",
    chatFailedBody:
      "I tried to send it and the message didn't show up in chat. It may be followers-only chat, slow mode, or an expired login.",
    contextAdd: "Add to Lurkerino",
    contextAdded: "Channel added: {list}",
    contextDuplicate: "Already in the list: {list}",
    contextRejected: "Link not recognized as a Twitch channel.",
    allPaused: "All channels paused.",
    allResumed: "All channels are being watched again.",
    backupChatSendWarning: "⚠️ This backup turns on automatic chat messages.",
    backupConfirmAgain: "Click Import again to confirm.",
    modeNotifyLabel: "🔔 Notify",
    modeMainLabel: "⭐ Main",
    favoriteOn: "❤️ Favorite",
    favoriteOff: "🤍 Favorite",
    dashLive: "live", dashMonitored: "monitored",
    dashTabs: "lurk tabs", dashQueue: "queued",
    dashToday: "lurks today", dashWeek: "of lurk this week",
    histLive: "🔴 went live", histOffline: "⚫ stream ended",
    histLurk: "👀 lurk opened",
    histMuteFail: "🔇 tab mute failed — lurk closed for safety",
    histNotifyFail: "🔔 notification failed",
    notifyFallback: "System notifications unavailable in this browser. Latest notices: ",
    logEvents: "Recorded events", logChecks: "Checks",
    logAvg: "average time", logHeap: "Extension JS heap",
    logStorage: "Storage", logTabs: "Browser tabs",
    logLurkTabs: "lurk", logWindows: "window(s)",
    logLast: "Last event", logIn: "at",
    logChosen: "Chosen file: {name}. Each new event is appended automatically.",
    logCancelled: "Choice cancelled or not supported in this browser.",
    logNoPermission: "No write permission for the file; the log stays stored inside.",
    noFilterResults: "No channel matches the search/filter.",
    viewers: "viewers",
    rewardDropGeneric: "Twitch Drop",
    rewardDropClaimedTitle: "🎁 Drop claimed!",
    rewardDropClaimedBody: "{campaign} was claimed and is in your inventory.",
    rewardDropFailTitle: "🎁 Couldn't claim a Drop",
    rewardDropFailBody: "I tried to claim {campaign} and the button stayed there. Check your Drops inventory when you can.",
    rewardDropExpiringTitle: "⏰ Drop expiring soon",
    rewardDropExpiringBody: "{campaign} expires in less than 24h and hasn't been claimed yet.",
    rewardInventoryFailBody: "I couldn't scan the Drops inventory this time. I'll retry on the next scan.",
    rewardSelectorTitle: "⚠️ Auto-claim may be broken",
    rewardSelectorBody: "The chat points summary wasn't found — Twitch may have changed the page. Use the 'Test selectors' button in the panel.",
    rewardsTitle: "Rewards",
    rewardsPausedLabel: "Pause all rewards",
    claimBonusLabel: "Automatically claim the channel points bonus chest",
    claimDropsLabel: "Automatically claim Drops in the stream tab",
    claimInventoryLabel: "Scan the Drops inventory and claim pending Drops",
    rewardsWarning: "⚠️ Automating claims may violate Twitch's Terms and it's your account — only turn this on if you accept the risk. Everything is off by default; the chest doesn't notify, claimed/failed/expiring Drops do. With the browser closed, nothing is claimed or scanned.",
    rewardsTermsConfirm: "This automates claim clicks on Twitch, which may violate its Terms. Turn it on anyway?",
    rewardsStatus: "Today: 🧰 {bonus} chest(s) · 🎁 {drops} Drop(s) · failures: {failed}",
    rewardsLastBonus: "Last chest detected: {when}",
    rewardsLastBonusNever: "No chest detected yet.",
    rewardsLastInventory: "Last inventory scan: {when}",
    rewardsProgress: "Drops progress (last reading):",
    rewardsHistoryTitle: "Claim history",
    rewardsHistoryEmpty: "No claims recorded yet.",
    rewardsTestSelectors: "🔍 Test selectors (no clicking)",
    rewardsScanInventory: "🎁 Scan inventory now",
    rewardsClearHistory: "Clear history",
    rewardsTestResult: "Tested tab: {login} · points summary: {summary} · chest present: {bonus} · Drop buttons: {drops} · readable progress: {progress}",
    rewardsTestNoTab: "No Twitch tab open to test. Open a stream and try again.",
    rewardsScanStarted: "Inventory scan requested — if a Twitch tab is open, it runs in the background.",
    rewardsScanSkipped: "Scan didn't run: {reason}.",
    rewardsPerChannel: "Rewards",
    rewardsInherit: "Follow global",
    rewardsOn: "On for this channel",
    rewardsOff: "Off for this channel",
    rewardHistBonus: "🧰 points chest",
    rewardHistDrop: "🎁 Drop",
    rewardHistOk: "claimed",
    rewardHistFail: "failed",
    rewardsPopupSummary: "🎁 Today: {bonus} chest(s) · {drops} Drop(s)",
    backupRewardsWarning: "⚠️ This backup turns on automatic claims (chest/Drops).",
  },
  es: {
    suggestedChatMessage: "¡Hola, {canal}! Paso a dejar el lurk 💜",
    paused: "Pausado",
    loadingPreload: "Cargando en la ventanita…",
    waitingFullscreen: "En vivo · esperando salir de pantalla completa",
    queuedLurk: "En fila para abrir el lurk",
    liveFor: "En vivo desde hace {uptime}",
    live: "En vivo",
    lurkOpen: " · lurk abierto",
    notifyOnly: " · solo notificar",
    mainMode: " · modo principal",
    closedToday: " · cerrado por ti, reabre mañana",
    waitingSlot: " · esperando un lugar",
    offline: "Sin conexión",
    offlineTomorrow: "Sin conexión · lurk solo mañana",
    checking: "Verificando…",
    monitoringOff: "Monitoreo apagado",
    noChannels: "Ningún canal en la lista todavía",
    summaryLive: "{live} en vivo de {total} {canal}",
    channelSingular: "canal",
    channelPlural: "canales",
    goToTab: "Ir",
    goToTabTitle: "Ir a la pestaña del lurk",
    goToChannel: "Abrir",
    goToChannelTitle: "Abrir el canal en una pestaña nueva, normalmente, aunque esté offline",
    pauseChannel: "Pausar este canal",
    resumeChannel: "Volver a vigilar este canal",
    remove: "Quitar",
    removeTitle: "Quitar de la lista",
    modeLurkTitle:
      "Modo lurk: abre la pestaña solo, silenciada y en la menor calidad. Clic para solo notificar.",
    modeNotifyTitle:
      "Modo notificación: solo avisa cuando entra en vivo. Clic para modo principal.",
    statusUnknown: "❓ Sin respuesta — estado desconocido ({count} fallos seguidos)",
    addedChannels: "Añadidos: {list}",
    duplicateChannels: "Ya estaban en la lista: {list}",
    rejectedChannels: "Ignorados (nombre inválido): {list}",
    favoriteTitle: "Favorito: queda arriba de la lista, en vivo o no",
    modeMainTitle:
      "Modo principal: abre al frente, con sonido y calidad automática. Clic para modo lurk.",
    lastCheck: "Última verificación a las {time}",
    notCheckedYet: "Aún no verificado",
    goToTabFull: "Ir a la pestaña",
    closeTab: "Cerrar pestaña",
    watchChannel: " Vigilar este canal",
    copied: "¡Copiado!",
    copyList: "Copiar lista",
    listInField: "Lista en el campo de arriba",
    backupExported:
      "Backup exportado con {count} {canal} y tu configuración. 💾",
    backupInvalid: "Este archivo no parece un backup de Lurkerino.",
    backupInvalidJson:
      "Este archivo no parece un backup de Lurkerino (no es un JSON válido).",
    backupReplaceConfirm:
      "¿Reemplazar tu lista y configuración actuales por el backup?\n\nTus {current} canales actuales serán reemplazados por los {count} canales del archivo. Antes de importar, se descarga automáticamente un backup de seguridad del estado actual.",
    backupRestored: "Backup restaurado: lista y configuración reemplazadas. ✅",
    backupFailed: "No pude importar ese backup.",
    notifyLiveTitle: "¡{name} está en vivo! 👀",
    notifyOnlyTitle: "¡{name} está en vivo! 🔔",
    notifyPreloading:
      "Lurk cargando en una ventanita detrás de la principal; ya muevo la pestaña.",
    notifyLurkOpened:
      "Pestaña de lurk abierta (pestaña silenciada, reproductor con sonido, menor calidad).",
    notifyOnlyBody: "El directo está en línea. Clic para ver o abrir el lurk.",
    goToTabButton: "Ir a la pestaña",
    watchButton: "Ver",
    openLurkButton: "Abrir lurk",
    chatFailedTitle: "Mensaje no enviada en el chat de {name}",
    chatFailedBody:
      "Lo intenté y el mensaje no apareció en el chat. Puede ser chat solo para seguidores, modo lento o sesión expirada.",
    contextAdd: "Agregar a Lurkerino",
    contextAdded: "Canal agregado: {list}",
    contextDuplicate: "Ya estaba en la lista: {list}",
    contextRejected: "Enlace no reconocido como canal de Twitch.",
    allPaused: "Todos los canales pausados.",
    allResumed: "Todos los canales vuelven a ser vigilados.",
    backupChatSendWarning: "⚠️ Este backup activa el envío automático de mensajes en el chat.",
    backupConfirmAgain: "Haz clic en Importar otra vez para confirmar.",
    modeNotifyLabel: "🔔 Notificar",
    modeMainLabel: "⭐ Principal",
    favoriteOn: "❤️ Favorito",
    favoriteOff: "🤍 Marcar favorito",
    dashLive: "en vivo", dashMonitored: "monitoreados",
    dashTabs: "pestañas de lurk", dashQueue: "en la fila",
    dashToday: "lurks hoy", dashWeek: "de lurk en la semana",
    histLive: "🔴 entró en vivo", histOffline: "⚫ terminó el directo",
    histLurk: "👀 lurk abierto",
    histMuteFail: "🔇 falló el silencio de la pestaña — lurk cerrado por seguridad",
    histNotifyFail: "🔔 falló la notificación",
    notifyFallback: "Notificaciones del sistema no disponibles en este navegador. Últimos avisos: ",
    logEvents: "Eventos registrados", logChecks: "Verificaciones",
    logAvg: "tiempo medio", logHeap: "Heap JS de la extensión",
    logStorage: "Almacenamiento", logTabs: "Pestañas en el navegador",
    logLurkTabs: "de lurk", logWindows: "ventana(s)",
    logLast: "Último evento", logIn: "en",
    logChosen: "Archivo elegido: {name}. Cada evento nuevo entra automáticamente.",
    logCancelled: "Elección cancelada o no soportada en este navegador.",
    logNoPermission: "Sin permiso de escritura en el archivo; el log queda guardado aquí dentro.",
    noFilterResults: "Ningún canal coincide con la búsqueda/filtro.",
    viewers: "espectadores",
    rewardDropGeneric: "Drop de Twitch",
    rewardDropClaimedTitle: "🎁 ¡Drop reclamado!",
    rewardDropClaimedBody: "{campaign} fue reclamado y ya está en tu inventario.",
    rewardDropFailTitle: "🎁 No pude reclamar un Drop",
    rewardDropFailBody: "Intenté reclamar {campaign} y el botón siguió ahí. Revisa el inventario de Drops cuando puedas.",
    rewardDropExpiringTitle: "⏰ Drop a punto de expirar",
    rewardDropExpiringBody: "{campaign} expira en menos de 24h y aún no fue reclamado.",
    rewardInventoryFailBody: "No pude revisar el inventario de Drops esta vez. Lo intento en la próxima revisión.",
    rewardSelectorTitle: "⚠️ El reclamo automático puede haberse roto",
    rewardSelectorBody: "No se encontró el resumen de puntos del chat — Twitch puede haber cambiado la página. Usa el botón 'Probar selectores' en el panel.",
    rewardsTitle: "Recompensas",
    rewardsPausedLabel: "Pausar todas las recompensas",
    claimBonusLabel: "Reclamar automáticamente el cofre de puntos del canal",
    claimDropsLabel: "Reclamar Drops automáticamente en la pestaña del directo",
    claimInventoryLabel: "Revisar el inventario de Drops y reclamar pendientes",
    rewardsWarning: "⚠️ Automatizar reclamos puede ir contra los Términos de Twitch y la cuenta es tuya — actívalo solo si aceptas el riesgo. Todo desactivado por defecto; el cofre no notifica, Drop reclamado/fallo/plazo sí. Con el navegador cerrado, nada se reclama ni se revisa.",
    rewardsTermsConfirm: "Esto automatiza clics de reclamo en Twitch, lo que puede ir contra sus Términos. ¿Activarlo igual?",
    rewardsStatus: "Hoy: 🧰 {bonus} cofre(s) · 🎁 {drops} Drop(s) · fallos: {failed}",
    rewardsLastBonus: "Último cofre detectado: {when}",
    rewardsLastBonusNever: "Ningún cofre detectado todavía.",
    rewardsLastInventory: "Última revisión del inventario: {when}",
    rewardsProgress: "Progreso de Drops (última lectura):",
    rewardsHistoryTitle: "Historial de reclamos",
    rewardsHistoryEmpty: "Ningún reclamo registrado todavía.",
    rewardsTestSelectors: "🔍 Probar selectores (sin hacer clic)",
    rewardsScanInventory: "🎁 Revisar inventario ahora",
    rewardsClearHistory: "Limpiar historial",
    rewardsTestResult: "Pestaña probada: {login} · resumen de puntos: {summary} · cofre presente: {bonus} · botones de Drop: {drops} · progreso legible: {progress}",
    rewardsTestNoTab: "Ninguna pestaña de Twitch abierta para probar. Abre un directo e inténtalo de nuevo.",
    rewardsScanStarted: "Revisión del inventario pedida — si hay una pestaña de Twitch abierta, corre en segundo plano.",
    rewardsScanSkipped: "La revisión no corrió: {reason}.",
    rewardsPerChannel: "Recompensas",
    rewardsInherit: "Seguir el global",
    rewardsOn: "Activadas en este canal",
    rewardsOff: "Desactivadas en este canal",
    rewardHistBonus: "🧰 cofre de puntos",
    rewardHistDrop: "🎁 Drop",
    rewardHistOk: "reclamado",
    rewardHistFail: "falló",
    rewardsPopupSummary: "🎁 Hoy: {bonus} cofre(s) · {drops} Drop(s)",
    backupRewardsWarning: "⚠️ Esta copia activa reclamos automáticos (cofre/Drops).",
  },
};

function t(key, vars) {
  let text =
    (LURKERINO_STRINGS[LURKERINO_LANG] &&
      LURKERINO_STRINGS[LURKERINO_LANG][key]) ||
    LURKERINO_STRINGS.pt[key] ||
    key;
  if (vars) {
    for (const [name, value] of Object.entries(vars)) {
      text = text.replaceAll("{" + name + "}", String(value));
    }
  }
  return text;
}

// Textos fixos do popup/painel (em português no HTML), traduzidos na
// hora de mostrar conforme o idioma detectado.
const LURKERINO_STATIC = {
  en: {
    "Carregando…": "Loading…",
    Painel: "Panel",
    "Abrir o painel com a lista de canais numa aba":
      "Open the panel with the channel list in a tab",
    "Adicionar canal (ex.: nomedocanal)": "Add channel (e.g. nomedocanal)",
    Adicionar: "Add",
    "Nenhum canal na lista. Adiciona um aí em cima que o Lurkerino fica de olho e abre o lurk sozinho quando a live começar. 👀":
      "No channels in the list. Add one above and Lurkerino will keep an eye out and open the lurk by itself when the stream starts. 👀",
    "Nenhum canal na lista ainda. Adiciona um aí em cima que o Lurkerino fica de olho e abre o lurk sozinho quando a live começar. 👀":
      "No channels in the list yet. Add one above and Lurkerino will keep an eye out and open the lurk by itself when the stream starts. 👀",
    Configurações: "Settings",
    "Monitorar os canais": "Monitor channels",
    "Carregar primeiro numa janelinha sem foco":
      "Load first in a little window without focus",
    "Carregar primeiro numa janelinha atrás da janela principal, sem roubar o foco, e depois mover a aba pra ela":
      "Load first in a little window behind the main window, without stealing focus, then move the tab over",
    "Fixar as abas de lurk": "Pin lurk tabs",
    "Fechar a aba quando a live acabar": "Close the tab when the stream ends",
    "Fechar a aba de lurk quando a live acabar":
      "Close the lurk tab when the stream ends",
    "Avisar também quando abrir um lurk": "Also notify when a lurk opens",
    "Modo dos canais novos": "Mode for new channels",
    "🔔 Só notificar": "🔔 Notify only",
    "⭐ Principal": "⭐ Main",
    "👀 Lurk — abre a aba sozinho": "👀 Lurk — opens the tab by itself",
    "🔔 Só notificar — avisa e não abre nada":
      "🔔 Notify only — alerts you, opens nothing",
    "⭐ Principal — abre na frente pra assistir":
      "⭐ Main — opens up front to watch",
    "Checar lives a cada": "Check streams every",
    "Abaixo de 30s ele percebe a live mais rápido, mas consulta o serviço de status mais vezes — com muitos canais na lista, pode esbarrar no limite dele. Intervalos longos economizam rede, mas a aba pode demorar pra abrir depois que a live começa.":
      "Below 30s it notices streams faster, but queries the status service more often — with many channels it may hit its limit. Long intervals save bandwidth, but the tab may take longer to open after the stream starts.",
    "Mensagem no chat ao abrir a live": "Chat message when opening a stream",
    Desligada: "Off",
    "Só preencher": "Fill only",
    "Enviar automaticamente": "Send automatically",
    "Desligado por padrão. Ligado, quando a extensão abrir uma live sozinha (lurk ou principal), ela manda esse texto no chat do canal —":
      "Off by default. When on, whenever the extension opens a stream by itself (lurk or main), it sends this text to the channel chat —",
    "vira o nome do canal. Não manda quando tu abre na mão nem em aba que já estava aberta. A mensagem vai junto no backup.":
      "becomes the channel name. It doesn't send when you open manually or in a tab that was already open. The message is included in the backup.",
    "Esperar sair do fullscreen pra abrir":
      "Wait to leave fullscreen before opening",
    "Máximo de lurks abertos (0 = sem limite)":
      "Max open lurks (0 = no limit)",
    "Máximo de lurks abertos ao mesmo tempo (0 = sem limite)":
      "Max lurks open at the same time (0 = no limit)",
    "Verificar agora": "Check now",
    "Verificação a cada ~30 segundos. Lurk = aba mutada, player com som, menor qualidade da live.":
      "Checks on the interval you pick. Lurk = tab muted, player with sound, lowest stream quality.",
    "Adicionar canais": "Add channels",
    "Nome do canal, link da Twitch, ou vários separados por vírgula":
      "Channel name, Twitch link, or several separated by commas",
    "Exemplos:": "Examples:",
    ". Se o canal já estiver ao vivo, o lurk abre na hora.":
      ". If the channel is already live, the lurk opens right away.",
    "Canais da lista": "Channels in the list",
    "Copiar lista": "Copy list",
    "Salva tua lista de canais (com o modo e a pausa de cada um) e tuas configurações num arquivo no computador. Serve pra trocar de navegador/PC, reinstalar sem perder nada ou guardar uma cópia de segurança.":
      "Saves your channel list (with each channel's mode and pause) and your settings to a file on your computer. Handy for switching browser/PC, reinstalling without losing anything, or keeping a safety copy.",
    "💾 Exportar backup": "💾 Export backup",
    "Importar": "Import",
    "Como funciona": "How it works",
    "Lurkerino — Meus canais": "Lurkerino — My channels",
    "Carregando…": "Loading…",
    "Atividade recente": "Recent activity",
    "Buscar e ações rápidas": "Search and quick actions",
    "Todos": "All",
    "Só ao vivo": "Live only",
    "Só offline": "Offline only",
    "❓ Sem resposta": "❓ No response",
    "Só pausados": "Paused only",
    "Só favoritos": "Favorites only",
    "Só com aba aberta": "With open tab only",
    "⏸️ Pausar todos": "⏸️ Pause all",
    "▶️ Retomar todos": "▶️ Resume all",
    "🧹 Fechar todos os lurks": "🧹 Close all lurks",
    "A busca e o filtro só mudam o que aparece aqui — a vigilância continua igual.": "Search and filter only change what shows here — monitoring stays the same.",
    "Buscar canal…": "Search channel…",
    "Horário de silêncio (não abre nem notifica)": "Quiet hours (doesn't open or notify)",
    "Das": "From",
    "às": "to",
    "🎁 Recompensas": "🎁 Rewards",
    "Resgatar o baú de pontos do canal automaticamente":
      "Automatically claim the channel points bonus chest",
    "Resgatar Drops na aba da live automaticamente":
      "Automatically claim Drops in the stream tab",
    "Varrer o inventário de Drops e resgatar pendentes":
      "Scan the Drops inventory and claim pending Drops",
    "Pausar todas as recompensas": "Pause all rewards",
    "🔍 Testar seletores (sem clicar)": "🔍 Test selectors (no clicking)",
    "🎁 Varrer inventário agora": "🎁 Scan inventory now",
    "Limpar histórico": "Clear history",
    "Histórico de resgates": "Claim history",
    "Analisador (testes)": "Analyzer (testing)",
    "Registrar log de diagnóstico": "Record diagnostic log",
    "Registra cada evento da extensão (checagens, aberturas, mensagens, fechamentos) com tempo e memória. Escolhe um arquivo — pode ser no Desktop — e cada evento é acrescentado nele na hora. Se o navegador barrar a escrita, o log continua guardado aqui dentro e tu baixa quando quiser.": "Records each extension event (checks, openings, messages, closings) with time and memory. Pick a file — Desktop works — and each event is appended right away. If the browser blocks writing, the log stays stored inside and you download it whenever.",
    "📄 Escolher arquivo de log": "📄 Choose log file",
    "Baixar log": "Download log",
    "Limpar log": "Clear log",
    "Vale só pro modo 👀 Lurk. Em \"Só preencher\", quando a extensão abrir a live sozinha, ela digita esse texto na caixa do chat e tu envia manualmente quando quiser. Em \"Enviar automaticamente\", ela manda sozinha e confere se a mensagem apareceu no chat —": "Only for 👀 Lurk mode. In \"Fill only\", when the extension opens the stream by itself, it types this text into the chat box and you send it manually. In \"Send automatically\", it sends by itself and checks the message appeared in chat —",
    "No intervalo que tu escolher (padrão 30 segundos, de 5s até 4h no slider), o Lurkerino pergunta se cada canal da lista está ao vivo.": "At the interval you choose (default 30 seconds, 5s to 4h on the slider), Lurkerino asks whether each listed channel is live.",
    "Um canal entrou ao vivo → a live carrega numa janelinha pequena,": "A channel went live → the stream loads in a small window,",
    "atrás da janela principal e sem roubar o foco": "behind the main window without stealing focus",
    "do que tu tá fazendo.": "from what you're doing.",
    "Carregou → a aba é movida pra tua janela principal, em segundo plano, com a": "Loaded → the tab moves to your main window, in the background, with the",
    "aba mutada": "tab muted",
    "(o player fica com som, pra Twitch te contar como espectador) e na": "(the player keeps sound, so Twitch counts you as a viewer) and at the",
    "menor qualidade que aquela live tiver": "lowest quality that stream has",
    "— ele lê as opções do player e escolhe a menor, seja 160p, 360p ou a que houver.": "— it reads the player options and picks the lowest, 160p, 360p or whatever exists.",
    "Se vários canais entrarem ao vivo juntos, as janelinhas abrem": "If several channels go live together, the little windows open",
    "uma de cada vez": "one at a time",
    ", em fila.": ", in a queue.",
    "Fechou uma aba de lurk na mão? Ele entende o recado: aquele canal": "Closed a lurk tab by hand? It gets the message: that channel",
    "só volta a abrir amanhã": "only reopens tomorrow",
    ", mesmo se a live cair e voltar hoje. Abrir o lurk na mão pelo painel/popup ignora isso.": ", even if the stream drops and returns today. Opening the lurk manually from panel/popup overrides this.",
    "Cada canal tem um modo:": "Each channel has a mode:",
    "(abre escondido),": "(opens hidden),",
    "(só avisa) ou": "(only notifies) or",
    "(abre na frente, com som e qualidade automática, pra assistir).": "(opens up front, with sound and auto quality, to watch).",
    "Se tu ligar a": "If you turn on the",
    "mensagem no chat": "chat message",
    "nas configurações, ela é enviada quando a extensão abre a live sozinha.": "in settings, it is sent when the extension opens the stream by itself (👀 Lurk only).",
    "No": "In",
    ": quando a live começa, tu recebe a notificação e nada abre — clicar nela abre a live pra assistir, ou tu manda abrir o lurk pelo botão da notificação.": ": when the stream starts, you get the notification and nothing opens — clicking it opens the stream to watch, or you open the lurk from the notification button.",
    "Se a aba do canal já estiver aberta, ele não abre outra nem mexe nela.": "If the channel tab is already open, it doesn't open another or touch it.",
    "Com algo em": "With something in",
    "tela cheia no navegador": "browser fullscreen",
    "(um vídeo, por exemplo), as aberturas automáticas esperam numa fila e são disparadas uma por vez quando tu sair do fullscreen. Ele só pergunta ao navegador se alguma janela está em tela cheia — não lê outras abas nem coleta nada.": "(a video, for example), automatic openings wait in a queue and fire one at a time when you leave fullscreen. It only asks the browser whether a window is fullscreen — it doesn't read other tabs or collect anything.",
  },
  es: {
    "Carregando…": "Cargando…",
    Painel: "Panel",
    "Abrir o painel com a lista de canais numa aba":
      "Abrir el panel con la lista de canales en una pestaña",
    "Adicionar canal (ex.: nomedocanal)": "Agregar canal (ej.: nomedocanal)",
    Adicionar: "Agregar",
    "Nenhum canal na lista. Adiciona um aí em cima que o Lurkerino fica de olho e abre o lurk sozinho quando a live começar. 👀":
      "Ningún canal en la lista. Agrega uno arriba y Lurkerino estará atento y abrirá el lurk solo cuando empiece el directo. 👀",
    "Nenhum canal na lista ainda. Adiciona um aí em cima que o Lurkerino fica de olho e abre o lurk sozinho quando a live começar. 👀":
      "Ningún canal en la lista todavía. Agrega uno arriba y Lurkerino estará atento y abrirá el lurk solo cuando empiece el directo. 👀",
    Configurações: "Configuración",
    "Monitorar os canais": "Monitorear los canales",
    "Carregar primeiro numa janelinha sem foco":
      "Cargar primero en una ventanita sin foco",
    "Carregar primeiro numa janelinha atrás da janela principal, sem roubar o foco, e depois mover a aba pra ela":
      "Cargar primero en una ventanita detrás de la ventana principal, sin robar el foco, y después mover la pestaña",
    "Fixar as abas de lurk": "Fijar las pestañas de lurk",
    "Fechar a aba quando a live acabar":
      "Cerrar la pestaña cuando termine el directo",
    "Fechar a aba de lurk quando a live acabar":
      "Cerrar la pestaña de lurk cuando termine el directo",
    "Avisar também quando abrir um lurk":
      "Avisar también cuando se abra un lurk",
    "Modo dos canais novos": "Modo de los canales nuevos",
    "🔔 Só notificar": "🔔 Solo notificar",
    "⭐ Principal": "⭐ Principal",
    "👀 Lurk — abre a aba sozinho": "👀 Lurk — abre la pestaña solo",
    "🔔 Só notificar — avisa e não abre nada":
      "🔔 Solo notificar — avisa y no abre nada",
    "⭐ Principal — abre na frente pra assistir":
      "⭐ Principal — abre al frente para ver",
    "Checar lives a cada": "Verificar directos cada",
    "Abaixo de 30s ele percebe a live mais rápido, mas consulta o serviço de status mais vezes — com muitos canais na lista, pode esbarrar no limite dele. Intervalos longos economizam rede, mas a aba pode demorar pra abrir depois que a live começa.":
      "Por debajo de 30s nota el directo más rápido, pero consulta el servicio de estado más veces — con muchos canales puede chocar con su límite. Intervalos largos ahorran red, pero la pestaña puede tardar en abrir tras empezar el directo.",
    "Mensagem no chat ao abrir a live": "Mensaje en el chat al abrir el directo",
    Desligada: "Desactivado",
    "Só preencher": "Solo rellenar",
    "Enviar automaticamente": "Enviar automáticamente",
    "Desligado por padrão. Ligado, quando a extensão abrir uma live sozinha (lurk ou principal), ela manda esse texto no chat do canal —":
      "Apagado por defecto. Encendido, cuando la extensión abre un directo sola (lurk o principal), manda este texto al chat del canal —",
    "vira o nome do canal. Não manda quando tu abre na mão nem em aba que já estava aberta. A mensagem vai junto no backup.":
      "se convierte en el nombre del canal. No manda cuando abres a mano ni en una pestaña ya abierta. El mensaje va en el backup.",
    "Esperar sair do fullscreen pra abrir":
      "Esperar a salir de pantalla completa para abrir",
    "Máximo de lurks abertos (0 = sem limite)":
      "Máximo de lurks abiertos (0 = sin límite)",
    "Máximo de lurks abertos ao mesmo tempo (0 = sem limite)":
      "Máximo de lurks abiertos a la vez (0 = sin límite)",
    "Verificar agora": "Verificar ahora",
    "Verificação a cada ~30 segundos. Lurk = aba mutada, player com som, menor qualidade da live.":
      "Verifica en el intervalo que elijas. Lurk = pestaña silenciada, reproductor con sonido, menor calidad del directo.",
    "Adicionar canais": "Agregar canales",
    "Nome do canal, link da Twitch, ou vários separados por vírgula":
      "Nombre del canal, enlace de Twitch, o varios separados por comas",
    "Exemplos:": "Ejemplos:",
    ". Se o canal já estiver ao vivo, o lurk abre na hora.":
      ". Si el canal ya está en vivo, el lurk abre al instante.",
    "Canais da lista": "Canales de la lista",
    "Copiar lista": "Copiar lista",
    "Salva tua lista de canais (com o modo e a pausa de cada um) e tuas configurações num arquivo no computador. Serve pra trocar de navegador/PC, reinstalar sem perder nada ou guardar uma cópia de segurança.":
      "Guarda tu lista de canales (con el modo y la pausa de cada uno) y tu configuración en un archivo en la computadora. Sirve para cambiar de navegador/PC, reinstalar sin perder nada o guardar una copia de seguridad.",
    "💾 Exportar backup": "💾 Exportar backup",
    "Importar": "Importar",
    "Como funciona": "Cómo funciona",
    "Lurkerino — Meus canais": "Lurkerino — Mis canales",
    "Carregando…": "Cargando…",
    "Atividade recente": "Actividad reciente",
    "Buscar e ações rápidas": "Buscar y acciones rápidas",
    "Todos": "Todos",
    "Só ao vivo": "Solo en vivo",
    "Só offline": "Solo sin conexión",
    "❓ Sem resposta": "❓ Sin respuesta",
    "Só pausados": "Solo pausados",
    "Só favoritos": "Solo favoritos",
    "Só com aba aberta": "Solo con pestaña abierta",
    "⏸️ Pausar todos": "⏸️ Pausar todos",
    "▶️ Retomar todos": "▶️ Reanudar todos",
    "🧹 Fechar todos os lurks": "🧹 Cerrar todos los lurks",
    "A busca e o filtro só mudam o que aparece aqui — a vigilância continua igual.": "La búsqueda y el filtro solo cambian lo que se ve aquí — la vigilancia sigue igual.",
    "Buscar canal…": "Buscar canal…",
    "Horário de silêncio (não abre nem notifica)": "Horario de silencio (no abre ni notifica)",
    "Das": "De",
    "às": "a",
    "🎁 Recompensas": "🎁 Recompensas",
    "Resgatar o baú de pontos do canal automaticamente":
      "Reclamar automáticamente el cofre de puntos del canal",
    "Resgatar Drops na aba da live automaticamente":
      "Reclamar Drops automáticamente en la pestaña del directo",
    "Varrer o inventário de Drops e resgatar pendentes":
      "Revisar el inventario de Drops y reclamar pendientes",
    "Pausar todas as recompensas": "Pausar todas las recompensas",
    "🔍 Testar seletores (sem clicar)": "🔍 Probar selectores (sin hacer clic)",
    "🎁 Varrer inventário agora": "🎁 Revisar inventario ahora",
    "Limpar histórico": "Limpiar historial",
    "Histórico de resgates": "Historial de reclamos",
    "Analisador (testes)": "Analizador (pruebas)",
    "Registrar log de diagnóstico": "Registrar log de diagnóstico",
    "Registra cada evento da extensão (checagens, aberturas, mensagens, fechamentos) com tempo e memória. Escolhe um arquivo — pode ser no Desktop — e cada evento é acrescentado nele na hora. Se o navegador barrar a escrita, o log continua guardado aqui dentro e tu baixa quando quiser.": "Registra cada evento de la extensión (verificaciones, aperturas, mensajes, cierres) con tiempo y memoria. Elige un archivo — puede ser en el Escritorio — y cada evento se agrega al instante. Si el navegador bloquea la escritura, el log queda guardado aquí dentro y lo descargas cuando quieras.",
    "📄 Escolher arquivo de log": "📄 Elegir archivo de log",
    "Baixar log": "Descargar log",
    "Limpar log": "Limpiar log",
    "No intervalo que tu escolher (padrão 30 segundos, de 5s até 4h no slider), o Lurkerino pergunta se cada canal da lista está ao vivo.": "En el intervalo que elijas (30 segundos por defecto, de 5s a 4h en el control), Lurkerino pregunta si cada canal de la lista está en vivo.",
    "Um canal entrou ao vivo → a live carrega numa janelinha pequena,": "Un canal entró en vivo → el directo carga en una ventanita,",
    "atrás da janela principal e sem roubar o foco": "detrás de la ventana principal y sin robar el foco",
    "do que tu tá fazendo.": "de lo que estás haciendo.",
    "Carregou → a aba é movida pra tua janela principal, em segundo plano, com a": "Cargó → la pestaña se mueve a tu ventana principal, en segundo plano, con la",
    "aba mutada": "pestaña silenciada",
    "(o player fica com som, pra Twitch te contar como espectador) e na": "(el reproductor mantiene el sonido, para que Twitch te cuente como espectador) y en la",
    "menor qualidade que aquela live tiver": "menor calidad que tenga ese directo",
    "— ele lê as opções do player e escolhe a menor, seja 160p, 360p ou a que houver.": "— lee las opciones del reproductor y elige la menor, 160p, 360p o la que haya.",
    "Se vários canais entrarem ao vivo juntos, as janelinhas abrem": "Si varios canales entran en vivo juntos, las ventanitas abren",
    "uma de cada vez": "una por vez",
    ", em fila.": ", en fila.",
    "Fechou uma aba de lurk na mão? Ele entende o recado: aquele canal": "¿Cerraste una pestaña de lurk a mano? Entiende el mensaje: ese canal",
    "só volta a abrir amanhã": "solo vuelve a abrir mañana",
    ", mesmo se a live cair e voltar hoje. Abrir o lurk na mão pelo painel/popup ignora isso.": ", aunque el directo caiga y vuelva hoy. Abrir el lurk a mano desde el panel/popup lo ignora.",
    "Cada canal tem um modo:": "Cada canal tiene un modo:",
    "(abre escondido),": "(abre escondido),",
    "(só avisa) ou": "(solo avisa) o",
    "(abre na frente, com som e qualidade automática, pra assistir).": "(abre al frente, con sonido y calidad automática, para mirar).",
    "Se tu ligar a": "Si activas el",
    "mensagem no chat": "mensaje en el chat",
    "nas configurações, ela é enviada quando a extensão abre a live sozinha.": "en la configuración, se envía cuando la extensión abre el directo sola (solo 👀 Lurk).",
    "No": "En",
    ": quando a live começa, tu recebe a notificação e nada abre — clicar nela abre a live pra assistir, ou tu manda abrir o lurk pelo botão da notificação.": ": cuando el directo empieza, recibes la notificación y nada abre — hacer clic abre el directo para mirar, o abres el lurk desde el botón de la notificación.",
    "Se a aba do canal já estiver aberta, ele não abre outra nem mexe nela.": "Si la pestaña del canal ya está abierta, no abre otra ni la toca.",
    "Com algo em": "Con algo en",
    "tela cheia no navegador": "pantalla completa en el navegador",
    "(um vídeo, por exemplo), as aberturas automáticas esperam numa fila e são disparadas uma por vez quando tu sair do fullscreen. Ele só pergunta ao navegador se alguma janela está em tela cheia — não lê outras abas nem coleta nada.": "(un video, por ejemplo), las aperturas automáticas esperan en una fila y se disparan una por vez al salir de pantalla completa. Solo pregunta al navegador si alguna ventana está en pantalla completa — no lee otras pestañas ni recopila nada.",
    "Vale só pro modo 👀 Lurk. Em \"Só preencher\", quando a extensão abrir a live sozinha, ela digita esse texto na caixa do chat e tu envia manualmente quando quiser. Em \"Enviar automaticamente\", ela manda sozinha e confere se a mensagem apareceu no chat —": "Solo para el modo 👀 Lurk. En \"Solo rellenar\", cuando la extensión abre el directo sola, escribe este texto en la caja del chat y lo envías manualmente. En \"Enviar automáticamente\", lo manda sola y verifica que el mensaje apareció en el chat —",
  },
};

function applyStaticI18n() {
  if (typeof document === "undefined") return;
  document.documentElement.lang =
    LURKERINO_LANG === "pt"
      ? "pt-BR"
      : LURKERINO_LANG === "es"
        ? "es"
        : "en";
  const chatText = document.getElementById("chatMessageText");
  if (chatText) chatText.placeholder = t("suggestedChatMessage");
  if (LURKERINO_LANG === "pt") return;
  const map = LURKERINO_STATIC[LURKERINO_LANG] || {};
  const normalize = (text) => text.replace(/\s+/g, " ").trim();
  const walker = document.createTreeWalker(
    document.body,
    NodeFilter.SHOW_TEXT
  );
  const nodes = [];
  while (walker.nextNode()) nodes.push(walker.currentNode);
  for (const node of nodes) {
    const translated = map[normalize(node.textContent)];
    if (translated) node.textContent = translated;
  }
  for (const el of document.querySelectorAll("[placeholder], [title]")) {
    for (const attr of ["placeholder", "title"]) {
      const value = el.getAttribute(attr);
      if (value && map[normalize(value)]) {
        el.setAttribute(attr, map[normalize(value)]);
      }
    }
  }
  if (map[normalize(document.title)]) {
    document.title = map[normalize(document.title)];
  }
}
