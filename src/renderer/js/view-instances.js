'use strict';

window.Views = window.Views || {};

window.Views.instances = (() => {
  const LOADERS = [
    { id: 'vanilla', name: 'Vanilla', icon: 'cube' },
    { id: 'fabric', name: 'Fabric', icon: 'layers' },
    { id: 'quilt', name: 'Quilt', icon: 'layers' },
    { id: 'forge', name: 'Forge', icon: 'settings' },
    { id: 'neoforge', name: 'NeoForge', icon: 'settings' },
  ];

  async function loadManifest() {
    if (App.state.manifest) return App.state.manifest;
    App.state.manifest = await UI.req(window.api.versions.manifest());
    return App.state.manifest;
  }

  // Рекомендация памяти: четверть ОЗУ, шаг 512 МБ, с надбавкой на большие сборки
  function recommendMemory(modsCount = 0) {
    const totalMB = Math.round((App.state.info.totalMemory || 8e9) / 1048576);
    let mb = Math.round((totalMB * 0.25) / 512) * 512;
    mb = Math.max(2048, Math.min(8192, mb));
    if (modsCount > 120) mb = Math.min(10240, mb + 1024);
    return mb;
  }

  function loaderLabel(loader) {
    if (!loader || !loader.type || loader.type === 'vanilla') return 'Vanilla';
    return `${loader.type}${loader.version ? ` ${loader.version}` : ''}`;
  }

  function releaseVersions(current) {
    const manifest = App.state.manifest;
    const list = [];
    if (manifest && Array.isArray(manifest.versions)) {
      for (const item of manifest.versions) if (item.type === 'release') list.push(item.id);
    }
    const fallback = ['1.21.1', '1.21', '1.20.6', '1.20.4', '1.20.1', '1.19.4', '1.18.2', '1.16.5', '1.12.2'];
    const all = (list.length ? list : fallback).slice(0, 80);
    if (current && !all.includes(current)) all.unshift(current);
    return all;
  }

  async function importDialog() {
    const body = UI.el('div', { class: 'stack' });
    const scanBox = UI.el('div', { class: 'stack' }, UI.el('div', { class: 'skeleton', style: { minHeight: '80px' } }));
    const fileBox = UI.el('div', { class: 'stack' });

    UI.modal({
      title: 'Импорт сборки',
      subtitle: 'Из другого лаунчера целиком или из файла .zip / .mrpack',
      wide: true,
      body,
      actions: [{ label: 'Закрыть', kind: 'ghost' }],
    });

    body.append(
      UI.el('div', { class: 'inst-section-head' }, UI.icon('download'), 'Из других лаунчеров'),
      scanBox,
      UI.el('div', { class: 'inst-section-head' }, UI.icon('file'), 'Из файла'),
      fileBox,
    );

    fileBox.append(
      UI.el('button', {
        class: 'btn sm',
        onclick: async () => {
          try {
            const created = await window.api.instances.importPack();
            const instance = created && created.data !== undefined ? created.data : created;
            if (!instance) return;
            await App.reloadInstances();
            App.refresh();
            UI.toast(`Сборка «${instance.name}» импортирована`, 'success', 7000);
          } catch (error) {
            UI.toast(error.message, 'error', 9000);
          }
        },
      }, UI.icon('file'), 'Выбрать .zip / .mrpack'),
      UI.el('p', { class: 'tiny muted', style: { margin: 0 } }, 'Модпаки CurseForge и Modrinth: моды, конфиги и настройки подтянутся сами.'),
    );

    const paint = async () => {
      UI.clear(scanBox);
      let candidates = [];
      try {
        candidates = await UI.req(window.api.instances.scanImporters());
      } catch (error) {
        scanBox.append(UI.el('div', { class: 'notice' }, UI.icon('alert'), UI.el('span', {}, error.message)));
        return;
      }
      if (!candidates.length) {
        scanBox.append(UI.el('p', { class: 'tiny muted', style: { margin: 0 } },
          'Не нашёл установленных лаунчеров. Можно указать папку вручную — кнопкой ниже.'));
        scanBox.append(UI.el('button', {
          class: 'btn sm ghost',
          onclick: async () => {
            try {
              const dir = await UI.req(window.api.pickFolder('Выберите папку сборки'));
              if (!dir) return;
              const instance = await UI.req(window.api.instances.importFolder({ path: dir, name: 'Сборка', mcVersion: '1.21.1' }));
              await App.reloadInstances();
              App.refresh();
              UI.toast(`Импортировано: ${instance.instance ? instance.instance.name : ''}`, 'success', 7000);
            } catch (error) {
              UI.toast(error.message, 'error', 9000);
            }
          },
        }, UI.icon('folder'), 'Указать папку'));
        return;
      }
      const filterInput = UI.el('input', {
        class: 'input',
        placeholder: 'Поиск по названию сборки',
        oninput: UI.debounce(() => paintRows(), 200),
      });
      const listBox = UI.el('div', { class: 'stack' });
      scanBox.append(filterInput, listBox);

      const groups = new Map();
      for (const candidate of candidates) {
        if (!groups.has(candidate.launcher)) groups.set(candidate.launcher, []);
        groups.get(candidate.launcher).push(candidate);
      }
      const expanded = new Set();
      for (const [launcher, list] of groups) if (list.length <= 5) expanded.add(launcher);

      const rowFor = (candidate) => {
        const versionSelect = UI.el('select', { class: 'select', style: { maxWidth: '130px' } });
        const current = candidate.mcVersion || '1.20.1';
        for (const version of releaseVersions(current)) versionSelect.append(UI.el('option', { value: version, text: version }));
        versionSelect.value = current;
        versionSelect.disabled = Boolean(candidate.mcVersion);

        const importBtn = UI.el('button', { class: 'btn sm primary' }, 'Импортировать');
        importBtn.addEventListener('click', async () => {
          importBtn.disabled = true;
          importBtn.textContent = 'Копирую…';
          try {
            const result = await UI.req(
              window.api.instances.importFolder({
                path: candidate.path,
                name: candidate.name,
                mcVersion: versionSelect.value,
                loader: candidate.loader,
              }),
            );
            const instance = result.instance || result;
            await App.reloadInstances();
            App.refresh();
            UI.toast(`Импортировано: ${instance.name || candidate.name}. Модов: ${result.mods ?? '—'}, миров: ${result.worlds ?? '—'}`, 'success', 9000);
            await paint();
          } catch (error) {
            UI.toast(error.message, 'error', 9000);
            importBtn.disabled = false;
            importBtn.textContent = 'Импортировать';
          }
        });

        return UI.el('div', { class: 'installed-row', style: { alignItems: 'center' } },
          UI.el('div', { class: 'mod-icon placeholder', style: { width: '38px', height: '38px' } }, UI.icon('layers')),
          UI.el('div', { class: 'grow' },
            UI.el('div', { style: { fontWeight: '600' }, text: candidate.name }),
            UI.el('div', { class: 'tiny muted', text: `${loaderLabel(candidate.loader)} • модов ${candidate.mods} · миров ${candidate.worlds}` }),
          ),
          UI.el('span', { class: 'tiny muted', text: 'Версия' }),
          versionSelect,
          importBtn,
        );
      };

      const paintRows = () => {
        UI.clear(listBox);
        const query = filterInput.value.trim().toLowerCase();
        for (const [launcher, list] of groups) {
          const visible = list.filter((candidate) => !query || String(candidate.name || '').toLowerCase().includes(query) || launcher.toLowerCase().includes(query));
          if (!visible.length) continue;
          const open = query ? true : expanded.has(launcher);
          const body = UI.el('div', { class: 'import-group-body', style: { display: open ? '' : 'none' } });
          const head = UI.el('button', { class: 'import-group-head', type: 'button' },
            UI.el('span', { class: 'import-chevron', text: open ? '▾' : '▸' }),
            UI.el('span', { class: 'grow', text: launcher }),
            UI.el('span', { class: 'badge', text: String(list.length) }),
          );
          head.addEventListener('click', () => {
            if (expanded.has(launcher)) expanded.delete(launcher);
            else expanded.add(launcher);
            paintRows();
          });
          for (const candidate of visible) body.append(rowFor(candidate));
          listBox.append(UI.el('div', { class: 'import-group' }, head, body));
        }
        if (!listBox.children.length) {
          listBox.append(UI.el('p', { class: 'tiny muted', style: { margin: 0 } }, 'Ничего не найдено.'));
        }
      };
      paintRows();
    };

    await paint();
  }

  async function createDialog(prefill = {}) {
    const cached = App.state.manifest || null;
    let versions = cached && Array.isArray(cached.versions) ? cached.versions : [];
    const data = {
      name: prefill.name || '',
      mcVersion: prefill.mcVersion || (cached && cached.latest ? cached.latest.release : ''),
      loader: prefill.loader || 'vanilla',
      loaderVersion: '',
      loaderVersions: [],
      cover: prefill.cover || 'autumn',
      memory: App.state.settings.memoryMB || 4096,
      install: true,
    };

    const body = UI.el('div', { class: 'stack', style: { gap: '16px' } });

    const nameInput = UI.el('input', {
      class: 'input',
      placeholder: 'Например: Выживание 1.21',
      value: data.name,
      oninput: (event) => {
        data.name = event.target.value;
      },
    });

    const selected = UI.el('div', { class: 'row', style: { gap: '8px' } });
    const searchInput = UI.el('input', { class: 'input', placeholder: 'Поиск версии, например 1.20' });
    const list = UI.el('div', { class: 'version-picker' });
    const typeRow = UI.el('div', { class: 'tabs version-types' });
    const typeState = { release: true, snapshot: false, old_beta: false, old_alpha: false };
    const loaderRow = UI.el('div', { class: 'chips' });
    const loaderSelect = UI.el('select', { class: 'select' });
    const loaderWrap = UI.el('div', { class: 'field hidden' }, UI.el('label', {}, 'Версия загрузчика'), loaderSelect);
    const coverRow = UI.el('div', { class: 'chips' });
    const memValue = UI.el('span', { class: 'badge accent', text: `${data.memory} МБ` });
    const memSlider = UI.el('input', {
      class: 'slider',
      type: 'range',
      min: '1024',
      max: String(Math.max(8192, Math.round((App.state.info.totalMemory || 8e9) / 1048576))),
      step: '512',
      value: String(data.memory),
    });
    memSlider.style.setProperty(
      '--ratio',
      `${(Number(memSlider.value) - 1024) / (Number(memSlider.max) - 1024)}`,
    );
    memSlider.addEventListener('input', () => {
      data.memory = Number(memSlider.value);
      memValue.textContent = `${data.memory} МБ`;
      memSlider.style.setProperty('--ratio', `${((data.memory - 1024) / (Number(memSlider.max) - 1024))}`);
    });

    const installSwitch = UI.el('div', { class: 'switch on' });
    installSwitch.addEventListener('click', () => {
      data.install = !data.install;
      installSwitch.classList.toggle('on', data.install);
    });

    function renderSelected() {
      UI.clear(selected);
      selected.append(UI.el('span', { class: 'badge accent', text: `Minecraft ${data.mcVersion}` }));
    }

    let shownVersions = 120;

    function renderTypeChips() {
      UI.clear(typeRow);
      for (const [id, label] of [['release', 'Релизы'], ['snapshot', 'Снапшоты'], ['old_beta', 'Беты'], ['old_alpha', 'Альфы']]) {
        const chip = UI.el('button', {
          class: `tab${typeState[id] ? ' active' : ''}`,
          type: 'button',
          title: typeState[id] ? 'Скрыть' : 'Показать',
          onclick: () => {
            typeState[id] = !typeState[id];
            if (!Object.values(typeState).some(Boolean)) typeState[id] = true;
            renderTypeChips();
            renderVersions();
          },
        }, label);
        typeRow.append(chip);
      }
    }

    function renderVersions() {
      const query = searchInput.value.trim().toLowerCase();
      const filtered = versions.filter((v) => {
        if (!typeState[v.type]) return false;
        return !query || v.id.toLowerCase().includes(query) || v.type.includes(query);
      });
      const visible = filtered.slice(0, shownVersions);
      UI.clear(list);
      for (const version of visible) {
        const row = UI.el(
          'div',
          { class: `vp-row${version.id === data.mcVersion ? ' active' : ''}` },
          UI.el('span', { class: 'vname', text: version.id }),
          UI.el('span', { class: `badge ${version.type === 'release' ? 'accent' : version.type === 'snapshot' ? 'blue' : ''}`, text: typeLabel(version.type) }),
          UI.el('span', { class: 'vdate', style: { marginLeft: 'auto' }, text: UI.date(version.releaseTime) }),
        );
        row.addEventListener('click', () => {
          data.mcVersion = version.id;
          data.loaderVersion = '';
          renderVersions();
          renderSelected();
          loadLoaderVersions();
        });
        list.append(row);
      }
      if (filtered.length > shownVersions) {
        const sentinel = UI.el('div', { class: 'load-more', text: `Подгружаю… ${filtered.length - shownVersions}` });
        list.append(sentinel);
        const watcher = new IntersectionObserver((entries) => {
          if (!entries.some((entry) => entry.isIntersecting)) return;
          watcher.disconnect();
          shownVersions += 120;
          renderVersions();
        }, { root: list.closest('.scroll, .page') || null, rootMargin: '200px' });
        watcher.observe(sentinel);
      }
      if (!filtered.length) list.append(UI.el('div', { class: 'vp-row muted', text: 'Ничего не найдено' }));
    }

    function typeLabel(type) {
      if (type === 'release') return 'релиз';
      if (type === 'snapshot') return 'снапшот';
      if (type === 'old_beta') return 'бета';
      if (type === 'old_alpha') return 'альфа';
      return type;
    }

    function renderLoaders() {
      UI.clear(loaderRow);
      for (const loader of LOADERS) {
        const chip = UI.el(
          'button',
          { class: `chip${data.loader === loader.id ? ' active' : ''}` },
          UI.icon(loader.icon),
          loader.name,
        );
        chip.addEventListener('click', () => {
          data.loader = loader.id;
          data.loaderVersion = '';
          renderLoaders();
          loadLoaderVersions();
        });
        loaderRow.append(chip);
      }
    }

    async function loadLoaderVersions() {
      if (data.loader === 'vanilla') {
        loaderWrap.classList.add('hidden');
        return;
      }
      loaderWrap.classList.remove('hidden');
      UI.clear(loaderSelect);
      loaderSelect.append(UI.el('option', { value: '', text: 'Последняя стабильная' }));
      try {
        const listVersions = await UI.req(window.api.versions.loaders(data.loader, data.mcVersion));
        data.loaderVersions = listVersions || [];
        for (const item of data.loaderVersions.slice(0, 40)) {
          loaderSelect.append(
            UI.el('option', { value: item.version, text: `${item.version}${item.channel ? ` (${item.channel})` : ''}` }),
          );
        }
        if (!data.loaderVersions.length) {
          loaderSelect.append(UI.el('option', { value: '', text: 'Нет версий для этой сборки' }));
        }
      } catch {
        loaderSelect.append(UI.el('option', { value: '', text: 'Не удалось получить список' }));
      }
    }

    loaderSelect.addEventListener('change', () => {
      data.loaderVersion = loaderSelect.value;
    });

    function renderCovers() {
      UI.clear(coverRow);
      for (const cover of UI.COVERS) {
        const button = UI.el('button', {
          class: `chip${UI.coverKey(data.cover) === cover ? ' active' : ''}`,
          style: { padding: '3px 10px 3px 3px' },
        });
        button.append(UI.el('img', { src: UI.coverFor(cover), style: { width: '26px', height: '20px', objectFit: 'cover', borderRadius: '6px' } }));
        button.append(coverName(cover));
        button.addEventListener('click', () => {
          data.cover = cover;
          renderCovers();
        });
        coverRow.append(button);
      }
    }

    function coverName(cover) {
      return UI.coverNames[cover] || cover;
    }

    body.append(
      UI.el('div', { class: 'field' }, UI.el('label', {}, 'Название сборки'), nameInput),
      UI.el('div', { class: 'field' }, UI.el('label', {}, 'Версия Minecraft'), selected, searchInput, typeRow, list),
      UI.el('div', { class: 'field' }, UI.el('label', {}, 'Загрузчик модов'), loaderRow, loaderWrap),
      UI.el('div', { class: 'field' }, UI.el('label', {}, 'Обложка'), coverRow),
      UI.el(
        'div',
        { class: 'field' },
        UI.el('div', { class: 'row between' },
          UI.el('label', {}, 'Оперативная память'),
          UI.el('div', { class: 'row', style: { gap: '8px', alignItems: 'center' } },
            UI.el('button', {
              class: 'btn sm ghost',
              title: 'Подобрать по объёму ОЗУ компьютера',
              onclick: () => {
                memSlider.value = String(recommendMemory());
                memSlider.dispatchEvent(new Event('input'));
              },
            }, 'Подобрать'),
            memValue,
          ),
        ),
        memSlider,
      ),
      UI.el(
        'div',
        { class: 'switch-row', style: { border: '0', padding: '0' } },
        UI.el('div', { class: 'switch-text' }, UI.el('strong', {}, 'Скачать файлы сразу'), UI.el('small', {}, 'Библиотеки и ресурсы займут 300–900 МБ')),
        installSwitch,
      ),
    );

    renderTypeChips();
    renderVersions();
    renderSelected();
    renderLoaders();
    renderCovers();

    if (!versions.length) {
      UI.clear(list);
      list.append(UI.el('div', { class: 'vp-row muted', text: 'Загружаю список версий…' }));
      loadManifest()
        .then((manifest) => {
          versions = manifest.versions || [];
          if (!data.mcVersion) {
            data.mcVersion = manifest.latest.release;
            renderSelected();
            loadLoaderVersions();
          }
          renderVersions();
        })
        .catch((error) => {
          UI.clear(list);
          list.append(UI.el('div', { class: 'vp-row muted', text: `Не удалось загрузить версии: ${error.message}` }));
        });
    }
    searchInput.addEventListener(
      'input',
      UI.debounce(() => {
        shownVersions = 120;
        renderVersions();
      }, 160),
    );
    loadLoaderVersions();

    const modal = UI.modal({
      title: 'Новая сборка',
      subtitle: 'Отдельная папка: моды, ресурспаки, миры',
      wide: true,
      body,
      actions: [
        { label: 'Отмена', kind: 'ghost' },
        {
          label: 'Создать',
          kind: 'primary',
          icon: 'plus',
          onClick: async () => {
            try {
              const instance = await UI.req(
                window.api.instances.create({
                  name: nameInput.value.trim() || `Minecraft ${data.mcVersion}`,
                  mcVersion: data.mcVersion,
                  loader: { type: data.loader, version: data.loaderVersion || null },
                  cover: data.cover,
                  coverUrl: data.coverUrl,
                  iconUrl: data.iconUrl,
                  memoryMB: data.memory,
                  icon: prefill.icon || null,
                  modpack: prefill.modpack || null,
                }),
              );
              await App.reloadInstances();
              App.setInstance(instance.id);
              UI.toast('Сборка создана', 'success');
              if (data.install) App.installInstance(instance.id);
              return true;
            } catch (error) {
              UI.toast(error.message, 'error');
              return false;
            }
          },
        },
      ],
    });

    setTimeout(() => nameInput.focus(), 60);
    return modal;
  }

  function gameOptionsBlock(instance) {
    const save = (patch) => window.api.instances.saveOptions(instance.id, patch).catch(() => {});
    const badge = (text) => UI.el('span', { class: 'badge accent', text });

    const lang = UI.el('select', { class: 'select' });
    for (const [code, name] of [
      ['ru_ru', 'Русский'],
      ['en_us', 'English'],
      ['uk_ua', 'Українська'],
      ['be_by', 'Беларуская'],
      ['kk_kz', 'Қазақша'],
      ['de_de', 'Deutsch'],
      ['fr_fr', 'Français'],
      ['es_es', 'Español'],
      ['pt_br', 'Português'],
      ['zh_cn', '中文'],
      ['ja_jp', '日本語'],
    ]) {
      lang.append(UI.el('option', { value: code, text: name }));
    }
    lang.addEventListener('change', () => save({ lang: lang.value }));

    const graphics = UI.el('select', { class: 'select' },
      UI.el('option', { value: 'fast', text: 'Быстрая' }),
      UI.el('option', { value: 'fancy', text: 'Красивая' }),
      UI.el('option', { value: 'fabulous', text: 'Превосходная' }),
    );
    graphics.addEventListener('change', () => save({ graphicsMode: graphics.value }));

    const particles = UI.el('select', { class: 'select' },
      UI.el('option', { value: 'all', text: 'Все' }),
      UI.el('option', { value: 'decreased', text: 'Меньше' }),
      UI.el('option', { value: 'minimal', text: 'Минимум' }),
    );
    particles.addEventListener('change', () => save({ particles: particles.value }));

    const guiScale = UI.el('select', { class: 'select' },
      UI.el('option', { value: '0', text: 'Авто' }),
      UI.el('option', { value: '1', text: '1×' }),
      UI.el('option', { value: '2', text: '2×' }),
      UI.el('option', { value: '3', text: '3×' }),
      UI.el('option', { value: '4', text: '4×' }),
    );
    guiScale.addEventListener('change', () => save({ guiScale: guiScale.value }));

    function sliderRow(label, slider, suffix) {
      const value = badge(`${slider.value}${suffix || ''}`);
      slider.addEventListener('input', () => {
        value.textContent = `${slider.value}${suffix || ''}`;
        slider.style.setProperty('--ratio', `${((Number(slider.value) - Number(slider.min)) / (Number(slider.max) - Number(slider.min)))}`);
      });
      return UI.el('div', { class: 'field' }, UI.el('div', { class: 'row between' }, UI.el('label', {}, label), value), slider);
    }

    const renderDist = UI.el('input', { class: 'slider', type: 'range', min: '2', max: '32', step: '1', value: '8' });
    renderDist.style.setProperty('--ratio', '0.2');
    renderDist.addEventListener('change', () => save({ renderDistance: renderDist.value }));

    const simDist = UI.el('input', { class: 'slider', type: 'range', min: '5', max: '32', step: '1', value: '8' });
    simDist.style.setProperty('--ratio', '0.11');
    simDist.addEventListener('change', () => save({ simulationDistance: simDist.value }));

    const fov = UI.el('input', { class: 'slider', type: 'range', min: '30', max: '110', step: '1', value: '70' });
    fov.style.setProperty('--ratio', '0.5');
    fov.addEventListener('change', () => save({ fov: fov.value }));

    const volume = UI.el('input', { class: 'slider', type: 'range', min: '0', max: '100', step: '5', value: '80' });
    volume.style.setProperty('--ratio', '0.8');
    volume.addEventListener('change', () => save({ soundCategory_master: (Number(volume.value) / 100).toFixed(1) }));

    const maxFps = UI.el('input', { class: 'input', type: 'number', min: '30', max: '260', step: '10', value: '120' });
    maxFps.addEventListener('change', () => save({ maxFps: maxFps.value }));

    const vsync = UI.el('div', { class: 'switch' });
    vsync.addEventListener('click', () => {
      const on = !vsync.classList.contains('on');
      vsync.classList.toggle('on', on);
      save({ enableVsync: on ? 'true' : 'false' });
    });

    const host = UI.el(
      'div',
      { class: 'setting-block' },
      UI.el('div', { class: 'divider' }),
      UI.el('div', { class: 'card-title', style: { marginBottom: '10px' } }, UI.icon('settings'), 'Настройки игры (options.txt)'),
      UI.el('div', { class: 'field-row' },
        UI.el('div', { class: 'field' }, UI.el('label', {}, 'Язык'), lang),
        UI.el('div', { class: 'field' }, UI.el('label', {}, 'Графика'), graphics),
      ),
      UI.el('div', { class: 'field-row' },
        UI.el('div', { class: 'field' }, UI.el('label', {}, 'Частицы'), particles),
        UI.el('div', { class: 'field' }, UI.el('label', {}, 'Масштаб интерфейса'), guiScale),
      ),
      sliderRow('Дальность прорисовки (чанков)', renderDist),
      sliderRow('Дальность симуляции (чанков)', simDist),
      sliderRow('Обзор (FOV)', fov, '°'),
      sliderRow('Громкость', volume, '%'),
      UI.el('div', { class: 'field-row' },
        UI.el('div', { class: 'field' }, UI.el('label', {}, 'Лимит FPS'), maxFps),
        UI.el('div', { class: 'switch-row', style: { border: '0', paddingTop: '18px' } },
          UI.el('div', { class: 'switch-text' }, UI.el('strong', {}, 'V-Sync'), UI.el('small', {}, 'Вертикальная синхронизация')),
          vsync,
        ),
      ),
      UI.el('p', { class: 'tiny muted' }, 'Сохраняется сразу в options.txt сборки и применяется при следующем запуске игры.'),
    );

    (async () => {
      try {
        const o = await UI.req(window.api.instances.options(instance.id));
        lang.value = o.lang || 'ru_ru';
        graphics.value = o.graphicsMode || 'fancy';
        particles.value = o.particles || 'all';
        guiScale.value = String(o.guiScale || '0');
        renderDist.value = String(o.renderDistance || '8');
        simDist.value = String(o.simulationDistance || '8');
        fov.value = String(o.fov || '70');
        volume.value = String(Math.round((Number(o.soundCategory_master) || 0.8) * 100));
        maxFps.value = String(o.maxFps || '120');
        vsync.classList.toggle('on', String(o.enableVsync) !== 'false');
        for (const slider of [renderDist, simDist, fov, volume]) {
          slider.dispatchEvent(new Event('input'));
        }
      } catch {
        /* останутся значения по умолчанию */
      }
    })();

    return host;
  }

  function settingsDialog(instance) {
    const body = UI.el('div', { class: 'stack', style: { gap: '14px' } });
    const data = {
      name: instance.name,
      memoryMB: instance.memoryMB,
      resolution: { ...(instance.resolution || { width: 1280, height: 720, custom: false }) },
      fullscreen: Boolean(instance.fullscreen),
      jvmArgs: instance.jvmArgs || '',
      gameArgs: instance.gameArgs || '',
      javaPath: instance.javaPath || '',
      cover: instance.cover,
      coverUrl: instance.coverUrl || '',
      iconUrl: instance.iconUrl || '',
    };

    const applyAsset = async (kind, url) => {
      try {
        await UI.req(window.api.instances.update(instance.id, kind === 'icon' ? { iconUrl: url } : { coverUrl: url }));
        await App.reloadInstances();
        App.refresh();
        UI.toast(url ? 'Готово' : 'Сброшено', 'success');
      } catch (error) {
        UI.toast(String((error && error.message) || error), 'error');
      }
    };

    const pickAsset = async (kind) => {
      try {
        const picked = await window.api.pickInstanceImage(instance.id, kind);
        const url = picked && ((picked.data && picked.data.url) || picked.url);
        if (!url) return;
        await applyAsset(kind, url);
      } catch (error) {
        UI.toast(String((error && error.message) || error), 'error');
      }
    };

    const nameInput = UI.el('input', { class: 'input', value: data.name, oninput: (e) => (data.name = e.target.value) });
    const memValue = UI.el('span', { class: 'badge accent', text: `${data.memoryMB} МБ` });
    const memSlider = UI.el('input', {
      class: 'slider',
      type: 'range',
      min: '1024',
      max: String(Math.max(8192, Math.round((App.state.info.totalMemory || 8e9) / 1048576))),
      step: '512',
      value: String(data.memoryMB),
    });
    memSlider.addEventListener('input', () => {
      data.memoryMB = Number(memSlider.value);
      memValue.textContent = `${data.memoryMB} МБ`;
      heroMem.textContent = `${data.memoryMB} МБ`;
      memSlider.style.setProperty('--ratio', `${((data.memoryMB - 1024) / (Number(memSlider.max) - 1024))}`);
    });
    memSlider.style.setProperty('--ratio', `${((data.memoryMB - 1024) / (Number(memSlider.max) - 1024))}`);

    const widthInput = UI.el('input', { class: 'input', type: 'number', value: String(data.resolution.width), min: '640', oninput: (e) => (data.resolution.width = Number(e.target.value)) });
    const heightInput = UI.el('input', { class: 'input', type: 'number', value: String(data.resolution.height), min: '480', oninput: (e) => (data.resolution.height = Number(e.target.value)) });
    const resSwitch = UI.el('div', { class: `switch${data.resolution.custom ? ' on' : ''}` });
    resSwitch.addEventListener('click', () => {
      data.resolution.custom = !data.resolution.custom;
      resSwitch.classList.toggle('on', data.resolution.custom);
    });
    const fullSwitch = UI.el('div', { class: `switch${data.fullscreen ? ' on' : ''}` });
    fullSwitch.addEventListener('click', () => {
      data.fullscreen = !data.fullscreen;
      fullSwitch.classList.toggle('on', data.fullscreen);
    });

    const javaSelect = UI.el('select', { class: 'select' });
    javaSelect.append(UI.el('option', { value: '', text: 'Автоматически (по версии игры)' }));
    for (const item of App.state.javaList || []) {
      javaSelect.append(UI.el('option', { value: item.path, text: `Java ${item.major} — ${item.path}` }));
    }
    javaSelect.value = data.javaPath;
    javaSelect.addEventListener('change', () => (data.javaPath = javaSelect.value));

    const jvmArea = UI.el('textarea', { class: 'textarea', placeholder: 'Дополнительные аргументы JVM', value: data.jvmArgs, oninput: (e) => (data.jvmArgs = e.target.value) });
    const gameArea = UI.el('textarea', { class: 'textarea', placeholder: 'Дополнительные аргументы игры', value: data.gameArgs, oninput: (e) => (data.gameArgs = e.target.value) });

    const coverRow = UI.el('div', { class: 'chips' });
    for (const cover of UI.COVERS) {
      const chip = UI.el('button', { class: `chip${UI.coverKey(data.cover) === cover ? ' active' : ''}`, title: UI.coverNames[cover] });
      chip.append(UI.el('img', { src: UI.coverFor(cover), style: { width: '26px', height: '20px', objectFit: 'cover', borderRadius: '6px' } }));
      chip.addEventListener('click', () => {
        data.cover = cover;
        [...coverRow.children].forEach((node) => node.classList.remove('active'));
        chip.classList.add('active');
      });
      coverRow.append(chip);
    }

    const gameDir = `${App.state.info.root}\\versions\\${instance.id}`;

    const memoryHint = UI.el('div', { class: 'tiny muted', style: { marginTop: '8px' } });
    const memText = () => {
      if (data.memoryMB < 3072) return 'Маловато: сборки с модами обычно просят 4096 МБ и больше.';
      if (data.memoryMB < 6144) return 'Хватает для 30–60 модов.';
      return 'С запасом: подойдёт для больших сборок.';
    };
    memoryHint.textContent = memText();

    const presetRow = UI.el('div', { class: 'inst-presets' });
    const presets = [2048, 4096, 6144, 8192];
    const markPresets = () => {
      [...presetRow.children].forEach((node, index) => {
        node.classList.toggle('ghost', presets[index] !== data.memoryMB);
      });
    };
    for (const preset of presets) {
      presetRow.append(
        UI.el('button', {
          class: `btn sm${data.memoryMB === preset ? '' : ' ghost'}`,
          text: `${preset / 1024} ГБ`,
          onclick: () => {
            data.memoryMB = preset;
            memSlider.value = String(preset);
            memValue.textContent = `${preset} МБ`;
            heroMem.textContent = `${preset} МБ`;
            memSlider.style.setProperty('--ratio', String((preset - 1024) / (Number(memSlider.max) - 1024)));
            memoryHint.textContent = memText();
            markPresets();
          },
        }),
      );
    }

    const section = (title, iconName, ...children) =>
      UI.el('div', { class: 'inst-section' },
        UI.el('div', { class: 'inst-section-head' }, UI.icon(iconName), UI.el('span', {}, title)),
        ...children,
      );

    const heroMem = UI.el('span', { class: 'badge', text: `${data.memoryMB} МБ` });

    body.append(
      UI.el('div', { class: 'inst-hero' },
        UI.el('img', { src: data.coverUrl || data.iconUrl || UI.coverFor(data.cover || 'village'), alt: '' }),
        UI.el('div', { class: 'grow' },
          UI.el('div', { class: 'inst-hero-name', text: data.name || instance.name }),
          UI.el('div', { class: 'row', style: { gap: '6px', marginTop: '6px', flexWrap: 'wrap' } },
            UI.el('span', { class: 'badge accent', text: instance.mcVersion || '—' }),
            UI.el('span', { class: 'badge', text: App.loaderLabel(instance.loader) || 'Vanilla' }),
            heroMem,
          ),
        ),
        UI.el('button', {
          class: 'btn sm ghost icon-only',
          title: 'Папка сборки',
          onclick: () => window.api.instances.openFolder(instance.id),
        }, UI.icon('folder')),
      ),

      section('Название', 'edit', UI.el('div', { class: 'field' }, nameInput)),

      section('Память', 'cpu',
        UI.el('div', { class: 'field' },
          UI.el('div', { class: 'row between' },
          UI.el('label', {}, 'Оперативная память'),
          UI.el('div', { class: 'row', style: { gap: '8px', alignItems: 'center' } },
            UI.el('button', {
              class: 'btn sm ghost',
              title: 'Подобрать по объёму ОЗУ компьютера',
              onclick: () => {
                memSlider.value = String(recommendMemory());
                memSlider.dispatchEvent(new Event('input'));
              },
            }, 'Подобрать'),
            memValue,
          ),
        ),
          memSlider,
        ),
        presetRow,
        memoryHint,
      ),

      section('Окно игры', 'image',
        UI.el('div', { class: 'field-row' },
          UI.el('div', { class: 'field' }, UI.el('label', {}, 'Ширина'), widthInput),
          UI.el('div', { class: 'field' }, UI.el('label', {}, 'Высота'), heightInput),
        ),
        UI.el('div', { class: 'switch-row' },
          UI.el('div', { class: 'switch-text' }, UI.el('strong', {}, 'Своё разрешение окна'), UI.el('small', {}, 'Иначе — значение по умолчанию')),
          resSwitch,
        ),
        UI.el('div', { class: 'switch-row' },
          UI.el('div', { class: 'switch-text' }, UI.el('strong', {}, 'Полноэкранный режим'), UI.el('small', {}, 'Игра сразу на весь экран')),
          fullSwitch,
        ),
      ),

      section('Java', 'terminal',
        UI.el('div', { class: 'field' }, UI.el('label', {}, 'Версия Java'), javaSelect),
        gameOptionsBlock(instance),
      ),

      section('Аргументы', 'settings',
        UI.el('div', { class: 'field-row' },
          UI.el('div', { class: 'field' }, UI.el('label', {}, 'JVM'), jvmArea),
          UI.el('div', { class: 'field' }, UI.el('label', {}, 'Игра'), gameArea),
        ),
      ),

      section('Оформление', 'sparkles',
        UI.el('div', { class: 'field' }, UI.el('label', {}, 'Обложка'), coverRow),
        UI.el('div', { class: 'row', style: { gap: '8px', flexWrap: 'wrap' } },
          UI.el('button', { class: 'btn sm', onclick: () => pickAsset('cover') }, UI.icon('image'), 'Своя обложка'),
          UI.el('button', { class: 'btn sm ghost', onclick: () => applyAsset('cover', '') }, 'Сбросить обложку'),
          UI.el('button', { class: 'btn sm', onclick: () => pickAsset('icon') }, UI.icon('image'), 'Своя иконка'),
          UI.el('button', { class: 'btn sm ghost', onclick: () => applyAsset('icon', '') }, 'Сбросить иконку'),
        ),
      ),

      section('Действия', 'shield',
        UI.el('div', { class: 'inst-actions' },
          UI.el('button', { class: 'btn sm', onclick: () => diagnoseDialog(instance) }, UI.icon('shield'), 'Проверить сборку'),
          UI.el('button', { class: 'btn sm primary', onclick: () => autoRepair(instance) }, UI.icon('check'), 'Проверить и починить'),
          UI.el('button', { class: 'btn sm', onclick: () => optimizeInstance(instance) }, UI.icon('sparkles'), 'Оптимизировать'),
          UI.el('button', { class: 'btn sm ghost', onclick: () => openWorlds(instance) }, UI.icon('map'), 'Миры'),
          UI.el('button', { class: 'btn sm ghost', onclick: () => openShots(instance) }, UI.icon('image'), 'Скриншоты'),
          UI.el('button', {
            class: 'btn sm ghost',
            onclick: async () => {
              try {
                const result = await UI.req(window.api.instances.exportPack(instance.id, false));
                if (result) {
                  const mb = Math.round((result.bytes / 1048576) * 10) / 10;
                  UI.toast(`Сборка сохранена в .zip: ${mb} МБ, файлов ${result.files}`, 'success', 7000);
                }
              } catch (error) {
                UI.toast(error.message, 'error', 9000);
              }
            },
          }, UI.icon('download'), 'Экспорт'),
        ),
      ),
    );

    async function openShots(target) {
      const body = UI.el('div', { class: 'stack' }, UI.el('div', { class: 'skeleton', style: { minHeight: '120px' } }));
      UI.modal({ title: 'Скриншоты', subtitle: target.name, wide: true, body, actions: [{ label: 'Закрыть', kind: 'ghost' }] });

      const paint = async () => {
        UI.clear(body);
        let items = [];
        try {
          items = await UI.req(window.api.game.shots(target.id));
        } catch (error) {
          body.append(UI.el('div', { class: 'notice' }, UI.icon('alert'), UI.el('span', {}, error.message)));
          return;
        }
        if (!items.length) {
          body.append(
            UI.el('div', { class: 'card empty' },
              UI.el('h3', {}, 'Скриншотов пока нет'),
              UI.el('p', {}, 'Игра складывает их в папку screenshots: нажмите F2 в игре и вернитесь сюда.'),
            ),
          );
          return;
        }
        const grid = UI.el('div', { class: 'shot-grid' });
        for (const item of items) {
          grid.append(
            UI.el('div', { class: 'shot-card' },
              UI.el('img', {
                src: item.url,
                loading: 'lazy',
                title: item.name,
                onclick: () => window.api.game.openShot(target.id, item.name),
              }),
              UI.el('div', { class: 'shot-actions' },
                UI.el('button', {
                  class: 'btn sm ghost icon-only',
                  title: 'Показать в папке',
                  onclick: () => window.api.game.revealShot(target.id, item.name),
                }, UI.icon('folder')),
                UI.el('button', {
                  class: 'btn sm ghost icon-only',
                  title: 'Удалить',
                  onclick: async () => {
                    const ok = await UI.confirm('Удалить скриншот?', `${item.name} уйдёт в корзину лаунчера.`, {
                      okText: 'Удалить',
                      danger: true,
                    });
                    if (!ok) return;
                    try {
                      await UI.req(window.api.game.removeShot(target.id, item.name));
                      await paint();
                    } catch (error) {
                      UI.toast(error.message, 'error');
                    }
                  },
                }, UI.icon('trash')),
              ),
            ),
          );
        }
        body.append(grid);
      };

      await paint();
    }

    const PERF_MODS = [
      { slug: 'modernfix', title: 'ModernFix' },
      { slug: 'immediatelyfast', title: 'ImmediatelyFast' },
      { slug: 'ferrite-core', title: 'FerriteCore' },
      { slug: 'entityculling', title: 'Entity Culling' },
      { slug: 'memoryleakfix', title: 'Memory Leak Fix' },
    ];

    async function optimizeInstance(instance) {
      const loader = instance.loader && instance.loader.type !== 'vanilla' ? instance.loader.type : null;
      if (!loader) {
        UI.toast('Оптимизация работает только в сборках с Forge, Fabric, Quilt или NeoForge', 'info', 6000);
        return;
      }
      const ok = await UI.confirm(
        'Оптимизировать сборку?',
        `Поставлю моды производительности под Minecraft ${instance.mcVersion} (${loader}): ModernFix, ImmediatelyFast, FerriteCore, Entity Culling и Memory Leak Fix — те, что найдутся под эту версию. Уже установленные пропущу.`,
        { okText: 'Оптимизировать' },
      );
      if (!ok) return;
      let installed = [];
      try {
        installed = await UI.req(window.api.content.installed(instance.id));
      } catch {
        installed = [];
      }
      const have = new Set((installed.items || []).map((item) => item.projectId));
      let added = 0;
      const failed = [];
      for (const mod of PERF_MODS) {
        try {
          const res = await UI.req(
            window.api.content.search({
              projectType: 'mod',
              query: mod.title,
              gameVersion: instance.mcVersion,
              loader,
              limit: 5,
              index: 'relevance',
              offset: 0,
              categories: [],
            }),
          );
          const hit = (res.hits || []).find((item) => item.slug === mod.slug)
            || (res.hits || []).find((item) => String(item.title || '').toLowerCase().includes(mod.title.toLowerCase()));
          if (!hit || have.has(hit.id)) {
            if (!hit) failed.push(`${mod.title}: нет под эту версию`);
            continue;
          }
          await UI.req(window.api.content.install(instance.id, hit.id));
          have.add(hit.id);
          added += 1;
        } catch (error) {
          failed.push(`${mod.title}: ${error.message}`);
        }
      }
      await App.reloadInstances();
      App.refresh();
      UI.toast(
        added
          ? `Оптимизация: поставлено модов ${added}${failed.length ? `, пропущено ${failed.length}` : ''}`
          : 'Ничего не поставил: моды уже стоят или их нет под эту версию',
        added ? 'success' : 'info',
        8000,
      );
    }

    async function diagnoseDialog(target) {
      const body = UI.el('div', { class: 'stack' }, UI.el('div', { class: 'skeleton', style: { minHeight: '90px' } }));
      const modal = UI.modal({
        title: 'Проверка сборки',
        subtitle: `${target.name}${target.mcVersion ? ` · ${target.mcVersion}` : ''}`,
        wide: true,
        body,
        actions: [
          { label: 'Закрыть', kind: 'ghost' },
          {
            label: 'Скопировать отчёт',
            kind: 'ghost',
            icon: 'save',
            onClick: async () => {
              try {
                const result = await UI.req(window.api.game.diagnoseReport(target.id));
                UI.toast(`Отчёт скопирован: ${result.chars} символов`, 'success', 5000);
              } catch (error) {
                UI.toast(error.message, 'error');
              }
              return false;
            },
          },
          {
            label: 'Проверить снова',
            kind: 'primary',
            icon: 'shield',
            onClick: async () => {
              await paint();
              return false;
            },
          },
        ],
      });

      const fixFor = (item) => {
        const title = String(item.title || '');
        if (title.startsWith('Повреждённые jar')) {
          return {
            kind: 'broken',
            label: 'Удалить битые',
            danger: true,
            confirmTitle: 'Удалить повреждённые jar?',
            confirmText: 'Файлы переедут в корзину лаунчера — вернуть можно вручную.',
            okText: 'Удалить',
            summary: (r) => (r.count ? `Удалено файлов: ${r.count}` : 'Битых файлов не осталось'),
          };
        }
        if (title.startsWith('Дубли модов')) {
          return {
            kind: 'duplicates',
            label: 'Оставить по одному',
            danger: true,
            confirmTitle: 'Убрать дубли модов?',
            confirmText: 'На каждый modId останется один файл, остальные уйдут в корзину лаунчера.',
            okText: 'Убрать',
            summary: (r) => (r.count ? `Убрано файлов: ${r.count}` : 'Дублей не осталось'),
          };
        }
        if (title.startsWith('Мало памяти')) {
          return {
            kind: 'memory',
            label: 'Поднять память',
            danger: false,
            summary: (r) => `Память: ${r.memoryMB} МБ`,
          };
        }
        if (title.startsWith('Разные версии одной библиотеки')) {
          return {
            kind: 'nested',
            label: 'Убрать старые копии',
            danger: true,
            confirmTitle: 'Убрать старые копии библиотек?',
            confirmText:
              'Лаунчер оставит самую новую версию библиотеки, а из старых jar вычистит её копию. Оригиналы jar уйдут в корзину лаунчера — откатить можно вручную.',
            okText: 'Убрать',
            summary: (r) => (r.count ? `Пересобрано jar: ${r.count}` : 'Старых копий не осталось'),
          };
        }
        if (title.startsWith('Отключённые моды')) {
          return {
            kind: 'disabled',
            label: 'Включить обратно',
            danger: false,
            summary: (r) => (r.count ? `Включено: ${r.count}` : 'Нечего включать'),
          };
        }
        return null;
      };

      const runFix = async (fix) => {
        if (fix.danger) {
          const ok = await UI.confirm(fix.confirmTitle, fix.confirmText, { okText: fix.okText, danger: true });
          if (!ok) return;
        }
        try {
          const result = await UI.req(window.api.game.diagnoseFix(target.id, fix.kind));
          UI.toast(fix.summary(result), 'success', 7000);
          await App.reloadInstances();
          App.refresh();
          await paint();
        } catch (error) {
          UI.toast(error.message, 'error');
        }
      };

      const paint = async () => {
        UI.clear(body);
        let data;
        try {
          data = await UI.req(window.api.game.diagnoseInstance(target.id));
        } catch (error) {
          body.append(UI.el('div', { class: 'notice' }, UI.icon('alert'), UI.el('span', {}, error.message)));
          return;
        }
        UI.clear(body);
        body.append(
          UI.el('div', { class: 'row', style: { gap: '8px', flexWrap: 'wrap' } },
            UI.el('span', { class: 'badge accent' }, data.ok ? 'Ошибок не видно' : 'Есть проблемы'),
            UI.el('span', { class: 'tiny muted' },
              `Модов: ${data.mods} · отключено: ${data.disabled} · память: ${data.memory} МБ`),
            data.logFile ? UI.el('span', { class: 'tiny muted' }, `лог: ${data.logFile}`) : null,
            data.crashFile ? UI.el('span', { class: 'tiny muted' }, `краш: ${data.crashFile}`) : null,
          ),
        );

        if (!data.findings.length) {
          body.append(
            UI.el('div', { class: 'card empty' },
              UI.el('h3', {}, 'Проблем не нашёл'),
              UI.el('p', {}, 'Дублей, битых jar и известных ошибок в логе нет. Если игра всё равно падает — пришлите лог из вкладки «Логи».'),
            ),
          );
          return;
        }

        const order = { error: 0, warn: 1, unknown: 2, info: 3 };
        const list = UI.el('div', { class: 'stack' });
        for (const item of [...data.findings].sort((a, b) => (order[a.level] ?? 9) - (order[b.level] ?? 9))) {
          const iconName = item.level === 'error' ? 'alert' : item.level === 'warn' ? 'info' : 'check';
          const fix = fixFor(item);
          list.append(
            UI.el('div', { class: 'notice' },
              UI.icon(iconName),
              UI.el('div', { class: 'grow' },
                UI.el('div', { style: { fontWeight: '600' } }, item.title),
                item.detail
                  ? UI.el('div', { class: 'tiny muted', style: { marginTop: '4px', wordBreak: 'break-word' } }, item.detail)
                  : null,
                item.action ? UI.el('div', { class: 'tiny', style: { marginTop: '6px' } }, item.action) : null,
                item.mods && item.mods.length
                  ? UI.el('div', { class: 'tiny muted', style: { marginTop: '4px' } }, `моды: ${item.mods.join(', ')}`)
                  : null,
              ),
              fix
                ? UI.el('button', {
                    class: 'btn sm',
                    style: { alignSelf: 'center', whiteSpace: 'nowrap' },
                    onclick: () => runFix(fix),
                  }, UI.icon('check'), fix.label)
                : null,
            ),
          );
        }
        body.append(list);
      };

      await paint();
      return modal;
    }

    const REPAIR_RULES = [
      { match: 'Повреждённые jar', kind: 'broken', danger: 'Повреждённые jar переедут в корзину лаунчера — откатить можно вручную.' },
      { match: 'Дубли модов', kind: 'duplicates', danger: 'На каждый modId останется один файл, лишние уйдут в корзину.' },
      { match: 'Разные версии одной библиотеки', kind: 'nested', danger: 'Старые копии библиотек уйдут в корзину, останется самая новая версия.' },
      { match: 'Мало памяти', kind: 'memory' },
      { match: 'Отключённые моды', kind: 'disabled' },
    ];

    async function autoRepair(target) {
      const body = UI.el('div', { class: 'stack' }, UI.el('div', { class: 'skeleton', style: { minHeight: '90px' } }));
      UI.modal({
        title: 'Проверить и починить',
        subtitle: `${target.name}${target.mcVersion ? ` · ${target.mcVersion}` : ''}`,
        wide: true,
        body,
        actions: [{ label: 'Закрыть', kind: 'ghost' }],
      });

      const scan = async () => {
        try {
          return await UI.req(window.api.game.diagnoseInstance(target.id));
        } catch (error) {
          UI.clear(body);
          body.append(UI.el('div', { class: 'notice' }, UI.icon('alert'), UI.el('span', {}, error.message)));
          return null;
        }
      };

      const data = await scan();
      if (!data) return;

      UI.clear(body);
      if (!data.findings.length) {
        body.append(
          UI.el('div', { class: 'card empty' },
            UI.el('h3', {}, 'Всё хорошо'),
            UI.el('p', {}, `Модов: ${data.mods}, отключено: ${data.disabled}, память: ${data.memory} МБ. Дублей, битых jar и ошибок в логе нет — сборку можно запускать.`),
          ),
        );
        return;
      }

      const plan = data.findings
        .map((finding) => ({ finding, rule: REPAIR_RULES.find((rule) => String(finding.title || '').startsWith(rule.match)) }))
        .filter((entry) => entry.rule);

      body.append(UI.el('span', { class: 'badge accent' }, `Проблем: ${data.findings.length}`));
      const list = UI.el('div', { class: 'stack' });
      for (const finding of data.findings) {
        list.append(
          UI.el('div', { class: 'notice' },
            UI.icon(finding.level === 'error' ? 'alert' : finding.level === 'warn' ? 'info' : 'check'),
            UI.el('div', { class: 'grow' },
              UI.el('div', { style: { fontWeight: '600' } }, finding.title),
              finding.detail
                ? UI.el('div', { class: 'tiny muted', style: { marginTop: '4px', wordBreak: 'break-word' } }, finding.detail)
                : null,
            ),
          ),
        );
      }
      body.append(list);

      if (!plan.length) {
        body.append(UI.el('p', { class: 'tiny muted' }, 'Эти проблемы автоматически не чинятся — разберите их во вкладке «Логи».'));
        return;
      }

      const fixAll = UI.el('button', { class: 'btn primary' }, UI.icon('check'), 'Починить всё');
      fixAll.addEventListener('click', async () => {
        const dangers = plan.map((entry) => entry.rule.danger).filter(Boolean);
        if (dangers.length) {
          const ok = await UI.confirm('Починить всё?', `${dangers.join(' ')} Лаунчер сделает копии в корзине, откатить можно вручную.`, {
            okText: 'Починить',
            danger: true,
          });
          if (!ok) return;
        }
        fixAll.disabled = true;
        fixAll.textContent = 'Чиню…';
        const done = [];
        const failed = [];
        for (const entry of plan) {
          try {
            await UI.req(window.api.game.diagnoseFix(target.id, entry.rule.kind));
            done.push(entry.rule.kind);
          } catch (error) {
            failed.push(`${entry.finding.title}: ${error.message}`);
          }
        }
        await App.reloadInstances();
        App.refresh();
        const after = await scan();
        const remaining = after ? after.findings.length : -1;
        UI.clear(body);
        body.append(
          UI.el('div', { class: 'card empty' },
            UI.el('h3', {}, remaining === 0 ? 'Готово, проблем больше нет' : 'Починил, что смог'),
            UI.el('p', {}, remaining === 0
              ? `Исправлений: ${done.length}. Сборку можно запускать.`
              : remaining > 0
                ? `Исправлений: ${done.length}, осталось проблем: ${remaining}.`
                : 'Исправления выполнены, но перепроверить не удалось.'),
            failed.length ? UI.el('div', { class: 'tiny muted', style: { marginTop: '6px' } }, `Не получилось: ${failed.join('; ')}`) : null,
          ),
        );
        UI.toast(remaining === 0 ? 'Сборка в порядке' : `Осталось проблем: ${remaining}`, remaining === 0 ? 'success' : 'info', 6000);
      });
      body.append(fixAll);
    }

    async function openBackups(target, world, refreshWorlds) {
      const body = UI.el('div', { class: 'stack' }, UI.el('div', { class: 'skeleton', style: { minHeight: '80px' } }));
      UI.modal({ title: 'Резервные копии', subtitle: `${world.title} · ${target.name}`, wide: true, body, actions: [{ label: 'Закрыть', kind: 'ghost' }] });

      const paint = async () => {
        UI.clear(body);
        let items = [];
        try {
          items = await UI.req(window.api.worlds.backups(target.id, world.folder));
        } catch (error) {
          body.append(UI.el('div', { class: 'notice' }, UI.icon('alert'), UI.el('span', {}, error.message)));
          return;
        }
        if (!items.length) {
          body.append(
            UI.el('div', { class: 'card empty' },
              UI.el('h3', {}, 'Копий пока нет'),
              UI.el('p', {}, 'Копия создаётся кнопкой с дискетой рядом с миром. Потом её можно вернуть отсюда.'),
            ),
          );
          return;
        }
        const list = UI.el('div', { class: 'list' });
        for (const item of items) {
          const when = new Date(item.modified).toLocaleString('ru-RU', {
            day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit',
          });
          list.append(
            UI.el('div', { class: 'installed-row' },
              UI.el('div', { class: 'mod-icon placeholder', style: { width: '38px', height: '38px' } }, UI.icon('save')),
              UI.el('div', { class: 'grow' },
                UI.el('div', { style: { fontWeight: '600' } }, when),
                UI.el('div', { class: 'tiny muted', text: `${UI.bytes(item.size)} · ${item.file}` }),
              ),
              UI.el('button', {
                class: 'btn sm',
                onclick: async () => {
                  const confirmed = await UI.confirm(
                    'Восстановить мир?',
                    `«${world.title}» вернётся к копии от ${when}. Текущая версия мира уйдёт в корзину лаунчера — её можно достать вручную.`,
                    { okText: 'Восстановить', danger: true },
                  );
                  if (!confirmed) return;
                  try {
                    const result = await UI.req(window.api.worlds.restore(target.id, world.folder, item.file));
                    UI.toast(`Мир восстановлен: ${result.files} файлов`, 'success', 8000);
                    await paint();
                    if (refreshWorlds) await refreshWorlds();
                  } catch (error) {
                    UI.toast(error.message, 'error');
                  }
                },
              }, UI.icon('undo'), 'Восстановить'),
            ),
          );
        }
        body.append(list);
      };

      await paint();
    }

    async function openWorlds(target) {
      const body = UI.el('div', { class: 'stack' }, UI.el('div', { class: 'skeleton', style: { minHeight: '100px' } }));
      UI.modal({ title: 'Миры', subtitle: target.name, wide: true, body, actions: [{ label: 'Закрыть', kind: 'ghost' }] });

      const render = async () => {
        UI.clear(body);
        let list = [];
        try {
          list = await UI.req(window.api.worlds.list(target.id));
        } catch (error) {
          body.append(UI.el('div', { class: 'notice' }, UI.icon('alert'), UI.el('span', {}, error.message)));
          return;
        }
        if (!list.length) {
          body.append(
            UI.el('div', { class: 'card empty' },
              UI.el('h3', {}, 'Миров пока нет'),
              UI.el('p', {}, 'Мир появится здесь после первого запуска игры в этой сборке.'),
            ),
          );
          return;
        }
        const wrap = UI.el('div', { class: 'list' });
        for (const world of list) {
          wrap.append(
            UI.el('div', { class: 'installed-row' },
              UI.el('div', { class: 'mod-icon placeholder', style: { width: '38px', height: '38px' } }, UI.icon('map')),
              UI.el('div', { class: 'grow' },
                UI.el('div', { style: { fontWeight: '600' } }, world.title),
                UI.el('div', { class: 'tiny muted', text: `${UI.bytes(world.size)} • ${new Date(world.modified || Date.now()).toLocaleDateString('ru-RU')}` }),
              ),
              UI.el('button', {
                class: 'btn sm ghost icon-only',
                title: 'Открыть папку мира',
                onclick: () => window.api.worlds.open(target.id, world.folder),
              }, UI.icon('folder')),
              UI.el('button', {
                class: 'btn sm ghost icon-only',
                title: 'Сделать копию .zip',
                onclick: async () => {
                  try {
                    const result = await UI.req(window.api.worlds.backup(target.id, world.folder));
                    UI.toast(`Копия мира: ${result.files} файлов`, 'success', 8000);
                  } catch (error) {
                    UI.toast(error.message, 'error');
                  }
                },
              }, UI.icon('save')),
              UI.el('button', {
                class: 'btn sm ghost icon-only',
                title: 'Резервные копии мира',
                onclick: () => openBackups(target, world, render),
              }, UI.icon('clock')),
              UI.el('button', {
                class: 'btn sm ghost icon-only',
                title: 'Удалить мир',
                onclick: async () => {
                  const confirmed = await UI.confirm('Удалить мир?', `«${world.title}» переедет в корзину лаунчера.`, {
                    okText: 'Удалить',
                    danger: true,
                  });
                  if (!confirmed) return;
                  try {
                    await UI.req(window.api.worlds.remove(target.id, world.folder));
                    UI.toast('Мир в корзине', 'success');
                    await render();
                  } catch (error) {
                    UI.toast(error.message, 'error');
                  }
                },
              }, UI.icon('trash')),
            ),
          );
        }
        body.append(wrap);
      };

      await render();
    }

    const modal = UI.modal({
      title: instance.name,
      subtitle: 'Настройки сборки',
      wide: true,
      body,
      actions: [
        {
          label: 'Удалить',

          kind: 'danger',
          icon: 'trash',
          onClick: async () => {
            const confirmed = await UI.confirm('Удалить сборку?', `Папка «${instance.name}» со всеми модами и мирами будет удалена.`, {
              okText: 'Удалить',
              danger: true,
            });
            if (!confirmed) return false;
            await UI.req(window.api.instances.remove(instance.id));
            await App.reloadInstances();
            UI.toast('Сборка удалена', 'success');
            App.refresh();
            return true;
          },
        },
        {
          label: 'Сохранить',
          kind: 'primary',
          icon: 'save',
          onClick: async () => {
            try {
              await UI.req(
                window.api.instances.update(instance.id, {
                  name: data.name.trim() || instance.name,
                  memoryMB: data.memoryMB,
                  resolution: data.resolution,
                  fullscreen: data.fullscreen,
                  jvmArgs: data.jvmArgs,
                  gameArgs: data.gameArgs,
                  javaPath: data.javaPath,
                  cover: data.cover,
                }),
              );
              await App.reloadInstances();
              UI.toast('Настройки сохранены', 'success');
              App.refresh();
              return true;
            } catch (error) {
              UI.toast(error.message, 'error');
              return false;
            }
          },
        },
      ],
    });
    return modal;
  }

  let selecting = false;
  const picked = new Set();

  function togglePick(id) {
    if (picked.has(id)) picked.delete(id);
    else picked.add(id);
    App.refresh();
  }

  async function deletePicked() {
    if (!picked.size) return;
    const confirmed = await UI.confirm(
      `Удалить ${picked.size} ${picked.size === 1 ? 'сборку' : 'сборок'}?`,
      'Папки с модами и мирами переместятся в корзину лаунчера (trash) — их можно вернуть вручную.',
      { okText: 'Удалить', danger: true },
    );
    if (!confirmed) return;
    try {
        const result = await UI.req(window.api.instances.removeMany([...picked]));
        selecting = false;
        picked.clear();
        await App.reloadInstances();
        const failed = (result && result.failed) || [];
        if (failed.length) {
          UI.toast(`Удалено: ${result.removed.length}. Не удалось: ${failed.length} — ${failed[0].reason}`, 'error');
        } else {
          UI.toast(`Удалено сборок: ${result.removed.length}`, 'success');
        }
        App.refresh();
    } catch (error) {
      UI.toast(error.message, 'error');
    }
  }

  function playedLabel(instance) {
    const played = Number(instance && instance.lastPlayed) || 0;
    if (!played || played > Date.now() + 60000) return 'не запускался';
    return `запуск ${UI.ago(played)}`;
  }

    const updatesCache = new Map();
    const UPDATES_TTL = 30 * 60 * 1000;
    const UPDATES_BATCH = 5;
    let updatesRunning = false;

    function paintUpdateBadge(instanceId, count) {
      const badge = document.querySelector(`.upd-badge[data-id="${instanceId}"]`);
      if (!badge) return;
      badge.textContent = count ? `обновлений: ${count}` : '';
      badge.classList.toggle('hidden', !count);
    }

    async function checkInstanceUpdates(instances) {
      if (updatesRunning) return;
      updatesRunning = true;
      try {
        const queue = instances.slice(0, UPDATES_BATCH);
        for (let index = 0; index < queue.length; index += 1) {
          const instance = queue[index];
          if (App.state.running && App.state.running[instance.id]) continue;
          const cached = updatesCache.get(instance.id);
          if (cached && Date.now() - cached.time < UPDATES_TTL) {
            paintUpdateBadge(instance.id, cached.count);
            continue;
          }
          if (index > 0) await new Promise((resolve) => setTimeout(resolve, 1200));
          try {
            const list = await UI.req(window.api.content.updates(instance.id));
            const count = Array.isArray(list) ? list.length : 0;
            updatesCache.set(instance.id, { count, time: Date.now() });
            paintUpdateBadge(instance.id, count);
          } catch {
            updatesCache.set(instance.id, { count: 0, time: Date.now() });
          }
        }
      } finally {
        updatesRunning = false;
      }
    }

    function card(instance) {
    const running = App.state.running[instance.id];
    const cover = instance.coverUrl || UI.coverFor(instance.cover);
    const iconSrc = instance.iconUrl || instance.icon;
    const badges = UI.el('div', { class: 'badges' });
    badges.append(UI.el('span', { class: 'badge', text: instance.mcVersion }));
    const loader = App.loaderLabel(instance.loader);
    if (loader) badges.append(UI.el('span', { class: 'badge accent', text: loader }));
    if (instance.sharedPack) badges.append(UI.el('span', { class: 'badge', text: 'общая' }));
    const cachedUpdates = updatesCache.get(instance.id);
    const hasUpdates = Boolean(cachedUpdates && cachedUpdates.count);
    badges.append(UI.el('span', {
      class: `badge accent upd-badge${hasUpdates ? '' : ' hidden'}`,
      dataset: { id: instance.id },
      text: hasUpdates ? `обновлений: ${cachedUpdates.count}` : '',
    }));

    const playBtn = UI.el(
      'button',
      {
        class: `btn sm ${running ? 'danger' : 'primary'}`,
        onclick: (event) => {
          event.stopPropagation();
          App.launchInstance(instance);
        },
      },
      UI.icon(running ? 'stop' : 'play'),
      running ? 'Стоп' : 'Играть',
    );

    const check = UI.el(
      'span',
      { class: `pick-check${picked.has(instance.id) ? ' on' : ''}`, title: 'Выбрать сборку' },
      UI.icon('check'),
    );

    const cardEl = UI.el(
      'div',
      {
        class: `inst-card${selecting ? ' selectable' : ''}${picked.has(instance.id) ? ' picked' : ''}`,
        onclick: () => (selecting ? togglePick(instance.id) : settingsDialog(instance)),
      },
      selecting ? check : null,
      UI.el('div', { class: 'inst-cover', style: { backgroundImage: `url("${cover}")` } },
        badges,
        iconSrc ? UI.el('img', { class: 'cover-icon', src: iconSrc, alt: '', loading: 'lazy' }) : null,
      ),
      UI.el(
        'div',
        { class: 'inst-body' },
        UI.el(
          'div',
          { class: 'inst-name' },
          iconSrc ? UI.el('img', { src: iconSrc }) : null,
          instance.name,
        ),
        UI.el(
          'div',
          { class: 'inst-sub' },
          UI.el('span', { text: App.loaderLabel(instance.loader) || 'Vanilla' }),
          UI.el('span', { class: 'dot', text: '•' }),
          UI.el('span', { text: playedLabel(instance) }),
        ),
        UI.el(
          'div',
          { class: 'inst-actions' },
          playBtn,
          UI.el('button', { class: 'btn sm ghost icon-only', title: 'Настройки', onclick: (e) => { e.stopPropagation(); settingsDialog(instance); } }, UI.icon('settings')),
          UI.el('button', { class: 'btn sm ghost icon-only', title: 'Папка сборки', onclick: (e) => { e.stopPropagation(); window.api.instances.openFolder(instance.id); } }, UI.icon('folder')),
          UI.el('button', { class: 'btn sm ghost icon-only', title: 'Дублировать', onclick: async (e) => { e.stopPropagation(); try { await UI.req(window.api.instances.duplicate(instance.id)); await App.reloadInstances(); App.refresh(); UI.toast('Сборка скопирована', 'success'); } catch (error) { UI.toast(error.message, 'error'); } } }, UI.icon('layers')),
          instance.sharedPack
            ? UI.el('button', {
                class: 'btn sm ghost icon-only',
                title: 'Удалить общую сборку (у обоих пропадёт)',
                onclick: async (e) => {
                  e.stopPropagation();
                  const ok = await UI.confirm('Удалить общую сборку?', `«${instance.name}» пропадёт из общих и удалится на этом ПК. Моды у друга останутся.`);
                  if (!ok) return;
                  try {
                    const res = await UI.req(window.api.friends.deleteShared(instance.id));
                    await App.reloadInstances();
                    App.refresh();
                    UI.toast(res.deleted ? 'Общая сборка удалена у всех' : 'Вы вышли из общей сборки', 'success');
                  } catch (error) {
                    UI.toast(error.message, 'error', 8000);
                  }
                },
              }, UI.icon('trash'))
            : null,
        ),
      ),
    );
    return cardEl;
  }

  return {
    title: 'Сборки',
    kicker: 'Моды, миры и настройки',
    render(container) {
      const state = App.state;
      const actions = document.getElementById('page-actions');
      UI.clear(actions);

      if (state.instances.length) {
        const bar = UI.el('div', { class: 'row', style: { gap: '8px' } },
          UI.el('button', {
            class: 'btn sm',
            onclick: () => {
              selecting = !selecting;
              picked.clear();
              App.refresh();
            },
          }, UI.icon(selecting ? 'x' : 'check'), selecting ? 'Отмена' : 'Выбрать'),
        );
        if (selecting) {
          bar.append(UI.el('button', {
            class: 'btn sm danger',
            disabled: !picked.size,
            onclick: deletePicked,
          }, UI.icon('trash'), `Удалить (${picked.size})`));
          if (picked.size) {
            bar.append(UI.el('button', {
              class: 'btn sm ghost',
              onclick: () => {
                picked.clear();
                App.refresh();
              },
            }, 'Снять выбор'));
          }
        }
        actions.append(bar);
      }

      const importButton = UI.el('button', {
        class: 'btn sm ghost',
        onclick: () => importDialog(),
      }, UI.icon('download'), 'Импорт');
      const existingBar = actions.firstElementChild;
      if (existingBar) existingBar.append(importButton);
      else actions.append(UI.el('div', { class: 'row', style: { gap: '8px' } }, importButton));

      if (selecting) {
        container.append(UI.el('div', { class: 'page-notice' }, UI.icon('info'),
          UI.el('span', {}, 'Отметьте сборки кликом и нажмите «Удалить». Папки переместятся в trash — данные можно вернуть.')));
      }

      const grid = UI.el('div', { class: 'grid auto' });
      for (const instance of state.instances) grid.append(card(instance));
      if (!selecting) {
        grid.append(
          UI.el(
            'button',
            { class: 'new-instance', onclick: () => createDialog() },
            UI.el('div', { class: 'plus' }, UI.icon('plus')),
            'Новая сборка',
          ),
        );
      }
      container.append(grid);
      setTimeout(() => checkInstanceUpdates(state.instances || []), 3000);

      if (!state.instances.length) {
        container.append(
          UI.el(
            'div',
            { class: 'card empty', style: { marginTop: '16px' } },
            UI.el('img', { src: 'assets/empty-chest.jpg' }),
            UI.el('h3', {}, 'Здесь появятся сборки'),
            UI.el('p', {}, 'Каждая сборка — своя папка в versions: моды, ресурспаки, миры и настройки не пересекаются.'),
          ),
        );
      }
    },
    createDialog,
    settingsDialog,
    card,
  };
})();

