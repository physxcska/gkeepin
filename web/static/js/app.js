(function () {
    let currentTab = 'notes';
    let draggedCard = null;
    let activeEditId = null;
    let initialDOMOrder = [];

    // Инициализация Marked для безопасных переводов строк
    marked.setOptions({ breaks: true, gfm: true });

    // --- УПРАВЛЕНИЕ ТЕМОЙ ---
    function applyTheme(theme) {
        const html = document.documentElement;
        if (theme === 'system') {
            const isDark = window.matchMedia('(prefers-color-scheme: dark)').matches;
            html.setAttribute('data-theme', isDark ? 'dark' : 'light');
        } else {
            html.setAttribute('data-theme', theme);
        }
        localStorage.setItem('gkeepin_theme', theme);
    }

    window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', e => {
        if (localStorage.getItem('gkeepin_theme') === 'system' || !localStorage.getItem('gkeepin_theme')) {
            document.documentElement.setAttribute('data-theme', e.matches ? 'dark' : 'light');
        }
    });

    // --- АВТОРАСШИРЕНИЕ TEXTAREA ---
    function autoExpand(textarea) {
        if (!textarea) return;
        textarea.style.height = 'auto';
        textarea.style.height = textarea.scrollHeight + 'px';
    }

    // --- ДИНАМИЧЕСКИЙ ВЫСОТНЫЙ ТРЭКИНГ ---
    function checkNotesHeights() {
        setTimeout(() => {
            document.querySelectorAll('.note-card').forEach(card => {
                const id = card.getAttribute('data-id');
                const contentEl = card.querySelector('.note-content');
                const btnEl = document.getElementById(`expand-btn-${id}`);

                if (!contentEl || !btnEl) return;

                if (contentEl.scrollHeight > 280) {
                    card.classList.add('has-overflow');
                    btnEl.classList.remove('hidden');
                } else {
                    card.classList.remove('has-overflow');
                    btnEl.classList.add('hidden');
                }
            });
        }, 50);
    }

    // --- ОБРАБОТКА ТЕГОВ И ЯРЛЫКОВ ---
    function extractTags(str) {
        if (!str) return [];
        const matches = str.match(/#([a-zA-Z0-9а-яА-ЯёЁ_-]+)/g);
        if (!matches) return [];
        return [...new Set(matches.map(m => m.substring(1).toLowerCase()))];
    }

    function updateSidebarLabels() {
        const cards = document.querySelectorAll('.note-card');
        const uniqueTags = new Set();
        
        cards.forEach(card => {
            const isTrashed = card.getAttribute('data-trashed') === '1';
            const isArchived = card.getAttribute('data-archived') === '1';
            if (isTrashed || isArchived) return;
            
            const contentEl = card.querySelector('.note-content');
            const rawText = contentEl ? contentEl.getAttribute('data-raw') : '';
            const titleEl = card.querySelector('h3');
            const titleText = titleEl ? titleEl.textContent : '';
            
            extractTags(titleText + ' ' + rawText).forEach(tag => uniqueTags.add(tag));
        });
        
        const container = document.getElementById('sidebar-labels');
        if (!container) return;
        container.innerHTML = '';
        
        uniqueTags.forEach(tag => {
            const btn = document.createElement('button');
            btn.id = `tab-label-${tag}`;
            btn.setAttribute('data-tab', `label-${tag}`);
            btn.className = 'flex items-center gap-3 px-4 py-2 rounded-lg text-left w-full transition text-stone-600 hover:bg-stone-200 cursor-pointer text-sm font-medium';
            if (currentTab === `label-${tag}`) {
                btn.classList.add('bg-[#ebdcb9]', 'text-amber-950');
            }
            btn.innerHTML = `<span class="material-symbols-outlined text-[20px]">label</span><span>#${tag}</span>`;
            container.appendChild(btn);
        });
    }

    function parseAllContents() {
        document.querySelectorAll('.note-content').forEach(el => {
            const type = el.getAttribute('data-type');
            const raw = el.getAttribute('data-raw') || '';
            const id = el.getAttribute('data-id');
            const cardEl = document.getElementById(`note-${id}`);
            const titleText = cardEl && cardEl.querySelector('h3') ? cardEl.querySelector('h3').textContent : '';

            if (!raw && type !== 'list') return;
            
            if (type === 'markdown') {
                el.innerHTML = `<div class="md-content text-sm max-w-none">${marked.parse(raw)}</div>`;
            } else if (type === 'list') {
                const lines = raw.split('\n');
                let html = '<div class="space-y-1.5">';
                lines.forEach((line, index) => {
                    if (line.trim() === '' && index === lines.length - 1 && lines.length > 1) return;
                    let isChecked = line.startsWith('[x] ');
                    let isOpen = line.startsWith('[ ] ');
                    let cleanLine = (isChecked || isOpen) ? line.substring(4) : line;
                    
                    html += `
                        <label class="flex items-start gap-2 cursor-pointer select-none">
                            <input type="checkbox" ${isChecked ? 'checked' : ''} data-list-item="${index}" data-note-id="${id}" class="list-item-checkbox mt-0.5 rounded-sm border-stone-400 text-amber-700 focus:ring-amber-600 w-4 h-4 cursor-pointer">
                            <span class="text-sm ${isChecked ? 'line-through' : 'font-medium'}">${escapeHTML(cleanLine)}</span>
                        </label>`;
                });
                html += '</div>';
                el.innerHTML = html;
            } else {
                el.textContent = raw;
                el.style.whiteSpace = 'pre-wrap';
                el.className = 'note-content text-sm select-none';
            }

            const tagsContainer = document.getElementById(`note-tags-${id}`);
            if (tagsContainer) {
                tagsContainer.innerHTML = '';
                const tags = extractTags(titleText + ' ' + raw);
                tags.forEach(tag => {
                    const span = document.createElement('span');
                    span.className = 'note-tag-badge bg-stone-200/70 hover:bg-stone-300/90 text-stone-700 text-[11px] font-semibold px-2 py-0.5 rounded-full transition cursor-pointer';
                    span.innerText = `#${tag}`;
                    span.setAttribute('data-tag-name', tag);
                    tagsContainer.appendChild(span);
                });
            }
        });

        updateSidebarLabels();
        checkNotesHeights();
    }

    function toggleCheckbox(id, lineIndex) {
        const el = document.querySelector(`.note-content[data-id="${id}"]`);
        if (!el) return;

        let raw = el.getAttribute('data-raw') || '';
        let lines = raw.split('\n').map(l => (l.startsWith('[x] ') || l.startsWith('[ ] ')) ? l : '[ ] ' + l);

        if (lineIndex >= 0 && lineIndex < lines.length) {
            let line = lines[lineIndex];
            lines[lineIndex] = line.startsWith('[x] ') ? '[ ] ' + line.substring(4) : '[x] ' + line.substring(4);
        }

        const newRaw = lines.join('\n');
        el.setAttribute('data-raw', newRaw);
        const textarea = document.getElementById(`edit-text-${id}`);
        if (textarea) textarea.value = newRaw;

        const formData = new FormData();
        formData.append('id', id);
        formData.append('action', 'text');
        formData.append('value', newRaw);

        fetch('/api/notes/update-action', { method: 'POST', body: formData })
            .then(r => { if (r.ok) parseAllContents(); });
    }

    // --- РЕЖИМ РЕДАКТИРОВАНИЯ ---
    function enableEdit(id) {
        if (activeEditId && activeEditId !== id) saveEdit(activeEditId, true);
        activeEditId = id;

        const card = document.getElementById(`note-${id}`);
        if (!card) return;
        
        const wrapper = document.getElementById(`resize-wrapper-${id}`);
        if (wrapper) wrapper.classList.add('is-expanded');

        card.querySelector('.view-mode').classList.add('hidden');
        card.querySelector('.edit-mode').classList.remove('hidden');
        card.setAttribute('draggable', 'false');
        card.classList.remove('cursor-grab', 'active:cursor-grabbing');
        card.classList.add('ring-2', 'ring-amber-600/40', 'border-amber-600/80', 'shadow-md');

        const contentEl = card.querySelector('.note-content');
        const rawText = contentEl ? contentEl.getAttribute('data-raw') : '';

        const textarea = document.getElementById(`edit-text-${id}`);
        if (textarea) {
            textarea.value = rawText;
            autoExpand(textarea);
            textarea.focus();
        }
    }

    function disableEdit(id) {
        const card = document.getElementById(`note-${id}`);
        if (!card) return;
        
        const wrapper = document.getElementById(`resize-wrapper-${id}`);
        const icon = document.getElementById(`expand-icon-${id}`);
        if (wrapper) wrapper.classList.remove('is-expanded');
        if (icon) icon.innerText = 'expand_more';
        const btn = document.getElementById(`expand-btn-${id}`);
        if (btn) btn.title = 'Развернуть';

        card.querySelector('.view-mode').classList.remove('hidden');
        card.querySelector('.edit-mode').classList.add('hidden');
        card.setAttribute('draggable', 'true');
        card.classList.add('cursor-grab', 'active:cursor-grabbing');
        card.classList.remove('ring-2', 'ring-amber-600/40', 'border-amber-600/80', 'shadow-md');
        
        if (activeEditId === id) activeEditId = null;
        checkNotesHeights();
    }

    function saveEdit(id, isAutosave = false) {
        const titleInput = document.getElementById(`edit-title-${id}`);
        const textTextarea = document.getElementById(`edit-text-${id}`);
        if (!titleInput || !textTextarea) return;

        const card = document.getElementById(`note-${id}`);
        const contentEl = card ? card.querySelector(`.note-content[data-id="${id}"]`) : null;
        
        if (contentEl) {
            contentEl.setAttribute('data-raw', textTextarea.value);
            
            const titleEl = card.querySelector('.view-mode h3');
            if (titleEl) {
                const typedTitle = titleInput.value.trim();
                titleEl.textContent = typedTitle;
                if (typedTitle) {
                    titleEl.classList.remove('hidden');
                    titleEl.parentNode.classList.add('mb-2');
                    titleEl.parentNode.classList.remove('mb-0');
                } else {
                    titleEl.classList.add('hidden');
                    titleEl.parentNode.classList.remove('mb-2');
                    titleEl.parentNode.classList.add('mb-0');
                }
            }
        }

        const formData = new FormData();
        formData.append('id', id);
        formData.append('action', 'edit');
        formData.append('title', titleInput.value);
        formData.append('value', textTextarea.value);

        disableEdit(id);
        parseAllContents();
        renderNotes();

        fetch('/api/notes/update-action', { method: 'POST', body: formData });
    }

    // --- DRAG AND DROP ЛОГИКА ---
    function saveCurrentDOMOrder() {
        const pinnedGrid = document.getElementById('pinned-grid');
        const othersGrid = document.getElementById('others-grid');
        
        const pinnedCards = pinnedGrid ? Array.from(pinnedGrid.querySelectorAll('.note-card')) : [];
        const othersCards = othersGrid ? Array.from(othersGrid.querySelectorAll('.note-card')) : [];
        
        initialDOMOrder = [...pinnedCards, ...othersCards].map(c => c.id);
        localStorage.setItem('gkeepin_notes_order', JSON.stringify(initialDOMOrder));
        
        const orderIds = initialDOMOrder.map(id => parseInt(id.replace('note-', ''), 10));
        fetch('/api/notes/reorder', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(orderIds)
        }).catch(err => console.error('Error saving order:', err));
    }

    function bindDragAndDrop(card) {
        card.addEventListener('dragstart', (e) => {
            if (card.getAttribute('draggable') === 'false') {
                e.preventDefault();
                return;
            }
            draggedCard = card;
            e.dataTransfer.effectAllowed = 'move';
            e.dataTransfer.setData('text/plain', card.id);
            setTimeout(() => card.classList.add('dragging'), 0);
        });

        card.addEventListener('dragover', (e) => {
            e.preventDefault();
            e.dataTransfer.dropEffect = 'move';
            if (card !== draggedCard) card.classList.add('drag-over');
        });

        card.addEventListener('dragleave', () => card.classList.remove('drag-over'));

        card.addEventListener('drop', (e) => {
            e.preventDefault();
            card.classList.remove('drag-over');
            
            if (draggedCard && draggedCard !== card) {
                const container = card.parentNode;
                const children = Array.from(container.children);
                const draggedIndex = children.indexOf(draggedCard);
                const targetIndex = children.indexOf(card);
                
                if (draggedIndex < targetIndex) {
                    container.insertBefore(draggedCard, card.nextSibling);
                } else {
                    container.insertBefore(draggedCard, card);
                }
                saveCurrentDOMOrder();
            }
        });

        card.addEventListener('dragend', () => {
            document.querySelectorAll('.note-card').forEach(c => c.classList.remove('drag-over', 'dragging'));
            draggedCard = null;
            checkNotesHeights();
        });
    }

    // --- НАВИГАЦИЯ И ВЫБОР ВКЛАДОК ---
    function switchTab(tabName) {
        currentTab = tabName;
        localStorage.setItem('gkeepin_current_tab', tabName);
        
        document.querySelectorAll('#sidebar-nav button, #sidebar-labels button').forEach(b => {
            b.classList.remove('bg-[#ebdcb9]', 'text-amber-950');
        });

        const createBox = document.getElementById('create-box');
        const pageTitle = document.getElementById('page-title');

        if (tabName.startsWith('label-')) {
            const activeBtn = document.getElementById(`tab-${tabName}`);
            if (activeBtn) activeBtn.classList.add('bg-[#ebdcb9]', 'text-amber-950');
            
            const tagName = tabName.replace('label-', '');
            pageTitle.innerText = `Ярлык: #${tagName}`;
            pageTitle.classList.remove('hidden');
            createBox.classList.add('hidden');
        } else {
            const activeBtn = document.getElementById(`tab-${tabName}`);
            if (activeBtn) activeBtn.classList.add('bg-[#ebdcb9]', 'text-amber-950');
            
            if (tabName === 'notes') { 
                pageTitle.innerText = ""; 
                pageTitle.classList.add('hidden');
                createBox.classList.remove('hidden'); 
            } 
            else if (tabName === 'archive') { pageTitle.innerText = "Архив"; pageTitle.classList.remove('hidden'); createBox.classList.add('hidden'); } 
            else if (tabName === 'trash') { pageTitle.innerText = "Корзина"; pageTitle.classList.remove('hidden'); createBox.classList.add('hidden'); } 
            else { pageTitle.innerText = "Напоминания"; pageTitle.classList.remove('hidden'); createBox.classList.add('hidden'); }
        }

        renderNotes();
    }

    // --- ОТРИСОВКА И ФИЛЬТРАЦИЯ СЕТКИ ЗАМЕТОК ---
    function renderNotes() {
        const pinnedGrid = document.getElementById('pinned-grid');
        const othersGrid = document.getElementById('others-grid');
        if (!pinnedGrid || !othersGrid) return;
        
        let pinnedVisibleCount = 0;
        let othersVisibleCount = 0;
        let totalVisible = 0;

        const cardsMap = {};
        document.querySelectorAll('.note-card').forEach(card => {
            cardsMap[card.id] = card;
        });

        const sortedIds = initialDOMOrder.filter(id => cardsMap[id]);
        
        sortedIds.forEach(id => {
            const card = cardsMap[id];
            const isPinned = card.getAttribute('data-pinned') === '1';

            if (isPinned && currentTab === 'notes') {
                if (card.parentNode !== pinnedGrid) pinnedGrid.appendChild(card);
            } else {
                if (card.parentNode !== othersGrid) othersGrid.appendChild(card);
            }
        });

        sortedIds.forEach(id => {
            const card = cardsMap[id];
            const isPinned = card.getAttribute('data-pinned') === '1';
            const isArchived = card.getAttribute('data-archived') === '1';
            const isTrashed = card.getAttribute('data-trashed') === '1';

            let show = false;
            
            if (currentTab === 'notes') {
                if (!isArchived && !isTrashed) show = true;
            } else if (currentTab === 'archive') {
                if (isArchived && !isTrashed) show = true;
            } else if (currentTab === 'trash') {
                if (isTrashed) show = true;
            } else if (currentTab === 'reminders') {
                show = false; 
            } else if (currentTab.startsWith('label-')) {
                const targetTag = currentTab.replace('label-', '');
                const contentEl = card.querySelector('.note-content');
                const rawText = contentEl ? contentEl.getAttribute('data-raw') : '';
                const titleEl = card.querySelector('h3');
                const titleText = titleEl ? titleEl.textContent : '';
                
                const tags = extractTags(titleText + ' ' + rawText);
                if (tags.includes(targetTag) && !isArchived && !isTrashed) show = true;
            }

            if (show) {
                card.classList.remove('hidden');
                totalVisible++;
                if (isPinned && currentTab === 'notes') pinnedVisibleCount++;
                else othersVisibleCount++;
            } else {
                card.classList.add('hidden');
            }
        });

        const pinnedSection = document.getElementById('pinned-section');
        const othersTitle = document.getElementById('others-title');
        
        if (currentTab === 'notes') {
            if (pinnedVisibleCount > 0) {
                pinnedSection.classList.remove('hidden');
                othersTitle.classList.remove('hidden');
            } else {
                pinnedSection.classList.add('hidden');
                othersTitle.classList.add('hidden');
            }
        } else {
            pinnedSection.classList.add('hidden');
            othersTitle.classList.toggle('hidden', othersVisibleCount === 0);
        }

        const emptyMsg = document.getElementById('empty-message');
        if (emptyMsg) emptyMsg.classList.toggle('hidden', totalVisible > 0);
        
        checkNotesHeights();
    }

    // --- ОБНОВЛЕНИЕ ТУЛБАРА ДЕЙСТВИЙ (Исправленный баг разметки) ---
    function updateCardActionButtons(id) {
        const card = document.getElementById(`note-${id}`);
        if (!card) return;

        const actionPanel = card.querySelector('.note-actions-toolbar');
        if (!actionPanel) return;

        actionPanel.innerHTML = '';

        let leftContent = '';
        let rightContent = '';
        const isTrashed = card.getAttribute('data-trashed') === '1';
        const isArchived = card.getAttribute('data-archived') === '1';

        const paletteHTML = `
            <div class="relative inline-block text-left">
                <button data-action="toggle-palette" class="hover:scale-105 text-stone-400/80 hover:text-stone-600 transition cursor-pointer flex items-center justify-center" title="Изменить цвет">
                    <span class="material-symbols-outlined text-[20px]">palette</span>
                </button>
                <div id="card-palette-${id}" class="hidden absolute bottom-7 left-0 bg-white border border-stone-200 rounded-xl p-1.5 shadow-xl flex gap-1 z-50">
                    <button data-action="color" data-val="bg-white" class="w-5 h-5 rounded-full border-2 border-stone-400/80 bg-white cursor-pointer" title="Белый"></button>
                    <button data-action="color" data-val="bg-red-100" class="w-5 h-5 rounded-full border-2 border-stone-400/80 bg-red-100 cursor-pointer" title="Красный"></button>
                    <button data-action="color" data-val="bg-amber-100" class="w-5 h-5 rounded-full border-2 border-stone-400/80 bg-amber-100 cursor-pointer" title="Оранжевый"></button>
                    <button data-action="color" data-val="bg-green-100" class="w-5 h-5 rounded-full border-2 border-stone-400/80 bg-green-100 cursor-pointer" title="Зеленый"></button>
                    <button data-action="color" data-val="bg-teal-100" class="w-5 h-5 rounded-full border-2 border-stone-400/80 bg-teal-100 cursor-pointer" title="Бирюзовый"></button>
                    <button data-action="color" data-val="bg-blue-100" class="w-5 h-5 rounded-full border-2 border-stone-400/80 bg-blue-100 cursor-pointer" title="Синий"></button>
                    <button data-action="color" data-val="bg-purple-100" class="w-5 h-5 rounded-full border-2 border-stone-400/80 bg-purple-100 cursor-pointer" title="Фиолетовый"></button>
                    <button data-action="color" data-val="bg-pink-100" class="w-5 h-5 rounded-full border-2 border-stone-400/80 bg-pink-100 cursor-pointer" title="Розовый"></button>
                </div>
            </div>`;

        if (isTrashed) {
            leftContent = '<div></div>';
            rightContent = `
                <div class="flex items-center gap-3">
                    <button data-action="trash" data-val="0" class="hover:scale-105 text-stone-400/80 hover:text-stone-600 transition cursor-pointer flex items-center justify-center" title="Восстановить заметку">
                        <span class="material-symbols-outlined text-[20px]">restore_from_trash</span>
                    </button>
                    <button data-action="delete-forever" class="hover:scale-105 text-stone-400/80 hover:text-red-600 transition cursor-pointer flex items-center justify-center" title="Удалить навсегда">
                        <span class="material-symbols-outlined text-[20px]">delete_forever</span>
                    </button>
                </div>`;
        } else {
            leftContent = paletteHTML;
            rightContent = `
                <div class="flex items-center gap-3">
                    <button data-action="edit" class="hover:scale-105 text-stone-400/80 hover:text-stone-600 transition cursor-pointer flex items-center justify-center" title="Изменить заметку">
                        <span class="material-symbols-outlined text-[20px]">edit</span>
                    </button>
                    <button data-action="archive" data-val="${isArchived ? '0' : '1'}" class="hover:scale-105 text-stone-400/80 hover:text-stone-600 transition cursor-pointer flex items-center justify-center" title="${isArchived ? 'Вернуть в заметки' : 'Перенести в архив'}">
                        <span class="material-symbols-outlined text-[20px]">${isArchived ? 'unarchive' : 'archive'}</span>
                    </button>
                    <button data-action="trash" data-val="1" class="hover:scale-105 text-stone-400/80 hover:text-red-600 transition cursor-pointer flex items-center justify-center" title="Перенести в корзину">
                        <span class="material-symbols-outlined text-[20px]">delete</span>
                    </button>
                </div>`;
        }

        actionPanel.innerHTML = leftContent + rightContent;
    }

    function toggleAction(id, action, value) {
        const formData = new FormData();
        formData.append('id', id);
        formData.append('action', action);
        formData.append('value', value);
        
        fetch('/api/notes/update-action', { method: 'POST', body: formData }).then(r => { 
            if (r.ok) {
                const card = document.getElementById(`note-${id}`);
                if (card) {
                    if (action === 'pin') card.setAttribute('data-pinned', value);
                    else if (action === 'archive') card.setAttribute('data-archived', value);
                    else if (action === 'trash') card.setAttribute('data-trashed', value);
                    else if (action === 'color') {
                        const oldColor = card.className.match(/bg-[a-z0-9-\[\]#]+/);
                        if (oldColor) card.classList.remove(oldColor[0]);
                        card.classList.add(value);
                        return;
                    }
                }
                updateCardActionButtons(id);
                parseAllContents();
                renderNotes();
            }
        });
    }

    function permanentlyDelete(id) {
        if (!confirm('Удалить эту заметку навсегда?')) return;
        const formData = new FormData();
        formData.append('id', id);
        fetch('/api/notes/delete', { method: 'POST', body: formData }).then(r => { if (r.ok) window.location.reload(); });
    }

    function escapeHTML(str) {
        return str.replace(/[&<>'"]/g, tag => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#39;', '"': '&quot;' }[tag] || tag));
    }

    // --- ДЕЛЕГИРОВАНИЕ И ОБРАБОТКА ВСЕХ КЛИКОВ ПО СТРАНИЦЕ ---
    document.addEventListener('click', function(e) {
        // Выбор темы
        const themeBtn = e.target.closest('#theme-menu-btn');
        if (themeBtn) {
            e.stopPropagation();
            document.getElementById('form-palette-dropdown').classList.add('hidden');
            document.querySelectorAll('[id^="card-palette-"]').forEach(el => el.classList.add('hidden'));
            document.getElementById('theme-dropdown').classList.toggle('hidden');
            return;
        }

        const themeValBtn = e.target.closest('[data-theme-val]');
        if (themeValBtn) {
            applyTheme(themeValBtn.getAttribute('data-theme-val'));
            document.getElementById('theme-dropdown').classList.add('hidden');
            return;
        }

        // Палитра создания формы
        const formPaletteBtn = e.target.closest('#form-palette-btn');
        if (formPaletteBtn) {
            e.stopPropagation();
            document.getElementById('theme-dropdown').classList.add('hidden');
            document.querySelectorAll('[id^="card-palette-"]').forEach(el => el.classList.add('hidden'));
            document.getElementById('form-palette-dropdown').classList.toggle('hidden');
            return;
        }

        const colorFormBtn = e.target.closest('#form-palette-dropdown button[data-color]');
        if (colorFormBtn) {
            const className = colorFormBtn.getAttribute('data-color');
            const box = document.getElementById('create-box');
            box.className = box.className.replace(/bg-[a-z0-9-\[#\]]+/g, '');
            box.classList.add(className);
            document.getElementById('note-form-color').value = className;
            document.getElementById('form-palette-dropdown').classList.add('hidden');
            return;
        }

        // Переключение боковых вкладок
        const sidebarBtn = e.target.closest('[data-tab]');
        if (sidebarBtn) {
            switchTab(sidebarBtn.getAttribute('data-tab'));
            return;
        }

        // Клик по тегу внутри карточки
        const tagBadge = e.target.closest('.note-tag-badge');
        if (tagBadge) {
            e.preventDefault();
            e.stopPropagation();
            switchTab(`label-${tagBadge.getAttribute('data-tag-name')}`);
            return;
        }

        // Клик по чекбоксу списка
        const listCheckbox = e.target.closest('.list-item-checkbox');
        if (listCheckbox) {
            const noteId = listCheckbox.getAttribute('data-note-id');
            const itemIdx = parseInt(listCheckbox.getAttribute('data-list-item'), 10);
            toggleCheckbox(noteId, itemIdx);
            return;
        }

        // Кнопки действий карточки
        const actionBtn = e.target.closest('.note-card button[data-action]');
        if (actionBtn) {
            e.stopPropagation();
            const card = actionBtn.closest('.note-card');
            const id = card.getAttribute('data-id');
            const action = actionBtn.getAttribute('data-action');
            const val = actionBtn.getAttribute('data-val');

            if (action === 'toggle-palette') {
                document.getElementById('form-palette-dropdown').classList.add('hidden');
                document.getElementById('theme-dropdown').classList.add('hidden');
                const currentDropdown = document.getElementById(`card-palette-${id}`);
                const wasHidden = currentDropdown.classList.contains('hidden');
                document.querySelectorAll('[id^="card-palette-"]').forEach(el => el.classList.add('hidden'));
                if (wasHidden) currentDropdown.classList.remove('hidden');
            } else if (action === 'edit') {
                enableEdit(id);
            } else if (action === 'expand') {
                const wrapper = document.getElementById(`resize-wrapper-${id}`);
                const icon = document.getElementById(`expand-icon-${id}`);
                if (!wrapper || !icon) return;
                const isExpanded = wrapper.classList.toggle('is-expanded');
                icon.innerText = isExpanded ? 'expand_less' : 'expand_more';
                actionBtn.title = isExpanded ? 'Свернуть' : 'Развернуть';
            } else if (action === 'delete-forever') {
                permanentlyDelete(id);
            } else {
                toggleAction(id, action, val);
            }
            return;
        }

        // Кнопки сохранения/отмены редактирования
        const editActionBtn = e.target.closest('[data-edit-action]');
        if (editActionBtn) {
            const card = editActionBtn.closest('.note-card');
            const id = card.getAttribute('data-id');
            const act = editActionBtn.getAttribute('data-edit-action');
            if (act === 'save') saveEdit(id);
            else disableEdit(id);
            return;
        }

        // Схлопывание открытых меню
        if (!e.target.closest('#form-palette-dropdown')) {
            document.getElementById('form-palette-dropdown').classList.add('hidden');
        }
        if (!e.target.closest('#theme-dropdown') && !e.target.closest('#theme-menu-btn')) {
            document.getElementById('theme-dropdown').classList.add('hidden');
        }
        if (!e.target.closest('[id^="card-palette-"]')) {
            document.querySelectorAll('[id^="card-palette-"]').forEach(el => el.classList.add('hidden'));
        }

        // Автосохранение при клике мимо редактируемой карточки
        if (activeEditId) {
            const card = document.getElementById(`note-${activeEditId}`);
            if (card && !card.contains(e.target)) {
                saveEdit(activeEditId, true);
            }
        }
    });

    // --- ОБРАБОТЧИКИ ДЛЯ TEXTAREA И СТРУКТУРНЫХ КНОПОК ---
    document.addEventListener('input', function (e) {
        if (e.target.tagName === 'TEXTAREA') autoExpand(e.target);
    });

    // Обработка логики ввода плейсхолдеров
    document.addEventListener('change', function (e) {
        if (e.target.id === 'create-note-type') {
            const textarea = document.getElementById('create-note-text');
            if (!textarea) return;
            if (e.target.value === 'list') {
                textarea.placeholder = "[ ] Пункт 1\n[ ] Пункт 2";
                if (textarea.value.trim() === '') {
                    textarea.value = '[ ] ';
                    autoExpand(textarea);
                }
            } else {
                textarea.placeholder = "Новая заметка...";
                if (textarea.value === '[ ] ') textarea.value = '';
            }
        }
    });

    // Двойной клик для входа в редактирование
    document.addEventListener('dblclick', function(e) {
        const viewMode = e.target.closest('.view-mode');
        if (!viewMode) return;
        if (e.target.closest('button, input, a, label, [id^="note-tags-"]')) return;
        
        const card = viewMode.closest('.note-card');
        if (card) enableEdit(card.getAttribute('data-id'));
    });

    // Горячие клавиши
    document.addEventListener('keydown', function(e) {
        if (e.key === 'Escape' && activeEditId) disableEdit(activeEditId);

        if (e.key === 'Enter' && !e.shiftKey) {
            const target = e.target;
            if (target.tagName === 'TEXTAREA') {
                let isList = false;
                if (target.id === 'create-note-text') {
                    isList = document.getElementById('create-note-type').value === 'list';
                } else if (target.id.startsWith('edit-text-')) {
                    const id = target.id.replace('edit-text-', '');
                    const contentEl = document.querySelector(`.note-content[data-id="${id}"]`);
                    isList = contentEl && contentEl.getAttribute('data-type') === 'list';
                }

                if (isList) {
                    e.preventDefault();
                    const start = target.selectionStart;
                    const end = target.selectionEnd;
                    const value = target.value;
                    const inserted = '\n[ ] ';
                    target.value = value.substring(0, start) + inserted + value.substring(end);
                    target.selectionStart = target.selectionEnd = start + inserted.length;
                    autoExpand(target);
                }
            }
        }
    });

    function flushActiveEdit() { if (activeEditId) saveEdit(activeEditId, true); }
    window.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') flushActiveEdit(); });
    window.addEventListener('pagehide', flushActiveEdit);

    // --- ИНИЦИАЛИЗАЦИЯ ПРИ ЗАПУСКЕ ---
    function initializeApp() {
        const savedTheme = localStorage.getItem('gkeepin_theme') || 'system';
        applyTheme(savedTheme);

        const savedTab = localStorage.getItem('gkeepin_current_tab');
        if (savedTab) currentTab = savedTab;
        
        const savedOrder = localStorage.getItem('gkeepin_notes_order');
        const allCards = Array.from(document.querySelectorAll('.note-card'));
        const defaultOrder = allCards.map(c => c.id);

        if (savedOrder) {
            try {
                const parsed = JSON.parse(savedOrder);
                const validIds = parsed.filter(id => defaultOrder.includes(id));
                const missingIds = defaultOrder.filter(id => !validIds.includes(id));
                initialDOMOrder = [...validIds, ...missingIds];
            } catch(e) {
                initialDOMOrder = defaultOrder;
            }
        } else {
            initialDOMOrder = defaultOrder;
        }
        
        // Включаем Drag and Drop для карточек
        allCards.forEach(bindDragAndDrop);
        
        parseAllContents(); 
        switchTab(currentTab);
    }

    // Запуск приложения
    initializeApp();
    // Находится на предпоследней строчке в файле web/static/js/app.js
    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', initializeApp);
    } else {
        initializeApp();
    }
})();