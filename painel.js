const els = {
  summary: document.getElementById("summary"),
  grid: document.getElementById("channelGrid"),
  empty: document.getElementById("emptyState"),
  addForm: document.getElementById("addForm"),
  addInput: document.getElementById("addInput"),
  checkNow: document.getElementById("checkNow"),
  copyList: document.getElementById("copyList"),
  exportBackup: document.getElementById("exportBackup"),
  importReplace: document.getElementById("importReplace"),
  backupFile: document.getElementById("backupFile"),
  backupStatus: document.getElementById("backupStatus"),
};

function render(state, { dashboard = true } = {}) {
  if (!isValidState(state)) {
    els.summary.textContent = t("backupFailed");
    return;
  }
  const focusKey = document.activeElement &&
    document.activeElement.dataset.focusKey;
  els.summary.textContent = summaryText(state);
  document.body.classList.toggle("monitoring-off", !state.settings.enabled);
  renderSettings(state);
  els.empty.hidden = state.channels.length > 0;
  els.grid.replaceChildren();

  const searchEl = document.getElementById("channelSearch");
  const filterEl = document.getElementById("channelFilter");
  const query = searchEl ? searchEl.value.trim().toLowerCase() : "";
  const filter = filterEl ? filterEl.value : "all";
  const visible = sortedChannels(state).filter((channel) => {
    if (
      query &&
      !channel.login.includes(query) &&
      !(channel.displayName || "").toLowerCase().includes(query)
    ) {
      return false;
    }
    if (filter === "live") return channel.enabled && channel.lastLive;
    if (filter === "offline")
      return channel.enabled && !channel.lastLive && (channel.failCount || 0) < 3;
    if (filter === "unknown")
      return channel.enabled && (channel.failCount || 0) >= 3;
    if (filter === "paused") return !channel.enabled;
    if (filter === "favorite") return channel.favorite;
    if (filter === "tab") return channel.tabId != null;
    return true;
  });
  for (const channel of visible) {
    const info = statusInfo(channel, state);
    const card = document.createElement("article");
    card.className =
      "channel-card" +
      (channel.enabled && channel.lastLive && (channel.failCount || 0) < 3 ? " live" : "") +
      ((channel.failCount || 0) >= 3 ? " unknown" : "") +
      (channel.enabled ? "" : " paused");

    const top = document.createElement("div");
    top.className = "channel-top";
    const dot = document.createElement("span");
    dot.className = "dot " + info.dot;
    const text = document.createElement("div");
    text.className = "channel-text";
    const name = document.createElement("strong");
    name.textContent = channelName(channel);
    name.title = channelName(channel) + " (" + channel.login + ")";
    const status = document.createElement("small");
    status.textContent = info.text;
    status.title = channelName(channel) + " — " + info.text;
    text.append(name, status);
    top.append(makeAvatar(channel, "big"), dot, text, makeStateBadge(info));

    const meta = document.createElement("p");
    meta.className = "meta";
    const streamInfo = channel.lastLive
      ? [channel.streamGame, channel.streamTitle,
         channel.streamViewers != null ? channel.streamViewers + " " + t("viewers") : null]
          .filter(Boolean).join(" · ")
      : "";
    meta.title = streamInfo || "";
    meta.textContent = (streamInfo ? streamInfo + " — " : "") + (channel.lastCheck
      ? t("lastCheck", {
          time: new Date(channel.lastCheck).toLocaleTimeString(),
        })
      : t("notCheckedYet"));

    const modeSwitch = document.createElement("div");
    modeSwitch.className = "mode-switch";
    for (const [mode, label] of [
      ["lurk", "👀 Lurk"],
      ["notify", t("modeNotifyLabel")],
      ["main", t("modeMainLabel")],
    ]) {
      const button = makeButton(
        label,
        channel.mode === mode ? "active" : "",
        async () => {
          if (channel.mode !== mode) {
            render(
              await send({
                type: "setChannelMode",
                login: channel.login,
                mode,
              })
            );
          }
        }
      );
      button.setAttribute("aria-pressed",
        channel.mode === mode ? "true" : "false");
      modeSwitch.append(button);
    }

    const actions = document.createElement("div");
    actions.className = "actions";
    if (channel.tabId != null) {
      actions.append(
        makeButton(t("goToTabFull"), "", async () => {
          render(await send({ type: "focusChannel", login: channel.login }));
        }),
        makeButton(t("closeTab"), "secondary", async () => {
          render(
            await send({ type: "closeChannelTab", login: channel.login })
          );
        })
      );
    } else {
      actions.append(
        makeButton(t("goToChannel"), "", async () => {
          await send({ type: "openWatch", login: channel.login });
        })
      );
    }

    const footer = document.createElement("div");
    footer.className = "channel-footer";
    const pauseLabel = document.createElement("label");
    pauseLabel.className = "pause";
    const pause = document.createElement("input");
    pause.type = "checkbox";
    pause.checked = channel.enabled;
    pause.addEventListener("change", async () => {
      render(
        await send({
          type: "toggleChannel",
          login: channel.login,
          enabled: pause.checked,
        })
      );
    });
    pauseLabel.append(pause, document.createTextNode(t("watchChannel")));
    const rewardsLabel = document.createElement("label");
    rewardsLabel.className = "pause";
    const rewardsSelect = document.createElement("select");
    rewardsSelect.setAttribute("aria-label",
      channelName(channel) + ": " + t("rewardsPerChannel"));
    for (const [value, label] of [
      ["inherit", t("rewardsInherit")],
      ["on", t("rewardsOn")],
      ["off", t("rewardsOff")],
    ]) {
      const option = document.createElement("option");
      option.value = value;
      option.textContent = "🎁 " + label;
      rewardsSelect.append(option);
    }
    rewardsSelect.value =
      ["on", "off"].includes(channel.rewards) ? channel.rewards : "inherit";
    rewardsSelect.addEventListener("change", async () => {
      // DA-01: ligar por canal pede a mesma confirmação de Termos
      // dos globais; cancelar volta o seletor pro valor anterior.
      if (rewardsSelect.value === "on" &&
          channel.rewards !== "on" &&
          !confirm(t("rewardsTermsConfirm"))) {
        rewardsSelect.value =
          ["on", "off"].includes(channel.rewards)
            ? channel.rewards : "inherit";
        return;
      }
      render(await send({
        type: "setChannelRewards",
        login: channel.login,
        rewards: rewardsSelect.value,
      }));
    });
    rewardsLabel.append(rewardsSelect);
    const footerActions = document.createElement("div");
    footerActions.className = "channel-footer-actions";
    footerActions.append(
      makeButton(
        channel.favorite ? t("favoriteOn") : t("favoriteOff"),
        "secondary favorite-button",
        async () => {
          render(await send({ type: "toggleFavorite", login: channel.login }));
        }
      ),
      pauseLabel,
      makeButton(t("remove"), "danger-link remove-button", async () => {
        render(await send({ type: "removeChannel", login: channel.login }));
      })
    );
    footer.append(rewardsLabel, footerActions);

    card.querySelectorAll("button, input, select").forEach((el, i) => {
      el.dataset.focusKey = channel.login + ":" + i;
    });
    card.append(top, meta, modeSwitch, actions, footer);
    els.grid.append(card);
  }
  if (visible.length === 0 && state.channels.length > 0) {
    const none = document.createElement("p");
    none.className = "empty";
    none.textContent = t("noFilterResults");
    els.grid.append(none);
  }
  if (focusKey) {
    const target = els.grid.querySelector(
      '[data-focus-key="' + CSS.escape(focusKey) + '"]');
    if (target) target.focus();
  }
  renderRewards(state);
  if (dashboard && typeof refreshDashboard === "function") {
    refreshDashboard(state).catch(() => {});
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

els.copyList.addEventListener("click", async () => {
  const state = await send({ type: "getState" });
  const list = state.channels.map((c) => c.login).join(", ");
  try {
    await navigator.clipboard.writeText(list);
    els.copyList.textContent = t("copied");
  } catch {
    els.addInput.value = list;
    els.addInput.select();
    els.copyList.textContent = t("listInField");
  }
  setTimeout(() => {
    els.copyList.textContent = t("copyList");
  }, 2000);
});

els.checkNow.addEventListener("click", async () => {
  els.summary.textContent = t("checking");
  render(await send({ type: "checkNow" }));
});

setupBackup(els, render);

bindSettings(render);
watchStorage(render);

(async () => {
  render(await send({ type: "getState" }));
  render(await send({ type: "checkNow" }));
})();

// ---------- analisador de recursos/desempenho (testes) ----------
const logEls = {
  download: document.getElementById("downloadLog"),
  clear: document.getElementById("clearLog"),
  status: document.getElementById("logStatus"),
  stats: document.getElementById("logStats"),
};

function formatLog(log) {
  return log
    .map((entry) => {
      const parts = [entry.at, entry.type];
      for (const [key, value] of Object.entries(entry)) {
        if (key === "at" || key === "type") continue;
        parts.push(key + "=" + value);
      }
      return parts.join(" | ");
    })
    .join("\n");
}

async function refreshLogStats() {
  const response = await send({ type: "getDebugLog" });
  const log = (response && response.log) || [];
  const bytesByKey = response && response.storageBytesByKey;
  const checks = log.filter((e) => e.type === "check");
  const avgMs = checks.length
    ? Math.round(checks.reduce((sum, e) => sum + (e.ms || 0), 0) / checks.length)
    : 0;
  const last = log[log.length - 1];
  // Heap/abas/janelas vêm do último "check" (o último evento pode
  // ser qualquer outro); armazenamento, dos bytes por chave sob
  // demanda, com fallback pro último check/resumo registrado.
  const lastCheck = checks[checks.length - 1];
  const lastResumo = [...log].reverse()
    .find((e) => e.type === "recompensas-resumo");
  const kb = (bytes) =>
    (Math.max(0, Number(bytes) || 0) / 1024)
      .toLocaleString(undefined, { maximumFractionDigits: 1 });
  const storageText = bytesByKey
    ? "\n" + t("logStorage") + ": ~" + kb(bytesByKey.total) + " KB" +
      "\n  " + t("logStorageDebug") + ": ~" + kb(bytesByKey.debugLog) +
      " KB · " + t("logStorageHistory") + ": ~" + kb(bytesByKey.history) +
      " KB · " + t("logStorageRewardsHistory") + ": ~" +
      kb(bytesByKey.rewardsHistory) + " KB" +
      "\n  " + t("logStorageRewardsState") + ": ~" +
      kb(bytesByKey.rewardsState) + " KB · " + t("logStorageChannels") +
      ": ~" + kb(bytesByKey.channels) + " KB · " +
      t("logStorageOther") + ": ~" + kb(bytesByKey.outros) + " KB"
    : lastCheck && lastCheck.armazenamentoKB != null
      ? "\n" + t("logStorage") + ": ~" + lastCheck.armazenamentoKB + " KB"
      : lastResumo && lastResumo.totalKB != null
        ? "\n" + t("logStorage") + ": ~" + lastResumo.totalKB + " KB"
        : "";
  logEls.stats.textContent =
    t("logEvents") + ": " + log.length +
    "\n" + t("logChecks") + ": " + checks.length +
    " (" + t("logAvg") + " " + avgMs + "ms)" +
    (lastCheck && lastCheck.heapMB != null
      ? "\n" + t("logHeap") + ": ~" + lastCheck.heapMB + " MB" : "") +
    storageText +
    (lastCheck && lastCheck.abasTotal != null
      ? "\n" + t("logTabs") + ": " + lastCheck.abasTotal +
        " (" + (lastCheck.abasLurk || 0) + " " + t("logLurkTabs") + ") · " +
        (lastCheck.janelas || 0) + " " + t("logWindows") : "") +
    (last ? "\n" + t("logLast") + ": " + last.type + " " +
      t("logIn") + " " + last.at : "");
  return log;
}

if (logEls.download) {
  logEls.download.addEventListener("click", async () => {
    if (logEls.download.disabled) return;
    logEls.download.disabled = true;
    try {
      const log = await refreshLogStats();
      if (!log.length) {
        logEls.status.textContent = t("logEmpty");
        return;
      }
      // v3.8.1: baixa via chrome.downloads e só diz "baixado" com o
      // download confirmado (antes o blob era revogado na hora do
      // clique e o arquivo sumia sem baixar, mas a tela dizia sucesso).
      const filename = "lurkerino-log.txt";
      logEls.status.textContent = t("downloadStarting", { filename });
      const result = await downloadTextFile(
        formatLog(log) + "\n", filename, "text/plain");
      logEls.status.textContent = downloadStatusText(
        result, filename, t("logDownloaded", { count: log.length }));
    } finally {
      logEls.download.disabled = false;
    }
  });
  logEls.clear.addEventListener("click", async () => {
    await send({ type: "clearDebugLog" });
    logEls.status.textContent = "";
    await refreshLogStats();
  });
  refreshLogStats();
  setInterval(() => { if (!document.hidden) refreshLogStats(); }, 30000);
}

// Busca, filtro e ações em massa do painel.
for (const id of ["channelSearch", "channelFilter"]) {
  const el = document.getElementById(id);
  if (el) {
    let timer = null;
    el.addEventListener("input", () => {
      clearTimeout(timer);
      timer = setTimeout(async () => {
        render(await send({ type: "getState" }), { dashboard: false });
      }, 250);
    });
  }
}
for (const [id, action] of [
  ["pauseAll", "pauseAll"],
  ["resumeAll", "resumeAll"],
  ["closeAllLurks", "closeAllLurks"],
]) {
  const el = document.getElementById(id);
  if (el) {
    el.addEventListener("click", async () => {
      render(await send({ type: "bulkAction", action }));
    });
  }
}

// ---------- dashboard + histórico (Fase C) ----------
async function refreshNotifyFallback() {
  const el = document.getElementById("notifyFallbackNotice");
  if (!el) return;
  const stored = await chrome.storage.local.get("notifyFallback");
  const entries = Object.entries(stored.notifyFallback || {});
  if (entries.length === 0) { el.hidden = true; return; }
  const recent = entries.slice(-3).map(([ts, v]) =>
    new Date(Number(v.at || ts)).toLocaleString() + " — " + v.title
  );
  el.hidden = false;
  el.textContent = t("notifyFallback") + recent.join(" · ");
}

async function refreshDashboard(state) {
  refreshNotifyFallback().catch(() => {});
  const statsEl = document.getElementById("dashboardStats");
  const historyEl = document.getElementById("historyList");
  if (!statsEl || !state) return;
  const response = await send({ type: "getHistory" });
  const history = (response && response.history) || [];
  const today = new Date().toDateString();
  const lurksToday = history.filter(
    (e) => e.type === "lurk" && new Date(e.at).toDateString() === today
  ).length;
  // Horas de lurk na semana: soma live->offline por canal (aproximado).
  const weekAgo = Date.now() - 7 * 24 * 60 * 60 * 1000;
  let lurkMs = 0;
  const openSince = {};
  for (const event of history) {
    if (event.at < weekAgo) continue;
    if (event.type === "lurk") openSince[event.login] = event.at;
    if (event.type === "offline" && openSince[event.login]) {
      lurkMs += event.at - openSince[event.login];
      delete openSince[event.login];
    }
  }
  const live = state.channels.filter((c) => c.enabled && c.lastLive && (c.failCount || 0) < 3).length;
  const tabs = state.channels.filter((c) => c.tabId != null).length;
  const queue =
    (state.preloadQueue || []).length + (state.deferredQueue || []).length;
  statsEl.textContent =
    "🔴 " + live + " " + t("dashLive") + " · 👀 " +
    state.channels.length + " " + t("dashMonitored") + " · 🗂️ " +
    tabs + " " + t("dashTabs") + " · ⏳ " + queue + " " +
    t("dashQueue") + " · 📅 " + lurksToday + " " + t("dashToday") +
    " · ⏱️ ~" + (lurkMs / 3600000).toLocaleString(undefined,
      { maximumFractionDigits: 1 }) + "h " + t("dashWeek");
  if (historyEl) {
    const icons = { live: t("histLive"), offline: t("histOffline"), lurk: t("histLurk"), "mute-falhou": t("histMuteFail"), "notify-falhou": t("histNotifyFail") };
    historyEl.replaceChildren(
      ...history
        .slice(-15)
        .reverse()
        .map((event) => {
          const li = document.createElement("li");
          li.textContent =
            new Date(event.at).toLocaleString() + " — " + event.login +
            " " + (icons[event.type] || event.type);
          return li;
        })
    );
  }
}

// ---------- recompensas (baú + Drops) ----------
function renderRewards(state) {
  const warning = document.getElementById("rewardsWarning");
  if (!warning) return;
  warning.textContent = t("rewardsWarning");
  const rewards = state.rewards || {};
  const totals = rewards.totalsToday || { bonus: 0, drops: 0, failed: 0 };
  const status = document.getElementById("rewardsStatus");
  if (status) {
    status.textContent = t("rewardsStatus", {
      bonus: totals.bonus, drops: totals.drops, failed: totals.failed,
    });
  }
  const last = document.getElementById("rewardsLast");
  if (last) {
    const parts = [];
    parts.push(rewards.lastBonusDetectedAt
      ? t("rewardsLastBonus", {
          when: new Date(rewards.lastBonusDetectedAt).toLocaleString(),
        })
      : t("rewardsLastBonusNever"));
    if (rewards.ignoredDrops > 0) {
      parts.push(t("rewardsIgnored", { count: rewards.ignoredDrops }));
    }
    if (rewards.lastInventoryScanAt) {
      parts.push(t("rewardsLastInventory", {
        when: new Date(rewards.lastInventoryScanAt).toLocaleString(),
      }));
    }
    last.textContent = parts.join(" · ");
  }
  const progressEl = document.getElementById("rewardsProgress");
  if (progressEl) {
    const progress = rewards.progress || [];
    progressEl.replaceChildren();
    if (progress.length) {
      const title = document.createElement("p");
      title.className = "hint";
      title.textContent = t("rewardsProgress");
      progressEl.append(title);
      for (const item of progress.slice(0, 10)) {
        const line = document.createElement("p");
        line.className = "hint";
        line.textContent = "🎁 " + (item.campaign || t("rewardDropGeneric")) +
          " — " + item.percent + "%";
        progressEl.append(line);
      }
    }
  }
  const list = document.getElementById("rewardsHistoryList");
  if (list) {
    const history = rewards.history || [];
    if (!history.length) {
      const li = document.createElement("li");
      li.textContent = t("rewardsHistoryEmpty");
      list.replaceChildren(li);
    } else {
      list.replaceChildren(...history.slice(0, 20).map((entry) => {
        const li = document.createElement("li");
        li.textContent =
          new Date(entry.at).toLocaleString() + " — " +
          (entry.kind === "bonus" ? t("rewardHistBonus") : t("rewardHistDrop")) +
          (entry.login ? " · " + entry.login : "") +
          (entry.campaign ? " · " + entry.campaign : "") +
          " · " + (entry.ok ? t("rewardHistOk") : t("rewardHistFail"));
        return li;
      }));
    }
  }
}

{
  const actionStatus = () =>
    document.getElementById("rewardsActionStatus");
  const testButton = document.getElementById("testRewardsSelectors");
  if (testButton) {
    testButton.addEventListener("click", async () => {
      const result = await send({ type: "testRewardsSelectors" });
      const el = actionStatus();
      if (!el) return;
      if (!result || result.error) {
        el.textContent = t("rewardsTestNoTab");
        return;
      }
      const yesNo = (v) => (v ? "✅" : "—");
      el.textContent = t("rewardsTestResult", {
        login: result.login || result.tabUrl || "?",
        summary: yesNo(result.pointsSummaryFound),
        bonus: yesNo(result.bonusPresent),
        drops: result.dropButtons || 0,
        progress: result.progressItems || 0,
      });
    });
  }
  const scanButton = document.getElementById("scanInventoryNow");
  if (scanButton) {
    scanButton.addEventListener("click", async () => {
      const result = await send({ type: "scanInventoryNow" });
      const el = actionStatus();
      if (!el) return;
      el.textContent = result && result.skipped
        ? t("rewardsScanSkipped", { reason: result.skipped })
        : t("rewardsScanStarted");
    });
  }
  const clearButton = document.getElementById("clearRewardsHistory");
  if (clearButton) {
    clearButton.addEventListener("click", async () => {
      render(await send({ type: "clearRewardsHistory" }));
    });
  }
}
