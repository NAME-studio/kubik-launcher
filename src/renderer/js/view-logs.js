'use strict';

window.Views = window.Views || {};

window.Views.logs = (() => {
  let currentFile = null;
  let unsubscribe = null;

  function findingsBlock(items) {
    const order = { error: 0, warn: 1, unknown: 2, info: 3 };
    const wrap = UI.el('div', { class: 'stack', style: { gap: '8px' } });
    for (const item of [...items].sort((a, b) => (order[a.level] ?? 9) - (order[b.level] ?? 9))) {
      const iconName = item.level === 'error' ? 'alert' : item.level === 'warn' ? 'info' : 'check';
      wrap.append(
        UI.el('div', { class: 'notice' },
          UI.icon(iconName),
          UI.el('div', { class: 'grow' },
            UI.el('div', { style: { fontWeight: '600' } }, item.title),
            item.action ? UI.el('div', { class: 'tiny', style: { marginTop: '4px' } }, item.action) : null,
            item.detail
              ? UI.el('div', { class: 'tiny muted', style: { marginTop: '4px', wordBreak: 'break-word' } }, item.detail)
              : null,
            item.mods && item.mods.length
              ? UI.el('div', { class: 'tiny muted', style: { marginTop: '4px' } }, `моды: ${item.mods.join(', ')}`)
              : null,
          ),
        ),
      );
    }
    return wrap;
  }

  async function loadFiles(listHost, consoleHost, diagnoseHost) {
    try {
      const files = await UI.req(window.api.logs.list());
      UI.clear(listHost);
      if (!files.length) {
        listHost.append(UI.el('div', { class: 'muted small', text: 'Логов пока нет — запустите игру.' }));
        return;
      }
      if (!currentFile || !files.some((f) => f.file === currentFile)) currentFile = files[0].file;
      for (const file of files) {
        const row = UI.el(
          'button',
          { class: `log-file${file.file === currentFile ? ' active' : ''}` },
          UI.el('div', { class: 'name', text: file.file }),
          UI.el('div', { class: 'tiny muted', text: `${UI.date(file.mtime)} • ${file.sizeLabel}` }),
        );
        row.addEventListener('click', () => {
          currentFile = file.file;
          [...listHost.children].forEach((node) => node.classList.remove('active'));
          row.classList.add('active');
          UI.clear(diagnoseHost);
          diagnoseHost.style.display = 'none';
          loadContent(consoleHost);
        });
        listHost.append(row);
      }
    } catch (error) {
      UI.clear(listHost);
      listHost.append(UI.el('div', { class: 'muted small', text: error.message }));
    }
  }

  async function loadContent(consoleHost) {
    if (!currentFile) return;
    consoleHost.textContent = 'Загрузка…';
    try {
      const text = await UI.req(window.api.logs.read(currentFile, 800));
      consoleHost.textContent = text || 'Файл пуст';
      consoleHost.scrollTop = consoleHost.scrollHeight;
    } catch (error) {
      consoleHost.textContent = `Ошибка чтения: ${error.message}`;
    }
  }

  async function runDiagnose(host, button) {
    if (!host || !currentFile) return;
    const label = button ? button.querySelector('.btn-label') : null;
    if (button) button.disabled = true;
    UI.clear(host);
    host.style.display = '';
    host.append(UI.el('div', { class: 'tiny muted', text: 'Разбираю лог…' }));
    let data;
    try {
      data = await UI.req(window.api.game.diagnoseFile(currentFile));
    } catch (error) {
      UI.clear(host);
      host.append(UI.el('div', { class: 'notice' }, UI.icon('alert'), UI.el('span', {}, error.message)));
      if (button) button.disabled = false;
      return;
    }
    UI.clear(host);
    if (!data.findings.length) {
      host.append(
        UI.el('div', { class: 'row', style: { gap: '8px', alignItems: 'center', flexWrap: 'wrap' } },
          UI.el('span', { class: 'badge accent' }, 'Проблем не видно'),
          UI.el('span', { class: 'tiny muted' }, `лог ${data.file} — явных ошибок по шаблонам нет`),
        ),
      );
    } else {
      host.append(
        UI.el('div', { class: 'row', style: { gap: '8px', alignItems: 'center', flexWrap: 'wrap' } },
          UI.el('span', { class: 'badge accent' }, 'Что делать'),
          UI.el('span', { class: 'tiny muted' }, `по логу ${data.file}`),
        ),
        findingsBlock(data.findings),
      );
    }
    if (button) button.disabled = false;
    if (label) label.textContent = 'Разобрать ещё раз';
  }

  return {
    title: 'Логи',
    kicker: 'Диагностика запуска',
    render(container) {
      const listHost = UI.el('div', { class: 'log-files' });
      const consoleHost = UI.el('div', { class: 'console' });
      const diagnoseHost = UI.el('div', { class: 'stack', style: { display: 'none', gap: '8px', marginBottom: '10px' } });

      const diagnoseButton = UI.el(
        'button',
        {
          class: 'btn sm',
          title: 'Разобрать выбранный лог и получить советы',
          onclick: () => runDiagnose(diagnoseHost, diagnoseButton),
        },
        UI.icon('shield'),
        UI.el('span', { class: 'btn-label' }, 'Разобрать ошибку'),
      );

      const filesCard = UI.el(
        'div',
        { class: 'card pad' },
        UI.el('div', { class: 'card-head' }, UI.el('div', { class: 'card-title' }, UI.icon('terminal'), 'Файлы логов')),
        listHost,
      );
      const consoleCard = UI.el(
        'div',
        { class: 'card pad' },
        UI.el(
          'div',
          { class: 'card-head' },
          UI.el('div', { class: 'card-title' }, UI.icon('terminal'), currentFile || 'Лог'),
          UI.el(
            'div',
            { class: 'row', style: { gap: '6px' } },
            diagnoseButton,
            UI.el('button', {
              class: 'btn sm ghost icon-only',
              title: 'Обновить список логов',
              onclick: () => {
                loadFiles(listHost, consoleHost, diagnoseHost);
                loadContent(consoleHost);
              },
            }, UI.icon('refresh')),
            UI.el('button', {
              class: 'btn sm ghost icon-only',
              title: 'Открыть папку логов',
              onclick: () => window.api.openPath(`${App.state.info.root}\\logs`),
            }, UI.icon('folder')),
          ),
        ),
        diagnoseHost,
        consoleHost,
      );

      container.append(UI.el('div', { class: 'logs-layout' }, filesCard, consoleCard));
      loadFiles(listHost, consoleHost, diagnoseHost).then(() => loadContent(consoleHost));

      unsubscribe = App.on('log', (payload) => {
        if (payload.instanceId && payload.text) {
          consoleHost.append(document.createTextNode(payload.text));
          consoleHost.scrollTop = consoleHost.scrollHeight;
        }
      });
    },
    destroy() {
      if (unsubscribe) unsubscribe();
      unsubscribe = null;
    },
  };
})();
