// Roda bem no início da página da Twitch, antes do player carregar.
// Só mexe em alguma coisa nas abas abertas pela extensão (marcadas com
// ?lurkerino_ext=lurk na URL).
//
// A Twitch guarda a qualidade e o mudo do player no localStorage:
//   video-quality: {"default":"160p30"}  (160p = menor qualidade)
//   video-muted:   {"default":true}
// Guardamos os valores originais e restauramos na próxima aba normal
// da Twitch, pra qualidade baixa do lurk não "vazar" pras outras lives.

(() => {
  try {
    const params = new URLSearchParams(location.search);
    let mode = params.get("lurkerino_ext");
    // Aba de lurk que o usuário assumiu pra assistir: nesta sessão da
    // aba, nunca repreparar (nem num reload — a URL ainda tem o
    // marcador e sem isso o reload voltava pra menor qualidade/mudo).
    let userAssumed = false;
    try {
      userAssumed =
        mode === "lurk" &&
        sessionStorage.getItem("lurkerino-assumed") === "1";
    } catch {}
    if (userAssumed) mode = null; // trata como aba normal dele
    const preload =
      params.get("lurkerino_preload") === "1";
    const ORIGINAL_KEY = "lurkerino-original";

    const readOriginal = () => {
      try {
        const parsed = JSON.parse(localStorage.getItem(ORIGINAL_KEY));
        return parsed && typeof parsed === "object" ? parsed : null;
      } catch { return null; }
    };
    const saveOriginal = () => {
      if (!readOriginal()) {
        localStorage.setItem(
          ORIGINAL_KEY,
          JSON.stringify({
            quality: localStorage.getItem("video-quality"),
            muted: localStorage.getItem("video-muted"),
            volume: localStorage.getItem("volume"),
            mature: localStorage.getItem("mature"),
          })
        );
      }
      return readOriginal() || {};
    };
    const restoreOriginal = () => {
      const original = readOriginal();
      if (!original) { localStorage.removeItem(ORIGINAL_KEY); return; }
      const put = (key, value) => {
        if (value == null) localStorage.removeItem(key);
        else localStorage.setItem(key, value);
      };
      put("video-quality", original.quality);
      put("video-muted", original.muted);
      put("volume", original.volume);
      put("mature", original.mature);
      localStorage.removeItem(ORIGINAL_KEY);
    };

    // Ao assumir a aba, devolve as preferências originais só onde o
    // lurk ainda está mandando (160p/mudo): se ele já mudou qualidade
    // ou som na mão, a escolha dele fica.
    const restoreForAssumed = () => {
      const original = readOriginal();
      if (!original) return;
      const put = (key, value) => {
        if (value == null) localStorage.removeItem(key);
        else localStorage.setItem(key, value);
      };
      if (localStorage.getItem("video-quality") === '{"default":"160p30"}') {
        put("video-quality", original.quality);
      }
      if (localStorage.getItem("video-muted") === '{"default":true}') {
        put("video-muted", original.muted);
      }
      localStorage.removeItem(ORIGINAL_KEY);
    };

    let audioTimer = null;
    let prepTimer = null;
    const markAssumedLocal = (notifyBackground = true) => {
      if (userAssumed) return;
      userAssumed = true;
      try { sessionStorage.setItem("lurkerino-assumed", "1"); } catch {}
      // Tira o marcador da URL: reload vira aba normal, sem repreparar.
      try {
        const url = new URL(location.href);
        for (const key of ["lurkerino_ext", "lurkerino_preload",
                           "lurkerino_chat", "lurkerino_openchat"]) {
          url.searchParams.delete(key);
        }
        history.replaceState(history.state, "", url.toString());
      } catch {}
      restoreForAssumed();
      if (audioTimer) clearInterval(audioTimer);
      if (prepTimer) clearInterval(prepTimer);
      if (notifyBackground) {
        try {
          chrome.runtime.sendMessage({ type: "tabAssumedByUser" });
        } catch {}
      }
    };

    if (mode === "lurk") {
      const original = saveOriginal();
      localStorage.setItem("video-quality", '{"default":"160p30"}');
      // Fail-safe: o player nasce mutado e só é desmutado depois que o
      // background confirma que a aba está mutada (forcePlayerAudio).
      // Player com som e volume, aba mutada: é assim que conta espectador.
      localStorage.setItem("video-muted", '{"default":true}');
      const originalVolume = parseFloat(original.volume);
      localStorage.setItem(
        "volume",
        originalVolume > 0 ? String(originalVolume) : "0.5"
      );
      localStorage.setItem("mature", "true");
    } else if (mode === "principal") {
      const original = saveOriginal();
      // Modo principal: qualidade automática.
      localStorage.setItem("video-quality", '{"default":"auto"}');
      localStorage.setItem("video-muted", '{"default":false}');
      const originalVolume = parseFloat(original.volume);
      if (!(originalVolume > 0)) localStorage.setItem("volume", "0.5");
      localStorage.setItem("mature", "true");
    } else if (userAssumed) {
      // Reload da aba assumida: preserva qualidade/som que ele escolheu.
      restoreForAssumed();
      try {
        const url = new URL(location.href);
        for (const key of ["lurkerino_ext", "lurkerino_preload",
                           "lurkerino_chat", "lurkerino_openchat"]) {
          url.searchParams.delete(key);
        }
        history.replaceState(history.state, "", url.toString());
      } catch {}
    } else {
      restoreOriginal();
    }

    // Nem toda live tem 160p (canal sem transcodificação só tem a qualidade
    // da fonte, por exemplo). Então, depois que o player carrega, abrimos o
    // menu de qualidade dele, lemos as opções que aquela live realmente tem
    // e clicamos na menor. O 160p30 do localStorage é só o chute inicial.
    const waitFor = (selector, timeoutMs) =>
      new Promise((resolve) => {
        const started = Date.now();
        const tick = () => {
          const el = document.querySelector(selector);
          if (el) return resolve(el);
          if (Date.now() - started > timeoutMs) return resolve(null);
          setTimeout(tick, 200);
        };
        tick();
      });

    const optionLabel = (input) => {
      const label =
        input.closest("label") ||
        (input.id &&
          document.querySelector('label[for="' + CSS.escape(input.id) + '"]'));
      let el = label || input.parentElement;
      for (let i = 0; i < 3 && el; i++) {
        const text = (el.textContent || "").trim();
        if (/\d{3,4}p/.test(text) || /auto/i.test(text)) return text;
        el = el.parentElement;
      }
      return "";
    };

    const enforceLowestQuality = async () => {
      if (userAssumed) return false;
      const settingsButton = await waitFor(
        '[data-a-target="player-settings-button"]',
        8000
      );
      if (!settingsButton) return false;

      // Esconde o menu enquanto mexemos nele, pra não piscar na tela.
      const mask = document.createElement("style");
      mask.textContent =
        '[data-a-target="player-settings-menu"]{visibility:hidden !important;pointer-events:none !important;}';
      document.documentElement.append(mask);

      try {
        if (!document.querySelector('[data-a-target="player-settings-menu"]')) {
          settingsButton.click();
        }
        const qualityItem = await waitFor(
          '[data-a-target="player-settings-menu-item-quality"]',
          2500
        );
        if (!qualityItem) {
          // Sem item de qualidade = live só com a qualidade da fonte.
          // Ela já é a menor (e única) disponível.
          return true;
        }
        qualityItem.click();

        // Espera as opções de qualidade aparecerem.
        let radios = [];
        const started = Date.now();
        while (Date.now() - started < 4000) {
          const menu = document.querySelector(
            '[data-a-target="player-settings-menu"]');
          radios = menu
            ? [...menu.querySelectorAll('input[type="radio"]')] : [];
          if (radios.length >= 2) break;
          await new Promise((r) => setTimeout(r, 200));
        }
        if (radios.length === 0) return false;

        const parsed = radios
          .map((input) => {
            const label = optionLabel(input);
            if (/auto/i.test(label)) return null; // "Automática" não conta
            const match = label.match(/(\d{3,4})p(\d+)?/);
            if (!match) return null;
            return {
              input,
              height: parseInt(match[1], 10),
              fps: match[2] ? parseInt(match[2], 10) : 30,
            };
          })
          .filter(Boolean)
          .sort((a, b) => a.height - b.height || a.fps - b.fps);

        // Menor qualidade da lista; se não deu pra ler os rótulos, a última
        // opção do menu é a menor (a lista vai da maior pra menor).
        if (userAssumed) return false;
        const target = parsed.length > 0 ? parsed[0].input : radios[radios.length - 1];
        if (!target.checked) target.click();

        // A Twitch grava a qualidade escolhida no localStorage; volta pro
        // chute inicial do lurk pra ela não vazar pras abas normais.
        localStorage.setItem("video-quality", '{"default":"160p30"}');
        return true;
      } finally {
        try {
          if (document.querySelector(
            '[data-a-target="player-settings-menu"]')) {
            settingsButton.click(); // fecha só se ainda estiver aberto
          }
        } catch {}
        setTimeout(() => mask.remove(), 300);
      }
    };

    if (mode === "lurk") {
      // Clique/tecla de verdade na página (sintético não conta):
      // o usuário assumiu a aba pra assistir — para de mexer nela.
      const onUserGesture = (event) => {
        if (event.isTrusted) markAssumedLocal();
      };
      document.addEventListener("pointerdown", onUserGesture, true);
      document.addEventListener("keydown", onUserGesture, true);
      // Aba direta nasce em segundo plano (oculta); ficar visível é
      // ele ativando a aba pra assistir.
      if (!preload && document.visibilityState === "hidden") {
        document.addEventListener("visibilitychange", () => {
          if (document.visibilityState === "visible") markAssumedLocal();
        });
      }
      chrome.runtime.onMessage.addListener((message) => {
        if (message.type === "tabAssumed") markAssumedLocal(false);
      });
    }

    // Abrir na mão pelo botão de lurk: já clica em "Chat" pra abrir o
    // player junto com o chat, mesmo se o canal estiver offline.
    if (params.get("lurkerino_openchat") === "1" && mode === "lurk") {
      const openChat = async () => {
        const started = Date.now();
        while (Date.now() - started < 20000) {
          if (/\/chat\/?$/.test(location.pathname)) return;
          const channelPath = "/" + location.pathname.split("/")[1];
          const link = [...document.querySelectorAll("a")].find((a) => {
            try {
              return new URL(a.href).pathname.toLowerCase() ===
                channelPath.toLowerCase() + "/chat";
            } catch { return false; }
          });
          if (link) {
            link.click();
            return;
          }
          await new Promise((r) => setTimeout(r, 400));
        }
      };
      openChat().catch(() => {});
    }

    // Chat nas abas que a extensão abriu (marcadas com lurkerino_ext):
    // a mensagem inicial só sai nas marcadas com lurkerino_chat=1, mas
    // mensagem inicial nas abas marcadas pela extensão.
    let chatMessageDone = params.get("lurkerino_chat") !== "1";
    if (mode === "lurk") {
      const normalizeText = (value) =>
        String(value || "").replace(/\s+/g, " ").trim().toLowerCase();

      // A Twitch costuma mostrar emoji/emote do chat como imagem: o
      // emoji some do textContent (fica só no alt da imagem). Por isso
      // a conferência compara o "miolo" do texto (letras e números,
      // sem emoji) e também lê os alts das imagens do chat. Sem isso,
      // a frase padrão com 💜 nunca seria "vista" no chat mesmo tendo
      // sido enviada — e a nova tentativa mandaria a mensagem de novo.
      const coreText = (value) =>
        normalizeText(value)
          .replace(/[^\p{L}\p{N}\s]/gu, " ")
          .replace(/\s+/g, " ")
          .trim();

      const chatContainer = () =>
        document.querySelector(
          '[data-a-target="chat-scroller"], .chat-scrollable-area__message-container, [data-a-target="chat-room-component-layout"]'
        );

      // Quantas vezes o texto já aparece no chat (pra não confundir com
      // mensagem igual de outra pessoa na hora de conferir o envio).
      const countInChat = (text) => {
        const container = chatContainer();
        if (!container) return 0;
        const alts = Array.from(container.querySelectorAll("img[alt]"))
          .map((img) => img.getAttribute("alt"))
          .join(" ");
        const core = coreText(text);
        if (core) {
          const haystack = coreText(container.textContent + " " + alts);
          return haystack.split(core).length - 1;
        }
        // Emoji puro (ex.: 💜): conta nos alts das imagens do chat.
        const needle = normalizeText(text);
        if (!needle) return 0;
        const haystack = normalizeText(alts + " " + container.textContent);
        return haystack.split(needle).length - 1;
      };

      const findChatInput = () => {
        const candidates = [
          'textarea[data-a-target="chat-input"]',
          '[data-a-target="chat-input"][contenteditable="true"]',
          '[data-a-target="chat-input"] [contenteditable="true"]',
        ];
        for (const selector of candidates) {
          const el = document.querySelector(selector);
          if (el && !el.disabled && !el.readOnly &&
              el.offsetParent !== null) return el;
        }
        return null;
      };

      const inputText = (input) =>
        input.tagName === "TEXTAREA" || input.tagName === "INPUT"
          ? input.value
          : input.textContent;

      const clearInput = (input) => {
        input.focus();
        if (input.tagName === "TEXTAREA" || input.tagName === "INPUT") {
          const setter = Object.getOwnPropertyDescriptor(
            Object.getPrototypeOf(input),
            "value"
          ).set;
          setter.call(input, "");
          input.dispatchEvent(new Event("input", { bubbles: true }));
        } else {
          // Seleciona tudo de verdade antes de apagar, senão o editor
          // da Twitch mantém o texto e o próximo preenchimento empilha.
          const selection = window.getSelection();
          const range = document.createRange();
          range.selectNodeContents(input);
          selection.removeAllRanges();
          selection.addRange(range);
          document.execCommand("delete", false, null);
        }
      };

      // Três jeitos de digitar, porque o editor do chat da Twitch muda
      // de comportamento conforme o foco da janela.
      const typeMethods = [
        (input, text) => {
          input.focus();
          input.dispatchEvent(
            new InputEvent("beforeinput", {
              inputType: "insertText",
              data: text,
              bubbles: true,
              cancelable: true,
            })
          );
          input.dispatchEvent(
            new InputEvent("input", {
              inputType: "insertText",
              data: text,
              bubbles: true,
            })
          );
        },
        (input, text) => {
          input.focus();
          document.execCommand("selectAll", false, null);
          document.execCommand("insertText", false, text);
        },
        (input, text) => {
          input.focus();
          const data = new DataTransfer();
          data.setData("text/plain", text);
          input.dispatchEvent(
            new ClipboardEvent("paste", {
              clipboardData: data,
              bubbles: true,
              cancelable: true,
            })
          );
        },
      ];

      let chatBusy = false;
      const sendChatMessage = async (providedText = null) => {
        if (chatBusy) return false;
        chatBusy = true;
        try {
          return await sendChatMessageInner(providedText);
        } finally { chatBusy = false; }
      };
      const sendChatMessageInner = async (providedText = null) => {
        if (userAssumed) return true; // assistindo: nada de mensagem de lurk
        let input = null;
        const started = Date.now();
        const waitMs = preload ? 35000 : 60000;
        while (!input && Date.now() - started < waitMs) {
          input = findChatInput();
          if (!input) await new Promise((r) => setTimeout(r, 400));
        }
        if (!input) return false;

        let text = providedText;
        let chatMode = "send";
        // Pede a mensagem pendente com retentativas: se o registro
        // ainda não chegou, espera em vez de desistir sem enviar.
        for (let attempt = 0; attempt < 40 && !text; attempt++) {
          try {
            const response = await chrome.runtime.sendMessage({
              type: "getPendingChat",
            });
            text = response && response.text;
            chatMode = (response && response.mode) || "send";
          } catch {
            // background acordando; tenta de novo
          }
          if (!text) await new Promise((r) => setTimeout(r, 400));
        }
        if (!text) return false;

        // Respiro curto pro chat conectar antes de enviar.
        await new Promise((r) => setTimeout(r, 900));
        const baseline = countInChat(text);
        // Anti-poluição na mensagem inicial: se ela já está visível
        // (ex.: aba recarregada), não repete. O reenvio de 24h é
        // pedido explícito do dono e continua saindo.
        if (!providedText && chatMode === "send" && baseline > 0) {
          return true;
        }
        // Nunca apaga rascunho do usuário: caixa com outro texto = aborta.
        const existing = normalizeText(inputText(input));
        if (existing && existing !== normalizeText(text)) return false;

        for (const typeMethod of typeMethods) {
          input = findChatInput() || input;
          clearInput(input);
          typeMethod(input, text);
          await new Promise((r) => setTimeout(r, 450));

          const core = coreText(text);
          const typed = core
            ? coreText(inputText(input)) === core
            : normalizeText(inputText(input)) === normalizeText(text) ||
              !!input.querySelector("img");
          const sendButton = document.querySelector(
            '[data-a-target="chat-send-button"]'
          );
          if (!typed) continue; // não envia texto parcial/transformado
          if (chatMode === "fill") {
            // Só preencher: texto na caixa, envio fica com o usuário.
            // Guarda pra conferir de novo quando a aba entrar na janela
            // principal (a Twitch às vezes limpa a caixa na mudança).
            filledText = text;
            return typed;
          }
          if (sendButton && !sendButton.disabled) {
            sendButton.click();
          } else {
            input.dispatchEvent(
              new KeyboardEvent("keydown", {
                key: "Enter",
                code: "Enter",
                keyCode: 13,
                bubbles: true,
              })
            );
          }

          // Confere de verdade: a mensagem apareceu no chat?
          const verifyStarted = Date.now();
          while (Date.now() - verifyStarted < 5000) {
            if (countInChat(text) > baseline) return true;
            await new Promise((r) => setTimeout(r, 250));
          }
          // Não apareceu, mas o campo limpou depois do envio: a Twitch
          // aceitou (ou barrou e avisou no chat). Não tenta de novo pra
          // nunca mandar a mesma mensagem duplicada no canal dos outros.
          const currentInput = findChatInput() || input;
          if (
            typed &&
            !normalizeText(inputText(currentInput)) &&
            !currentInput.querySelector("img")
          ) {
            return false;
          }
          // Não apareceu e o texto continua no campo: tenta outro jeito.
        }
        return false;
      };

      let filledText = null;
      let refillDone = false;
      const onExpectedChannel = (login) =>
        !login ||
        location.pathname.toLowerCase() === "/" + login ||
        location.pathname.toLowerCase() === "/" + login + "/chat";
      chrome.runtime.onMessage.addListener((message) => {
        if (message.type === "sendChatNow" && message.text) {
          if (!onExpectedChannel(message.login)) return;
          sendChatMessage(message.text)
            .catch(() => false)
            .then((ok) => {
              try {
                chrome.runtime.sendMessage({
                  type: "chatMessageResult", ok, mode: "send",
                });
              } catch {}
            });
          return;
        }
        if (message.type !== "ensureChatFilled" || !filledText) return;
        if (!onExpectedChannel(message.login)) return;
        if (refillDone) return; // no máximo um repreenchimento
        const input = findChatInput();
        if (!input) return;
        // Confere pelo miolo do texto: o emoji some do textContent da
        // caixa e a conferência antiga achava que a mensagem sumiu,
        // preenchendo de novo por cima e esticando a caixa.
        const core = coreText(filledText);
        const present = core
          ? coreText(inputText(input)).includes(core)
          : normalizeText(inputText(input)).length > 0;
        if (present) return;
        if (normalizeText(inputText(input))) return; // rascunho do usuário
        refillDone = true;
        // Sumiu da caixa: preenche de novo.
        (async () => {
          for (const typeMethod of typeMethods) {
            const current = findChatInput() || input;
            clearInput(current);
            typeMethod(current, filledText);
            await new Promise((r) => setTimeout(r, 500));
            if (coreText(inputText(current)).includes(coreText(filledText))) {
              break;
            }
          }
        })().catch(() => {});
      });

      // Mensagem inicial: só nas abas marcadas com lurkerino_chat=1.
      if (params.get("lurkerino_chat") === "1") {
        sendChatMessage()
          .catch(() => false)
          .then((ok) => {
            chatMessageDone = true;
            try {
              chrome.runtime.sendMessage({
              type: "chatMessageResult", ok,
              mode: filledText ? "fill" : "send",
            });
            } catch {
              // background indisponível; segue o jogo
            }
          });
      }
    }

    // Espera o player carregar, força a menor qualidade e, no pré-
    // carregamento, avisa o background pra mover a aba pra janela
    // principal. Se demorar demais, avisa mesmo assim em 20s.
    if (mode === "lurk") {
      // Força áudio do player ligado (aba continua mutada pelo
      // background). Brave/Chrome às vezes abrem o player mutado
      // mesmo com video-muted=false no localStorage.
      // Fail-safe de mute (v3.6.1): só desmuta/força o player depois
      // que o background confirma que a ABA está mutada. Sem
      // confirmação, o player fica mutado (nada de som vazando).
      let tabMutedConfirmed = false;
      let tabMutedConfirmedAt = 0;
      let lastMuteCheck = 0;
      let muteCheckSeq = 0;
      const refreshTabMuted = () => {
        const now = Date.now();
        if (now - lastMuteCheck < 2000) return Promise.resolve(tabMutedConfirmed);
        lastMuteCheck = now;
        const seq = ++muteCheckSeq;
        try {
          return chrome.runtime
            .sendMessage({ type: "confirmTabMuted" })
            .then((res) => {
              if (res && res.assumed) markAssumedLocal(false);
              if (seq !== muteCheckSeq) return tabMutedConfirmed;
              tabMutedConfirmed = !!(res && res.muted);
              tabMutedConfirmedAt = Date.now();
              return tabMutedConfirmed;
            })
            .catch(() => {
              if (seq === muteCheckSeq) tabMutedConfirmed = false;
              return false;
            });
        } catch { tabMutedConfirmed = false; return Promise.resolve(false); }
      };
      refreshTabMuted();
      const forcePlayerAudio = () => {
        if (userAssumed) return;
        // Confirmação velha não vale: revalida; muito velha = não confirmado.
        if (tabMutedConfirmed && Date.now() - tabMutedConfirmedAt > 5000) {
          refreshTabMuted();
          if (Date.now() - tabMutedConfirmedAt > 15000) {
            tabMutedConfirmed = false;
          }
        }
        if (!tabMutedConfirmed) {
          try {
            const video = document.querySelector("video");
            if (video && !video.muted) video.muted = true;
          } catch {}
          refreshTabMuted();
          return;
        }
        try {
          localStorage.setItem("video-muted", '{"default":false}');
          const video = document.querySelector("video");
          const muteButton = document.querySelector(
            '[data-a-target="player-mute-unmute-button"]'
          );
          const label = (
            (muteButton && muteButton.getAttribute("aria-label")) || ""
          ).toLowerCase();
          if (muteButton && /unmute|ativar|desmutar|activar/.test(label)) {
            muteButton.click();
          }
          if (video) {
            if (video.muted) video.muted = false;
            if (!(video.volume > 0)) video.volume = 0.5;
          }
        } catch {}
      };
      forcePlayerAudio();
      audioTimer = setInterval(forcePlayerAudio, 500);
      setTimeout(() => clearInterval(audioTimer), preload ? 60000 : 30000);
      chrome.runtime.onMessage.addListener((message) => {
        if (message.type === "forcePlayerAudio") {
          const login = message.login;
          if (login &&
              location.pathname.toLowerCase() !== "/" + login &&
              location.pathname.toLowerCase() !== "/" + login + "/chat") return;
          tabMutedConfirmed = false; // reconfirma antes de desmutar
          lastMuteCheck = 0;
          refreshTabMuted().then(() => forcePlayerAudio());
        }
      });
      const startedAt = Date.now();
      let sent = false;
      let qualityPromise = null;
      let qualityDone = false;
      const notifyReady = () => {
        if (sent || !preload) return;
        sent = true;
        try {
          chrome.runtime.sendMessage({ type: "playerReady" });
        } catch {
          // Background indisponível; a rede de segurança dele resolve.
        }
      };
      const timer = setInterval(() => {
        if (userAssumed) { clearInterval(timer); return; }
        const elapsed = Date.now() - startedAt;
        const video = document.querySelector("video");
        const chat = document.querySelector(
          '[data-a-target="chat-scroller"], .chat-shell, [data-a-target="chat-room-component-layout"]'
        );
        forcePlayerAudio();
        if (video && video.paused && video.readyState >= 2) {
          // Garante que o player está tocando (com som; quem muta é a aba).
          const playPromise = video.play();
          if (playPromise) playPromise.catch(() => {});
        }
        const playerLoaded = video && video.readyState >= 3 && !video.paused;
        if (playerLoaded && !qualityPromise) {
          qualityPromise = enforceLowestQuality()
            .catch(() => false)
            .then(async (ok) => {
              if (!ok) {
                await new Promise((r) => setTimeout(r, 3000));
                ok = await enforceLowestQuality().catch(() => false);
              }
              qualityDone = true;
              try {
                chrome.runtime.sendMessage({ type: "qualityResult", ok });
              } catch {}
            });
        }
        if (!preload) {
          if (qualityDone || elapsed > 30000) clearInterval(timer);
          return;
        }
        // Só move pra janela principal quando estiver tudo pronto:
        // elementos carregados (player + chat), live rolando, qualidade
        // ajustada e mensagem do chat já enviada. O teto de tempo é só
        // rede de segurança pra aba não ficar presa na janelinha.
        const cap = chatMessageDone ? 20000 : 45000;
        // Checador da janelinha: só move pra janela principal com o
        // player desmutado e volume acima de zero.
        const audioOk =
          tabMutedConfirmed && !!video && !video.muted && video.volume > 0;
        if (
          (playerLoaded && qualityDone && chat && chatMessageDone && audioOk) ||
          elapsed > cap
        ) {
          forcePlayerAudio();
          clearInterval(audioTimer);
          clearInterval(timer);
          prepTimer = null;
          // Um respiro extra pros elementos terminarem de montar.
          setTimeout(notifyReady, playerLoaded ? 1000 : 0);
        }
      }, 500);
      prepTimer = timer;
    }
  } catch {
    // Se algo der errado, a página carrega normal, sem ajustes.
  }
})();
