// Textos dos e-mails de cadastro. Carregado somente quando necessário.
(() => {
  const DEFAULTS = {
    cadastro: { subject: 'Recebemos seu cadastro — Ajing Game', text: 'Olá, {nome}! Recebemos seu cadastro. Ele será analisado pela administração e você receberá a resposta por e-mail.' },
    aprovado: { subject: 'Cadastro aprovado — Ajing Game', text: 'Olá, {nome}! Seu cadastro foi aprovado. Você já pode acessar a área de membros do Ajing Game com o e-mail e a senha informados no cadastro.' },
    recusado: { subject: 'Resposta ao cadastro — Ajing Game', text: 'Olá, {nome}! Sua solicitação de acesso à área de membros do Ajing Game foi analisada e não foi aprovada. Em caso de dúvidas, entre em contato com a administração.' }
  };
  const LABELS = { cadastro: 'Cadastro recebido', aprovado: 'Cadastro aprovado', recusado: 'Cadastro recusado' };

  const build = (saved, kind, name) => {
    const t = (saved && saved[kind]) || DEFAULTS[kind];
    return { subject: t.subject, text: t.text.split('{nome}').join(name) };
  };

  const SCREEN = 'Siga as orientações enviadas para o seu e-mail. Se não encontrar a mensagem, confira a caixa de spam.\n\nA administração vai analisar o seu cadastro. Depois da aprovação, é só entrar com o e-mail e a senha que você informou.';
  // Botão de pagamento da janela final do cadastro: só aceita endereço https:// válido (o administrador define em Conteúdo do site > E-mails)
  const safeUrl = v => { try { const u = new URL(String(v || '').trim()); return u.protocol === 'https:' ? u.href : ''; } catch (_) { return ''; } };
  const payButton = saved => {
    const t = saved && saved.tela, url = t ? safeUrl(t.buttonUrl) : '';
    return url ? { label: String(t.buttonLabel || '').trim().slice(0, 30) || 'Pagar agora', url } : null;
  };
  const screenText = (saved, name) => ((saved && saved.tela && saved.tela.text) || SCREEN).split('{nome}').join(name);

  async function editor(host, api) {
    if (host.dataset.ready) return;
    host.dataset.ready = '1';
    host.textContent = 'Carregando…';
    let saved;
    try { saved = await api.load(); }
    catch (_) { delete host.dataset.ready; host.textContent = 'Não foi possível carregar os textos. Abra o menu novamente.'; return; }
    host.innerHTML = '<p class="muted">Use <b>{nome}</b> onde o nome da pessoa deve aparecer.</p>' +
      Object.keys(LABELS).map(k => `<fieldset class="site-copy-group" data-kind="${k}"><legend>${LABELS[k]}</legend>
        <div class="sf-grid"><div class="field full"><label for="mail-${k}-subject">Assunto</label><input id="mail-${k}-subject" type="text" data-f="subject" maxlength="160"></div>
        <div class="field full"><label for="mail-${k}-text">Mensagem</label><textarea id="mail-${k}-text" data-f="text" rows="6" maxlength="1800"></textarea></div></div></fieldset>`).join('') +
      `<fieldset class="site-copy-group"><legend>Tela ao final do cadastro</legend><div class="sf-grid"><div class="field full"><label for="mail-screen">Mensagem exibida na tela</label><textarea id="mail-screen" rows="6" maxlength="600"></textarea></div>
        <div class="field"><label for="mail-pay-label">Texto do botão de pagamento</label><input id="mail-pay-label" type="text" maxlength="30" placeholder="Pagar agora"></div>
        <div class="field full"><label for="mail-pay-url">Link de pagamento (começa com https://)</label><input id="mail-pay-url" type="url" maxlength="500" placeholder="https://"><small class="muted">Com o link preenchido, o botão da janela final do cadastro abre esse endereço. Deixe vazio para o botão voltar a ser "OK".</small></div></div></fieldset>` +
      '<div class="form-actions"><button type="button" class="btn btn-primary">Salvar textos</button><span class="muted" role="status"></span></div>';
    const get = (k, f) => host.querySelector(`[data-kind="${k}"] [data-f="${f}"]`);
    Object.keys(LABELS).forEach(k => ['subject', 'text'].forEach(f => { get(k, f).value = ((saved && saved[k]) || DEFAULTS[k])[f]; }));
    const screen = host.querySelector('#mail-screen');
    screen.value = (saved && saved.tela && saved.tela.text) || SCREEN;
    const payLabel = host.querySelector('#mail-pay-label'), payUrl = host.querySelector('#mail-pay-url');
    payLabel.value = (saved && saved.tela && saved.tela.buttonLabel) || ''; payUrl.value = (saved && saved.tela && saved.tela.buttonUrl) || '';
    const button = host.querySelector('button'), status = host.querySelector('[role="status"]');
    button.addEventListener('click', async () => {
      const data = {};
      for (const k of Object.keys(LABELS)) {
        data[k] = { subject: get(k, 'subject').value.trim(), text: get(k, 'text').value.trim().replace(/\r\n/g, '\n') };
        if (!data[k].subject || !data[k].text) { status.textContent = `Preencha "${LABELS[k]}".`; return; }
      }
      data.tela = { text: screen.value.trim() };
      if (!data.tela.text) { status.textContent = 'Preencha a mensagem da tela.'; return; }
      const rawUrl = payUrl.value.trim();
      if (rawUrl && !safeUrl(rawUrl)) { status.textContent = 'O link de pagamento precisa começar com https:// e ser um endereço válido.'; payUrl.focus(); return; }
      data.tela.buttonLabel = payLabel.value.trim().slice(0, 30); data.tela.buttonUrl = rawUrl ? safeUrl(rawUrl) : '';
      button.disabled = true; status.textContent = 'Salvando…';
      try { await api.save(data); status.textContent = 'Textos salvos.'; }
      catch (_) { status.textContent = 'Não foi possível salvar.'; }
      button.disabled = false;
    });
  }
  window.AjingEmail = { build, screenText, payButton, editor };
})();
