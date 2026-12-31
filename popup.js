const els = {
  summary: document.getElementById("summary"),
  list: document.getElementById("channelList"),
  empty: document.getElementById("emptyState"),
  addForm: document.getElementById("addForm"),
  addInput: document.getElementById("addInput"),
  openPanel: document.getElementById("openPanel"),
  checkNow: document.getElementById("checkNow"),
};

function render(state) {
  if (!isValidState(state)) {
    els.summary.textContent = t("backupFailed");
    return;
  }
  const focusKey = document.activeElement &&
    document.activeElement.dataset.focusKey;
  els.summary.textContent = summaryText(state);
  document.body.classList.toggle("monitoring-off", !state.settings.enabled);
  renderSettings(state);
  const rewardsEl = document.getElementById("rewardsSummary");
  if (rewardsEl) {
    const totals = (state.rewards && state.rewards.totalsToday) ||
      { bonus: 0, drops: 0 };
    const anyOn = state.settings.claimBonus || state.settings.claimDrops ||
      state.settings.claimDropsInventory;
    rewardsEl.textContent = anyOn
      ? t("rewardsPopupSummary", { bonus: totals.bonus, drops: totals.drops })
      : "";
    rewardsEl.hidden = !anyOn;
    const scopeEl = document.getElementById("rewardsScopeHint");
    if (scopeEl) {
      scopeEl.textContent = anyOn ? t("rewardsScopeHint") : "";
      scopeEl.hidden = !anyOn;
    }
  }
  els.empty.hidden = state.channels.length > 0;
  els.list.replaceChildren();

  for (const channel of sortedChannels(state)) {
    const info = statusInfo(channel, state);
    const li = document.createElement("li");
    li.className = "channel" + (channel.enabled ? "" : " paused");

    const text = document.createElement("div");
    text.className = "channel-text";
    const status = document.createElement("small");
    status.textContent = info.text;
    status.title = channelName(channel) + " — " + info.text;
    text.append(makeStateBadge(info), status);
    const avatarWrap = document.createElement("span");
    avatarWrap.className = "avatar-wrap";
    avatarWrap.dataset.name = channelName(channel);
    // Acessibilidade: nome+status pra leitor de tela e no foco de teclado.
    avatarWrap.tabIndex = -1;
    avatarWrap.setAttribute("role", "img");
    avatarWrap.setAttribute(
      "aria-label", channelName(channel) + " — " + info.text
    );
    avatarWrap.title = channelName(channel) + " — " + info.text;
    
    const avatar = makeAvatar(
      channel,
      info.dot === "live" ? "live" : info.dot === "unknown" ? "unknown" : ""
    );
    avatarWrap.append(avatar);

    const actions = document.createElement("div");
    actions.className = "actions";

    const modeInfo = {
      lurk: ["👀", "notify", t("modeLurkTitle")],
      notify: ["🔔", "main", t("modeNotifyTitle")],
      main: ["⭐", "lurk", t("modeMainTitle")],
    }[channel.mode] || ["👀", "notify", ""];
    actions.append(
      makeButton(
        channel.favorite ? "❤️" : "🤍",
        "mini favorite",
        async () => {
          render(await send({ type: "toggleFavorite", login: channel.login }));
        },
        channelName(channel) + ": " + t("favoriteTitle")
      ),
      makeButton(
        modeInfo[0],
        "mini mode",
        async () => {
          render(
            await send({
              type: "setChannelMode",
              login: channel.login,
              mode: modeInfo[1],
            })
          );
        },
        channelName(channel) + ": " + modeInfo[2]
      )
    );

    if (channel.tabId != null) {
      actions.append(
        makeButton(t("goToTab"), "mini", async () => {
          render(await send({ type: "focusChannel", login: channel.login }));
          window.close();
        }, channelName(channel) + ": " + t("goToTabTitle"))
      );
    } else {
      actions.append(
        makeButton(t("goToChannel"), "mini", async () => {
          await send({ type: "openWatch", login: channel.login });
          window.close();
        }, channelName(channel) + ": " + t("goToChannelTitle"))
      );
    }

    const pause = document.createElement("input");
    pause.type = "checkbox";
    pause.checked = channel.enabled;
    pause.title = channelName(channel) + ": " + (channel.enabled
      ? t("pauseChannel")
      : t("resumeChannel"));
    pause.setAttribute("aria-label", pause.title);
    pause.addEventListener("change", async () => {
      render(
        await send({
          type: "toggleChannel",
          login: channel.login,
          enabled: pause.checked,
        })
      );
    });

    actions.append(
      pause,
      makeButton("×", "mini danger", async () => {
        render(await send({ type: "removeChannel", login: channel.login }));
      }, channelName(channel) + ": " + t("removeTitle"))
    );

    actions.querySelectorAll("button, input").forEach((el, i) => {
      el.dataset.focusKey = channel.login + ":" + i;
    });
    li.append(avatarWrap, text, actions);
    els.list.append(li);
  }
  if (focusKey) {
    const target = els.list.querySelector(
      '[data-focus-key="' + CSS.escape(focusKey) + '"]');
    if (target) target.focus();
  }
}

els.addForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  const input = els.addInput.value.trim();
  if (!input) return;
  els.addInput.value = "";
  const state = await send({ type: "addChannels", input });
  render(state);
  const feedback = addFeedback(state);
  if (feedback) els.summary.textContent = feedback;
});

els.openPanel.addEventListener("click", () => {
  chrome.runtime.openOptionsPage();
  window.close();
});

els.checkNow.addEventListener("click", async () => {
  els.summary.textContent = t("checking");
  render(await send({ type: "checkNow" }));
});

setupBackup(
  {
    exportBackup: document.getElementById("exportBackup"),
    importReplace: document.getElementById("importReplace"),
    backupFile: document.getElementById("backupFile"),
    backupStatus: document.getElementById("backupStatus"),
  },
  render
);

bindSettings(render);
watchStorage(render);

(async () => {
  render(await send({ type: "getState" }));
  render(await send({ type: "checkNow" }));
})();

// Clicar fora da janelinha fecha ela: o Vivaldi não faz isso sozinho
// (diferente do Chrome), então fechamos quando ela perde o foco.
// Exceção: enquanto o seletor de arquivo do backup está aberto.
// No Vivaldi o popup é um painel grudado na janela principal: não dá
// pra fechar a janela dele por código (e remover a janela fecharia o
// navegador inteiro!). Então ele recolhe visualmente: some o conteúdo
// e fica só uma barrinha; passar o mouse por cima expande de novo.
// Só o Vivaldi precisa do recolhimento: Chrome/Brave/Edge fecham o
// popup sozinhos ao clicar fora, e o recolhimento lá fazia o popup
// piscar/abrir e fechar com o mouse perto do ícone.
const IS_VIVALDI = /Vivaldi/i.test(navigator.userAgent);
let collapseTimer = null;
function collapsePopup() {
  if (window.__lurkerinoKeepOpen) return;
  document.body.classList.add("collapsed");
}
function expandPopup() {
  clearTimeout(collapseTimer);
  document.body.classList.remove("collapsed");
}
function closePopup() {
  if (window.__lurkerinoKeepOpen) return;
  window.close(); // Chrome fecha; Vivaldi ignora e recolhe abaixo
  collapsePopup();
}
if (IS_VIVALDI) {
  document.addEventListener("mouseleave", () => {
    collapseTimer = setTimeout(collapsePopup, 400);
  });
  document.addEventListener("mouseenter", expandPopup);
  document.addEventListener("click", expandPopup);

  window.addEventListener("blur", () => {
    setTimeout(() => {
      if (!document.hasFocus()) closePopup();
    }, 150);
  });
}

// O Vivaldi nem sempre dispara o blur do popup ao clicar fora. Então o
// background vigia a troca de foco entre janelas e manda fechar.
try {
  if (!IS_VIVALDI) throw new Error("popup nativo");
  const port = chrome.runtime.connect({ name: "lurkerino-popup" });
  chrome.windows.getCurrent((win) => {
    port.postMessage({ type: "popupWindow", windowId: win && win.id });
  });
  port.onMessage.addListener((message) => {
    if (message.type === "closePopup") closePopup();
  });
} catch {
  // sem porta, fica só o blur
}

// Clicar fora das configurações recolhe a seção; Esc fecha a janelinha.
document.addEventListener("click", (event) => {
  const box = document.getElementById("settingsBox");
  if (box && box.open && !box.contains(event.target)) box.open = false;
});
document.addEventListener("keydown", (event) => {
  if (event.key === "Escape") closePopup();
});
