/* Ajing Game · Galeria da comunidade
   Carregado apenas ao abrir a aba. Listas paginadas e miniaturas compactas evitam baixar
   arquivos originais e consultar fotos que ainda não foram abertas pelo membro. */
export function init(ctx) {
  const { root, fb, isAdmin, resizeImage, esc, showToast, askConfirm } = ctx;
  const PAGE_SIZE = 24;
  let albums = [], albumCursor = null, albumsMore = false, albumsLoaded = false, albumsBusy = false;
  let activeAlbum = null, photoPages = new Map(), fullCache = new Map();
  let viewerOpen = false, bodyOverflowBeforeViewer = null, touchStartX = null;

  const uid = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 9)}`;
  const toast = (message, error = false) => {
    if (showToast) showToast(`<div><b>${error ? 'Galeria' : 'Galeria da comunidade'}</b><small>${esc(message)}</small></div>`);
  };
  const fileImage = file => !!file && /^(image\/(jpeg|png|webp))$/i.test(file.type || '');
  const compactImage = async (file, kind) => {
    if (!fileImage(file)) throw new Error('Use uma imagem JPG, PNG ou WebP.');
    const settings = kind === 'thumb' ? [[420, .58], [360, .52], [300, .45]] : [[1280, .72], [1040, .62], [850, .55], [720, .48]];
    let data = '';
    for (const [max, quality] of settings) {
      data = await resizeImage(file, max, quality);
      if (data.length <= (kind === 'thumb' ? 100000 : 760000)) return data;
    }
    throw new Error('A imagem continua muito grande após a compactação. Escolha uma foto menor.');
  };
  const namedCaption = file => (file.name || '').replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').slice(0, 100);
  const albumCount = a => Math.max(0, Number(a.photoCount) || 0);
  const thumb = (src, alt, cls = '') => `<img class="gallery-card-image ${cls}" src="${esc(src || '')}" alt="${esc(alt || '')}" loading="lazy" decoding="async">`;
  const plusIcon = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>';
  const refreshIcon = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 7v5h-5M4 17v-5h5"/><path d="M5.6 9A7 7 0 0 1 18 6l2 2M4 16l2 2a7 7 0 0 0 12.4-3"/></svg>';
  const backIcon = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m15 18-6-6 6-6M9 12h12"/></svg>';
  const closeAdminMenus = () => {
    root.querySelectorAll('[data-admin-menu]').forEach(menu => {
      menu.hidden = true; menu.classList.remove('is-viewport-menu');
      menu.style.removeProperty('left'); menu.style.removeProperty('top');
    });
    root.querySelectorAll('.gallery-admin-menu.is-viewport-open').forEach(menu => menu.classList.remove('is-viewport-open'));
    root.querySelectorAll('[data-admin-menu-toggle]').forEach(toggle => toggle.setAttribute('aria-expanded', 'false'));
  };
  const placeAdminPopover = (popover, toggle) => {
    if (!popover || !toggle || !window.matchMedia('(max-width: 720px)').matches) return;
    const owner = toggle.closest('.gallery-admin-menu');
    popover.classList.add('is-viewport-menu'); owner?.classList.add('is-viewport-open');
    const anchor = toggle.getBoundingClientRect(), menu = popover.getBoundingClientRect();
    const margin = 12, viewportWidth = document.documentElement.clientWidth, viewportHeight = window.innerHeight;
    const left = Math.max(margin, Math.min(anchor.right - menu.width, viewportWidth - menu.width - margin));
    const top = Math.max(margin, Math.min(anchor.bottom + 6, viewportHeight - menu.height - margin));
    popover.style.left = `${left}px`; popover.style.top = `${top}px`;
  };

  const albumCard = a => `<article class="gallery-card" data-album-card="${esc(a.id)}">
    <button class="gallery-card-button" type="button" data-open-album="${esc(a.id)}" aria-label="Abrir álbum ${esc(a.title)}">
      ${thumb(a.coverThumb, `Capa do álbum ${a.title}`)}
      <span class="gallery-card-copy"><b>${esc(a.title || 'Álbum')}</b><small>${albumCount(a)} ${albumCount(a) === 1 ? 'foto' : 'fotos'}</small></span>
    </button>
    ${isAdmin() ? `<div class="gallery-admin-menu"><button class="gallery-admin-menu-toggle" type="button" data-admin-menu-toggle="album-${esc(a.id)}" aria-label="Opções do álbum ${esc(a.title)}" aria-expanded="false" title="Editar álbum">⋯</button><div class="gallery-admin-popover" data-admin-menu="album-${esc(a.id)}" hidden><button type="button" data-add-photos="${esc(a.id)}">Adicionar fotos</button><button type="button" data-change-cover="${esc(a.id)}">Trocar capa</button><button type="button" data-edit-album="${esc(a.id)}">Editar álbum</button><button type="button" class="is-danger" data-delete-album="${esc(a.id)}">Excluir álbum</button><input hidden type="file" accept="image/jpeg,image/png,image/webp" multiple data-photo-input="${esc(a.id)}"><input hidden type="file" accept="image/jpeg,image/png,image/webp" data-cover-input="${esc(a.id)}"><form class="gallery-admin-form" data-edit-form="${esc(a.id)}" hidden><div class="field"><label>Título do álbum</label><input name="title" maxlength="80" required value="${esc(a.title || '')}"></div><div class="field"><label>Descrição (opcional)</label><input name="description" maxlength="180" value="${esc(a.description || '')}"></div><div class="gallery-form-actions"><button class="btn btn-primary" type="submit">Salvar</button><button class="btn btn-ghost" type="button" data-cancel-edit="${esc(a.id)}">Cancelar</button></div></form></div></div>` : ''}
  </article>`;
  const photoCard = (p, i) => `<article class="gallery-card" data-photo-card="${esc(p.id)}"><button class="gallery-card-button" type="button" data-open-photo="${esc(p.id)}" data-photo-index="${i}" aria-label="Abrir foto ${esc(p.caption || `número ${i + 1}`)}">${thumb(p.thumb, p.caption || `Foto ${i + 1}`)}${p.caption ? `<span class="gallery-card-copy"><span class="gallery-caption">${esc(p.caption)}</span></span>` : ''}</button>${isAdmin() ? `<div class="gallery-admin-menu"><button class="gallery-admin-menu-toggle" type="button" data-admin-menu-toggle="photo-${esc(p.id)}" aria-label="Opções da foto" aria-expanded="false" title="Editar foto">⋯</button><div class="gallery-admin-popover" data-admin-menu="photo-${esc(p.id)}" hidden><button type="button" class="is-danger" data-delete-photo="${esc(p.id)}">Excluir foto</button></div></div>` : ''}</article>`;

  const renderAlbums = () => {
    root.innerHTML = `<div class="gallery-view-head"><div class="gallery-view-head-copy"><h3>Galeria da comunidade</h3><p>Álbuns e momentos compartilhados pelos membros.</p></div><div class="gallery-head-actions">${isAdmin() ? `<button class="btn btn-primary gallery-head-icon-btn" type="button" data-toggle-create aria-label="Cadastrar álbum" aria-expanded="false">${plusIcon}<span class="gallery-head-btn-label">Cadastrar álbum</span></button>` : ''}<button class="btn btn-ghost gallery-head-icon-btn" type="button" data-refresh-albums aria-label="Atualizar álbuns" title="Atualizar">${refreshIcon}<span class="gallery-head-btn-label">Atualizar</span></button></div></div>
      ${isAdmin() ? `<form class="gallery-admin-form gallery-create-form" id="galleryCreateForm" hidden><div><b>Novo álbum</b><p class="box-desc">Escolha um título, uma capa e, se desejar, já selecione as primeiras fotos.</p></div><div class="field"><label for="galleryAlbumTitle">Título do álbum</label><input id="galleryAlbumTitle" name="title" maxlength="80" required placeholder="Ex.: Encontros de 2026"></div><div class="field"><label for="galleryAlbumDescription">Descrição (opcional)</label><input id="galleryAlbumDescription" name="description" maxlength="180" placeholder="Um resumo deste álbum"></div><div class="field"><label for="galleryAlbumCover">Foto de capa</label><input id="galleryAlbumCover" name="cover" type="file" accept="image/jpeg,image/png,image/webp" required></div><div class="field"><label for="galleryAlbumPhotos">Fotos iniciais (opcional)</label><input id="galleryAlbumPhotos" name="photos" type="file" accept="image/jpeg,image/png,image/webp" multiple><small class="hint">As imagens são redimensionadas e compactadas antes do envio.</small></div><div class="gallery-form-actions"><button class="btn btn-primary" type="submit">Criar álbum</button><button class="btn btn-ghost" type="button" data-close-create>Cancelar</button></div></form>` : ''}
      ${albums.length ? `<div class="gallery-grid">${albums.map(albumCard).join('')}</div>` : `<div class="gallery-empty">${albumsBusy ? 'Carregando álbuns…' : 'Os álbuns da comunidade aparecerão aqui.'}</div>`}
      ${albumsMore ? `<div class="gallery-pagination"><button class="btn btn-ghost" type="button" data-more-albums ${albumsBusy ? 'disabled' : ''}>Carregar mais álbuns</button></div>` : ''}`;
    root.dataset.galleryView = 'albums';
  };

  const getAlbum = id => albums.find(a => a.id === id);
  const renderAlbum = () => {
    const album = activeAlbum;
    if (!album) return renderAlbums();
    const page = photoPages.get(album.id) || { items: [], cursor: null, hasMore: false, busy: false };
    root.innerHTML = `<div class="gallery-view-head"><div class="gallery-view-head-copy"><h3>${esc(album.title || 'Álbum')} <span class="gallery-photo-count">${albumCount(album)} ${albumCount(album) === 1 ? 'foto' : 'fotos'}</span></h3>${album.description ? `<p>${esc(album.description)}</p>` : ''}</div><div class="gallery-head-actions"><button class="btn btn-ghost gallery-head-icon-btn" type="button" data-back-albums aria-label="Voltar aos álbuns" title="Todos os álbuns">${backIcon}<span class="gallery-head-btn-label">Álbuns</span></button>${isAdmin() ? `<button class="btn btn-primary gallery-head-icon-btn" type="button" data-add-active-photos aria-label="Adicionar fotos">${plusIcon}<span class="gallery-head-btn-label">Adicionar fotos</span></button><button class="btn btn-ghost gallery-head-icon-btn" type="button" data-refresh-photos aria-label="Atualizar fotos" title="Atualizar">${refreshIcon}<span class="gallery-head-btn-label">Atualizar</span></button><input hidden type="file" accept="image/jpeg,image/png,image/webp" multiple data-active-photo-input>` : ''}</div></div>
      <div class="gallery-lightbox" data-gallery-viewer role="dialog" aria-modal="true" aria-label="Visualizador de fotos" ${viewerOpen ? '' : 'hidden'}><button class="gallery-lightbox-backdrop" type="button" data-close-viewer aria-label="Fechar visualizador"></button><div class="gallery-lightbox-content"><div class="gallery-lightbox-head"><span class="gallery-lightbox-caption" data-photo-caption></span><button class="gallery-lightbox-close" type="button" data-close-viewer aria-label="Fechar foto">×</button></div><div class="gallery-lightbox-stage"><button class="gallery-lightbox-nav" type="button" data-photo-prev aria-label="Foto anterior">‹</button><div class="gallery-lightbox-image" data-photo-swipe><img data-full-photo alt=""></div><button class="gallery-lightbox-nav" type="button" data-photo-next aria-label="Próxima foto">›</button></div></div></div>
      ${page.items.length ? `<div class="gallery-grid" data-gallery-grid>${page.items.map(photoCard).join('')}</div>` : `<div class="gallery-empty" data-gallery-empty>${page.busy ? 'Carregando fotos…' : 'Este álbum ainda não tem fotos.'}</div>`}
      <div class="gallery-pagination" data-photo-pagination>${page.hasMore ? `<button class="btn btn-ghost" type="button" data-more-photos ${page.busy ? 'disabled' : ''}>Carregar mais fotos</button>` : ''}</div>`;
    root.dataset.galleryView = 'album';
  };

  const loadAlbums = async (more = false, force = false) => {
    if (albumsBusy) return;
    albumsBusy = true; if (!activeAlbum) renderAlbums();
    try {
      const result = await fb.galleryDB.listAlbums(PAGE_SIZE, more ? albumCursor : null, force);
      albums = more ? [...albums, ...result.items] : result.items;
      albumCursor = result.cursor; albumsMore = result.hasMore; albumsLoaded = true;
    } catch (err) { toast('Não foi possível carregar os álbuns. Confira sua conexão e as regras do Firestore.', true); }
    finally { albumsBusy = false; if (!activeAlbum) renderAlbums(); }
  };
  const loadPhotos = async (albumId, more = false, force = false) => {
    const state = photoPages.get(albumId) || { items: [], cursor: null, hasMore: false, busy: false };
    if (state.busy) return;
    const previousCount = more ? state.items.length : 0;
    state.busy = true; photoPages.set(albumId, state);
    if (more && activeAlbum?.id === albumId) { const button = root.querySelector('[data-more-photos]'); if (button) button.disabled = true; }
    else if (!more && activeAlbum?.id === albumId) { const empty = root.querySelector('[data-gallery-empty]'); if (empty) empty.textContent = 'Carregando fotos…'; }
    try {
      const result = await fb.galleryDB.listPhotos(albumId, PAGE_SIZE, more ? state.cursor : null, force);
      state.items = more ? [...state.items, ...result.items] : result.items;
      state.cursor = result.cursor; state.hasMore = result.hasMore;
    } catch (_) { toast('Não foi possível carregar as fotos deste álbum.', true); }
    finally {
      state.busy = false;
      if (activeAlbum?.id === albumId) {
        if (more) {
          const added = state.items.slice(previousCount), empty = root.querySelector('[data-gallery-empty]');
          let grid = root.querySelector('[data-gallery-grid]');
          if (added.length) {
            if (!grid) { grid = document.createElement('div'); grid.className = 'gallery-grid'; grid.dataset.galleryGrid = ''; empty?.replaceWith(grid); }
            grid.insertAdjacentHTML('beforeend', added.map((photo, offset) => photoCard(photo, previousCount + offset)).join(''));
          }
          const pagination = root.querySelector('[data-photo-pagination]');
          if (pagination) pagination.innerHTML = state.hasMore ? '<button class="btn btn-ghost" type="button" data-more-photos>Carregar mais fotos</button>' : '';
        } else renderAlbum();
      }
    }
  };

  const savePhotos = async (albumId, files) => {
    const valid = [...files].filter(fileImage);
    if (!valid.length) { toast('Selecione arquivos JPG, PNG ou WebP.', true); return; }
    let added = 0, uploadError = null;
    for (let offset = 0; offset < valid.length; offset += 8) {
      const chunkFiles = valid.slice(offset, offset + 8), prepared = [];
      try {
        for (let i = 0; i < chunkFiles.length; i++) {
          toast(`Compactando fotos ${offset + i + 1} a ${Math.min(offset + chunkFiles.length, valid.length)} de ${valid.length}…`);
          const file = chunkFiles[i], created = Date.now();
          prepared.push({ id: uid(), caption: namedCaption(file), created, thumb: await compactImage(file, 'thumb'), full: await compactImage(file, 'full') });
        }
        added += await fb.galleryDB.addPhotos(albumId, prepared);
      } catch (err) { uploadError = err; break; }
    }
    if (added) {
      const album = getAlbum(albumId); if (album) { album.photoCount = albumCount(album) + added; album.updated = Date.now(); }
      photoPages.delete(albumId); fullCache.clear();
      await loadPhotos(albumId, false, true); await loadAlbums(false, true);
    }
    if (uploadError) throw uploadError;
    toast(`${added} ${added === 1 ? 'foto adicionada' : 'fotos adicionadas'} ao álbum.`);
  };
  const selectedPhotoIndex = () => {
    const page = activeAlbum && photoPages.get(activeAlbum.id);
    return page ? page.selectedIndex ?? 0 : 0;
  };
  const showPhoto = async index => {
    const page = activeAlbum && photoPages.get(activeAlbum.id); if (!page || !page.items.length) return;
    index = Math.max(0, Math.min(index, page.items.length - 1)); page.selectedIndex = index; viewerOpen = true;
    const photo = page.items[index], viewer = root.querySelector('[data-gallery-viewer]'), image = root.querySelector('[data-full-photo]');
    if (bodyOverflowBeforeViewer === null) { bodyOverflowBeforeViewer = document.body.style.overflow; document.body.style.overflow = 'hidden'; }
    viewer.hidden = false; image.removeAttribute('src'); image.alt = photo.caption || `Foto ${index + 1} do álbum ${activeAlbum.title || ''}`;
    root.querySelector('[data-photo-caption]').textContent = `${photo.caption || 'Foto'} · ${index + 1} de ${albumCount(activeAlbum) || page.items.length}`;
    root.querySelector('[data-photo-prev]').disabled = index === 0;
    root.querySelector('[data-photo-next]').disabled = index >= page.items.length - 1 && (!page.hasMore || page.busy);
    try {
      const key = `${activeAlbum.id}/${photo.id}`;
      let data = fullCache.get(key);
      if (!data) { data = await fb.galleryDB.fullPhoto(activeAlbum.id, photo.id); if (!data) throw new Error('Foto não encontrada.'); fullCache.set(key, data); }
      if (viewerOpen && activeAlbum && activeAlbum.id === key.split('/')[0] && page.items[page.selectedIndex]?.id === photo.id) image.src = data;
    } catch (_) { toast('Não foi possível abrir a imagem em tamanho maior.', true); }
  };
  const closeViewer = () => {
    viewerOpen = false; touchStartX = null;
    if (bodyOverflowBeforeViewer !== null) { document.body.style.overflow = bodyOverflowBeforeViewer; bodyOverflowBeforeViewer = null; }
    const viewer = root.querySelector('[data-gallery-viewer]'); if (viewer) viewer.hidden = true;
  };
  const navigatePhoto = async direction => {
    const page = activeAlbum && photoPages.get(activeAlbum.id); if (!page || page.busy) return;
    const target = selectedPhotoIndex() + direction;
    if (target < 0) return;
    if (target < page.items.length) { await showPhoto(target); return; }
    if (direction > 0 && page.hasMore) {
      const oldLength = page.items.length, albumId = activeAlbum.id;
      await loadPhotos(albumId, true);
      const updated = photoPages.get(albumId);
      if (viewerOpen && activeAlbum?.id === albumId && updated?.items.length > oldLength) await showPhoto(oldLength);
    }
  };

  root.addEventListener('submit', async event => {
    const form = event.target;
    if (form.id === 'galleryCreateForm') {
      event.preventDefault(); if (!isAdmin()) return;
      const submit = form.querySelector('[type=submit]'); submit.disabled = true;
      try {
        const data = new FormData(form), title = String(data.get('title') || '').trim(), description = String(data.get('description') || '').trim(), coverFile = form.elements.cover.files[0], photoFiles = [...form.elements.photos.files];
        if (!title) throw new Error('Informe o título do álbum.');
        if (!coverFile) throw new Error('Escolha uma foto de capa.');
        const id = uid(), now = Date.now(), coverThumb = await compactImage(coverFile, 'thumb');
        const createdAlbum = { id, title, description, coverThumb, photoCount: 0, created: now, updated: now };
        await fb.galleryDB.createAlbum(createdAlbum);
        albums = [createdAlbum, ...albums.filter(a => a.id !== id)]; albumsLoaded = true; renderAlbums();
        if (photoFiles.length) await savePhotos(id, photoFiles);
        form.reset(); activeAlbum = null; photoPages.clear(); await loadAlbums(false, true); toast('Álbum criado.');
      } catch (err) { toast(err.message || 'Não foi possível criar o álbum. Confira as regras do Firestore.', true); }
      finally { if (submit.isConnected) submit.disabled = false; }
    } else {
      const id = form.dataset.editForm; if (!id) return;
      event.preventDefault(); if (!isAdmin()) return;
      const fd = new FormData(form), title = String(fd.get('title') || '').trim(), description = String(fd.get('description') || '').trim();
      if (!title) return;
      try { await fb.galleryDB.updateAlbum(id, { title, description, updated: Date.now() }); const album = getAlbum(id); if (album) Object.assign(album, { title, description }); renderAlbums(); toast('Álbum atualizado.'); }
      catch (_) { toast('Não foi possível salvar as alterações.', true); }
    }
  });

  root.addEventListener('change', async event => {
    const input = event.target;
    const photoAlbum = input.dataset.photoInput;
    const activeInput = input.matches('[data-active-photo-input]') && activeAlbum ? activeAlbum.id : null;
    if (photoAlbum || activeInput) {
      try { await savePhotos(photoAlbum || activeInput, input.files || []); }
      catch (err) { toast(err.message || 'Não foi possível enviar as fotos.', true); }
      input.value = ''; return;
    }
    const coverAlbum = input.dataset.coverInput;
    if (coverAlbum && input.files?.[0] && isAdmin()) {
      try { const coverThumb = await compactImage(input.files[0], 'thumb'); await fb.galleryDB.updateAlbum(coverAlbum, { coverThumb, updated: Date.now() }); const a = getAlbum(coverAlbum); if (a) a.coverThumb = coverThumb; renderAlbums(); toast('Capa atualizada.'); }
      catch (err) { toast(err.message || 'Não foi possível alterar a capa.', true); }
      input.value = '';
    }
  });

  root.addEventListener('click', async event => {
    if (!event.target.closest('.gallery-admin-menu')) closeAdminMenus();
    const button = event.target.closest('button'); if (!button) return;
    if (button.hasAttribute('data-close-viewer')) { closeViewer(); return; }
    const menuKey = button.dataset.adminMenuToggle;
    if (menuKey) {
      const popover = root.querySelector(`[data-admin-menu="${CSS.escape(menuKey)}"]`), wasOpen = popover && !popover.hidden;
      closeAdminMenus();
      if (popover && !wasOpen) { popover.hidden = false; placeAdminPopover(popover, button); button.setAttribute('aria-expanded', 'true'); }
      return;
    }
    if (button.hasAttribute('data-toggle-create')) {
      const form = root.querySelector('#galleryCreateForm'); if (!form || !isAdmin()) return;
      form.hidden = !form.hidden; button.setAttribute('aria-expanded', String(!form.hidden));
      const label = button.querySelector('.gallery-head-btn-label'), text = form.hidden ? 'Cadastrar álbum' : 'Fechar cadastro';
      if (label) label.textContent = text; button.setAttribute('aria-label', text);
      if (!form.hidden) form.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      return;
    }
    if (button.hasAttribute('data-close-create')) {
      const form = root.querySelector('#galleryCreateForm'), toggle = root.querySelector('[data-toggle-create]');
      if (form) form.hidden = true;
      if (toggle) { toggle.setAttribute('aria-expanded', 'false'); toggle.setAttribute('aria-label', 'Cadastrar álbum'); const label = toggle.querySelector('.gallery-head-btn-label'); if (label) label.textContent = 'Cadastrar álbum'; }
      return;
    }
    if (button.hasAttribute('data-refresh-albums')) { albumsLoaded = false; await loadAlbums(false, true); return; }
    if (button.hasAttribute('data-more-albums')) { await loadAlbums(true); return; }
    if (button.hasAttribute('data-back-albums')) { closeViewer(); activeAlbum = null; renderAlbums(); return; }
    const albumId = button.dataset.openAlbum;
    if (albumId) { activeAlbum = getAlbum(albumId); if (!activeAlbum) return; renderAlbum(); if (!photoPages.has(albumId)) await loadPhotos(albumId); return; }
    if (button.hasAttribute('data-add-active-photos')) { root.querySelector('[data-active-photo-input]')?.click(); return; }
    const addId = button.dataset.addPhotos; if (addId) { root.querySelector(`[data-photo-input="${CSS.escape(addId)}"]`)?.click(); return; }
    const coverId = button.dataset.changeCover; if (coverId) { root.querySelector(`[data-cover-input="${CSS.escape(coverId)}"]`)?.click(); return; }
    const editId = button.dataset.editAlbum; if (editId) { const form = root.querySelector(`[data-edit-form="${CSS.escape(editId)}"]`); if (form) { form.hidden = !form.hidden; placeAdminPopover(form.closest('[data-admin-menu]'), form.closest('[data-admin-menu]')?.parentElement?.querySelector('[data-admin-menu-toggle]')); } return; }
    const cancelId = button.dataset.cancelEdit; if (cancelId) { const form = root.querySelector(`[data-edit-form="${CSS.escape(cancelId)}"]`); if (form) { form.hidden = true; placeAdminPopover(form.closest('[data-admin-menu]'), form.closest('[data-admin-menu]')?.parentElement?.querySelector('[data-admin-menu-toggle]')); } return; }
    if (button.hasAttribute('data-delete-album')) {
      if (!(await askConfirm(`Excluir o álbum “${getAlbum(button.dataset.deleteAlbum)?.title || ''}” e todas as suas fotos?`, { title: 'Excluir álbum', confirmText: 'Excluir', danger: true }))) return;
      try { await fb.galleryDB.deleteAlbum(button.dataset.deleteAlbum); albums = albums.filter(a => a.id !== button.dataset.deleteAlbum); photoPages.delete(button.dataset.deleteAlbum); renderAlbums(); toast('Álbum excluído.'); }
      catch (_) { toast('Não foi possível excluir o álbum.', true); } return;
    }
    if (button.hasAttribute('data-more-photos')) { await loadPhotos(activeAlbum.id, true); return; }
    if (button.hasAttribute('data-refresh-photos')) { photoPages.delete(activeAlbum.id); await loadPhotos(activeAlbum.id, false, true); return; }
    const photoId = button.dataset.openPhoto;
    if (photoId) { await showPhoto(Number(button.dataset.photoIndex)); return; }
    if (button.hasAttribute('data-photo-prev')) { await navigatePhoto(-1); return; }
    if (button.hasAttribute('data-photo-next')) { await navigatePhoto(1); return; }
    if (button.hasAttribute('data-delete-photo')) {
      const id = button.dataset.deletePhoto;
      if (!(await askConfirm('Excluir esta foto do álbum?', { title: 'Excluir foto', confirmText: 'Excluir', danger: true }))) return;
      try { await fb.galleryDB.deletePhoto(activeAlbum.id, id); activeAlbum.photoCount = Math.max(0, albumCount(activeAlbum) - 1); photoPages.delete(activeAlbum.id); fullCache.delete(`${activeAlbum.id}/${id}`); await loadPhotos(activeAlbum.id, false, true); await loadAlbums(false, true); toast('Foto excluída.'); }
      catch (_) { toast('Não foi possível excluir a foto.', true); }
    }
  });
  document.addEventListener('click', event => {
    if (root.contains(event.target)) return;
    closeAdminMenus();
  });
  window.addEventListener('resize', closeAdminMenus, { passive: true });
  document.addEventListener('keydown', event => {
    if (!viewerOpen) return;
    if (event.key === 'Escape') { event.preventDefault(); closeViewer(); return; }
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
    if (!activeAlbum) return;
    event.preventDefault(); navigatePhoto(event.key === 'ArrowRight' ? 1 : -1);
  });
  root.addEventListener('touchstart', event => {
    if (!viewerOpen || !event.target.closest('[data-photo-swipe]') || event.touches.length !== 1) return;
    touchStartX = event.touches[0].clientX;
  }, { passive: true });
  root.addEventListener('touchend', event => {
    if (touchStartX === null || !viewerOpen) return;
    if (!event.changedTouches.length) { touchStartX = null; return; }
    const delta = event.changedTouches[0].clientX - touchStartX; touchStartX = null;
    if (Math.abs(delta) >= 48) navigatePhoto(delta < 0 ? 1 : -1);
  }, { passive: true });

  return {
    open: async () => {
      if (activeAlbum) { if (root.dataset.galleryView !== 'album') renderAlbum(); }
      else if (albumsLoaded) { if (root.dataset.galleryView !== 'albums') renderAlbums(); }
      else await loadAlbums();
    },
    render: () => activeAlbum ? renderAlbum() : renderAlbums()
  };
}
