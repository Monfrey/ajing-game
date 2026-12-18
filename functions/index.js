const { initializeApp } = require('firebase-admin/app');
const { getFirestore, FieldValue } = require('firebase-admin/firestore');
const { getAuth } = require('firebase-admin/auth');
const { onDocumentWritten } = require('firebase-functions/v2/firestore');
const { onCall, HttpsError } = require('firebase-functions/v2/https');
const logger = require('firebase-functions/logger');

initializeApp();
const db = getFirestore();
const REGION = 'southamerica-east1';
const META = db.collection('config').doc('feedScoreMeta');
const RANK_META = db.collection('config').doc('rankScoreMeta');
// mun e place entram porque o mapa de espécies (speciesMapSummaries) depende do local da captura
const SCORE_FIELDS = ['user', 'speciesId', 'speciesName', 'points', 'pointsOverride', 'captureDate', 'created', 'status', 'mun', 'place'];
const MAP_COLLECTION = 'speciesMapSummaries';
const MAP_MAX_CELLS = 600;

const docKey = username => encodeURIComponent(String(username || '').trim());
const timestampMs = value => value && typeof value.toMillis === 'function' ? value.toMillis() : Number(value) || 0;
const captureDateOf = post => {
  if (typeof post.captureDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(post.captureDate)) return post.captureDate;
  // Mantém o fallback histórico usado pelo app: dia local de São Paulo.
  const parts = new Intl.DateTimeFormat('en', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date(timestampMs(post.created)));
  const values = Object.fromEntries(parts.map(part => [part.type, part.value]));
  return `${values.year}-${values.month}-${values.day}`;
};
const isScored = post => !['pending', 'rejected', 'unscored'].includes(post.status);
const factorFor = ordinal => ordinal <= 3 ? 1 : ordinal <= 6 ? 0.5 : 0.1;
const postPoints = (post, factor, speciesPoints) => {
  const override = Number(post.pointsOverride);
  if (post.pointsOverride != null && Number.isFinite(override)) return override;
  const base = speciesPoints.has(post.speciesId) ? speciesPoints.get(post.speciesId) : (Number(post.points) || 0);
  return factor >= 1 ? base : Math.max(1, Math.round(base * factor));
};
const speciesMap = async () => {
  const snap = await db.collection('config').doc('speciesList').get();
  const list = snap.exists && Array.isArray(snap.data().list) ? snap.data().list : [];
  return new Map(list.map(row => [row.id, Number(row.points) || 0]));
};
const chunks = (items, size = 400) => {
  const out = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
};

// Replica o período ativo do ranking no navegador para que as estatísticas da temporada
// usem os mesmos limites sem precisar baixar o histórico no cliente.
const SEASON_COEF = [
  [2451623.80984,365242.37404,0.05169,-0.00411,-0.00057],
  [2451716.56767,365241.62603,0.00325,0.00888,-0.00030],
  [2451810.21715,365242.01767,-0.11575,0.00337,0.00078],
  [2451900.05952,365242.74049,-0.06223,-0.00823,0.00032]
];
const SEASON_TERMS = [[485,324.96,1934.136],[203,337.23,32964.467],[199,342.08,20.186],[182,27.85,445267.112],[156,73.14,45036.886],[136,171.52,22518.443],[77,222.54,65928.934],[74,296.72,3034.906],[70,243.58,9037.513],[58,119.81,33718.147],[52,297.17,150.678],[50,21.02,2281.226],[45,247.54,29929.562],[44,325.15,31555.956],[29,60.93,4443.417],[18,155.12,67555.328],[17,288.79,4562.452],[16,198.04,62894.029],[14,199.76,31436.921],[12,95.39,14577.848],[12,287.11,31931.756],[12,320.81,34777.259],[9,227.73,1222.114],[8,15.45,16859.074]];
const seasonStartCache = new Map();
const seasonStart = (year, k) => {
  const key = `${year}:${k}`;
  if (seasonStartCache.has(key)) return seasonStartCache.get(key);
  const Y = (year - 2000) / 1000, c = SEASON_COEF[k], rad = Math.PI / 180;
  const jde0 = c[0] + c[1] * Y + c[2] * Y * Y + c[3] * Y ** 3 + c[4] * Y ** 4, T = (jde0 - 2451545) / 36525;
  const W = (35999.373 * T - 2.47) * rad, dl = 1 + 0.0334 * Math.cos(W) + 0.0007 * Math.cos(2 * W);
  const S = SEASON_TERMS.reduce((sum, [a, b, cc]) => sum + a * Math.cos((b + cc * T) * rad), 0);
  const instant = Date.UTC(2000, 0, 1, 12) + (jde0 + 0.00001 * S / dl - 2451545) * 86400000 - 69200;
  const brt = new Date(instant - 3 * 3600000);
  const value = Date.UTC(brt.getUTCFullYear(), brt.getUTCMonth(), brt.getUTCDate(), 3);
  seasonStartCache.set(key, value);
  return value;
};
const parseBrtDate = value => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(value || ''))) return NaN;
  const [year, month, day] = value.split('-').map(Number), ts = Date.UTC(year, month - 1, day, 3), check = new Date(ts - 3 * 3600000);
  return check.getUTCFullYear() === year && check.getUTCMonth() === month - 1 && check.getUTCDate() === day ? ts : NaN;
};
const currentRankPeriod = async (now = Date.now()) => {
  const snap = await db.collection('config').doc('rankAward').get(), saved = snap.exists ? snap.data() : {};
  let periods = [];
  if (saved.scheduleMode === 'custom') {
    periods = (Array.isArray(saved.customPeriods) ? saved.customPeriods : []).map(item => {
      const start = parseBrtDate(item.start), endDay = parseBrtDate(item.end), end = endDay + 86400000;
      return { start, end, label: String(item.label || '').trim(), enabled: item.enabled !== false };
    }).filter(period => Number.isFinite(period.start) && Number.isFinite(period.end) && period.end > period.start);
  } else {
    const year = new Date(now - 3 * 3600000).getUTCFullYear();
    periods = [];
    for (let y = year - 2; y <= year + 3; y++) {
      const standard = [
        { start: seasonStart(y, 0), end: seasonStart(y, 2) },
        { start: seasonStart(y, 2), end: seasonStart(y + 1, 0) }
      ];
      standard.forEach(period => {
        const override = saved.periodOverrides && saved.periodOverrides[`${period.start}:${period.end}`] || {};
        periods.push({ ...period, enabled: override.enabled !== false });
      });
    }
  }
  const active = periods.find(period => period.enabled && now >= period.start && now < period.end);
  if (active) return { ...active, key: `${active.start}:${active.end}`, continuous: false };
  const previous = periods.filter(period => period.enabled && period.start <= now).sort((a, b) => b.start - a.start)[0];
  const start = previous ? previous.start : 0;
  return { start, end: Number.MAX_SAFE_INTEGER, key: `continuous:${start}`, continuous: true };
};

// Contagem de capturas por município (ou texto do local, nas publicações antigas) e espécie, por usuário.
// Entram todas as publicações com espécie, como no mapa antigo (a recusa vale só para a pontuação).
function buildMapCells(posts) {
  const byUser = new Map();
  posts.forEach(post => {
    if (typeof post.user !== 'string' || !post.user.trim()) return;
    if (!post.speciesId && !post.speciesName) return;
    const m = Number(post.mun) || 0, p = m ? '' : String(post.place || '').slice(0, 80);
    const s = String(post.speciesId || '').slice(0, 80), n = String(post.speciesName || '').slice(0, 80);
    const cells = byUser.get(post.user) || new Map(), key = `${m}|${p}|${s}|${n}`;
    const cell = cells.get(key) || { m, p, s, n, c: 0 };
    cell.c++; cells.set(key, cell); byUser.set(post.user, cells);
  });
  const out = new Map();
  byUser.forEach((cells, user) => out.set(user, [...cells.values()].sort((a, b) => b.c - a.c).slice(0, MAP_MAX_CELLS)));
  return out;
}

async function recomputeRows(rows, pointMap, rankPeriod) {
  const posts = rows.map(row => ({ id: row.id, ...row.data }));
  const groups = new Map();
  posts.forEach(post => {
    if (!isScored(post)) return;
    const key = `${post.user}|${post.speciesId}|${captureDateOf(post)}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(post);
  });
  const derived = new Map();
  groups.forEach(group => {
    group.sort((a, b) => timestampMs(a.created) - timestampMs(b.created) || String(a.id).localeCompare(String(b.id)));
    group.forEach((post, index) => derived.set(post.id, { scoreOrdinal: index + 1, scoreFactor: factorFor(index + 1) }));
  });
  const summary = new Map();
  posts.forEach(post => {
    if (!isScored(post)) return;
    const score = derived.get(post.id) || { scoreOrdinal: 0, scoreFactor: 1 };
    const item = summary.get(post.user) || { user: post.user, points: 0, scoredCount: 0, scores: {}, seasonKey: rankPeriod.key, seasonPoints: 0, seasonCount: 0 };
    const points = postPoints(post, score.scoreFactor, pointMap);
    item.points += points;
    item.scoredCount++;
    item.scores[post.id] = { ordinal: score.scoreOrdinal, factor: score.scoreFactor };
    if (timestampMs(post.created) >= rankPeriod.start && timestampMs(post.created) < rankPeriod.end) {
      item.seasonPoints += points;
      item.seasonCount++;
    }
    summary.set(post.user, item);
  });
  return { summary: [...summary.values()], posts: posts.length, mapCells: buildMapCells(posts) };
}

// Resumo do mapa de espécies: um documento por usuário em speciesMapSummaries (lido pela aba Espécies sem baixar as publicações)
async function writeMapSummaries(mapCells) {
  const expected = new Set([...mapCells.keys()].map(docKey));
  const existing = await db.collection(MAP_COLLECTION).get();
  for (const part of chunks(existing.docs.filter(doc => !expected.has(doc.id)), 400)) {
    const batch = db.batch();
    part.forEach(doc => batch.delete(doc.ref));
    await batch.commit();
  }
  for (const part of chunks([...mapCells.entries()])) {
    const batch = db.batch();
    part.forEach(([user, cells]) => batch.set(db.collection(MAP_COLLECTION).doc(docKey(user)), { user, cells, updatedAt: FieldValue.serverTimestamp(), version: 1 }));
    await batch.commit();
  }
  // o site só usa o resumo do mapa depois deste marcador; sem ele, a aba Espécies carrega as publicações como antes
  await RANK_META.set({ mapVersion: 1 }, { merge: true });
}

async function writeRebuild(rows, pointMap, rankPeriod, { publishReady = false } = {}) {
  const result = await recomputeRows(rows, pointMap, rankPeriod);
  const expected = new Set(result.summary.map(item => docKey(item.user)));
  const existing = await db.collection('scoreSummaries').get();
  for (const part of chunks(existing.docs.filter(doc => !expected.has(doc.id)), 400)) {
    const batch = db.batch();
    part.forEach(doc => batch.delete(doc.ref));
    await batch.commit();
  }
  const rankExisting = await db.collection('rankSummaries').get();
  for (const part of chunks(rankExisting.docs.filter(doc => !expected.has(doc.id)), 400)) {
    const batch = db.batch();
    part.forEach(doc => batch.delete(doc.ref));
    await batch.commit();
  }
  for (const part of chunks(result.summary)) {
    const batch = db.batch();
    part.forEach(item => batch.set(db.collection('scoreSummaries').doc(docKey(item.user)), {
      ...item, updatedAt: FieldValue.serverTimestamp(), version: 1
    }));
    await batch.commit();
  }
  try { await writeMapSummaries(result.mapCells); } catch (error) { logger.warn('Resumos do mapa de espécies não gravados', error); }
  for (const part of chunks(result.summary)) {
    const batch = db.batch();
    part.forEach(item => {
      const { scores, ...rankRow } = item;
      batch.set(db.collection('rankSummaries').doc(docKey(item.user)), { ...rankRow, updatedAt: FieldValue.serverTimestamp(), version: 1 });
    });
    await batch.commit();
  }
  if (publishReady) {
    await META.set({ ready: true, version: 1, postCount: result.posts, userCount: result.summary.length, builtAt: FieldValue.serverTimestamp() });
  }
  return result;
}

async function rebuildAll(rankPeriod, publishReady = true) {
  const [postsSnap, pointMap] = await Promise.all([db.collection('posts').get(), speciesMap()]);
  const rows = postsSnap.docs.map(doc => ({ id: doc.id, data: doc.data() }));
  return writeRebuild(rows, pointMap, rankPeriod, { publishReady });
}

async function rebuildAllSafely(rankPeriod = null) {
  rankPeriod ||= await currentRankPeriod();
  const result = await rebuildAll(rankPeriod, false);
  await META.set({ ready: true, version: 1, postCount: result.posts, userCount: result.summary.length, builtAt: FieldValue.serverTimestamp() }, { merge: true });
  await RANK_META.set({ ready: true, building: false, version: 1, periodKey: rankPeriod.key, periodStart: rankPeriod.start, periodEnd: rankPeriod.end, continuous: rankPeriod.continuous, builtAt: FieldValue.serverTimestamp() }, { merge: true });
  // Mudanças ocorridas enquanto os resumos estavam sendo preparados ficaram na fila;
  // reativa somente os usuários afetados, sem fazer uma segunda leitura de todo o feed.
  const queued = await db.collection('scoreRebuildQueue').get();
  await Promise.all(queued.docs.filter(doc => {
    const data = doc.data();
    return (Number(data.generation) || 0) > (Number(data.completedGeneration) || 0) && typeof data.username === 'string';
  }).map(doc => enqueue(doc.data().username)));
  return result;
}

async function recomputeUser(username) {
  const [postsSnap, pointMap, rankMeta] = await Promise.all([
    db.collection('posts').where('user', '==', username).get(), speciesMap(), RANK_META.get()
  ]);
  const rows = postsSnap.docs.map(doc => ({ id: doc.id, data: doc.data() }));
  const period = rankMeta.exists && Number.isFinite(Number(rankMeta.data().periodStart))
    ? { key: rankMeta.data().periodKey, start: Number(rankMeta.data().periodStart), end: Number(rankMeta.data().periodEnd), continuous: rankMeta.data().continuous === true }
    : await currentRankPeriod();
  const result = await recomputeRows(rows, pointMap, period);
  const ref = db.collection('scoreSummaries').doc(docKey(username));
  const rankRef = db.collection('rankSummaries').doc(docKey(username));
  const summary = result.summary.find(item => item.user === username);
  if (summary) {
    const { scores, ...rankRow } = summary;
    await Promise.all([
      ref.set({ ...summary, updatedAt: FieldValue.serverTimestamp(), version: 1 }),
      rankRef.set({ ...rankRow, updatedAt: FieldValue.serverTimestamp(), version: 1 })
    ]);
  } else await Promise.all([ref.delete(), rankRef.delete()]);
  // o mapa nunca pode atrapalhar a pontuação: falha aqui é só registrada
  try {
    const mapRef = db.collection(MAP_COLLECTION).doc(docKey(username)), cells = result.mapCells.get(username);
    if (cells && cells.length) await mapRef.set({ user: username, cells, updatedAt: FieldValue.serverTimestamp(), version: 1 });
    else await mapRef.delete();
  } catch (error) { logger.warn('Resumo do mapa de espécies não gravado', error); }
}

async function enqueue(username) {
  if (typeof username !== 'string' || !username.trim()) return;
  const ref = db.collection('scoreRebuildQueue').doc(docKey(username));
  await db.runTransaction(async tx => {
    const snap = await tx.get(ref), cur = snap.exists ? snap.data() : {};
    tx.set(ref, {
      username,
      generation: (Number(cur.generation) || 0) + 1,
      completedGeneration: Number(cur.completedGeneration) || 0,
      running: cur.running === true
    });
  });
}

exports.rebuildFeedScoreSummaries = onCall({ region: REGION, timeoutSeconds: 540, memory: '1GiB' }, async request => {
  if (!request.auth) throw new HttpsError('unauthenticated', 'Entre como administrador para preparar a paginação.');
  const account = await db.collection('users').doc(request.auth.uid).get();
  if (!account.exists || account.data().role !== 'admin' || account.data().active === false) {
    throw new HttpsError('permission-denied', 'Somente administradores podem preparar os resumos.');
  }
  const rankPeriod = await currentRankPeriod();
  await META.set({ ready: false, version: 1, startedAt: FieldValue.serverTimestamp() });
  await RANK_META.set({ ready: false, building: true, version: 1, periodKey: rankPeriod.key, periodStart: rankPeriod.start, periodEnd: rankPeriod.end, continuous: rankPeriod.continuous, startedAt: FieldValue.serverTimestamp() });
  try {
    const result = await rebuildAllSafely(rankPeriod);
    logger.info('Resumo de pontuação inicial criado', { posts: result.posts, users: result.summary.length });
    return { ready: true, posts: result.posts, users: result.summary.length };
  } catch (error) {
    await META.set({ ready: false, version: 1, failedAt: FieldValue.serverTimestamp() }, { merge: true });
    await RANK_META.set({ ready: false, building: false, version: 1, failedAt: FieldValue.serverTimestamp() }, { merge: true });
    logger.error('Falha ao preparar resumos de pontuação', error);
    throw new HttpsError('internal', 'Não foi possível preparar os resumos. O feed continua no modo seguro atual.');
  }
});

exports.ensureRankScoreSummaries = onCall({ region: REGION, timeoutSeconds: 540, memory: '1GiB' }, async request => {
  if (!request.auth) throw new HttpsError('unauthenticated', 'Entre para abrir o ranking.');
  const account = await db.collection('users').doc(request.auth.uid).get();
  if (!account.exists || account.data().active === false) throw new HttpsError('permission-denied', 'Conta inativa.');
  const period = await currentRankPeriod();
  let owner = false;
  await db.runTransaction(async tx => {
    const snap = await tx.get(RANK_META), current = snap.exists ? snap.data() : {};
    if (current.ready === true && current.version === 1 && current.periodKey === period.key) return;
    if (current.building === true && current.periodKey === period.key) return;
    tx.set(RANK_META, { ready: false, building: true, version: 1, periodKey: period.key, periodStart: period.start, periodEnd: period.end, continuous: period.continuous, startedAt: FieldValue.serverTimestamp() }, { merge: true });
    owner = true;
  });
  if (!owner) return { ready: false, periodKey: period.key };
  try {
    const result = await rebuildAllSafely(period);
    return { ready: true, periodKey: period.key, users: result.summary.length };
  } catch (error) {
    await RANK_META.set({ ready: false, building: false, failedAt: FieldValue.serverTimestamp() }, { merge: true });
    logger.error('Falha ao preparar o resumo do ranking', error);
    throw new HttpsError('internal', 'Não foi possível preparar o ranking. Tente novamente.');
  }
});

exports.queueFeedScoreRebuild = onDocumentWritten({ document: 'posts/{postId}', region: REGION }, async event => {
  const before = event.data.before.exists ? event.data.before.data() : null;
  const after = event.data.after.exists ? event.data.after.data() : null;
  if (!SCORE_FIELDS.some(key => JSON.stringify(before && before[key]) !== JSON.stringify(after && after[key]))) return;
  const usernames = new Set([before && before.user, after && after.user].filter(value => typeof value === 'string' && value.trim()));
  await Promise.all([...usernames].map(enqueue));
});

exports.processFeedScoreQueue = onDocumentWritten({ document: 'scoreRebuildQueue/{userKey}', region: REGION, timeoutSeconds: 540, memory: '1GiB' }, async event => {
  const [meta, rankMeta] = await Promise.all([META.get(), RANK_META.get()]);
  if ((!meta.exists || meta.data().ready !== true) && (!rankMeta.exists || rankMeta.data().ready !== true)) return;
  const ref = event.data.after.ref;
  const claimed = await db.runTransaction(async tx => {
    const snap = await tx.get(ref);
    if (!snap.exists) return null;
    const state = snap.data(), generation = Number(state.generation) || 0;
    if (state.running === true || generation <= (Number(state.completedGeneration) || 0)) return null;
    tx.update(ref, { running: true });
    return { username: state.username, generation };
  });
  if (!claimed) return;
  let completed = claimed.generation;
  while (true) {
    await recomputeUser(claimed.username);
    const next = await db.runTransaction(async tx => {
      const snap = await tx.get(ref);
      if (!snap.exists) return null;
      const state = snap.data(), generation = Number(state.generation) || 0;
      if (generation > completed) return { generation };
      tx.update(ref, { running: false, completedGeneration: completed, completedAt: FieldValue.serverTimestamp() });
      return null;
    });
    if (!next) break;
    completed = next.generation;
  }
});

exports.rebuildFeedScoresOnSpeciesChange = onDocumentWritten({ document: 'config/speciesList', region: REGION, timeoutSeconds: 540, memory: '1GiB' }, async event => {
  const before = event.data.before.exists ? event.data.before.data().list : null;
  const after = event.data.after.exists ? event.data.after.data().list : null;
  if (JSON.stringify(before) === JSON.stringify(after)) return;
  const [meta, rankMeta] = await Promise.all([META.get(), RANK_META.get()]);
  if ((!meta.exists || meta.data().ready !== true) && (!rankMeta.exists || rankMeta.data().ready !== true)) return;
  await META.set({ ready: false, version: 1, startedAt: FieldValue.serverTimestamp() }, { merge: true });
  await RANK_META.set({ ready: false, version: 1, startedAt: FieldValue.serverTimestamp() }, { merge: true });
  await rebuildAllSafely();
});

exports.rebuildRankScoresOnConfigChange = onDocumentWritten({ document: 'config/rankAward', region: REGION, timeoutSeconds: 540, memory: '1GiB' }, async event => {
  if (JSON.stringify(event.data.before.exists ? event.data.before.data() : null) === JSON.stringify(event.data.after.exists ? event.data.after.data() : null)) return;
  const meta = await RANK_META.get();
  if (!meta.exists || meta.data().ready !== true) return;
  const period = await currentRankPeriod();
  await RANK_META.set({ ready: false, building: true, periodKey: period.key, periodStart: period.start, periodEnd: period.end, continuous: period.continuous, startedAt: FieldValue.serverTimestamp() }, { merge: true });
  await rebuildAllSafely(period);
});

// Apaga o login (Firebase Authentication) de quem foi excluído pelo administrador, para o e-mail poder ser usado em um novo cadastro.
// Só administradores ativos chamam; nunca apaga o próprio administrador que chamou nem outro administrador.
exports.deleteAuthLogin = onCall({ region: REGION }, async request => {
  if (!request.auth) throw new HttpsError('unauthenticated', 'Entre como administrador.');
  const caller = await db.collection('users').doc(request.auth.uid).get();
  if (!caller.exists || caller.data().role !== 'admin' || caller.data().active === false) {
    throw new HttpsError('permission-denied', 'Somente administradores podem apagar logins.');
  }
  const uid = request.data && request.data.uid;
  if (typeof uid !== 'string' || !uid || uid.length > 128) throw new HttpsError('invalid-argument', 'Informe o usuário.');
  if (uid === request.auth.uid) throw new HttpsError('failed-precondition', 'Você não pode apagar o seu próprio login.');
  const target = await db.collection('users').doc(uid).get();
  if (target.exists && target.data().role === 'admin') throw new HttpsError('failed-precondition', 'Não é possível apagar o login de um administrador.');
  try {
    await getAuth().deleteUser(uid);
    logger.info('Login apagado pelo administrador', { by: request.auth.uid, uid });
    return { deleted: true };
  } catch (error) {
    if (error && error.code === 'auth/user-not-found') return { deleted: false }; // já não existia
    logger.error('Falha ao apagar login', error);
    throw new HttpsError('internal', 'Não foi possível apagar o login.');
  }
});

exports.sendQueuedMail = require('./mail').sendQueuedMail;
