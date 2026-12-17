/* Ajing Game · Campeonatos (Arena Ajing + administração de campeonatos)
   Carregado sob demanda: só quando a aba Arena Ajing ou Administração › Campeonatos é aberta.
   O núcleo usado pelo ranking, pela coroa e pelo slide do campeão continua no index.html. */
export function init(ctx) {
  const { $, activeChamp, askConfirm, champRange, champRankRows, champStatus, currentRankSeason, currentUser, daysUntil, displayName, esc, fmtDay, fmtNum, getChamps, isAdmin, rankRows, rankSchedulePeriods, renderAll, renderChampion, renderRanking, resetTabHome, resizeImage, saveChamps, seasonRange, setChampBanner, setRankView, showNotice, showTab, showToast, softFocus, uid, openChampRanking } = ctx;
  // banners: sempre a versão atual mantida pelo index.html
  const champBanners = new Proxy({}, { get: (_, k) => (ctx.champBanners() || {})[k], has: (_, k) => k in (ctx.champBanners() || {}) });

  /* =====================================================================
     COMPETIÇÕES DOS CAMPEONATOS
     Dentro de cada campeonato (campos no próprio documento, sem leituras extras):
       competitions: [{ id, type: 'biggest'|'smallest'|'count'|'species', name, desc, active,
                        species: [ids] (filtro opcional de maior/menor), overall: bool (desafio),
                        categories: [{ id, name, desc, color, icon, active }] (desafio) }]
       speciesIndex: { espécie: 'competição:categoria' } — cada espécie aponta para uma única categoria
       results: vencedor de cada competição (e categoria), registrado ao fim do prazo — cada um é um campeão
     Captura válida = publicação aprovada de inscrito, com hora da foto dentro do período
     (regra aplicada por champPosts no index.html). A espécie vem da própria publicação.
     ===================================================================== */
  const { fmtHour, champDeadline, champPosts, getSpecies, isPostScored, postImgAttrs, openPostView, settleChamps, CHAMP_POST_GRACE } = ctx;
  const COMP_TYPES = {
    biggest: { label: 'Maior peixe', hint: 'Maior tamanho informado (cm) entre as capturas válidas de cada participante.' },
    smallest: { label: 'Menor peixe', hint: 'Menor tamanho informado (cm) entre as capturas válidas de cada participante.' },
    count: { label: 'Maior quantidade', hint: 'Total de capturas válidas de cada participante durante o campeonato.' },
    points: { label: 'Maior pontuação', hint: 'Soma dos pontos das capturas válidas, como no ranking. Inclua esta competição se o campeonato também tiver campeão por pontuação.' },
    species: { label: 'Desafio de espécies', hint: 'Quem completa primeiro as espécies de cada categoria. Cada espécie conta uma vez por participante.' }
  };
  const CAT_COLORS = ['#0a7ea4', '#e0532b', '#16a34a', '#b7791f', '#7c3aed', '#db2777', '#0f766e'];
  const fmtDT = ts => `${fmtDay(ts)}, ${fmtHour(ts)}`;
  const cm = n => `${String(Math.round(n * 10) / 10).replace('.', ',')} cm`;
  const shotTime = p => Number(p.captureTime) || p.created || 0;
  const activeComps = c => (c && c.metaRule && Array.isArray(c.competitions) ? c.competitions : []).filter(k => k && k.active !== false);
  const activeCats = k => (Array.isArray(k.categories) ? k.categories : []).filter(x => x && x.active !== false);
  /* Prêmios por competição: 1º lugar obrigatório, 2º e 3º opcionais. Chave igual à dos resultados:
     "comp" (maior, menor, quantidade, pontuação), "comp:categoria" e "comp:overall" (desafio de espécies). */
  const PRIZE_PLACES = 3;
  const prizeList = a => (Array.isArray(a) ? a : []).map(x => String(x || '').trim()).filter(Boolean);
  const prizesOf = (c, key) => {
    const [kid, cid] = String(key).split(':'), k = (c.competitions || []).find(x => x && x.id === kid); if (!k) return [];
    if (!cid) return prizeList(k.prizes);
    if (cid === 'overall') return prizeList(k.overallPrizes);
    const cat = (k.categories || []).find(x => x && x.id === cid); return cat ? prizeList(cat.prizes) : [];
  };
  // grupos para o quadro "Prêmios": um por competição/categoria com prêmio cadastrado
  const prizeGroups = c => activeComps(c).flatMap(k => k.type === 'species'
    ? [...activeCats(k).map(cat => ({ label: `${k.name} · ${cat.name}`, prizes: prizesOf(c, `${k.id}:${cat.id}`) })), ...(k.overall ? [{ label: `${k.name} · Ranking geral`, prizes: prizesOf(c, `${k.id}:overall`) }] : [])]
    : [{ label: k.name, prizes: prizesOf(c, k.id) }]).filter(g => g.prizes.length);
  const prizeLineHTML = (c, key) => { const l = prizesOf(c, key); return l.length ? `<div class="cmp-prizes"><span class="cmp-prizes-ic" aria-hidden="true">🏆</span><ol>${l.map((p, i) => `<li><b>${i + 1}º</b> ${esc(p)}</li>`).join('')}</ol></div>` : ''; };
  const catSpecies = (c, k, cat) => Object.entries(c.speciesIndex || {}).filter(([, v]) => v === `${k.id}:${cat.id}`).map(([sp]) => sp);
  const speciesName = (id, fallback = '') => { const s = getSpecies().find(x => x.id === id); return s ? s.name : (fallback || 'Espécie removida'); };
  const participants = c => Array.isArray(c.registrations) ? c.registrations : [];
  // capturas válidas do campeonato (aprovadas), da mais antiga para a mais recente pela hora da foto
  const validEntries = c => champPosts(c).filter(isPostScored).sort((a, b) => shotTime(a) - shotTime(b) || String(a.id).localeCompare(String(b.id)));
  // posição: empate só quando valor e momento são iguais
  const placeRows = (rows, same) => { let pos = 0; rows.forEach((r, i) => { if (i === 0 || !same(r, rows[i - 1])) pos = i + 1; r.pos = pos; }); return rows; };

  // Maior / menor peixe: a melhor captura de cada participante (desempate: quem fotografou primeiro)
  const sizeRanking = (c, k, entries = validEntries(c)) => {
    const filter = Array.isArray(k.species) && k.species.length ? new Set(k.species) : null, best = new Map(), big = k.type === 'biggest';
    entries.forEach(p => {
      const size = Number(p.size); if (!(size > 0) || (filter && !filter.has(p.speciesId))) return;
      const cur = best.get(p.user);
      if (!cur || (big ? size > cur.size : size < cur.size)) best.set(p.user, { user: p.user, size, post: p, time: shotTime(p) });
    });
    const rows = [...best.values()].sort((a, b) => (big ? b.size - a.size : a.size - b.size) || a.time - b.time);
    return placeRows(rows, (a, b) => a.size === b.size && a.time === b.time);
  };
  // Maior quantidade: total de capturas válidas (desempate: quem chegou primeiro a esse total)
  const countRanking = (c, k, entries = validEntries(c)) => {
    const by = new Map(participants(c).map(u => [u, { user: u, count: 0, time: Infinity, posts: [] }]));
    entries.forEach(p => { const r = by.get(p.user) || { user: p.user, count: 0, time: Infinity, posts: [] }; r.count++; r.time = shotTime(p); r.posts.push(p.id); by.set(p.user, r); });
    const rows = [...by.values()].sort((a, b) => b.count - a.count || a.time - b.time || displayName(a.user).localeCompare(displayName(b.user), 'pt-BR'));
    return placeRows(rows, (a, b) => a.count === b.count && a.time === b.time);
  };
  // Desafio de espécies: primeira captura válida de cada espécie por participante
  const firstCatches = (c, entries = validEntries(c)) => {
    const first = new Map(); // usuário → Map(espécie → publicação)
    entries.forEach(p => {
      if (!first.has(p.user)) first.set(p.user, new Map());
      const m = first.get(p.user); if (!m.has(p.speciesId)) m.set(p.speciesId, p);
    });
    return first;
  };
  const categoryRanking = (c, k, cat, first = firstCatches(c)) => {
    const req = catSpecies(c, k, cat), total = req.length;
    const rows = participants(c).map(user => {
      const mine = first.get(user) || new Map(), done = req.filter(sp => mine.has(sp)).map(sp => mine.get(sp));
      const time = done.length ? Math.max(...done.map(shotTime)) : Infinity;
      return { user, score: done.length, total, time, done, pending: req.filter(sp => !mine.has(sp)), complete: total > 0 && done.length === total };
    }).sort((a, b) => b.score - a.score || a.time - b.time || displayName(a.user).localeCompare(displayName(b.user), 'pt-BR'));
    placeRows(rows, (a, b) => a.score === b.score && a.time === b.time);
    const winner = rows.filter(r => r.complete).sort((a, b) => a.time - b.time)[0] || null;
    return { req, total, rows, winner };
  };
  const overallRanking = (c, k, first = firstCatches(c)) => {
    const cats = activeCats(k).map(cat => ({ cat, r: categoryRanking(c, k, cat, first) }));
    const total = cats.reduce((s, x) => s + x.r.total, 0);
    const rows = participants(c).map(user => {
      const per = cats.map(x => x.r.rows.find(r => r.user === user) || { score: 0, time: Infinity, done: [] });
      const score = per.reduce((s, r) => s + r.score, 0), times = per.filter(r => r.score > 0).map(r => r.time);
      return { user, score, total, time: times.length ? Math.max(...times) : Infinity, per: per.map(r => r.score) };
    }).sort((a, b) => b.score - a.score || a.time - b.time || displayName(a.user).localeCompare(displayName(b.user), 'pt-BR'));
    placeRows(rows, (a, b) => a.score === b.score && a.time === b.time);
    return { cats, total, rows };
  };
  // Resultados (vencedor de cada competição/categoria), usados no registro final e na escolha do campeão principal
  const resultOptions = c => activeComps(c).flatMap(k => k.type === 'species'
    ? [...(k.overall ? [{ key: `${k.id}:overall`, label: `${k.name} · ranking geral` }] : []), ...activeCats(k).map(cat => ({ key: `${k.id}:${cat.id}`, label: `${k.name} · ${cat.name}` }))]
    : [{ key: k.id, label: k.name }]);
  const pointsRanking = c => champRankRows(c, 'points');
  const computeResults = c => {
    const entries = validEntries(c), first = firstCatches(c, entries), out = {}, labels = Object.fromEntries(resultOptions(c).map(o => [o.key, o.label]));
    const put = (key, r) => { out[key] = r ? { label: labels[key] || '', ...r } : { label: labels[key] || '', user: null }; };
    activeComps(c).forEach(k => {
      if (k.type === 'biggest' || k.type === 'smallest') { const w = sizeRanking(c, k, entries)[0]; put(k.id, w && { user: w.user, value: w.size, unit: 'cm', at: w.time, posts: [w.post.id] }); }
      else if (k.type === 'count') { const w = countRanking(c, k, entries)[0]; put(k.id, w && w.count && { user: w.user, value: w.count, unit: w.count === 1 ? 'captura' : 'capturas', at: w.time, posts: w.posts }); }
      else if (k.type === 'points') { const w = pointsRanking(c)[0]; put(k.id, w && w.points > 0 && { user: w.user, value: w.points, unit: 'pts' }); }
      else {
        activeCats(k).forEach(cat => {
          const r = categoryRanking(c, k, cat, first), w = r.winner;
          put(`${k.id}:${cat.id}`, w && { user: w.user, value: w.score, unit: w.score === 1 ? 'espécie' : 'espécies', at: w.time, category: cat.name, species: w.done.map(p => p.speciesId), posts: w.done.map(p => p.id) });
        });
        if (k.overall) { const w = overallRanking(c, k, first).rows[0]; put(`${k.id}:overall`, w && w.score && { user: w.user, value: w.score, unit: w.score === 1 ? 'espécie' : 'espécies', at: w.time }); }
      }
    });
    return out;
  };
  // Registro dos resultados (administrador): após o prazo de envio, sem capturas aguardando validação.
  // Recalculado se uma captura for editada, excluída ou invalidada depois.
  // O Firestore devolve os campos em ordem alfabética: comparar sem depender da ordem (senão todo recálculo parece uma mudança,
  // regrava o campeonato e a tela é redesenhada em ciclo, piscando)
  const stableJSON = v => JSON.stringify(v, (k, x) => x && typeof x === 'object' && !Array.isArray(x) ? Object.fromEntries(Object.keys(x).sort().map(y => [y, x[y]])) : x);
  const settleResults = () => {
    // só apura com todas as publicações carregadas: com a lista parcial, o resultado salvo ficaria errado
    if (!isAdmin() || !ctx.postsLoaded()) return;
    const list = getChamps(); let changed = false;
    list.forEach(c => {
      if (!c.metaRule || !activeComps(c).length || Date.now() < champDeadline(c)) return;
      if (champPosts(c).some(p => p.status === 'pending')) return;
      // resultado já apurado fica gravado: só muda pelo botão "Recalcular resultado" (sem releituras nem regravações automáticas)
      if (c.results) return;
      const res = computeResults(c);
      if (stableJSON(res) !== stableJSON(c.results || null)) { c.results = res; c.resultsAt = Date.now(); changed = true; }
    });
    if (changed) { saveChamps(list); settleChamps(); renderChampion(); }
  };

  /* ----- Arena Ajing: seção "Competições" na página do campeonato ----- */
  const compTab = {}, catTab = {};
  const userCell = u => `<b>${esc(displayName(u))}</b>${u === currentUser() ? ' <span class="role-badge">Você</span>' : ''}`;
  const thumbBtn = p => `<button class="cmp-thumb" type="button" data-open-post="${esc(p.id)}" aria-label="Ver a captura"><img ${postImgAttrs(p, 'thumb')} alt=""></button>`;
  const bar = (score, total) => { const pct = total ? Math.round(score / total * 100) : 0; return `<span class="cmp-bar" aria-hidden="true"><i style="width:${pct}%"></i></span><span class="cmp-pct">${pct}%</span>`; };
  const catLabel = cat => `<span class="cmp-cat-dot" style="--cat:${esc(cat.color || CAT_COLORS[0])}">${cat.icon ? esc(cat.icon) : ''}</span>${esc(cat.name)}`;
  const checklistHTML = (r, opts = {}) => `<ul class="cmp-check">${r.done.map(p => `<li class="done"><span class="cmp-ok" aria-hidden="true">✓</span><span class="grow">${esc(speciesName(p.speciesId, p.speciesName))}<small>${fmtDT(shotTime(p))}</small></span><button class="link-btn" type="button" data-open-post="${esc(p.id)}">Ver captura</button></li>`).join('')}${r.pending.map(sp => `<li class="pending"><span class="cmp-ok" aria-hidden="true">○</span><span class="grow">${esc(speciesName(sp))}<small>Pendente</small></span></li>`).join('')}</ul>`;
  const sizeHTML = (c, k) => {
    const rows = sizeRanking(c, k), filter = Array.isArray(k.species) && k.species.length ? k.species.map(id => speciesName(id)).join(', ') : 'qualquer espécie';
    return `<p class="muted cmp-note">${k.type === 'biggest' ? 'Maior' : 'Menor'} tamanho informado na publicação · ${esc(filter)}. Empate: vale quem fotografou primeiro.</p>`
      + (rows.length ? `<ol class="cmp-list">${rows.map(r => `<li class="${r.pos === 1 ? 'lead' : ''}"><span class="ev-rank-pos">${r.pos}º</span>${thumbBtn(r.post)}<span class="grow">${userCell(r.user)}<small>${esc(r.post.speciesName)} · ${fmtDT(r.time)}</small></span><span class="cmp-val">${cm(r.size)}</span></li>`).join('')}</ol>`
        : '<div class="empty-row">Ainda não há capturas válidas com tamanho informado.</div>');
  };
  const countHTML = (c, k) => {
    const rows = countRanking(c, k);
    return `<p class="muted cmp-note">Capturas válidas durante o campeonato. Empate: vale quem chegou primeiro ao total.</p>`
      + (rows.length ? `<ol class="cmp-list">${rows.map(r => `<li class="${r.pos === 1 && r.count ? 'lead' : ''}"><span class="ev-rank-pos">${r.count ? r.pos + "º" : "–"}</span><span class="grow">${userCell(r.user)}${r.count ? `<small>Total alcançado em ${fmtDT(r.time)}</small>` : ''}</span><span class="cmp-val">${r.count} ${r.count === 1 ? 'captura' : 'capturas'}</span></li>`).join('')}</ol>`
        : '<div class="empty-row">Ainda não há participantes.</div>');
  };
  const speciesHTML = (c, k) => {
    const cats = activeCats(k); if (!cats.length) return '<div class="empty-row">Nenhuma categoria ativa.</div>';
    const first = firstCatches(c), me = currentUser();
    let sel = catTab[k.id]; if (sel !== 'overall' && !cats.some(x => x.id === sel)) sel = cats[0].id; if (sel === 'overall' && !k.overall) sel = cats[0].id; catTab[k.id] = sel;
    const tabs = `<div class="cmp-cats" role="tablist">${cats.map(cat => `<button type="button" role="tab" data-cat-tab="${esc(cat.id)}" data-comp="${esc(k.id)}" aria-selected="${sel === cat.id}">${catLabel(cat)}</button>`).join('')}${k.overall ? `<button type="button" role="tab" data-cat-tab="overall" data-comp="${esc(k.id)}" aria-selected="${sel === 'overall'}">Ranking geral</button>` : ''}</div>`;
    if (sel === 'overall') {
      const o = overallRanking(c, k, first), top = o.rows[0];
      const lastPost = top && top.score ? latestOf(o.cats.flatMap(x => (x.r.rows.find(rr => rr.user === top.user) || { done: [] }).done.map(p => p.id))) : null;
      return tabs + prizeLineHTML(c, `${k.id}:overall`) + leaderHL(`${c.id}|${k.id}|overall`, top && top.score && { user: top.user, value: `${top.score} de ${top.total} espécies`, sub: 'Ranking geral', post: lastPost }) + `<p class="muted cmp-note">Soma das espécies diferentes concluídas em todas as categorias (${o.total} no total). Empate: vale quem chegou primeiro ao total.</p>
        <div class="cmp-table-wrap"><table class="cmp-table"><thead><tr><th>#</th><th>Participante</th>${o.cats.map(x => `<th>${catLabel(x.cat)}</th>`).join('')}<th>Total</th></tr></thead>
        <tbody>${o.rows.map(r => `<tr class="${r.user === me ? 'me' : ''}"><td>${r.pos}º</td><td>${userCell(r.user)}</td>${r.per.map(n => `<td>${n}</td>`).join('')}<td><b>${r.score}</b></td></tr>`).join('')}</tbody></table></div>`;
    }
    const cat = cats.find(x => x.id === sel), r = categoryRanking(c, k, cat, first), mine = r.rows.find(x => x.user === me);
    return tabs + (cat.desc ? `<p class="cmp-cat-desc">${esc(cat.desc)}</p>` : '') + prizeLineHTML(c, `${k.id}:${cat.id}`) + catLeaderHL(c, k, `${c.id}|${k.id}|${cat.id}`, r)
      + (r.winner ? `<div class="cmp-champion"><span aria-hidden="true">🏆</span><span><b>Campeão: ${esc(displayName(r.winner.user))}</b><small>Completou as ${r.total} espécies em ${fmtDT(r.winner.time)}</small></span></div>` : '')
      + `<p class="muted cmp-note">${r.total} ${r.total === 1 ? 'espécie obrigatória' : 'espécies obrigatórias'}: ${r.req.map(sp => esc(speciesName(sp))).join(', ') || '—'}. Cada espécie conta uma vez; empate: vale quem chegou primeiro a essa quantidade.</p>`
      + (mine ? `<div class="cmp-mine"><div class="cmp-mine-head"><b>Seu progresso</b><span>${mine.score} de ${r.total}</span>${bar(mine.score, r.total)}</div>${checklistHTML(mine)}</div>` : '')
      + (r.rows.length ? `<ol class="cmp-list cmp-sp">${r.rows.map(x => `<li class="${x.pos === 1 && x.score ? 'lead' : ''}"><details><summary><span class="ev-rank-pos">${x.pos}º</span><span class="grow">${userCell(x.user)}<small>${x.score} de ${r.total}${x.score ? ` · alcançado em ${fmtDT(x.time)}` : ''}${x.complete ? ' · completo' : ''}</small></span>${bar(x.score, r.total)}</summary>${checklistHTML(x)}</details></li>`).join('')}</ol>`
        : '<div class="empty-row">Ainda não há participantes inscritos.</div>');
  };
  const pointsHTML = (c, k) => {
    const rows = pointsRanking(c);
    return `<p class="muted cmp-note">Pontos das capturas válidas, como no ranking. Empate: maior número de capturas.</p>`
      + (rows.length ? `<ol class="cmp-list">${rows.map(r => `<li class="${r.pos === 1 && r.points ? 'lead' : ''}"><span class="ev-rank-pos">${r.pos}º</span><span class="grow">${userCell(r.user)}<small>${r.count} ${r.count === 1 ? 'captura' : 'capturas'}</small></span><span class="cmp-val">${fmtNum(r.points)} pts</span></li>`).join('')}</ol>`
        : '<div class="empty-row">Ainda não há participantes.</div>');
  };
  const titleValue = r => r.value == null ? '' : r.unit === 'cm' ? cm(r.value) : r.unit === 'pts' ? `${fmtNum(r.value)} pts` : `${r.value} ${r.unit || ''}`.trim();
  const championBanner = (c, key) => { const r = c.settled && c.results && c.results[key]; return r && r.user ? `<div class="cmp-champion"><span aria-hidden="true">🏆</span><span><b>Campeão: ${esc(displayName(r.user))}</b><small>${esc(r.label || '')}${titleValue(r) ? ` · ${esc(titleValue(r))}` : ''}</small></span></div>` : ''; };
  // resumo dos campeões (listas da Arena e da administração)
  const champSummary = c => {
    if (Array.isArray(c.champions)) return c.champions.length ? ` · ${c.champions.length === 1 ? 'campeão' : 'campeões'}: ${c.champions.map(t => `${esc(displayName(t.user))} (${esc(t.title)})`).join(', ')}` : ' · sem campeões';
    return c.champion ? ` · campeão: ${esc(displayName(c.champion.user))} (${fmtNum(c.champion.points)} pts)` : ' · sem publicações';
  };
  /* ----- Destaque do 1º colocado: carta do membro + foto do peixe (escala menor), atualizado a cada mudança ----- */
  const lastLeader = new Map(); // chave da competição/categoria → líder da última vez (para o aviso "Novo líder!")
  const latestOf = ids => ids.map(id => ctx.posts().find(p => p.id === id)).filter(Boolean).sort((a, b) => shotTime(b) - shotTime(a))[0] || null;
  // durante o campeonato: sem coroa, troféu ou "1º lugar"; depois do encerramento, "Campeão"
  let hlEnded = false;
  const leaderHL = (key, info) => {
    if (!info || !info.user) return `<div class="cmp-hl empty"><span class="cmp-hl-wait" aria-hidden="true">🎣</span><span><b>Ninguém na liderança ainda</b><small>A primeira captura válida assume o destaque.</small></span></div>`;
    // "Novo líder!" fica alguns segundos (a tela pode ser redesenhada mais de uma vez quando chega uma captura)
    const st = lastLeader.get(key); let isNew = false;
    if (!st) lastLeader.set(key, { user: info.user, at: 0 });
    else if (st.user !== info.user) { lastLeader.set(key, { user: info.user, at: Date.now() }); isNew = !hlEnded; }
    else isNew = !hlEnded && Date.now() - st.at < 6000;
    const tag = hlEnded ? '🏆 Campeão' : isNew ? 'Novo líder!' : '';
    return `<div class="cmp-hl${isNew ? ' is-new' : ''}" data-hl="${esc(key)}">
      <div class="cmp-hl-card${hlEnded ? ' won' : ''}" data-card-user="${esc(info.user)}" data-hl-user="${esc(info.user)}" role="button" tabindex="0" aria-label="Ver carta de ${esc(displayName(info.user))}"></div>
      <div class="cmp-hl-info">${tag ? `<span class="cmp-hl-tag">${tag}</span>` : ''}<b class="cmp-hl-name">${esc(displayName(info.user))}</b>
        <span class="cmp-hl-value">${esc(info.value)}</span>${info.sub ? `<small>${esc(info.sub)}</small>` : ''}</div>
      ${info.post ? `<button class="cmp-hl-photo" type="button" data-open-post="${esc(info.post.id)}" aria-label="Ver a captura em destaque"><img ${postImgAttrs(info.post, 'thumb')} alt=""><span>${esc(info.post.speciesName)}</span></button>` : ''}
    </div>`;
  };
  // preenche as cartas do destaque depois que a tela é desenhada
  const fillHighlights = root => (root || document).querySelectorAll('[data-hl-user]:empty').forEach(slot => {
    try { const card = ctx.champCardClone(slot.dataset.hlUser, null); if (!slot.classList.contains('won')) card.querySelectorAll('.champ-holo').forEach(el => el.classList.remove('champ-holo')); slot.appendChild(card); } catch (_) {}
  });
  const pointsLeaderHL = c => {
    const r = champRankRows(c, 'points')[0];
    if (!r || !r.points) return leaderHL(`${c.id}|points`, null);
    const mine = validEntries(c).filter(p => p.user === r.user);
    const best = mine.sort((a, b) => (Number(b.points) || 0) - (Number(a.points) || 0) || shotTime(b) - shotTime(a))[0] || null;
    return leaderHL(`${c.id}|points`, { user: r.user, value: `${fmtNum(r.points)} pts`, sub: `${r.count} ${r.count === 1 ? 'captura' : 'capturas'}`, post: best });
  };
  const compLeaderHL = (c, k) => {
    const key = `${c.id}|${k.id}`;
    if (k.type === 'biggest' || k.type === 'smallest') { const r = sizeRanking(c, k)[0]; return leaderHL(key, r && { user: r.user, value: cm(r.size), sub: `${r.post.speciesName} · ${fmtDT(r.time)}`, post: r.post }); }
    if (k.type === 'count') { const r = countRanking(c, k)[0]; return leaderHL(key, r && r.count && { user: r.user, value: `${r.count} ${r.count === 1 ? 'captura' : 'capturas'}`, sub: 'Última captura em destaque', post: latestOf(r.posts) }); }
    if (k.type === 'points') return pointsLeaderHL(c).replace(`data-hl="${esc(c.id)}|points"`, `data-hl="${esc(key)}"`);
    return '';
  };
  const catLeaderHL = (c, k, key, r) => { const top = r.rows[0]; return leaderHL(key, top && top.score && { user: top.user, value: `${top.score} de ${top.total} ${top.total === 1 ? 'espécie' : 'espécies'}`, sub: top.complete ? 'Categoria completa' : 'Última espécie em destaque', post: top.done.slice().sort((a, b) => shotTime(b) - shotTime(a))[0] || null }); };
  /* Regras recolhidas: no computador, na altura do quadro de prêmios; no celular, poucas linhas. Abrem ao tocar. */
  const rulesOpen = new Set();
  const fitRules = () => {
    const box = document.querySelector('#eventsBody .ev-rules'); if (!box) return;
    const btn = box.nextElementSibling, grid = box.closest('.ev-detail-grid');
    const prizes = grid && grid.querySelector('.ev-detail-box:not(.ev-rules-box)');
    const twoCols = prizes && prizes.getBoundingClientRect().top === box.closest('.ev-detail-box').getBoundingClientRect().top;
    const prizeH = prizes ? [...prizes.children].filter(x => x.tagName !== 'H5').reduce((h, x) => h + x.getBoundingClientRect().height, 0) : 0;
    const limit = twoCols ? Math.max(140, Math.round(prizeH)) : 120;
    box.style.setProperty('--rules-max', `${limit}px`);
    // o esmaecido do fim usa a mesma cor de fundo do quadro (tema claro ou escuro)
    let el = box, bg = ''; while (el && (!bg || bg === 'rgba(0, 0, 0, 0)' || bg === 'transparent')) { bg = getComputedStyle(el).backgroundColor; el = el.parentElement; }
    box.style.setProperty('--rules-fade', bg && bg !== 'rgba(0, 0, 0, 0)' ? bg : '#fff');
    const long = box.querySelector('.ev-detail-copy').scrollHeight > limit + 24;
    box.classList.toggle('clamp', long); btn.hidden = !long;
  };
  let rulesResize = 0;
  window.addEventListener('resize', () => { clearTimeout(rulesResize); rulesResize = setTimeout(fitRules, 150); });
  const wideComps = window.matchMedia('(min-width:900px)');
  try { wideComps.addEventListener('change', () => renderEvents()); } catch (_) {}
  const competitionsHTML = c => {
    const comps = activeComps(c); if (!comps.length) return '';
    hlEnded = champStatus(c) === 'ended' && !!c.settled;
    let sel = compTab[c.id]; if (!comps.some(k => k.id === sel)) sel = comps[0].id; compTab[c.id] = sel;
    const k = comps.find(x => x.id === sel);
    const bodyOf = k => (k.type === 'species' ? '' : championBanner(c, k.id) + compLeaderHL(c, k)) + (k.type === 'species' ? speciesHTML(c, k) : k.type === 'count' ? countHTML(c, k) : k.type === 'points' ? pointsHTML(c, k) : sizeHTML(c, k));
    const label = x => COMP_TYPES[x.type] && COMP_TYPES[x.type].label !== x.name ? `<small>${COMP_TYPES[x.type].label}</small>` : '';
    // computador e tablet: todas as competições lado a lado (até 3 por linha); o desafio de espécies ocupa a linha inteira
    if (wideComps.matches) {
      const cols = comps.filter(x => x.type !== 'species'), wide = comps.filter(x => x.type === 'species');
      const col = x => `<article class="cmp-col${x.type === 'species' ? ' wide' : ''}"><h6>${label(x)}${esc(x.name)}</h6>${x.desc ? `<p class="cmp-desc">${esc(x.desc)}</p>` : ''}${x.type === 'species' ? '' : prizeLineHTML(c, x.id)}<div class="cmp-body">${bodyOf(x)}</div></article>`;
      return `<section class="ev-comps" aria-label="Competições"><h5>Competições</h5>
        ${cols.length ? `<div class="cmp-grid" style="--cols:${Math.min(3, cols.length)}">${cols.map(col).join('')}</div>` : ''}${wide.map(col).join('')}</section>`;
    }
    const body = bodyOf(k);
    return `<section class="ev-comps" aria-label="Competições"><h5>Competições</h5>
      <div class="cmp-tabs" role="tablist">${comps.map(x => `<button type="button" role="tab" data-comp-tab="${esc(x.id)}" data-champ="${esc(c.id)}" aria-selected="${x.id === sel}">${COMP_TYPES[x.type] && COMP_TYPES[x.type].label !== x.name ? `<small>${COMP_TYPES[x.type].label}</small>` : ''}${esc(x.name)}</button>`).join('')}</div>
      ${k.desc ? `<p class="cmp-desc">${esc(k.desc)}</p>` : ''}${k.type === 'species' ? '' : prizeLineHTML(c, k.id)}<div class="cmp-body">${body}</div></section>`;
  };
  const metaRuleNoteHTML = c => c.metaRule ? `<p class="ev-meta-rule">Valem as fotos tiradas e publicadas entre <b>${fmtDT(c.start)}</b> e <b>${fmtDT(c.end - 60000)}</b>. O horário da foto é o registrado na própria imagem; publicações depois do encerramento não contam. Fotos sem dados da câmera não contam no campeonato.</p>` : '';

  /* ----- Administração: construtor de competições (dentro do formulário do campeonato) ----- */
  let draft = null; // { metaRule, locked, competitions, speciesIndex }
  const clone = v => JSON.parse(JSON.stringify(v));
  const normTxt = s => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();
  const findComp = id => draft.competitions.find(k => k.id === id);
  const indexOwner = sp => draft.speciesIndex[sp] || '';
  const ownerLabel = key => { const [kid, cid] = key.split(':'); const k = findComp(kid), cat = k && (k.categories || []).find(x => x.id === cid); return k && cat ? `${cat.name} (${k.name})` : 'outra categoria'; };
  const newComp = type => ({ id: uid(), type, name: COMP_TYPES[type].label, desc: '', active: true, ...(type === 'species' ? { overall: true, categories: [newCat(0)] } : {}), ...(type === 'biggest' || type === 'smallest' ? { species: [] } : {}) });
  function newCat(i) { return { id: uid(), name: '', desc: '', color: CAT_COLORS[i % CAT_COLORS.length], icon: '', active: true }; }
  const chip = (sp, removeAttrs, locked) => `<span class="cb-chip">${esc(speciesName(sp))}${locked ? '' : `<button type="button" ${removeAttrs} aria-label="Remover ${esc(speciesName(sp))}">×</button>`}</span>`;
  const pickerHTML = (attrs, placeholder) => `<div class="cb-pick"><input type="text" ${attrs} placeholder="${placeholder}" autocomplete="off" autocapitalize="off" spellcheck="false"><ul class="cb-pick-list" hidden></ul></div>`;
  const prizeArr = (k, pz) => {
    const target = pz === 'overall' ? null : pz ? (k.categories || []).find(x => x.id === pz) : k; const f = pz === 'overall' ? 'overallPrizes' : 'prizes';
    const o = target || k; if (!Array.isArray(o[f]) || !o[f].length) o[f] = ['']; return o[f];
  };
  const prizeEditorHTML = (k, pz, title) => {
    const arr = prizeArr(k, pz), at = `data-comp="${esc(k.id)}" data-pz="${esc(pz)}"`;
    return `<div class="cb-prizes"><b>Prêmios${title ? ` · ${esc(title)}` : ''}</b>${arr.map((v, i) => `<div class="cb-prize-row"><span class="cb-pos">${i + 1}º</span>
        <input type="text" maxlength="120" data-prize="${i}" ${at} value="${esc(v)}" placeholder="${i ? `Prêmio do ${i + 1}º lugar (opcional)` : 'Prêmio do 1º lugar (obrigatório)'}" aria-label="Prêmio do ${i + 1}º lugar">
        ${i && i === arr.length - 1 ? `<button class="btn btn-ghost cb-del" type="button" data-act="rm-prize" ${at}>Remover</button>` : ''}</div>`).join('')}
      ${arr.length < PRIZE_PLACES ? `<button class="btn btn-ghost cb-prize-add" type="button" data-act="add-prize" ${at}>Adicionar prêmio do ${arr.length + 1}º lugar</button>` : ''}</div>`;
  };
  // com competições, os prêmios ficam em cada competição: o campo de prêmios gerais some
  const syncGeneralPrizes = () => { const f = $('chPrizes') && $('chPrizes').closest('.field'); if (f) f.style.display = draftHasComps() ? 'none' : ''; };
  const draftHasComps = () => !!(draft && draft.metaRule && draft.competitions.some(k => k.active !== false));
  const renderBuilder = () => {
    const root = $('chCompsRoot'); if (!root || !draft) return;
    syncGeneralPrizes();
    if (!draft.metaRule) { root.innerHTML = '<div class="cb"><h5>Configuração das competições</h5><p class="hint">Este campeonato foi criado antes das competições e do horário pela foto. Ele continua com a regra antiga (data da publicação) e só com o ranking de pontos.</p></div>'; return; }
    const L = draft.locked;
    const compHTML = k => {
      const t = COMP_TYPES[k.type];
      let body = '';
      if (k.type === 'biggest' || k.type === 'smallest') {
        body = `<div class="field"><label>Espécies válidas <span class="muted">(opcional · vazio = qualquer espécie)</span></label>
          <div class="cb-chips">${(k.species || []).map(sp => chip(sp, `data-act="rm-filter" data-comp="${esc(k.id)}" data-sp="${esc(sp)}"`, L)).join('') || '<span class="muted">Qualquer espécie</span>'}</div>
          ${L ? '' : pickerHTML(`data-pick="filter" data-comp="${esc(k.id)}"`, 'Buscar espécie para limitar')}</div>`;
      } else if (k.type === 'species') {
        body = `<label class="cb-check"><input type="checkbox" data-f="overall" data-comp="${esc(k.id)}" ${k.overall ? 'checked' : ''} ${L ? 'disabled' : ''}> Ranking geral (soma de todas as categorias)</label>
          <div class="cb-cats">${(k.categories || []).map((cat, i) => {
            const sps = catSpecies(draft, k, cat);
            return `<div class="cb-cat" data-cat="${esc(cat.id)}" style="--cat:${esc(cat.color)}">
              <div class="cb-cat-row">
                <input type="color" data-f="color" data-comp="${esc(k.id)}" data-cat="${esc(cat.id)}" value="${esc(cat.color)}" aria-label="Cor da categoria" ${L ? 'disabled' : ''}>
                <input class="cb-icon" type="text" maxlength="2" data-f="icon" data-comp="${esc(k.id)}" data-cat="${esc(cat.id)}" value="${esc(cat.icon || '')}" placeholder="🐟" aria-label="Ícone (opcional)">
                <input class="cb-name" type="text" maxlength="40" data-f="name" data-comp="${esc(k.id)}" data-cat="${esc(cat.id)}" value="${esc(cat.name)}" placeholder="Nome da categoria (ex.: Água salgada)" aria-label="Nome da categoria">
                <label class="cb-check"><input type="checkbox" data-f="active" data-comp="${esc(k.id)}" data-cat="${esc(cat.id)}" ${cat.active !== false ? 'checked' : ''} ${L ? 'disabled' : ''}> Ativa</label>
                ${L ? '' : `<button class="btn btn-ghost cb-del" type="button" data-act="del-cat" data-comp="${esc(k.id)}" data-cat="${esc(cat.id)}" aria-label="Excluir categoria">Excluir</button>`}
              </div>
              <input type="text" maxlength="140" data-f="desc" data-comp="${esc(k.id)}" data-cat="${esc(cat.id)}" value="${esc(cat.desc || '')}" placeholder="Descrição (opcional)" aria-label="Descrição da categoria">
              <div class="cb-sp-head"><b>Espécies obrigatórias</b><span class="cb-count">${sps.length} ${sps.length === 1 ? 'espécie' : 'espécies'}</span></div>
              <div class="cb-chips">${sps.map(sp => chip(sp, `data-act="rm-sp" data-sp="${esc(sp)}"`, L)).join('') || '<span class="muted">Nenhuma espécie escolhida</span>'}</div>
              ${L ? '' : pickerHTML(`data-pick="cat" data-comp="${esc(k.id)}" data-cat="${esc(cat.id)}"`, 'Buscar espécie no catálogo')}
              ${prizeEditorHTML(k, cat.id, cat.name || 'categoria')}
            </div>`; }).join('')}</div>
          ${k.overall ? prizeEditorHTML(k, 'overall', 'Ranking geral') : ''}
          ${L ? '' : `<button class="btn btn-ghost" type="button" data-act="add-cat" data-comp="${esc(k.id)}">Adicionar categoria</button>`}`;
      }
      return `<article class="cb-comp" data-comp="${esc(k.id)}">
        <header><span class="cb-type">${t.label}</span><label class="cb-check"><input type="checkbox" data-f="active" data-comp="${esc(k.id)}" ${k.active !== false ? 'checked' : ''} ${L ? 'disabled' : ''}> Ativa</label>
          ${L ? '' : `<button class="btn btn-ghost cb-del" type="button" data-act="del-comp" data-comp="${esc(k.id)}">Remover</button>`}</header>
        <p class="hint">${t.hint}</p>
        <div class="uf-grid"><div class="field"><label>Nome</label><input type="text" maxlength="60" data-f="name" data-comp="${esc(k.id)}" value="${esc(k.name)}"></div>
          <div class="field"><label>Descrição <span class="muted">(opcional)</span></label><input type="text" maxlength="200" data-f="desc" data-comp="${esc(k.id)}" value="${esc(k.desc || '')}"></div></div>
        ${body}${k.type === 'species' ? '' : prizeEditorHTML(k, '', '')}</article>`;
    };
    root.innerHTML = `<div class="cb"><h5>Configuração das competições</h5>
      <p class="hint">Sem competições, o campeonato funciona como antes: o 1º em pontos é o campeão. Com competições, cada uma tem o próprio campeão. A espécie vem da própria publicação; o participante não escolhe nada a mais.${L ? ' <b>O campeonato já começou: só nomes e descrições podem ser alterados.</b>' : ''}</p>
      <div class="cb-list">${draft.competitions.map(compHTML).join('') || '<p class="muted">Nenhuma competição adicional.</p>'}</div>
      ${L ? '' : `<div class="cb-add"><span>Adicionar competição:</span>${Object.entries(COMP_TYPES).map(([type, x]) => `<button class="btn btn-ghost" type="button" data-act="add-comp" data-type="${type}">${x.label}</button>`).join('')}</div>`}
      <p class="hint cb-champions-note">Cada competição tem o seu campeão (nas categorias do desafio, um por categoria e, se houver, o líder do ranking geral). Todos recebem +1 insígnia, entram em Campeões e aparecem no slide de campeões. Para ter também campeão por pontuação, adicione a competição "Maior pontuação".</p></div></div>`;
  };
  const showPickList = input => {
    const list = input.nextElementSibling, q = normTxt(input.value), k = findComp(input.dataset.comp); if (!k) return;
    if (!q) { list.hidden = true; list.innerHTML = ''; return; }
    const mineKey = input.dataset.pick === 'cat' ? `${k.id}:${input.dataset.cat}` : '';
    const items = getSpecies().filter(s => normTxt(s.name).includes(q) || normTxt(s.sci).includes(q)).slice(0, 8).map(s => {
      const owner = mineKey ? indexOwner(s.id) : '', taken = mineKey && owner && owner !== mineKey, chosen = mineKey ? owner === mineKey : (k.species || []).includes(s.id);
      return `<li><button type="button" data-add-sp="${esc(s.id)}" ${taken || chosen ? 'disabled' : ''}>${esc(s.name)}${taken ? `<small>já está em ${esc(ownerLabel(owner))}</small>` : chosen ? '<small>já escolhida</small>' : s.sci ? `<small>${esc(s.sci)}</small>` : ''}</button></li>`;
    });
    list.innerHTML = items.join('') || '<li class="muted">Nenhuma espécie encontrada</li>'; list.hidden = false;
  };
  const bindBuilder = () => {
    const root = $('chCompsRoot');
    root.addEventListener('input', e => {
      const el = e.target; if (!draft) return;
      if (el.matches('[data-pick]')) { showPickList(el); return; }
      if (el.dataset.prize != null) { const k = findComp(el.dataset.comp); if (k) prizeArr(k, el.dataset.pz)[Number(el.dataset.prize)] = el.value; return; }
      const k = el.dataset.comp && findComp(el.dataset.comp), f = el.dataset.f; if (!k || !f || el.type === 'checkbox') return;
      const target = el.dataset.cat ? (k.categories || []).find(x => x.id === el.dataset.cat) : k; if (!target) return;
      target[f] = el.value;
      if (f === 'color') el.closest('.cb-cat').style.setProperty('--cat', el.value);
    });
    root.addEventListener('change', e => {
      const el = e.target; if (!draft) return;
      if (el.type !== 'checkbox' || draft.locked) return;
      const k = findComp(el.dataset.comp); if (!k) return;
      const target = el.dataset.cat ? (k.categories || []).find(x => x.id === el.dataset.cat) : k;
      if (target) { target[el.dataset.f] = el.checked; if (el.dataset.f === 'name' || el.dataset.f === 'overall' || el.dataset.f === 'active') renderBuilder(); }
    });
    root.addEventListener('click', e => {
      if (!draft) return;
      // prêmios podem ser ajustados mesmo depois do início
      const pb = e.target.closest('[data-act="add-prize"],[data-act="rm-prize"]');
      if (pb) {
        const k = findComp(pb.dataset.comp); if (!k) return; const arr = prizeArr(k, pb.dataset.pz);
        if (pb.dataset.act === 'add-prize' && arr.length < PRIZE_PLACES) arr.push(''); else if (pb.dataset.act === 'rm-prize' && arr.length > 1) arr.pop();
        renderBuilder(); if (pb.dataset.act === 'add-prize') { const inp = $('chCompsRoot').querySelector(`[data-prize="${arr.length - 1}"][data-comp="${k.id}"][data-pz="${pb.dataset.pz}"]`); if (inp) inp.focus(); }
        return;
      }
      if (draft.locked) return;
      const add = e.target.closest('[data-add-sp]');
      if (add) {
        const input = add.closest('.cb-pick').querySelector('input'), k = findComp(input.dataset.comp), sp = add.dataset.addSp; if (!k) return;
        if (input.dataset.pick === 'cat') { const key = `${k.id}:${input.dataset.cat}`; if (indexOwner(sp) && indexOwner(sp) !== key) return; draft.speciesIndex[sp] = key; }
        else { k.species = [...new Set([...(k.species || []), sp])]; }
        const keep = input.value, sel = `[data-pick="${input.dataset.pick}"][data-comp="${input.dataset.comp}"]${input.dataset.cat ? `[data-cat="${input.dataset.cat}"]` : ''}`;
        renderBuilder(); const again = $('chCompsRoot').querySelector(sel); if (again) { again.value = keep; again.focus(); showPickList(again); }
        return;
      }
      const b = e.target.closest('[data-act]'); if (!b) return;
      const k = b.dataset.comp && findComp(b.dataset.comp);
      switch (b.dataset.act) {
        case 'add-comp': draft.competitions.push(newComp(b.dataset.type)); break;
        case 'del-comp': draft.competitions = draft.competitions.filter(x => x !== k); Object.keys(draft.speciesIndex).forEach(sp => { if (draft.speciesIndex[sp].startsWith(`${k.id}:`)) delete draft.speciesIndex[sp]; }); break;
        case 'add-cat': k.categories = [...(k.categories || []), newCat((k.categories || []).length)]; break;
        case 'del-cat': k.categories = (k.categories || []).filter(x => x.id !== b.dataset.cat); Object.keys(draft.speciesIndex).forEach(sp => { if (draft.speciesIndex[sp] === `${k.id}:${b.dataset.cat}`) delete draft.speciesIndex[sp]; }); break;
        case 'rm-sp': delete draft.speciesIndex[b.dataset.sp]; break;
        case 'rm-filter': k.species = (k.species || []).filter(x => x !== b.dataset.sp); break;
        default: return;
      }
      renderBuilder();
    });
    document.addEventListener('click', e => { if (!e.target.closest('.cb-pick')) $('chCompsRoot').querySelectorAll('.cb-pick-list').forEach(l => { l.hidden = true; }); });
    // a lista de sugestões fica aberta enquanto se escolhe (várias espécies seguidas) e fecha ao sair do campo
    root.addEventListener('mousedown', e => { if (e.target.closest('.cb-pick-list')) e.preventDefault(); });
    root.addEventListener('focusout', e => { const el = e.target; if (el.matches && el.matches('[data-pick]')) setTimeout(() => { if (document.activeElement !== el && el.nextElementSibling) el.nextElementSibling.hidden = true; }, 120); });
    root.addEventListener('keydown', e => { if (e.key === 'Escape' && e.target.matches('[data-pick]')) { e.target.nextElementSibling.hidden = true; e.stopPropagation(); } });
  };
  // valida e devolve a configuração para gravar (ou uma mensagem de erro)
  const readBuilder = () => {
    if (!draft || !draft.metaRule) return { ok: true, data: null };
    // prêmios: 1º obrigatório nas competições/categorias ativas; sem lugar vazio entre os preenchidos
    const fixPrizes = (o, f, need, label) => {
      const a = (Array.isArray(o[f]) ? o[f] : []).map(x => String(x || '').trim()); while (a.length && !a[a.length - 1]) a.pop();
      if (need && !a[0]) return `Informe o prêmio do 1º lugar em "${label}".`;
      const gap = a.findIndex(x => !x); if (gap >= 0) return `Preencha o prêmio do ${gap + 1}º lugar em "${label}" ou remova-o.`;
      o[f] = a.slice(0, PRIZE_PLACES); return '';
    };
    for (const k of draft.competitions) {
      k.name = String(k.name || '').trim(); k.desc = String(k.desc || '').trim();
      if (!k.name) return { error: 'Dê um nome a cada competição.' };
      const on = k.active !== false;
      if (k.type === 'species') {
        for (const cat of k.categories || []) { const m = fixPrizes(cat, 'prizes', on && cat.active !== false, `${k.name} · ${String(cat.name || '').trim() || 'categoria'}`); if (m) return { error: m }; }
        const m = fixPrizes(k, 'overallPrizes', on && !!k.overall, `${k.name} · Ranking geral`); if (m) return { error: m };
        delete k.prizes;
      } else { const m = fixPrizes(k, 'prizes', on, k.name); if (m) return { error: m }; }
      if (k.type === 'species') {
        for (const cat of k.categories || []) { cat.name = String(cat.name || '').trim(); cat.desc = String(cat.desc || '').trim(); cat.icon = String(cat.icon || '').trim().slice(0, 2); if (!cat.name) return { error: `Dê um nome a cada categoria de "${k.name}".` }; }
        if (k.active !== false && !activeCats(k).some(cat => catSpecies(draft, k, cat).length)) return { error: `"${k.name}" precisa de ao menos uma categoria ativa com espécies.` };
        const names = (k.categories || []).map(x => normTxt(x.name)); if (new Set(names).size !== names.length) return { error: `Há categorias com o mesmo nome em "${k.name}".` };
      }
    }
    // a mesma espécie nunca fica em duas categorias: cada espécie tem um único destino no mapa
    const valid = new Set(draft.competitions.flatMap(k => (k.categories || []).map(cat => `${k.id}:${cat.id}`)));
    const speciesIndex = Object.fromEntries(Object.entries(draft.speciesIndex).filter(([, v]) => valid.has(v)));
    return { ok: true, data: { competitions: clone(draft.competitions), speciesIndex } };
  };

  /* ----- estilos do módulo (injetados uma vez, só quando o módulo carrega) ----- */
  if (!document.getElementById('champModCSS')) {
    const st = document.createElement('style'); st.id = 'champModCSS';
    st.textContent = `
/* nada na página do campeonato pode alargar a tela (abas e tabela rolam por dentro) */
.ev-hero,.ev-hero>*,.ev-comps,.ev-comps>*,.cmp-body,.cmp-body>*,.ev-detail-grid>*{min-width:0;max-width:100%}
.cmp-tabs,.cmp-table-wrap{max-width:100%}
.ev-meta-rule{margin:14px 0 0;padding:10px 12px;border-left:3px solid var(--accent);background:var(--ds-soft,var(--surface-2));font-size:.86rem;line-height:1.5}
.ev-comps{margin-top:18px;padding-top:16px;border-top:1px solid var(--ds-line,var(--line))}
.ev-comps>h5{margin:0 0 10px;font-size:1.05rem}
.cmp-tabs{display:flex;gap:6px;overflow-x:auto;padding-bottom:4px;scrollbar-width:thin}
.cmp-tabs button{flex:none;display:grid;text-align:left;gap:1px;padding:8px 12px;border:1px solid var(--ds-line,var(--line));border-radius:var(--ds-radius,6px);background:var(--surface);color:var(--ink);font:inherit;font-weight:700;cursor:pointer}
.cmp-tabs button small{font-weight:600;font-size:.7rem;color:var(--muted);text-transform:uppercase;letter-spacing:.03em}
.cmp-tabs button[aria-selected="true"]{border-color:var(--accent);box-shadow:inset 0 -2px 0 var(--accent)}
.cmp-desc,.cmp-cat-desc{margin:10px 0 0;font-size:.9rem}
.ev-rules.clamp:not(.open){position:relative;max-height:var(--rules-max,140px);overflow:hidden}
.ev-rules.clamp:not(.open)::after{content:"";position:absolute;left:0;right:0;bottom:0;height:56px;background:linear-gradient(to bottom,transparent,var(--rules-fade,#fff));pointer-events:none}
.ev-rules-toggle{margin-top:8px;padding:6px 0;border:0;background:none;color:var(--accent);font:inherit;font-weight:700;cursor:pointer}
.ev-rules-toggle:hover{text-decoration:underline}
.ev-rules-toggle:focus-visible{outline:2px solid var(--accent);outline-offset:2px;border-radius:4px}
.cmp-prizes{display:flex;gap:8px;align-items:flex-start;margin:10px 0 0;padding:8px 10px;border-radius:var(--ds-radius,6px);background:color-mix(in srgb,#f7c81e 14%,transparent);border:1px solid color-mix(in srgb,#f7c81e 45%,transparent);font-size:.86rem}
.cmp-prizes ol{list-style:none;margin:0;padding:0;display:grid;gap:2px;min-width:0}
.cmp-prizes li{overflow-wrap:anywhere}.cmp-prizes b{color:#9a6a00}
.ev-prize-groups{display:grid;gap:12px}
.ev-prize-group{padding:10px 12px;border:1px solid var(--ds-line,var(--line));border-radius:var(--ds-radius,6px);background:var(--ds-soft,var(--surface-2))}
.ev-prize-group>b{display:block;font-size:.8rem;text-transform:uppercase;letter-spacing:.03em;margin-bottom:6px}
.ev-prize-group ol{list-style:none;margin:0;padding:0;display:grid;gap:4px}
.ev-prize-group li{display:flex;gap:8px}.ev-prize-group .pz-pos{font-weight:800;color:#9a6a00;min-width:24px}
.cb-prizes{display:grid;gap:6px;margin-top:10px;padding:10px;border:1px dashed color-mix(in srgb,#f7c81e 70%,var(--line));border-radius:var(--ds-radius,6px);background:color-mix(in srgb,#f7c81e 7%,transparent)}
.cb-prize-row{display:flex;align-items:center;gap:8px}
.cb-prize-row .cb-pos{min-width:26px;font-weight:800;color:#9a6a00}
.cb-prize-row input{flex:1 1 auto;min-width:0;padding:8px 10px;border:1px solid var(--line);border-radius:var(--radius-sm,4px);background:var(--bg);color:var(--ink);font:inherit;outline:none}
.cb-prize-row input:focus{border-color:var(--accent);box-shadow:0 0 0 3px color-mix(in srgb,var(--accent) 18%,transparent)}
.cb-prize-add{justify-self:start;max-width:100%;white-space:normal;text-align:left}
.cb-prizes{grid-template-columns:minmax(0,1fr);min-width:0}.cb-prizes>b{overflow-wrap:anywhere}
.cmp-note{margin:10px 0;font-size:.82rem}
.cmp-body{margin-top:6px}
.cmp-cats{display:flex;gap:6px;flex-wrap:wrap;margin-top:10px}
.cmp-cats button{display:inline-flex;align-items:center;gap:6px;padding:6px 12px;border:1px solid var(--ds-line,var(--line));border-radius:999px;background:var(--surface);color:var(--ink);font:inherit;font-size:.86rem;font-weight:600;cursor:pointer}
.cmp-cats button[aria-selected="true"]{background:var(--accent);border-color:var(--accent);color:#fff}
.cmp-cat-dot{display:inline-grid;place-items:center;min-width:18px;height:18px;padding:0 3px;border-radius:999px;background:var(--cat);color:#fff;font-size:.7rem;line-height:1}
.cmp-list{list-style:none;margin:0;padding:0;border-top:1px solid var(--ds-line,var(--line))}
.cmp-list>li{display:flex;align-items:center;gap:10px;padding:9px 2px;border-bottom:1px solid var(--ds-line,var(--line))}
.cmp-list>li.lead .ev-rank-pos{background:#f6c445;color:#1c1300}
.cmp-list .grow{flex:1;min-width:0;display:grid}
.cmp-list .grow small{color:var(--muted);font-size:.78rem}
.cmp-val{font-weight:800;white-space:nowrap}
.cmp-thumb{flex:none;width:44px;height:55px;padding:0;border:0;border-radius:4px;overflow:hidden;background:var(--ds-soft,#eee);cursor:pointer}
.cmp-thumb img{width:100%;height:100%;object-fit:cover;display:block}
.cmp-sp>li{display:block;padding:0}
.cmp-sp details>summary{display:flex;align-items:center;gap:10px;padding:9px 2px;cursor:pointer;list-style:none}
.cmp-sp details>summary::-webkit-details-marker{display:none}
.cmp-sp details[open]>summary{background:var(--ds-soft,transparent)}
.cmp-bar{flex:none;width:72px;height:6px;border-radius:999px;background:color-mix(in srgb,var(--ink) 10%,transparent);overflow:hidden}
.cmp-bar i{display:block;height:100%;background:linear-gradient(90deg,#f2101e,#f7c81e,#00b2dc)}
.cmp-pct{flex:none;width:38px;text-align:right;font-size:.78rem;font-weight:700}
.cmp-check{list-style:none;margin:0;padding:4px 0 10px 40px;display:grid;gap:2px}
.cmp-check li{display:flex;align-items:center;gap:8px;font-size:.86rem}
.cmp-check li .grow{display:grid;flex:1;min-width:0}
.cmp-check li small{color:var(--muted);font-size:.74rem}
.cmp-check li.pending{color:var(--muted)}
.cmp-ok{flex:none;width:18px;text-align:center;font-weight:800}
.cmp-check li.done .cmp-ok{color:#16a34a}
.cmp-mine{margin:10px 0 14px;padding:10px 12px;border:1px solid color-mix(in srgb,var(--accent) 40%,transparent);border-radius:var(--ds-radius,6px)}
.cmp-mine-head{display:flex;align-items:center;gap:10px}
.cmp-mine-head span:nth-child(2){margin-left:auto;font-weight:700}
.cmp-mine .cmp-check{padding-left:0}
.cmp-champion{display:flex;align-items:center;gap:10px;margin:12px 0 0;padding:10px 12px;border-radius:var(--ds-radius,6px);background:color-mix(in srgb,#f6c445 22%,var(--surface))}
.cmp-champion span:first-child{font-size:1.3rem}
.cmp-champion span:last-child{display:grid}.cmp-champion small{color:var(--muted)}
.cmp-table-wrap{overflow-x:auto}
.cmp-table{width:100%;border-collapse:collapse;font-size:.88rem}
.cmp-table th,.cmp-table td{padding:8px 6px;border-bottom:1px solid var(--ds-line,var(--line));text-align:center;white-space:nowrap}
.cmp-table th:nth-child(2),.cmp-table td:nth-child(2){text-align:left}
.cmp-table th{font-size:.74rem;color:var(--muted);font-weight:700}
.cmp-table tr.me td{background:var(--ds-soft,transparent)}
.cmp-hl{position:relative;display:grid;grid-template-columns:auto minmax(0,1fr) auto;align-items:center;gap:14px;margin:12px 0 14px;padding:12px 14px;border-radius:12px;overflow:hidden;
  background:linear-gradient(120deg,color-mix(in srgb,#f2101e 10%,var(--surface)),color-mix(in srgb,#f7c81e 16%,var(--surface)) 45%,color-mix(in srgb,#00b2dc 14%,var(--surface)))}
.cmp-hl::after{content:"";position:absolute;inset:auto -20% -60% auto;width:180px;height:180px;border-radius:50%;background:radial-gradient(circle,color-mix(in srgb,#f7c81e 30%,transparent),transparent 70%);pointer-events:none}
.cmp-hl-card{--hl:.3;width:calc(320px * var(--hl));height:calc(447px * var(--hl));cursor:pointer}
.cmp-hl-card .tcard{position:relative;width:320px;max-width:none;margin:0;zoom:var(--hl);transform:rotate(-4deg)}
.cmp-hl-info{position:relative;z-index:1;display:grid;gap:2px;min-width:0}
.cmp-hl-tag{justify-self:start;padding:2px 9px;border-radius:999px;background:#f6c445;color:#1c1300;font-size:.72rem;font-weight:800;letter-spacing:.02em}
.cmp-hl-name{font-size:1.05rem;line-height:1.2;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.cmp-hl-value{font-size:1.55rem;font-weight:900;line-height:1.1;letter-spacing:-.01em;background:linear-gradient(90deg,#e0532b,#b7791f 50%,#0a7ea4);-webkit-background-clip:text;background-clip:text;color:transparent}
.cmp-hl-info small{color:var(--muted);font-size:.76rem}
.cmp-hl-photo{position:relative;z-index:1;width:92px;aspect-ratio:4/5;padding:0;border:3px solid #fff;border-radius:10px;overflow:hidden;background:var(--ds-soft,#eee);box-shadow:0 8px 20px rgba(8,30,45,.22);transform:rotate(4deg);cursor:pointer;transition:transform .2s}
.cmp-hl-photo:hover{transform:rotate(0) scale(1.04)}
.cmp-hl-photo img{width:100%;height:100%;object-fit:cover;display:block}
.cmp-hl-photo span{position:absolute;left:0;right:0;bottom:0;padding:10px 4px 3px;background:linear-gradient(transparent,rgba(0,0,0,.65));color:#fff;font-size:.62rem;font-weight:700;text-align:center;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.cmp-hl.empty{grid-template-columns:auto minmax(0,1fr);gap:10px;padding:10px 12px;background:var(--ds-soft,var(--surface-2));border:1px dashed var(--ds-line,var(--line));text-align:left}
.cmp-hl.empty::after{display:none}
.cmp-hl.empty>span:last-child{display:grid;justify-items:start}.cmp-hl.empty b{font-size:.92rem}.cmp-hl.empty small{color:var(--muted);font-size:.78rem}
.cmp-hl-wait{font-size:1.3rem;line-height:1}
/* a seção de competições ocupa a largura toda do evento (o .ev-hero alinha os filhos pelo conteúdo) */
.ev-hero>.ev-comps,.ev-hero>.ev-meta-rule{justify-self:stretch;width:100%}
.cmp-hl.empty{justify-content:start;justify-items:start}.cmp-hl.empty>.cmp-hl-wait{justify-self:start}
/* competições lado a lado (computador e tablet) */
.cmp-grid{display:grid;grid-template-columns:repeat(var(--cols,3),minmax(0,1fr));gap:18px;align-items:start}
.cmp-col{min-width:0;padding:12px 14px 6px;border:1px solid var(--ds-line,var(--line));border-radius:var(--ds-radius,6px);background:var(--surface)}
.cmp-col.wide{margin-top:18px}
.cmp-col h6{display:grid;margin:0 0 4px;font-size:1rem}
.cmp-col h6 small{font-size:.7rem;font-weight:700;color:var(--muted);text-transform:uppercase;letter-spacing:.03em}
.cmp-col .cmp-desc{margin:2px 0 0;font-size:.84rem}
.cmp-col .cmp-hl{gap:10px;padding:10px}
.cmp-col .cmp-hl-card{--hl:.22}
.cmp-col .cmp-hl-photo{width:64px;border-width:2px}
.cmp-col .cmp-hl-value{font-size:1.2rem}
.cmp-col .cmp-hl-name{font-size:.92rem}
.cmp-col .cmp-list>li{gap:8px}
.cmp-col .cmp-thumb{width:36px;height:45px}

.cmp-hl.is-new .cmp-hl-tag{background:linear-gradient(90deg,#f2101e,#f7c81e);color:#fff}
@media (max-width:720px){.cmp-hl{gap:10px;padding:10px}.cmp-hl-card{--hl:.24}.cmp-hl-photo{width:70px}.cmp-hl-value{font-size:1.25rem}.cmp-hl-name{font-size:.95rem}}
.cb{display:grid;gap:12px;padding-top:12px;border-top:1px solid var(--ds-line,var(--line))}
.cb h5{margin:0}
.cb .hint{margin:0}
.cb-list{display:grid;gap:12px}
.cb-comp{display:grid;gap:10px;padding:12px;border:1px solid var(--ds-line,var(--line));border-left:3px solid var(--accent);border-radius:var(--ds-radius,6px)}
.cb-comp header{display:flex;align-items:center;gap:10px;flex-wrap:wrap}
.cb-type{font-weight:800}
.cb-comp header .cb-check{margin-left:auto}
.cb-check{display:inline-flex;align-items:center;gap:6px;font-size:.88rem;font-weight:600;cursor:pointer}
.cb-del{color:#b42318}
.cb-cats{display:grid;gap:10px}
.cb-cat{display:grid;gap:8px;padding:10px;border-radius:var(--ds-radius,6px);border:1px solid var(--ds-line,var(--line));border-top:3px solid var(--cat)}
.cb-cat-row{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.cb-cat input[type=text],.cb-pick input{padding:8px 10px;border:1px solid var(--line);border-radius:var(--radius-sm,4px);background:var(--bg);color:var(--ink);font:inherit;outline:none;min-width:0}
.cb-cat input[type=text]:focus,.cb-pick input:focus{border-color:var(--accent);box-shadow:0 0 0 3px color-mix(in srgb,var(--accent) 18%,transparent)}
.cb-cat input[type=color]{border:1px solid var(--line);background:var(--bg)}
.cb-cat-row input[type=color]{width:38px;height:34px;padding:2px;border-radius:6px}
.cb-cat-row .cb-icon{width:48px;text-align:center}
.cb-cat-row .cb-name{flex:1 1 180px;min-width:0}
.cb-sp-head{display:flex;justify-content:space-between;font-size:.86rem}
.cb-count{color:var(--muted)}
.cb-chips{display:flex;flex-wrap:wrap;gap:6px}
.cb-chip{display:inline-flex;align-items:center;gap:4px;padding:3px 4px 3px 10px;border-radius:999px;background:var(--ds-soft,var(--surface-2));font-size:.84rem;font-weight:600}
.cb-chip button{width:22px;height:22px;border:0;border-radius:999px;background:transparent;color:var(--muted);font-size:1rem;line-height:1;cursor:pointer}
.cb-chip button:hover{background:color-mix(in srgb,#b42318 14%,transparent);color:#b42318}
.cb-pick{position:relative}
.cb-pick input{width:100%}
.cb-pick-list{position:absolute;left:0;right:0;top:calc(100% + 4px);z-index:30;list-style:none;margin:0;padding:4px;max-height:260px;overflow:auto;background:var(--surface);border:1px solid var(--ds-line,var(--line));border-radius:var(--ds-radius,6px);box-shadow:0 12px 28px rgba(8,30,45,.16)}
.cb-pick-list button{display:grid;width:100%;padding:7px 10px;border:0;border-radius:4px;background:none;color:var(--ink);font:inherit;text-align:left;cursor:pointer}
.cb-pick-list button:hover:not(:disabled){background:var(--ds-soft,var(--surface-2))}
.cb-pick-list button:disabled{opacity:.55;cursor:default}
.cb-pick-list small{color:var(--muted);font-size:.74rem}
.cb-pick-list .muted{padding:7px 10px}
.cb-add{display:flex;flex-wrap:wrap;align-items:center;gap:8px}
.cb-add>span{font-weight:700;font-size:.9rem}
.cb-champion select{max-width:100%}
@media (max-width:720px){.cmp-bar{width:48px}.cmp-check{padding-left:12px}.cb-comp{padding:10px}}
`;
    document.head.appendChild(st);
  }
  bindBuilder();

  /* ===== Campeonatos: aba Eventos ===== */
  const STAT = { scheduled: 'Agendado', running: 'Em andamento', ended: 'Encerrado' };
  const registered = (c, user = currentUser()) => Array.isArray(c.registrations) && c.registrations.includes(user);
  const pendingRegistration = (c, user = currentUser()) => (Array.isArray(c.registrationRequests) ? c.registrationRequests : []).find(r => r.user === user) || null;
  const lastRegistrationDecision = (c, user = currentUser()) => (Array.isArray(c.registrationHistory) ? c.registrationHistory : []).filter(r => r.user === user).sort((a, b) => (b.reviewed || 0) - (a.reviewed || 0))[0] || null;
  const canAccessEvent = (c, user = currentUser()) => registered(c, user) || isAdmin();
  const eventTitleControl = c => canAccessEvent(c)
    ? `<button class="ev-open-title" type="button" data-open-event="${esc(c.id)}">${esc(c.name)}</button>`
    : `<span class="ev-open-title ev-locked-title" title="Disponível após aprovação da inscrição">${esc(c.name)}</span>`;
  const registrationOpen = c => Number.isFinite(c.registrationStart) && Number.isFinite(c.registrationEnd) && Date.now() >= c.registrationStart && Date.now() < c.registrationEnd && champStatus(c) === 'scheduled';
  const regRange = c => Number.isFinite(c.registrationStart) && Number.isFinite(c.registrationEnd)
    ? `${fmtDay(c.registrationStart)} a ${fmtDay(c.registrationEnd - 1)}` : 'Período de inscrição não definido';
  let selectedEventId = null;
  const eventBannerHTML = (c, cls = 'ev-banner') => champBanners[c.id]
    ? `<img class="${cls}" src="${champBanners[c.id]}" alt="Banner de ${esc(c.name)}">`
    : `<div class="${cls} ev-banner-missing" role="img" aria-label="Banner de ${esc(c.name)}">Banner pendente de atualização</div>`;
  const eventDetailHTML = c => {
    const st = champStatus(c), joined = registered(c), rows = champRankRows(c), roster = Array.isArray(c.registrations) ? c.registrations : null;
    const prizes = Array.isArray(c.prizes) ? c.prizes : c.prize ? [{ title: '', description: c.prize }] : [];
    const pendingJoin = pendingRegistration(c, currentUser());
    const count = roster ? roster.length : 0, canJoin = registrationOpen(c) && !joined && !pendingJoin;
    const status = st === 'running' ? 'Em andamento' : st === 'ended' ? 'Encerrado' : 'Agendado';
    const groups = prizeGroups(c);
    const prizesHTML = groups.length ? `<div class="ev-prize-groups">${groups.map(g => `<div class="ev-prize-group"><b>${esc(g.label)}</b><ol>${g.prizes.map((p, i) => `<li><span class="pz-pos">${i + 1}º</span><span>${esc(p)}</span></li>`).join('')}</ol></div>`).join('')}</div>`
      : prizes.length ? `<ul class="ev-prize-list">${prizes.map(p => `<li>${p.title ? `<b>${esc(p.title)}</b>` : ''}<span>${esc(p.description || p.name || '')}</span></li>`).join('')}</ul>` : '<p class="ev-detail-copy">Prêmios não informados.</p>';
    const rankHTML = rows.length ? `<ol class="ev-rank-list">${rows.map(r => `<li><span class="ev-rank-pos">${r.pos}º</span><span><b>${esc(displayName(r.user))}</b><small>${fmtNum(r.points)} pts · ${r.count} ${r.count === 1 ? 'captura' : 'capturas'}</small></span>${r.user === currentUser() ? '<span class="role-badge">Você</span>' : ''}</li>`).join('')}</ol>` : '<div class="empty-row">O ranking será atualizado com as capturas dos inscritos publicadas durante o campeonato.</div>';
    const joinLabel = joined ? 'Inscrição confirmada' : pendingJoin ? 'Solicitação aguardando aprovação' : registrationOpen(c) ? 'Inscrições abertas' : st === 'running' || st === 'ended' ? 'Inscrições encerradas'
      : !Number.isFinite(c.registrationStart) || !Number.isFinite(c.registrationEnd) ? 'Inscrição não configurada'
      : Date.now() < c.registrationStart ? 'Inscrições ainda não abertas' : 'Inscrições encerradas';
    return `<button class="btn btn-ghost ev-detail-back" type="button" data-events-back>← Voltar para eventos</button>
      <article class="ev-hero">${eventBannerHTML(c, 'ev-detail-banner')}<div class="ev-detail-heading"><span class="req-status ${st === 'running' ? 'approved' : 'pending'}">${status}</span><h4>${esc(c.name)}</h4><p class="ev-detail-meta">${champRange(c)}${c.desc ? ` · ${esc(c.desc)}` : ''}</p></div>
        <div class="ev-registration"><span><b>${joinLabel}${joined ? ' · você está participando' : ''}</b><small>${regRange(c)} · ${count} ${count === 1 ? 'inscrito' : 'inscritos'}</small></span>${canJoin ? `<button class="btn btn-primary" type="button" data-enroll="${esc(c.id)}">Solicitar inscrição</button>` : ''}</div>
        <div class="ev-detail-grid"><section class="ev-detail-box"><h5>Prêmios</h5>${prizesHTML}</section><section class="ev-detail-box ev-rules-box"><h5>Regras</h5>${c.rules ? `<div class="ev-rules${rulesOpen.has(c.id) ? ' open' : ''}" id="evRules-${esc(c.id)}"><p class="ev-detail-copy">${esc(c.rules).replace(/\n/g, '<br>')}</p></div><button class="ev-rules-toggle" type="button" data-rules-toggle="${esc(c.id)}" aria-controls="evRules-${esc(c.id)}" aria-expanded="${rulesOpen.has(c.id)}" hidden>${rulesOpen.has(c.id) ? 'Recolher regras' : 'Ler regras completas'}</button>` : '<p class="ev-detail-copy">Regras não informadas.</p>'}</section>
          ${activeComps(c).length ? '' : `<section class="ev-detail-box"><h5>Ranking</h5>${(hlEnded = st === 'ended' && !!c.settled, pointsLeaderHL(c))}<p class="muted">Publicações dos inscritos aprovados no Social Fish entre ${champRange(c)}.</p>${rankHTML}</section>`}</div>${metaRuleNoteHTML(c)}${competitionsHTML(c)}</article>`;
  };
  const eventSeasonLinkHTML = () => {
    const season = currentRankSeason(), next = rankSchedulePeriods().filter(p => p.enabled && p.start > Date.now()).sort((a, b) => a.start - b.start)[0];
    const period = season.continuous
      ? `Acumulando desde ${season.start ? fmtDay(season.start) : 'o início do histórico'}${next ? ` · próxima temporada: ${esc(next.label)} a partir de ${fmtDay(next.start)}` : ''}`
      : `Período: ${seasonRange(season)}`;
    return `<button class="event-season-link" type="button" data-open-ranking><span><b>${season.continuous ? 'Ranking contínuo' : esc(season.label)}</b><small>${period}</small></span><span class="event-season-cta">Ver ranking →</span></button>`;
  };
  const renderEvents = () => {
    const list = getChamps().sort((a, b) => b.start - a.start), me = currentUser();
    const cur = activeChamp(), upcoming = list.filter(c => champStatus(c) === 'scheduled').sort((a, b) => a.start - b.start);
    const selected = selectedEventId && list.find(c => c.id === selectedEventId && canAccessEvent(c));
    if (selected) { $('eventsBody').innerHTML = eventSeasonLinkHTML() + eventDetailHTML(selected); fillHighlights($('eventsBody')); fitRules(); return; }
    selectedEventId = null;
    let html = '';
    if (cur) {
      const mine = registered(cur, me) ? rankRows('points').find(r => r.user === me) : null;
      html += `<article class="ev-hero running">${eventBannerHTML(cur)}<span class="req-status approved">Em andamento</span>${eventTitleControl(cur)}
        ${cur.desc ? `<p>${esc(cur.desc)}</p>` : ''}<p class="muted">${champRange(cur)} · termina em ${daysUntil(cur.end)} ${daysUntil(cur.end) === 1 ? 'dia' : 'dias'}</p>
        <div class="ev-row"><span>${mine ? `Sua posição: <b>${mine.pos}º</b> · ${fmtNum(mine.points)} pts` : registered(cur, me) ? 'Você está inscrito. Publique capturas no Social Fish para entrar no ranking.' : isAdmin() ? 'Acompanhe a classificação dos inscritos na página do evento.' : 'Acesso disponível após a aprovação da inscrição.'}</span>${canAccessEvent(cur) ? `<button class="btn btn-primary" type="button" data-open-event="${esc(cur.id)}">Acessar evento</button>` : ''}<button class="btn btn-ghost" type="button" data-champ-ranking="${esc(cur.id)}">Ver ranking</button></div>
        <div class="ev-registration"><span><b>${registered(cur, me) ? 'Inscrição aprovada' : pendingRegistration(cur, me) ? 'Solicitação aguardando aprovação' : isAdmin() ? 'Evento em andamento' : 'Acesso restrito a participantes inscritos'}</b><small>Período: ${regRange(cur)} · ${Array.isArray(cur.registrations) ? cur.registrations.length : '—'} inscritos</small></span></div></article>`;
    }
    upcoming.forEach(c => {
      const open = registrationOpen(c), joined = registered(c, me), pending = pendingRegistration(c, me), decision = lastRegistrationDecision(c, me), count = Array.isArray(c.registrations) ? c.registrations.length : 0;
      const state = !Number.isFinite(c.registrationStart) || !Number.isFinite(c.registrationEnd) ? 'Inscrição ainda não configurada'
        : pending ? 'Solicitação aguardando aprovação' : decision && decision.status === 'rejected' ? 'Solicitação recusada'
        : open ? 'Inscrições abertas' : Date.now() < c.registrationStart ? 'Inscrições ainda não abertas' : 'Inscrições encerradas';
      const timing = Number.isFinite(c.registrationStart) && Number.isFinite(c.registrationEnd)
        ? `Período: ${regRange(c)}` : 'A administração precisa definir o período de inscrição.';
      html += `<article class="ev-hero">${eventBannerHTML(c)}<span class="req-status pending">Agendado</span>${eventTitleControl(c)}${c.desc ? `<p>${esc(c.desc)}</p>` : ''}<p class="muted">${champRange(c)} · começa em ${daysUntil(c.start)} ${daysUntil(c.start) === 1 ? 'dia' : 'dias'}</p>
        <div class="ev-registration"><span><b>${joined ? 'Inscrição aprovada' : state}</b><small>${timing} · ${count} ${count === 1 ? 'inscrito' : 'inscritos'}</small></span>${canAccessEvent(c) ? `<button class="btn btn-ghost" type="button" data-open-event="${esc(c.id)}">Acessar evento</button>` : ''}
        ${open && !joined && !pending ? `<button class="btn btn-primary" type="button" data-enroll="${esc(c.id)}">${decision && decision.status === 'rejected' ? 'Solicitar novamente' : 'Solicitar inscrição'}</button>` : ''}</div></article>`;
    });
    const past = list.filter(c => champStatus(c) === 'ended');
    if (past.length) html += `<h4 class="req-title">Campeonatos encerrados</h4><ul class="admin-list req-list">${past.map(c => {
      const winners = Array.isArray(c.champions) ? c.champions : c.champion ? [c.champion] : [];
      const users = [...new Set(winners.map(w => w && w.user).filter(Boolean))];
      return `<li><span class="grow"><b>${esc(c.name)}</b><small>${champRange(c)}${champSummary(c)}</small></span>${canAccessEvent(c) ? `<button class="btn btn-ghost" type="button" data-open-event="${esc(c.id)}">Ver evento</button>` : '<span class="muted">Acesso restrito a inscritos</span>'}${users.length ? `<button class="btn btn-ghost" type="button" data-champion-cards="${esc(JSON.stringify(users))}">${users.length > 1 ? 'Ver cartas' : 'Ver carta'}</button>` : ''}</li>`;
    }).join('')}</ul>`;
    $('eventsBody').innerHTML = eventSeasonLinkHTML() + (html || '<div class="empty"><h4>Nenhum evento no momento</h4><p>Quando a administração abrir um campeonato, ele aparece aqui com as datas e o ranking.</p></div>');
    $('eventsBody').querySelectorAll('[data-goto]').forEach(b => b.addEventListener('click', () => showTab(b.dataset.goto)));
  };
  $('eventsBody').addEventListener('click', e => {
    const rt = e.target.closest('[data-rules-toggle]');
    if (rt) {
      const id = rt.dataset.rulesToggle, open = !rulesOpen.has(id), box = $(`evRules-${id}`);
      if (open) rulesOpen.add(id); else rulesOpen.delete(id);
      box.classList.toggle('open', open); rt.setAttribute('aria-expanded', String(open)); rt.textContent = open ? 'Recolher regras' : 'Ler regras completas';
      if (!open) { const top = box.closest('.ev-detail-box').getBoundingClientRect().top; if (top < 70) box.closest('.ev-detail-box').scrollIntoView({ block: 'start', behavior: 'smooth' }); }
      return;
    }
    const ct = e.target.closest('[data-comp-tab]'); if (ct) { compTab[ct.dataset.champ] = ct.dataset.compTab; renderEvents(); return; }
    const kt = e.target.closest('[data-cat-tab]'); if (kt) { catTab[kt.dataset.comp] = kt.dataset.catTab; renderEvents(); return; }
    const op = e.target.closest('[data-open-post]'); if (op) { e.preventDefault(); openPostView(op.dataset.openPost, null); return; }
    if (e.target.closest('[data-hl-user]')) return; // a carta abre o portfólio (tratado pelo site)
    if (e.target.closest('[data-open-ranking]')) { selectedEventId = null; showTab('ranking'); resetTabHome('ranking'); return; }
    const champRank = e.target.closest('[data-champ-ranking]');
    if (champRank) { openChampRanking(champRank.dataset.champRanking); return; }
    const back = e.target.closest('[data-events-back]');
    if (back) { selectedEventId = null; renderEvents(); return; }
    const open = e.target.closest('[data-open-event]');
    if (open) {
      const c = getChamps().find(x => x.id === open.dataset.openEvent);
      if (c && canAccessEvent(c)) selectedEventId = c.id;
      renderEvents(); return;
    }
    const b = e.target.closest('[data-enroll]'); if (!b) return;
    const list = getChamps(), c = list.find(x => x.id === b.dataset.enroll), user = currentUser();
    if (!c || !user || !registrationOpen(c) || registered(c, user) || pendingRegistration(c, user)) { renderEvents(); return; }
    c.registrationRequests = Array.isArray(c.registrationRequests) ? c.registrationRequests : [];
    c.registrationRequests.push({ id: uid(), user, created: Date.now() });
    saveChamps(list); renderAll();
    showToast(`Solicitação de inscrição enviada para <b>${esc(c.name)}</b>.`);
  });

  /* ===== Campeonatos: administração ===== */
  let editingChamp = null;
  const dayStart = v => { const [y, m, d] = v.split('-').map(Number); return new Date(y, m - 1, d).getTime(); };
  const toInput = ts => { const d = new Date(ts); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
  const offsetDate = days => { const d = new Date(); d.setDate(d.getDate() + days); return toInput(d.getTime()); };
  let bannerPreviewUrl = null;
  const paintChampBanner = src => { $('chBannerPreview').style.backgroundImage = src ? `url("${src}")` : ''; };
  const readPrizeRows = () => [...$('chPrizes').querySelectorAll('.ch-prize-row')].map(row => ({
    title: row.querySelector('[data-prize-title]').value.trim(),
    description: row.querySelector('[data-prize-description]').value.trim()
  }));
  const readPrizeFields = () => readPrizeRows().filter(p => p.title || p.description);
  const renderPrizeFields = prizes => {
    const rows = prizes && prizes.length ? prizes : [{ title: '', description: '' }];
    $('chPrizes').innerHTML = rows.map((p, i) => `<div class="ch-prize-row" data-prize-row="${i}">
      <div class="field"><label for="chPrizeTitle${i}">Categoria ou colocação <span class="muted">(opcional)</span></label><input id="chPrizeTitle${i}" data-prize-title maxlength="60" value="${esc(p.title || p.place || '')}" placeholder="Ex.: 1º lugar"></div>
      <div class="field"><label for="chPrizeDescription${i}">Prêmio</label><input id="chPrizeDescription${i}" data-prize-description maxlength="240" value="${esc(p.description || p.name || '')}" placeholder="Ex.: Kit de jigs"></div>
      <button class="btn btn-ghost" type="button" data-remove-prize="${i}" aria-label="Remover prêmio ${i + 1}" ${rows.length === 1 ? 'disabled' : ''}>Remover</button></div>`).join('');
  };
  const openChampForm = c => {
    editingChamp = c ? c.id : null;
    $('chFormTitle').textContent = c ? `Editar: ${c.name}` : 'Novo campeonato';
    $('chName').value = c ? c.name : ''; $('chDesc').value = c ? c.desc || '' : '';
    renderPrizeFields(c && Array.isArray(c.prizes) ? c.prizes : c && c.prize ? [{ title: '', description: c.prize }] : []);
    $('chRules').value = c ? c.rules || '' : '';
    $('chStart').value = c ? toInput(c.start) : offsetDate(7); $('chEnd').value = c ? toInput(c.end - 1) : '';
    $('chRegStart').value = c && Number.isFinite(c.registrationStart) ? toInput(c.registrationStart) : c ? offsetDate(0) : offsetDate(0);
    $('chRegEnd').value = c && Number.isFinite(c.registrationEnd) ? toInput(c.registrationEnd - 1) : c ? '' : offsetDate(6);
    $('chBanner').value = ''; paintChampBanner(c ? champBanners[c.id] : '');
    const locked = !!c && champStatus(c) !== 'scheduled';
    $('chStart').disabled = locked; $('chRegStart').disabled = locked; $('chRegEnd').disabled = locked;
    // horário: campeonatos novos (regra pela hora da foto); os antigos continuam por dia
    const meta = !c || !!c.metaRule;
    $('chStartTime').hidden = $('chEndTime').hidden = !meta; $('chStartTime').disabled = locked;
    $('chStartTime').value = c && meta ? fmtHour(c.start) : '00:00';
    $('chEndTime').value = c && meta ? fmtHour(c.end - 60000) : '23:59';
    if (c && meta) $('chEnd').value = toInput(c.end - 60000);
    $('chEndHint').textContent = meta ? 'Vale até o minuto informado. As fotos precisam ser tiradas (horário da foto) e publicadas dentro do período.' : 'Inclui o dia inteiro.';
    draft = { metaRule: meta, locked, competitions: clone(c && Array.isArray(c.competitions) ? c.competitions : []), speciesIndex: clone(c && c.speciesIndex || {}) };
    renderBuilder();
    $('chError').textContent = ''; $('champForm').hidden = false; $('champNew').hidden = true; softFocus($('chName'));
  };
  const closeChampForm = () => {
    $('champForm').hidden = true; $('champNew').hidden = false; editingChamp = null; draft = null; $('chCompsRoot').innerHTML = '';
    if (bannerPreviewUrl) { URL.revokeObjectURL(bannerPreviewUrl); bannerPreviewUrl = null; }
    $('chBanner').value = ''; paintChampBanner('');
  };
  $('chBanner').addEventListener('change', () => {
    const file = $('chBanner').files && $('chBanner').files[0];
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      if (bannerPreviewUrl) { URL.revokeObjectURL(bannerPreviewUrl); bannerPreviewUrl = null; }
      paintChampBanner(editingChamp ? champBanners[editingChamp] : '');
      $('chError').textContent = 'O banner precisa ser um arquivo de imagem.'; $('chBanner').value = ''; return;
    }
    if (bannerPreviewUrl) URL.revokeObjectURL(bannerPreviewUrl);
    bannerPreviewUrl = URL.createObjectURL(file); paintChampBanner(bannerPreviewUrl); $('chError').textContent = '';
  });
  $('chPrizeAdd').addEventListener('click', () => { if (isAdmin()) renderPrizeFields([...readPrizeRows(), { title: '', description: '' }]); });
  $('chPrizes').addEventListener('click', e => {
    const b = e.target.closest('[data-remove-prize]'); if (!b || !isAdmin()) return;
    const rows = readPrizeRows(), index = Number(b.dataset.removePrize);
    if (rows.length > 1) rows.splice(index, 1);
    renderPrizeFields(rows);
  });
  $('champNew').addEventListener('click', () => { if (isAdmin()) openChampForm(null); });
  $('chCancel').addEventListener('click', closeChampForm);
  $('champForm').addEventListener('submit', async e => { if (!isAdmin()) return;
    e.preventDefault();
    const err = $('chError'), name = $('chName').value.trim(), desc = $('chDesc').value.trim(), prizes = readPrizeFields(), rules = $('chRules').value.trim();
    if (!name) { err.textContent = 'Informe o nome do campeonato.'; $('chName').focus(); return; }
    const compPrizes = draftHasComps();
    if (!compPrizes && !prizes.length) { err.textContent = 'Cadastre ao menos um prêmio.'; $('chPrizeAdd').focus(); return; }
    if (!compPrizes && prizes.some(p => !p.description)) { err.textContent = 'Preencha a descrição de cada prêmio cadastrado.'; [...$('chPrizes').querySelectorAll('[data-prize-description]')].find(input => !input.value.trim())?.focus(); return; }
    if (!$('chStart').value || !$('chEnd').value) { err.textContent = 'Informe as datas de início e de término do campeonato.'; return; }
    const list = getChamps(), old = list.find(c => c.id === editingChamp);
    const locked = !!old && champStatus(old) !== 'scheduled';
    if (!locked && (!$('chRegStart').value || !$('chRegEnd').value)) { err.textContent = 'Informe a abertura e o encerramento das inscrições.'; return; }
    const meta = !old || !!old.metaRule;
    const minutes = v => { const [h, m] = String(v || '00:00').split(':').map(Number); return ((h || 0) * 60 + (m || 0)) * 60000; };
    // campeonatos novos: início no horário informado; término vale até o minuto informado (exclusivo: +1 min)
    const start = old && champStatus(old) !== 'scheduled' ? old.start : dayStart($('chStart').value) + (meta ? minutes($('chStartTime').value) : 0);
    const end = meta ? dayStart($('chEnd').value) + minutes($('chEndTime').value || '23:59') + 60000 : dayStart($('chEnd').value) + 86400000; // antigos: dia inteiro
    const comp = readBuilder(); if (comp.error) { err.textContent = comp.error; return; }
    const registrationStart = old && champStatus(old) !== 'scheduled' ? old.registrationStart : dayStart($('chRegStart').value);
    const registrationEnd = old && champStatus(old) !== 'scheduled' ? old.registrationEnd : dayStart($('chRegEnd').value) + 86400000;
    if (end <= start) { err.textContent = meta ? 'O término precisa ser depois do início (data e horário).' : 'A data de término precisa ser igual ou posterior à de início.'; return; }
    if (!locked && registrationEnd <= registrationStart) { err.textContent = 'O encerramento das inscrições precisa ser igual ou posterior à abertura.'; return; }
    if (!locked && registrationEnd > start) { err.textContent = 'As inscrições precisam encerrar até o dia anterior ao início do campeonato.'; return; }
    if (!old && registrationStart < dayStart(toInput(Date.now()))) { err.textContent = 'A abertura das inscrições precisa ser hoje ou depois.'; return; }
    if (end <= Date.now() && (!old || champStatus(old) !== 'ended')) { err.textContent = 'A data de término precisa ser hoje ou depois.'; return; }
    const clash = list.find(c => c.id !== editingChamp && start < c.end && end > c.start);
    if (clash) { err.textContent = `As datas se sobrepõem a "${clash.name}" (${champRange(clash)}). Só pode haver um campeonato por vez.`; return; }
    const bannerFile = $('chBanner').files && $('chBanner').files[0];
    let banner = old ? champBanners[old.id] : '';
    if (bannerFile && !bannerFile.type.startsWith('image/')) { err.textContent = 'O banner precisa ser um arquivo de imagem.'; $('chBanner').focus(); return; }
    if (bannerFile) {
      try { banner = await resizeImage(bannerFile, 1280, .74); }
      catch(_) { err.textContent = 'Não foi possível processar o banner. Tente outra imagem.'; return; }
    }
    if (!banner) { err.textContent = 'Adicione um banner para este evento.'; $('chBanner').focus(); return; }
    const champId = old ? old.id : uid();
    if (bannerFile) {
      try { await setChampBanner(champId, banner); }
      catch(_) { err.textContent = 'Não foi possível salvar o banner. Verifique o espaço disponível no navegador.'; return; }
    }
    if (old) {
      Object.assign(old, { name, desc, prizes: compPrizes ? [] : prizes, rules, start, end });
      if (!locked) Object.assign(old, { registrationStart, registrationEnd, registrations: Array.isArray(old.registrations) ? old.registrations : [] });
      if (comp.data) {
        if (!locked) Object.assign(old, comp.data);
        else (old.competitions || []).forEach(k => { // após o início: só nomes e descrições
          const n = comp.data.competitions.find(x => x.id === k.id); if (!n) return;
          k.name = n.name; k.desc = n.desc; k.prizes = n.prizes || []; k.overallPrizes = n.overallPrizes || [];
          (k.categories || []).forEach(cat => { const nc = (n.categories || []).find(x => x.id === cat.id); if (nc) { cat.name = nc.name; cat.desc = nc.desc; cat.icon = nc.icon; cat.prizes = nc.prizes || []; } });
        });
      }
    }
    else list.push({ id: champId, name, desc, prizes: compPrizes ? [] : prizes, rules, start, end, registrationStart, registrationEnd, registrations: [], created: Date.now(), metaRule: true, ...(comp.data || { competitions: [], speciesIndex: {} }) });
    saveChamps(list); closeChampForm();
    $('champSaved').textContent = old ? `"${name}" atualizado.` : `"${name}" criado.`;
    renderAll(); renderChampion();
  });
  const renderAward = () => {
    if (!isAdmin()) return;
    settleResults();
    const list = getChamps().sort((a, b) => b.start - a.start), cur = activeChamp(), leader = rankRows('points')[0];
    $('awardNow').innerHTML = cur
      ? `<div><small>Em andamento</small><b>${esc(cur.name)}</b><span>${champRange(cur)} · termina em ${daysUntil(cur.end)} ${daysUntil(cur.end) === 1 ? 'dia' : 'dias'}</span></div>
         <div><small>Líder agora</small><b>${leader ? esc(displayName(leader.user)) : '—'}</b><span>${leader ? fmtNum(leader.points) + ' pts · ' + leader.count + (leader.count === 1 ? ' captura' : ' capturas') : 'Sem capturas validadas dos inscritos'}</span></div>`
      : `<div class="none"><small>Nenhum campeonato em andamento</small><b>Sem classificação de campeonato</b><span>O ranking geral permanece disponível. A classificação do campeonato aparece na página do evento.</span></div>`;
    $('champList').innerHTML = list.length ? list.map(c => { const st = champStatus(c);
      return `<li><span class="grow"><b>${esc(c.name)}</b><small>${champRange(c)} · inscrições: ${regRange(c)} · ${Array.isArray(c.registrations) ? c.registrations.length : 0} inscritos · banner ${champBanners[c.id] ? 'adicionado' : 'pendente'}${st === 'ended' ? champSummary(c) : ''}</small></span>
        <span class="req-status ${st === 'running' ? 'approved' : st === 'scheduled' ? 'pending' : ''}">${STAT[st]}</span>
        ${st === 'ended' && activeComps(c).length ? `<button class="btn btn-ghost" type="button" data-ch-act="recalc" data-ch="${esc(c.id)}">Recalcular resultado</button>` : ''}
        ${activeComps(c).length ? `<button class="btn btn-ghost" type="button" data-ch-act="view" data-ch="${esc(c.id)}">Ver competições</button>` : ''}
        ${st !== 'ended' ? `<button class="btn btn-ghost" type="button" data-ch-act="edit" data-ch="${esc(c.id)}">Editar</button>` : ''}
        ${st === 'running' ? `<button class="btn btn-danger" type="button" data-ch-act="close" data-ch="${esc(c.id)}">Encerrar agora</button>` : ''}
        <button class="btn btn-danger" type="button" data-ch-act="delete" data-ch="${esc(c.id)}">Excluir evento</button></li>`; }).join('')
      : '<li class="empty-row">Nenhum campeonato criado ainda.</li>';
  };
  $('champList').addEventListener('click', async e => { if (!isAdmin()) return;
    const b = e.target.closest('[data-ch-act]'); if (!b) return;
    const list = getChamps(), c = list.find(x => x.id === b.dataset.ch); if (!c) return;
    $('champSaved').textContent = '';
    if (b.dataset.chAct === 'edit') return openChampForm(c);
    if (b.dataset.chAct === 'recalc') {
      if (!ctx.postsLoaded()) { await showNotice('Aguarde o carregamento das publicações (abra Membros e espere carregar) e tente de novo.'); return; }
      if (champPosts(c).some(p => p.status === 'pending')) { await showNotice('Há publicações do campeonato aguardando validação. Resolva-as antes de recalcular.'); return; }
      if (!(await askConfirm(`Recalcular o resultado de "${c.name}" com as publicações e inscrições atuais? O resultado gravado será substituído.`, { confirmText: 'Recalcular' }))) return;
      const res = computeResults(c);
      if (stableJSON(res) !== stableJSON(c.results || null)) { c.results = res; c.resultsAt = Date.now(); c.settled = false; saveChamps(list); settleChamps(); renderChampion(); $('champSaved').textContent = `Resultado de "${c.name}" recalculado.`; }
      else $('champSaved').textContent = `O resultado de "${c.name}" já está correto, nada mudou.`;
      return;
    }
    if (b.dataset.chAct === 'view') { selectedEventId = c.id; showTab('events'); renderEvents(); window.scrollTo(0, 0); return; }
    if (b.dataset.chAct === 'close') {
      if (!(await askConfirm(`Encerrar "${c.name}" agora? O 1º lugar em pontos entre os inscritos será registrado como campeão e a classificação deste campeonato será encerrada.`, { danger: true, confirmText: 'Encerrar evento' }))) return;
      c.end = Date.now(); saveChamps(list); $('champSaved').textContent = `"${c.name}" encerrado.`;
    }
    if (b.dataset.chAct === 'delete') {
      if (!(await askConfirm(`Excluir o evento "${c.name}" por completo? Serão removidos o campeonato, as inscrições e solicitações, o resultado e o banner. Esta ação não pode ser desfeita.`, { danger: true, confirmText: 'Excluir evento' }))) return;
      if (!saveChamps(list.filter(x => x.id !== c.id))) { await showNotice('Não foi possível excluir o evento.'); return; }
      try { await setChampBanner(c.id, null); }
      catch(_) { saveChamps(list); await showNotice('Não foi possível remover o banner. O evento foi mantido.'); return; }
      if (selectedEventId === c.id) selectedEventId = null;
      if (editingChamp === c.id) closeChampForm();
      $('champSaved').textContent = `"${c.name}" e seus dados foram excluídos.`;
    }
    renderChampion(); renderAll();
  });

  return {
    renderEvents, renderAward, settleResults,
    resetSelection: () => { const had = selectedEventId !== null; selectedEventId = null; if (had) renderEvents(); },
  };
}
