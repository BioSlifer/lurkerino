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

      // Mensagem no chat com 3 desfechos honestos (v3.7.5):
      // ok (vista) / incerto (clicou, não confirmou — nunca
      // reenvia) / nao-enviado (não clicou ou recusa explícita).
      // Antes do clique, a intenção "enviando" é gravada pelo
      // background (chatSendIntent) e o clique só sai depois do
      // ack; sem ack, não clica. Um clique/Enter por tentativa:
      // clicou e o texto ficou na caixa = incerto, não outro
      // método de digitação por cima (duplicaria se foi).
      let filledText = null;
      let filledAttempt = null;
      let refillDone = false;
      const urlLogin = () =>
        (location.pathname.toLowerCase().split("/").filter(Boolean)[0] ||
          null);
      const onExpectedChannel = (login) =>
        !login ||
        location.pathname.toLowerCase() === "/" + login ||
        location.pathname.toLowerCase() === "/" + login + "/chat";

      const reportChatResult = (result) => {
        try {
          const sent = chrome.runtime.sendMessage({
            type: "chatMessageResult",
            login: result.login,
            attemptId: result.attemptId || null,
            estado: result.estado,
            motivo: result.motivo,
            // O mode vem do pedido (abertura/reenvio), nunca de
            // filledText: preenchimento antigo não pode mascarar
            // um envio de verdade como "fill".
            mode: result.mode || "send",
            final: result.final === true,
          });
          if (sent && sent.catch) sent.catch(() => {});
        } catch {
          // background indisponível; o sweep resolve o incerto
        }
      };

      // Estado da caixa em relação ao NOSSO texto: "empty" |
      // "ours" | "partial" (digitação parcial nossa) | "draft"
      // (texto de outra pessoa — nunca apagar, nunca clicar).
      const boxState = (input, text) => {
        const normBox = normalizeText(inputText(input));
        const coreBox = coreText(inputText(input));
        const coreOurs = coreText(text);
        const hasImg = !!input.querySelector("img");
        if (!normBox && !hasImg) return "empty";
        if (coreOurs) {
          if (coreBox === coreOurs) return "ours";
          if (coreBox && coreOurs.startsWith(coreBox)) return "partial";
          return "draft";
        }
        // Texto só de emoji: na caixa ele vira imagem (sem texto).
        if (normBox === normalizeText(text)) return "ours";
        if (!normBox && hasImg) return "ours";
        return "draft";
      };

      // Avisos do sistema do chat (recusa explícita): snapshot
      // antes do clique e só aviso NOVO pós-clique conta. O
      // classificador puro do lib.js devolve só o slug do motivo;
      // texto cru do aviso nunca sai da página.
      const noticeCounts = () => {
        const counts = new Map();
        const notices = document.querySelectorAll(
          '[data-a-target="chat-notice"], ' +
          '[data-a-target="chat-system-message"], ' +
          ".chat-line__status, [role=\"alert\"]"
        );
        for (const el of notices) {
          const text = normalizeText(el.textContent);
          if (text) counts.set(text, (counts.get(text) || 0) + 1);
        }
        return counts;
      };
      const newRefusalMotivo = (before) => {
        for (const [text, count] of noticeCounts()) {
          if (count > (before.get(text) || 0)) {
            const motivo = typeof classifyChatRefusal === "function"
              ? classifyChatRefusal(text) : null;
            if (motivo) return motivo;
          }
        }
        return null;
      };

      // Confirmação tardia só-leitura do incerto: confere o chat
      // em +15s e +30s sem digitar/clicar em nada. Apareceu =
      // promove pra ok; não apareceu = incerto final (o
      // background notifica honesto 1x). Se a aba navegou pra
      // outro canal, não reporta — o sweep do background avisa.
      const scheduleLateConfirmation = (result, text, baseline) => {
        const check = (final) => {
          if (!onExpectedChannel(result.login)) return;
          if (countInChat(text) > baseline) {
            reportChatResult({
              ...result, estado: "ok", motivo: "confirmacao-tardia",
            });
          } else if (final) {
            reportChatResult({ ...result, final: true });
          } else {
            setTimeout(() => check(true), 15000);
          }
        };
        setTimeout(() => check(false), 15000);
      };

      let chatBusy = false;
      const sendChatMessage = async (request = null) => {
        const req = request || {};
        if (chatBusy) {
          return {
            estado: "nao-enviado", motivo: "ocupado",
            mode: req.mode || "send",
            attemptId: req.attemptId || null,
            login: req.login || urlLogin(),
            origem: req.origem || "abertura",
          };
        }
        chatBusy = true;
        try {
          return await sendChatMessageInner(req);
        } finally { chatBusy = false; }
      };
      const sendChatMessageInner = async (req) => {
        let text = req.text || null;
        let chatMode = req.mode || "send";
        let attemptId = req.attemptId || null;
        let login = req.login || urlLogin();
        let origem = req.origem || (text ? "reenvio-24h" : "abertura");
        const result = (estado, motivo) => ({
          estado, motivo, mode: chatMode, attemptId, login, origem,
        });

        if (!text) {
          // Pede a mensagem pendente com retentativas: se o
          // registro ainda não chegou, espera em vez de desistir.
          // O pedido traz text/mode/attemptId/login/origem.
          for (let attempt = 0; attempt < 40 && !text; attempt++) {
            try {
              const response = await chrome.runtime.sendMessage({
                type: "getPendingChat",
              });
              if (response && response.text) {
                text = response.text;
                chatMode = response.mode || "send";
                attemptId = response.attemptId || null;
                login = response.login || login;
                origem = response.origem || "abertura";
              }
            } catch {
              // background acordando; tenta de novo
            }
            if (!text) await new Promise((r) => setTimeout(r, 400));
          }
          if (!text) return result("nao-enviado", "sem-pendente");
        }
        if (userAssumed) return result("nao-enviado", "assumida");
        if (!onExpectedChannel(login)) {
          return result("nao-enviado", "navegou");
        }

        let input = null;
        const started = Date.now();
        const waitMs = preload ? 35000 : 60000;
        while (!input && Date.now() - started < waitMs) {
          input = findChatInput();
          if (!input) await new Promise((r) => setTimeout(r, 400));
        }
        if (!input) return result("nao-enviado", "sem-input");
        if (userAssumed) return result("nao-enviado", "assumida");

        // Respiro curto pro chat conectar antes de enviar.
        await new Promise((r) => setTimeout(r, 900));
        if (userAssumed) return result("nao-enviado", "assumida");
        if (!onExpectedChannel(login)) {
          return result("nao-enviado", "navegou");
        }
        const baseline = countInChat(text);
        // Anti-poluição na mensagem inicial: se ela já está
        // visível (ex.: aba recarregada), não repete. O reenvio
        // de 24h é pedido explícito e continua saindo (o baseline
        // protege a conferência dele).
        if (origem === "abertura" && chatMode === "send" &&
            baseline > 0) {
          return result("ok", "ja-visivel");
        }
        // Nunca apaga rascunho do usuário: caixa com outro texto
        // aborta sem tocar em nada. "partial" aqui ainda é texto
        // dele (prefixo da nossa mensagem); parcial nosso só
        // existe depois da primeira tentativa de digitação.
        input = findChatInput() || input;
        if (["draft", "partial"].includes(boxState(input, text))) {
          return result("nao-enviado", "rascunho");
        }

        for (let methodIndex = 0;
             methodIndex < typeMethods.length; methodIndex++) {
          const typeMethod = typeMethods[methodIndex];
          input = findChatInput() || input;
          // Re-checa assumida/rascunho antes de limpar a caixa:
          // entre um método e outro o usuário pode ter assumido
          // a aba ou começado a digitar.
          if (userAssumed) return result("nao-enviado", "assumida");
          if (!onExpectedChannel(login)) {
            return result("nao-enviado", "navegou");
          }
          const stateBeforeClear = boxState(input, text);
          if (stateBeforeClear === "draft" ||
              (methodIndex === 0 && stateBeforeClear === "partial")) {
            return result("nao-enviado", "rascunho");
          }
          clearInput(input);
          typeMethod(input, text);
          await new Promise((r) => setTimeout(r, 450));

          const core = coreText(text);
          const typed = core
            ? coreText(inputText(input)) === core
            : normalizeText(inputText(input)) ===
                normalizeText(text) || !!input.querySelector("img");
          if (!typed) continue; // não envia texto parcial/transformado
          if (chatMode === "fill") {
            // Só preencher: texto na caixa, envio fica com o
            // usuário. Guarda pra conferir de novo quando a aba
            // entrar na janela principal (a Twitch às vezes limpa
            // a caixa na mudança).
            if (userAssumed) return result("nao-enviado", "assumida");
            filledText = text;
            filledAttempt = { attemptId, login, mode: "fill" };
            return result("nao-enviado", "preenchida");
          }

          // Re-checa assumida/rascunho antes da intenção e de
          // novo depois do ack, imediatamente antes do clique:
          // o ack é assíncrono e a aba pode ter sido assumida
          // (ou o texto mexido) nesse intervalo.
          const preClickBlock = () => {
            if (userAssumed) return "assumida";
            if (!onExpectedChannel(login)) return "navegou";
            const current = findChatInput() || input;
            if (boxState(current, text) !== "ours") return "rascunho";
            return null;
          };
          let block = preClickBlock();
          if (block) return result("nao-enviado", block);

          // Intenção "enviando" gravada ANTES do envio; só clica
          // após o ack. Sem ack (background fora, attemptId não
          // casa, timeout) = não clica, não-enviado.
          let ack = false;
          try {
            const response = await Promise.race([
              chrome.runtime.sendMessage({
                type: "chatSendIntent", login, attemptId, origem,
              }),
              new Promise((resolve) =>
                setTimeout(() => resolve(null), 3000)),
            ]);
            ack = !!(response && response.ack === true);
          } catch {
            ack = false;
          }
          if (!ack) return result("nao-enviado", "sem-ack-intencao");
          block = preClickBlock();
          if (block) return result("nao-enviado", block);

          input = findChatInput() || input;
          const noticesBefore = noticeCounts();
          const sendButton = document.querySelector(
            '[data-a-target="chat-send-button"]'
          );
          try {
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
          } catch {
            // O clique pode ter saído antes do erro: incerto,
            // com confirmação tardia só-leitura.
            const uncertain = result("incerto", "clique-erro");
            scheduleLateConfirmation(uncertain, text, baseline);
            return uncertain;
          }

          // Confere de verdade por 5s: apareceu no chat? A
          // Twitch recusou explicitamente (aviso novo)? Um
          // clique só — nada de tentar outro método por cima.
          const verifyStarted = Date.now();
          while (Date.now() - verifyStarted < 5000) {
            if (countInChat(text) > baseline) {
              return result("ok", "confirmada");
            }
            const refusal = newRefusalMotivo(noticesBefore);
            if (refusal) return result("nao-enviado", refusal);
            await new Promise((r) => setTimeout(r, 250));
          }
          if (countInChat(text) > baseline) {
            return result("ok", "confirmada");
          }
          const refusal = newRefusalMotivo(noticesBefore);
          if (refusal) return result("nao-enviado", refusal);
          // Clicou e não confirmou nem recusou: incerto, tenha a
          // caixa limpado ou o texto ficado nela. Nunca reenvia;
          // a janela tardia (+15/+30s) só lê o chat.
          const currentInput = findChatInput() || input;
          const boxEmpty =
            !normalizeText(inputText(currentInput)) &&
            !currentInput.querySelector("img");
          const uncertain = result("incerto",
            boxEmpty ? "caixa-limpa-nao-vista"
              : "texto-ficou-nao-vista");
          scheduleLateConfirmation(uncertain, text, baseline);
          return uncertain;
        }
        return result("nao-enviado",
          chatMode === "fill" ? "preenchimento-falhou" : "nao-digitou");
      };

      chrome.runtime.onMessage.addListener((message) => {
        if (message.type === "sendChatNow" && message.text) {
          if (!onExpectedChannel(message.login)) return;
          sendChatMessage({
            text: message.text,
            mode: message.mode || "send",
            attemptId: message.attemptId || null,
            login: message.login || urlLogin(),
            origem: message.origem || "reenvio-24h",
          })
            .catch(() => ({
              estado: "nao-enviado", motivo: "erro-interno",
              mode: message.mode || "send",
              attemptId: message.attemptId || null,
              login: message.login || urlLogin(),
              origem: message.origem || "reenvio-24h",
            }))
            .then(reportChatResult);
          return;
        }
        if (message.type !== "ensureChatFilled" || !filledText) return;
        if (!filledAttempt || filledAttempt.mode !== "fill") return;
        if (!onExpectedChannel(message.login)) return;
        // Aba assumida: a caixa é do usuário agora, não repreenche.
        if (userAssumed) return;
        if (refillDone) return; // no máximo um repreenchimento
        const input = findChatInput();
        if (!input) return;
        // Confere pelo miolo do texto: o emoji some do textContent
        // da caixa e a conferência antiga achava que a mensagem
        // sumiu, preenchendo de novo por cima.
        const core = coreText(filledText);
        const present = core
          ? coreText(inputText(input)).includes(core)
          : normalizeText(inputText(input)).length > 0 ||
            !!input.querySelector("img");
        if (present) return;
        // Rascunho do usuário (qualquer outro conteúdo): intocado.
        if (boxState(input, filledText) === "draft") return;
        refillDone = true;
        // Sumiu da caixa: preenche de novo, re-checando
        // assumida/rascunho antes de cada limpeza. Na primeira
        // passada a caixa tem que estar vazia (parcial aqui é
        // rascunho dele, não nosso).
        (async () => {
          for (let methodIndex = 0;
               methodIndex < typeMethods.length; methodIndex++) {
            const typeMethod = typeMethods[methodIndex];
            if (userAssumed) return;
            const current = findChatInput() || input;
            const stateBeforeClear = boxState(current, filledText);
            if (stateBeforeClear === "draft" ||
                (methodIndex === 0 && stateBeforeClear !== "empty")) {
              return;
            }
            clearInput(current);
            typeMethod(current, filledText);
            await new Promise((r) => setTimeout(r, 500));
            if (coreText(inputText(current))
                .includes(coreText(filledText))) {
              break;
            }
          }
        })().catch(() => {});
      });

      // Mensagem inicial: só nas abas marcadas com lurkerino_chat=1.
      if (params.get("lurkerino_chat") === "1") {
        sendChatMessage()
          .catch(() => ({
            estado: "nao-enviado", motivo: "erro-interno",
            mode: "send", attemptId: null, login: urlLogin(),
            origem: "abertura",
          }))
          .then((result) => {
            chatMessageDone = true;
            reportChatResult(result);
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
    // ---------- recompensas: baú de pontos + Drops (v3.7.0) ----------
    // Opt-in (config vem do background). Só clica com identificação
    // semântica forte; uma tentativa por aparição, sucesso só quando
    // o botão some/muda. v3.7.4: vale em QUALQUER aba da Twitch
    // (manual, assumida, canal fora da lista) conforme o global e a
    // exceção por canal — o background decide e manda a config; o
    // resto da aba assumida continua intocado. Drop expirado/
    // indisponível ou pedindo vincular conta nunca é clicado de
    // novo: vira ignorado persistente no background.
    (() => {
      const RESERVED = new Set([
        "videos", "directory", "settings", "subscriptions", "wallet",
        "drops", "search", "following", "login", "signup", "turbo",
        "prime", "store", "bits", "dashboard", "popout", "embed",
        "clips", "schedule", "about", "u", "p", "inventory",
      ]);
      const pathLogin = () => {
        const first = (location.pathname.split("/")[1] || "").toLowerCase();
        return /^[a-z0-9_]{4,25}$/.test(first) && !RESERVED.has(first)
          ? first : null;
      };
      const isInventoryPage = () =>
        location.pathname.replace(/\/$/, "") === "/drops/inventory";
      const SPEND = /\b(spend|gastar|gaste|usar pontos|redeem points|canjear|comprar|buy)\b/i;
      let config = null;
      // Ignorados persistentes (expirado/conectar) vindos do
      // background + os que esta página já reportou (sem spam).
      let ignoredKeys = new Set();
      const reportedIgnoreKeys = new Set();
      let observer = null;
      let observedRoot = null;
      let scanTimer = null;
      let bonusBusy = false;
      let dropBusy = false;
      // Varredura de inventário desta página: {scanId, running,
      // report}. A trava é síncrona (antes de qualquer await) e o
      // relatório da última geração fica em cache pra reenviar se
      // o background repetir o mesmo scanId (ack perdido).
      let inventoryScanState = null;
      let lastBonusAttempt = 0;
      let lastDropAttempt = 0;
      const attempted = new WeakSet();
      let selectorHealthSent = false;

      const attemptId = (kind) =>
        kind + "-" + Date.now() + "-" +
        Math.random().toString(36).slice(2, 9);
      const report = (message) => {
        try { chrome.runtime.sendMessage(message); } catch {}
      };

      async function loadConfig() {
        try {
          config = await chrome.runtime.sendMessage({
            type: "getRewardsConfig", login: pathLogin() || "",
          });
        } catch { config = null; }
        ignoredKeys = new Set(
          config && Array.isArray(config.ignoredDrops)
            ? config.ignoredDrops : []);
        return config;
      }

      const visible = (el) =>
        !!el && !el.disabled && el.offsetParent !== null;

      // REW-06: instrumentação observe-only. Nada aqui muda candidato,
      // espera, clique ou critério de sucesso — só registra o que viu.
      // lib.js entra antes do content.js no manifest: as funções
      // puras de classificação/sanitização são as mesmas dos testes.
      const sanitizeLabel = (text) => sanitizeDiagText(text, 60);
      const campaignHash = (text) => campaignHashOf(text);
      const dialogCounts = () => ({
        modal: document.querySelectorAll(
          '[role="dialog"], [aria-modal="true"]').length,
        toast: document.querySelectorAll(
          '[role="alert"], [role="status"]').length,
      });
      const buttonLabel = (button) => sanitizeLabel(
        (button.getAttribute("aria-label") || "") + " " +
        (button.textContent || ""));
      const snapshotPre = (button) => {
        const counts = dialogCounts();
        return {
          rotulo: buttonLabel(button),
          ariaDisabledPre:
            button.getAttribute("aria-disabled") === "true",
          disabledPre: !!button.disabled,
          seletor: sanitizeLabel(
            button.getAttribute("data-test-selector") || ""),
          alvo: sanitizeLabel(button.getAttribute("data-a-target") || ""),
          temFilho: !!button.querySelector("button"),
          modalPre: counts.modal > 0,
          readyState: document.readyState,
          oculta: document.hidden,
          msClique: Math.round(performance.now()),
          _modal: counts.modal, _toast: counts.toast,
        };
      };
      const snapshotPos = (button, pre, labelPre) => {
        const counts = dialogCounts();
        const labelPos = buttonLabel(button);
        return {
          rotuloPos: labelPos,
          ariaDisabledPos:
            button.getAttribute("aria-disabled") === "true",
          disabledPos: !!button.disabled,
          presentePos: document.contains(button),
          visivelPos: visible(button),
          modalNovo: counts.modal > (pre._modal || 0),
          toastNovo: counts.toast > (pre._toast || 0),
          _labelMudou: labelPos !== labelPre,
        };
      };
      const publicDiag = (diag) => {
        const out = {};
        for (const [key, value] of Object.entries(diag || {})) {
          if (!key.startsWith("_") && value != null && value !== "") {
            out[key] = value;
          }
        }
        return out;
      };

      function findBonusButton() {
        const summary = document.querySelector(
          '[data-test-selector="community-points-summary"]');
        if (!summary) return { summary: null, button: null };
        const icon = summary.querySelector(".claimable-bonus__icon");
        if (!icon) return { summary, button: null };
        const button = icon.closest("button");
        if (!button || !visible(button)) return { summary, button: null };
        const label = (button.getAttribute("aria-label") || "") + " " +
          (button.textContent || "");
        // Mesma regra da função pura isClaimableBonusButton (lib.js).
        if (SPEND.test(label)) return { summary, button: null };
        return { summary, button };
      }

      async function claimBonus() {
        if (bonusBusy || !config || !config.bonus) return;
        if (Date.now() - lastBonusAttempt < 60000) return;
        const { summary, button } = findBonusButton();
        if (!summary) {
          // Chat montado mas resumo de pontos sumiu: seletor quebrado?
          if (!selectorHealthSent &&
              document.querySelector('[data-a-target="chat-scroller"]')) {
            selectorHealthSent = true;
            report({ type: "rewardSelectorHealth", ok: false });
          }
          return;
        }
        if (!button || attempted.has(button)) return;
        attempted.add(button);
        bonusBusy = true;
        const id = attemptId("bonus");
        const pre = snapshotPre(button);
        const labelPre = pre.rotulo;
        report({ type: "rewardDetected", kind: "bonus",
                 login: pathLogin(), diag: publicDiag(pre) });
        try {
          // Espera curta e reconfere: baú que some sozinho não clica.
          const waitStarted = Date.now();
          await new Promise((r) => setTimeout(r, 1500));
          const again = findBonusButton();
          if (!again.button || again.button !== button) {
            report({ type: "rewardOutcome", kind: "bonus",
              login: pathLogin(), source: "live",
              diag: { motivo: "mudou-antes", mesmoNo: false,
                esperaPreMs: Date.now() - waitStarted,
                ...publicDiag(pre) } });
            return;
          }
          // REW-04: assumiu a aba durante a espera? Não clica.
          if (!config || !config.bonus || config.paused) {
            report({ type: "rewardOutcome", kind: "bonus",
              login: pathLogin(), source: "live",
              diag: { motivo: "config-desligada-antes-clique",
                esperaPreMs: Date.now() - waitStarted,
                ...publicDiag(pre) } });
            return;
          }
          lastBonusAttempt = Date.now();
          const clickAt = Date.now();
          button.click();
          await new Promise((r) => setTimeout(r, 2500));
          const after = findBonusButton();
          const ok = !after.button || after.button !== button;
          const pos = snapshotPos(button, pre, labelPre);
          const motivo = ok ? "clicado-ok"
            : pos.modalNovo ? "modal"
            : pos._labelMudou ? "rotulo-mudou" : "clicado-sem-mudanca";
          report({
            type: "rewardResult", kind: "bonus", ok, reason: motivo,
            login: pathLogin(), source: "live", attemptId: id,
            diag: { motivo, esperaPreMs: clickAt - waitStarted,
              confirmacaoMs: Date.now() - clickAt,
              ...publicDiag(pre), ...publicDiag(pos) },
          });
        } finally { bonusBusy = false; }
      }

      function dropClaimCandidates(root) {
        const scope = root || document;
        const buttons = scope.querySelectorAll(
          'button, [role="button"]');
        const found = [];
        for (const button of buttons) {
          if (!visible(button) || attempted.has(button)) continue;
          const label = ((button.getAttribute("aria-label") || "") +
            " " + (button.textContent || "")).trim();
          if (SPEND.test(label)) continue;
          const claimWords =
            /^(claim|resgatar|reclamar|coletar|collect)\b/i.test(label) ||
            /\b(claim now|resgatar agora|reclamar ahora)\b/i.test(label);
          if (!claimWords) continue;
          // Contexto de Drop: data-a-target, ancestral ou texto vizinho.
          let context = button.getAttribute("data-a-target") || "";
          let el = button;
          for (let i = 0; i < 5 && el; i++) {
            context += " " + (el.getAttribute &&
              (el.getAttribute("data-a-target") || ""));
            el = el.parentElement;
          }
          const card = button.closest(
            '[class*="drop" i], [data-a-target*="drop" i], li, article');
          const cardText = card ? (card.textContent || "") : "";
          if (!/drop/i.test(context + " " + cardText.slice(0, 400))) {
            continue;
          }
          found.push({ button, card, cardText });
        }
        return found;
      }

      const campaignNameOf = (card) => {
        if (!card) return null;
        const heading = card.querySelector("h1,h2,h3,h4,strong");
        const text = heading
          ? heading.textContent : (card.textContent || "");
        const clean = String(text || "").replace(/\s+/g, " ").trim();
        return clean ? clean.slice(0, 120) : null;
      };

      // Identidade estável do candidato: campanha + nome da
      // recompensa (título/alt da imagem quando houver). É a chave
      // do ignorado persistente — expirado nunca é tentado de novo.
      const annotateCandidate = (candidate) => {
        if (candidate.ignoreKey !== undefined) return candidate;
        const campaign = campaignNameOf(candidate.card);
        let rewardName = null;
        if (candidate.card) {
          const titled = candidate.card.querySelector(
            "[title], img[alt]");
          rewardName = titled
            ? (titled.getAttribute("title") ||
               titled.getAttribute("alt") || null)
            : null;
        }
        candidate.campaign = campaign;
        candidate.ignoreKey = rewardIgnoreKey(
          campaign, rewardName) ||
          rewardIgnoreKey(
            sanitizeDiagText(candidate.cardText || "", 120), null);
        // Estado pré-clique pelo texto do cartão: expirado/
        // indisponível ou pedindo vincular conta = não clicar.
        candidate.preState =
          dropUnavailableState(candidate.cardText || "") ||
          (isConnectAccountText(candidate.cardText || "")
            ? "connect" : null);
        return candidate;
      };

      // Separa quem pode clicar de quem é ignorado (persistente,
      // expirado pré-clique ou conectar). Ignorado não conta
      // pendente, não conta falha e não notifica.
      function partitionCandidates(list) {
        const claimable = [];
        const skipped = [];
        for (const raw of list) {
          const candidate = annotateCandidate(raw);
          if (candidate.ignoreKey &&
              ignoredKeys.has(candidate.ignoreKey)) {
            skipped.push({ candidate, reason: "ja-ignorado" });
          } else if (candidate.preState === "expired" ||
                     candidate.preState === "unavailable") {
            skipped.push({ candidate, reason: "expirado" });
          } else if (candidate.preState === "connect") {
            skipped.push({ candidate, reason: "conectar" });
          } else {
            claimable.push(candidate);
          }
        }
        return { claimable, skipped };
      }

      // Reporta expirado/conectar pré-clique uma vez por chave nesta
      // página; o background persiste e as próximas varreduras já
      // recebem a chave na config (nem reporta de novo).
      function reportSkipped(skipped, source) {
        for (const { candidate, reason } of skipped) {
          if (reason === "ja-ignorado" || !candidate.ignoreKey) continue;
          if (reportedIgnoreKeys.has(candidate.ignoreKey)) continue;
          reportedIgnoreKeys.add(candidate.ignoreKey);
          ignoredKeys.add(candidate.ignoreKey);
          report({
            type: "rewardOutcome", kind: "drop",
            login: pathLogin(), source,
            campaign: candidate.campaign,
            diag: {
              motivo: reason,
              modalTipo: candidate.preState,
              campanhaHash: campaignHash(candidate.campaign),
              chaveIgnorada: candidate.ignoreKey,
              modalTexto: sanitizeDiagText(candidate.cardText || ""),
            },
          });
        }
      }

      const modalElements = () => [...document.querySelectorAll(
        '[role="dialog"], [aria-modal="true"]')].filter(visible);
      const modalButtons = (modal) => [...modal.querySelectorAll(
        'button, [role="button"]')].filter(visible);
      const modalButtonLabel = (button) =>
        ((button.getAttribute("aria-label") || "") + " " +
         (button.textContent || "")).replace(/\s+/g, " ").trim();

      // Fecha o modal que o nosso clique abriu: botão Fechar/X ou
      // Escape. Nunca clica em conectar/confirmar aqui.
      async function closeModal(modal, classification) {
        const buttons = modalButtons(modal);
        const closeButton = classification.closeIndex >= 0
          ? buttons[classification.closeIndex] : null;
        if (closeButton) closeButton.click();
        else {
          document.dispatchEvent(new KeyboardEvent("keydown", {
            key: "Escape", code: "Escape", keyCode: 27, bubbles: true,
          }));
        }
        await new Promise((r) => setTimeout(r, 600));
        return !document.contains(modal) || !visible(modal);
      }

      // Retorna "ok" | "failed" | "ignored". Ignorado (expirado/
      // conectar) não é falha, não fica pendente e não notifica.
      async function claimOneDrop(candidate, source, meta = {}) {
        annotateCandidate(candidate);
        const { button } = candidate;
        const campaign = candidate.campaign;
        attempted.add(button);
        const id = attemptId("drop");
        const pre = { ...snapshotPre(button),
          campanhaHash: campaignHash(campaign),
          chaveIgnorada: candidate.ignoreKey, ...meta };
        const labelPre = pre.rotulo;
        report({ type: "rewardDetected", kind: "drop",
                 login: pathLogin(), diag: publicDiag(pre) });
        const waitStarted = Date.now();
        await new Promise((r) => setTimeout(r, 1200));
        if (!document.contains(button) || !visible(button)) {
          report({ type: "rewardOutcome", kind: "drop",
            login: pathLogin(), source,
            diag: { motivo: "sumiu-antes",
              esperaPreMs: Date.now() - waitStarted,
              ...publicDiag(pre) } });
          return "ok";
        }
        // Config desligada/pausada durante a espera cancela o
        // clique na live. Inventário não muda no meio.
        if (source === "live" &&
            (!config || !config.drops || config.paused)) {
          report({ type: "rewardOutcome", kind: "drop",
            login: pathLogin(), source,
            diag: { motivo: "config-desligada-antes-clique",
              esperaPreMs: Date.now() - waitStarted,
              ...publicDiag(pre) } });
          return "failed";
        }
        const modalsBefore = new Set(modalElements());
        const clickAt = Date.now();
        button.click();
        // Espera um modal NOVO aparecer (se for abrir, abre rápido).
        let modal = null;
        for (let i = 0; i < 8 && !modal; i++) {
          await new Promise((r) => setTimeout(r, 300));
          modal = modalElements().find((el) => !modalsBefore.has(el)) ||
            null;
          if (!document.contains(button) || !visible(button) ||
              button.disabled) break;
        }
        if (modal) {
          const labels = modalButtons(modal).map(modalButtonLabel);
          const modalText = modal.textContent || "";
          const classification = classifyRewardModal(modalText, labels);
          const modalDiag = {
            modalTipo: classification.kind,
            modalTexto: sanitizeDiagText(modalText),
            campanhaHash: campaignHash(campaign),
            chaveIgnorada: candidate.ignoreKey,
            esperaPreMs: clickAt - waitStarted,
            confirmacaoMs: Date.now() - clickAt,
            ...publicDiag(pre),
          };
          if (classification.kind === "expired" ||
              classification.kind === "unavailable" ||
              classification.kind === "connect") {
            // Expirado/indisponível ou vincular conta: fecha o
            // modal, marca ignorado persistente e nunca mais tenta.
            // "Conectar/Connect/Conectar cuenta" NUNCA é clicado.
            const motivo = classification.kind === "connect"
              ? "conectar" : "expirado";
            const closed = await closeModal(modal, classification);
            if (candidate.ignoreKey) {
              reportedIgnoreKeys.add(candidate.ignoreKey);
              ignoredKeys.add(candidate.ignoreKey);
            }
            report({ type: "rewardOutcome", kind: "drop",
              login: pathLogin(), source, campaign,
              diag: { ...modalDiag, motivo, modalFechado: closed } });
            return "ignored";
          }
          if (classification.kind === "confirm") {
            // Confirmação legítima de resgate: confirma 1x e
            // verifica o sumiço do botão original.
            const confirmButton =
              modalButtons(modal)[classification.confirmIndex];
            if (confirmButton && !isConnectButtonLabel(
                modalButtonLabel(confirmButton))) {
              confirmButton.click();
              await new Promise((r) => setTimeout(r, 2500));
              const ok = !document.contains(button) ||
                !visible(button) || button.disabled;
              const pos = snapshotPos(button, pre, labelPre);
              const motivo = ok ? "modal-confirmado-ok"
                : "modal-confirmado-sem-mudanca";
              report({
                type: "rewardResult", kind: "drop", ok, reason: motivo,
                login: pathLogin(), campaign, source, attemptId: id,
                diag: { ...modalDiag, motivo, confirmouModal: true,
                  confirmacaoMs: Date.now() - clickAt,
                  ...publicDiag(pos) },
              });
              return ok ? "ok" : "failed";
            }
          }
          // Modal desconhecido: não clica em nada dentro dele,
          // fecha se der, registra o texto sanitizado e entra em
          // backoff persistente (background) pra não repetir spam.
          const closed = await closeModal(modal, classification);
          if (candidate.ignoreKey) {
            reportedIgnoreKeys.add(candidate.ignoreKey);
            ignoredKeys.add(candidate.ignoreKey);
          }
          const pos = snapshotPos(button, pre, labelPre);
          report({
            type: "rewardResult", kind: "drop", ok: false,
            reason: "modal-desconhecido",
            login: pathLogin(), campaign, source, attemptId: id,
            diag: { ...modalDiag, motivo: "modal-desconhecido",
              modalFechado: closed, ...publicDiag(pos) },
          });
          return "ignored";
        }
        await new Promise((r) => setTimeout(r, 100));
        const ok = !document.contains(button) || !visible(button) ||
          button.disabled;
        const pos = snapshotPos(button, pre, labelPre);
        const motivo = ok ? "clicado-ok"
          : pos._labelMudou ? "rotulo-mudou" : "clicado-sem-mudanca";
        report({
          type: "rewardResult", kind: "drop", ok, reason: motivo,
          login: pathLogin(), campaign, source, attemptId: id,
          diag: { motivo, esperaPreMs: clickAt - waitStarted,
            confirmacaoMs: Date.now() - clickAt,
            ...publicDiag(pre), ...publicDiag(pos) },
        });
        return ok ? "ok" : "failed";
      }

      async function claimDropsLive() {
        if (dropBusy || !config || !config.drops) return;
        if (Date.now() - lastDropAttempt < 60000) return;
        const { claimable, skipped } = partitionCandidates(
          dropClaimCandidates(document));
        reportSkipped(skipped, "live");
        if (!claimable.length) return;
        dropBusy = true;
        try {
          lastDropAttempt = Date.now();
          await claimOneDrop(claimable[0], "live");
        } finally { dropBusy = false; }
      }

      function readProgress() {
        const progress = [];
        const bars = document.querySelectorAll('[role="progressbar"]');
        for (const bar of bars) {
          const now = Number(bar.getAttribute("aria-valuenow"));
          const max = Number(bar.getAttribute("aria-valuemax")) || 100;
          let percent = Number.isFinite(now) && max > 0
            ? Math.round((now / max) * 100) : null;
          const card = bar.closest("li, article, div");
          if (percent == null && card) {
            const match = (card.textContent || "").match(/(\d{1,3})\s*%/);
            if (match) percent = Math.min(100, Number(match[1]));
          }
          if (percent == null) continue;
          progress.push({
            campaign: campaignNameOf(card),
            percent,
            at: Date.now(),
          });
          if (progress.length >= 20) break;
        }
        return progress;
      }

      function parseExpiryFromText(text) {
        const value = String(text || "").toLowerCase();
        const match = value.match(
          /(\d+)\s*(dia|dias|day|days|días|hora|horas|hour|hours|minuto|minutos|minute|minutes)/);
        if (!match) return null;
        const n = Number(match[1]);
        const unit = match[2];
        const ms = /^(dia|dias|day|days|días)$/.test(unit)
          ? n * 86400000
          : /^(hora|horas|hour|hours)$/.test(unit)
            ? n * 3600000 : n * 60000;
        return Date.now() + ms;
      }

      async function scanInventory(meta = {}) {
        // Espera a página montar (SPA), com teto.
        const started = Date.now();
        while (Date.now() - started < 20000 &&
               !document.querySelector("main, [role='main']")) {
          await new Promise((r) => setTimeout(r, 500));
        }
        const msAteMain = Date.now() - started;
        await new Promise((r) => setTimeout(r, 2000));
        const list = dropClaimCandidates(document).slice(0, 20);
        const pendingOf = (candidate) => {
          annotateCandidate(candidate);
          return {
            campaign: candidate.campaign,
            ignoreKey: candidate.ignoreKey,
            expiresAt: parseExpiryFromText(candidate.cardText || ""),
          };
        };
        // Expirado/indisponível/conectar e já-ignorado saem da
        // conta: não tenta, não é pendente, não é falha.
        const { claimable, skipped } = partitionCandidates(list);
        reportSkipped(skipped, "inventory");
        const pending = claimable.map(pendingOf);
        const progress = readProgress();
        const failed = [];
        let confirmados = 0;
        let ignorados = skipped.length;
        const willClaim = !!(config && config.inventory && !config.paused);
        if (willClaim) {
          for (let i = 0; i < claimable.length; i++) {
            const status = await claimOneDrop(claimable[i], "inventory", {
              indice: i, candidatos: list.length, msAteMain,
              abaCriada: meta.createdTab === true,
            });
            // REW-03: quem falhou continua pendente (antes sumia da
            // lista porque o recálculo filtrava os já tentados).
            // Ignorado (modal expirado/conectar) sai de tudo.
            if (status === "ok") confirmados += 1;
            else if (status === "ignored") ignorados += 1;
            else failed.push(pending[i]);
            await new Promise((r) => setTimeout(r, 800));
          }
        }
        const remainingParts = partitionCandidates(
          dropClaimCandidates(document).slice(0, 20));
        reportSkipped(remainingParts.skipped, "inventory");
        const remaining = remainingParts.claimable.map(pendingOf);
        const seen = new Set();
        const finalPending = (willClaim
          ? [...failed, ...remaining] : pending)
          .filter((drop) => {
            const key = drop.ignoreKey ||
              (drop.campaign || "") + "|" + (drop.expiresAt || "");
            if (seen.has(key)) return false;
            seen.add(key);
            return true;
          });
        const message = {
          type: "inventoryReport",
          // Ecoa o scanId da geração: o background deduplica
          // relatório duplicado/atrasado/superado por ele.
          scanId: meta.scanId || null,
          pending: finalPending,
          progress,
          diag: {
            motivo: meta.reason || "desconhecido",
            abaCriada: meta.createdTab === true,
            msAteMain, candidatos: list.length,
            tentados: willClaim ? claimable.length : 0,
            confirmados, falhas: failed.length, ignorados,
            pendentes: finalPending.length,
            duracaoMs: Date.now() - started,
            readyState: document.readyState, oculta: document.hidden,
          },
        };
        report(message);
        return message;
      }

      function scan() {
        if (!config || config.paused) return;
        if (isInventoryPage()) return; // inventário só sob comando
        // Baú/Drop da live só em página de canal (login na URL):
        // vale pra aba manual, assumida ou fora da lista — quem
        // decide é a config do background pra este login.
        if (!pathLogin()) return;
        claimBonus().catch(() => {});
        claimDropsLive().catch(() => {});
      }

      function ensureObserver() {
        const root =
          document.querySelector(
            '[data-test-selector="community-points-summary"]') ||
          document.querySelector('[data-a-target="chat-scroller"]') ||
          document.querySelector(".chat-shell");
        if (!root || root === observedRoot) return;
        if (observer) observer.disconnect();
        observedRoot = root;
        let debounce = null;
        observer = new MutationObserver(() => {
          clearTimeout(debounce);
          debounce = setTimeout(scan, 600);
        });
        // Observa a região do chat/resumo, nunca o body inteiro.
        observer.observe(root.parentElement || root, {
          childList: true, subtree: true,
        });
      }

      async function refresh() {
        await loadConfig();
        if (config && (config.bonus || config.drops)) {
          ensureObserver();
          scan();
        }
      }

      chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
        if (message.type === "rewardsScan") { refresh(); return; }
        if (message.type === "rewardsConfigChanged") { refresh(); return; }
        // Assumiu a aba: relê a config na hora. v3.7.4: a assumida
        // continua resgatando recompensa (só isso; o resto dela
        // segue intocado), então o refresh já varre.
        if (message.type === "tabAssumed") { refresh(); return; }
        if (message.type === "rewardsInventoryScan") {
          // Ack síncrono com trava antes de qualquer await: o
          // background sabe na hora se começou, se é repetição da
          // mesma geração, se outra varredura está rodando ou se a
          // aba não está mais no inventário. Repetir o scanId de
          // uma geração já concluída reenvia o relatório em cache
          // (o background deduplica); geração antiga superada
          // nunca varre de novo.
          const scanId = typeof message.scanId === "string"
            ? message.scanId : null;
          const current = inventoryScanState;
          if (current && scanId && current.scanId === scanId) {
            if (!current.running && current.report) {
              report(current.report);
            }
            sendResponse({ status: "duplicate", scanId });
            return;
          }
          if (current && scanId && current.scanId &&
              inventoryScanSeq(scanId) != null &&
              inventoryScanSeq(current.scanId) != null &&
              inventoryScanSeq(scanId) <=
                inventoryScanSeq(current.scanId)) {
            sendResponse({ status: "duplicate", scanId });
            return;
          }
          if (!isInventoryPage()) {
            sendResponse({ status: "wrong-page", scanId });
            return;
          }
          if (current && current.running) {
            sendResponse({ status: "busy", scanId });
            return;
          }
          const state = { scanId, running: true, report: null };
          inventoryScanState = state;
          sendResponse({ status: "started", scanId });
          (async () => {
            await loadConfig();
            state.report = await scanInventory({
              reason: message.reason,
              createdTab: message.createdTab,
              scanId,
            });
          })().catch(() => {
            // Sem relatório: o watchdog do background conta a
            // falha terminal; a trava libera pra próxima geração.
          }).finally(() => { state.running = false; });
          return;
        }
        if (message.type === "rewardsTestSelectors") {
          const { summary, button } = findBonusButton();
          const parts = partitionCandidates(
            dropClaimCandidates(document));
          sendResponse({
            login: pathLogin(),
            inventoryPage: isInventoryPage(),
            pointsSummaryFound: !!summary,
            bonusPresent: !!button,
            dropButtons: parts.claimable.length,
            dropIgnored: parts.skipped.length,
            progressItems: readProgress().length,
            config,
          });
        }
      });

      // SPA: troca de canal sem reload relê a config.
      let lastPath = location.pathname;
      setInterval(() => {
        if (location.pathname !== lastPath) {
          lastPath = location.pathname;
          selectorHealthSent = false;
          refresh();
        } else if (config && (config.bonus || config.drops)) {
          ensureObserver();
          scan(); // polling de segurança (estrangulado em aba oculta)
        }
      }, 15000);
      refresh();
    })();

  } catch {
    // Se algo der errado, a página carrega normal, sem ajustes.
  }
})();
