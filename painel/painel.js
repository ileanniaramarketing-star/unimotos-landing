/* ==========================================================================
   PAINEL INTERNO (/painel) — login estático, lista de leads e relatórios.
   JS simples (sem framework, sem dependências), como o resto do site.
   ========================================================================== */
(() => {
  'use strict';
  const $ = (s, c = document) => c.querySelector(s);
  const $$ = (s, c = document) => Array.from(c.querySelectorAll(s));

  const STATUS_LABEL = {
    sent: 'Enviado', 'dry-run': 'Simulado', retrying: 'Pendente', pendente: 'Pendente',
    failed: 'Falhou', duplicado: 'Duplicado', not_configured: 'CRM não configurado', no_token: 'CRM sem token'
  };
  const fmtDate = (ts) => new Date(ts).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', year: '2-digit', hour: '2-digit', minute: '2-digit' });
  const fmtDay = (ts) => new Date(ts).toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit', year: '2-digit' });
  const BRL = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });
  const fmtBrl = (n) => BRL.format(Number(n) || 0);
  const fmtInt = (n) => Number(n || 0).toLocaleString('pt-BR');
  const fmtPct = (x) => (Number(x || 0) * 100).toLocaleString('pt-BR', { maximumFractionDigits: 1 }) + '%';
  // situação do lead no Power CRM (vem da conciliação). "pendente" = tem código do CRM mas ainda não foi conferido.
  const SIT_LABEL = { aberto: 'Em andamento', ganho: 'Vendido', perdido: 'Descartado', nao_encontrado: 'Não encontrado', pendente: 'Não conciliado' };
  const fmtPhone = (e164) => { const d = String(e164 || '').replace(/\D/g, '').replace(/^55/, ''); return d.length >= 10 ? '(' + d.slice(0, 2) + ') ' + d.slice(2, -4) + '-' + d.slice(-4) : (e164 || ''); };

  /* ------------------------------------------------------------------ *
   * LOGIN / CADASTRO — fala direto com o Supabase Auth (chave pública "anon")
   * pra cadastrar ou entrar; o token que ele devolve é conferido pelo NOSSO
   * servidor uma única vez (/api/painel/login), que aí cria a sessão de sempre.
   * Cadastro é aberto: qualquer e-mail/senha válidos criam uma conta com
   * acesso a tudo (é um painel de gestão só, sem permissão por pessoa).
   * ------------------------------------------------------------------ */
  function initLogin() {
    const form = $('#loginForm'); if (!form) return;
    const btn = $('#loginBtn'), msg = $('#loginMsg'), toggle = $('#toggleModeBtn'), forgot = $('#forgotBtn');
    const title = $('#loginTitle'), sub = $('#loginSub');
    const userField = $('#loginUser').closest('.painel-field'), passField = $('#loginPass').closest('.painel-field'), pass2Field = $('#loginPass2Field');
    const passLabel = passField.querySelector('label'), passInput = $('#loginPass');
    const cfg = window.PAINEL_CONFIG || {};
    // 'login' | 'signup' | 'forgot' (pede o link por e-mail) | 'reset' (chegou pelo link do e-mail: define a nova senha)
    let mode = 'login';
    let recoveryToken = null; // token de acesso do link de recuperação (só na memória; nunca vai pro servidor antes da senha nova)

    const showMsg = (t, ok) => { msg.textContent = t; msg.className = 'painel-msg ' + (ok ? 'painel-msg--ok' : 'painel-msg--erro'); msg.hidden = false; };

    const MODES = {
      login:  { title: 'Painel interno', sub: 'Entre com seu e-mail e senha.', btn: 'Entrar', toggle: 'Ainda não tem conta? Cadastre-se' },
      signup: { title: 'Criar conta', sub: 'Cadastre-se para acessar o painel.', btn: 'Cadastrar', toggle: 'Já tem conta? Entrar' },
      forgot: { title: 'Recuperar senha', sub: 'Informe o e-mail da sua conta e enviaremos um link para criar uma nova senha.', btn: 'Enviar link de recuperação', toggle: 'Voltar para o login' },
      reset:  { title: 'Criar nova senha', sub: 'Escolha a nova senha para acessar o painel.', btn: 'Salvar nova senha', toggle: '' }
    };
    // keepMsg: mantém a mensagem que acabou de ser mostrada (ex.: "link enviado") em vez de limpá-la
    function applyMode(keepMsg) {
      const m = MODES[mode];
      title.textContent = m.title; sub.textContent = m.sub; btn.textContent = m.btn; toggle.textContent = m.toggle;
      userField.hidden = mode === 'reset';
      passField.hidden = mode === 'forgot';
      pass2Field.hidden = mode !== 'reset';
      passLabel.textContent = mode === 'reset' ? 'Nova senha' : 'Senha';
      passInput.autocomplete = mode === 'login' ? 'current-password' : 'new-password';
      forgot.hidden = mode !== 'login';
      toggle.hidden = mode === 'reset';
      const rs = $('#resendBtn'); if (rs) rs.hidden = true;
      if (mode === 'reset' || mode === 'forgot') { passInput.value = ''; $('#loginPass2').value = ''; }
      if (!keepMsg) msg.hidden = true;
    }
    toggle.addEventListener('click', () => { mode = mode === 'login' ? 'signup' : 'login'; applyMode(); });
    forgot.addEventListener('click', () => { mode = 'forgot'; applyMode(); $('#loginUser').focus(); });
    applyMode();

    // pede ao Supabase Auth pra criar a conta, entrar numa já existente ou mandar o e-mail de recuperação
    async function supabaseAuth(path, email, password, extra) {
      // redirect_to explícito: o link do e-mail volta pra tela de login do painel (não pra "/")
      const sep = path.includes('?') ? '&' : '?';
      const url = cfg.supabaseUrl + '/auth/v1/' + path + (path.startsWith('signup') || path === 'resend' || path === 'recover' ? sep + 'redirect_to=' + encodeURIComponent(location.origin + '/painel/login') : '');
      const r = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', apikey: cfg.supabaseAnonKey },
        body: JSON.stringify(Object.assign({ email, password }, extra || {}))
      });
      const j = await r.json().catch(() => ({}));
      return { ok: r.ok, status: r.status, data: j };
    }

    // botão "reenviar e-mail de confirmação" (link vence em 1h / pode ser consumido por antivírus de e-mail)
    function showResend(email) {
      let b = $('#resendBtn');
      if (!b) { b = document.createElement('button'); b.id = 'resendBtn'; b.type = 'button'; b.className = 'painel-link'; b.textContent = 'Reenviar e-mail de confirmação'; msg.insertAdjacentElement('afterend', b); }
      b.hidden = false;
      b.onclick = async () => {
        b.disabled = true;
        try {
          const r = await supabaseAuth('resend', email, undefined, { type: 'signup' });
          if (r.ok) showMsg('Enviamos um novo e-mail de confirmação. Clique no link mais recente.', true);
          else if (r.status === 429) showMsg('Limite de e-mails atingido. Aguarde cerca de 1 hora e tente de novo.');
          else showMsg('Não deu para reenviar agora. Tente novamente.');
        } catch (e) { showMsg('Falha de conexão. Tente de novo.'); }
        finally { b.disabled = false; }
      };
    }

    // link do e-mail volta pra cá com o token no #hash (ou um erro, se o link venceu).
    //  - recuperação de senha (type=recovery): NÃO entra sozinho; pede a nova senha (modo 'reset').
    //  - confirmação de cadastro: entra direto, sem pedir senha de novo.
    const hash = new URLSearchParams(location.hash.replace(/^#/, ''));
    if (hash.get('access_token') || hash.get('error_code')) {
      history.replaceState(null, '', location.pathname);
      if (hash.get('error_code')) showMsg('Esse link venceu ou já foi usado. Se você esqueceu a senha, clique em "Esqueci minha senha" para receber um link novo; se era a confirmação do cadastro, tente entrar com e-mail e senha.');
      else if (hash.get('type') === 'recovery') {
        recoveryToken = hash.get('access_token');
        mode = 'reset'; applyMode(); passInput.focus();
      } else {
        fetch('/api/painel/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ accessToken: hash.get('access_token') }) })
          .then((r) => { if (r.ok) location.href = '/painel/'; else showMsg('E-mail confirmado! Agora entre com seu e-mail e senha.', true); })
          .catch(() => showMsg('E-mail confirmado! Agora entre com seu e-mail e senha.', true));
      }
    }

    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      msg.hidden = true; btn.disabled = true;
      const email = $('#loginUser').value.trim(), pass = $('#loginPass').value;
      try {
        if (!cfg.supabaseUrl || !cfg.supabaseAnonKey) { showMsg('O painel ainda não foi configurado.'); return; }

        // ---- "Esqueci minha senha": o Supabase manda o e-mail com o link (resposta é a mesma exista a conta ou não) ----
        if (mode === 'forgot') {
          if (!/^\S+@\S+\.\S+$/.test(email)) { showMsg('Informe o e-mail da sua conta.'); return; }
          const res = await supabaseAuth('recover', email);
          if (res.ok) showMsg('Pronto! Se esse e-mail tiver conta no painel, enviamos um link para criar uma nova senha. Confira também a caixa de spam. O link vale por cerca de 1 hora.', true);
          else if (res.status === 429) showMsg('Você pediu e-mails demais. Aguarde alguns minutos e tente de novo.');
          else showMsg('Não deu para enviar o e-mail agora. Tente novamente.');
          return;
        }

        // ---- chegou pelo link do e-mail: grava a nova senha e já entra ----
        if (mode === 'reset') {
          const p2 = $('#loginPass2').value;
          if (!recoveryToken) { mode = 'forgot'; applyMode(); showMsg('Esse link não vale mais. Peça um novo abaixo.'); return; }
          if (pass.length < 6) { showMsg('A nova senha precisa ter pelo menos 6 caracteres.'); return; }
          if (pass !== p2) { showMsg('As duas senhas não são iguais.'); return; }
          const up = await fetch(cfg.supabaseUrl + '/auth/v1/user', {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json', apikey: cfg.supabaseAnonKey, Authorization: 'Bearer ' + recoveryToken },
            body: JSON.stringify({ password: pass })
          });
          const uj = await up.json().catch(() => ({}));
          if (!up.ok) {
            const code = uj.error_code || uj.code || '', m = uj.msg || uj.error_description || '';
            if (code === 'same_password' || /different from the old/i.test(m)) showMsg('Escolha uma senha diferente da anterior.');
            else if (code === 'weak_password' || /password/i.test(m) && up.status === 422) showMsg('Essa senha é fraca demais. Use mais caracteres, misturando letras e números.');
            else if (up.status === 401 || up.status === 403) { recoveryToken = null; mode = 'forgot'; applyMode(); showMsg('Esse link venceu ou já foi usado. Peça um novo abaixo.'); }
            else showMsg('Não deu para salvar a nova senha agora. Tente novamente.');
            return;
          }
          const tk = recoveryToken; recoveryToken = null;
          const ses = await fetch('/api/painel/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ accessToken: tk }) }).catch(() => null);
          if (ses && ses.ok) { location.href = '/painel/'; return; }
          mode = 'login'; applyMode(); showMsg('Senha alterada! Agora entre com a nova senha.', true);
          return;
        }

        let accessToken = null;
        if (mode === 'signup') {
          const res = await supabaseAuth('signup', email, pass);
          if (!res.ok) {
            const m = (res.data && res.data.msg) || (res.data && res.data.error_description) || '';
            if (res.status === 422 || /already registered|already exists/i.test(m)) showMsg('Esse e-mail já tem conta. Clique em "Já tem conta? Entrar".');
            else if (/password/i.test(m)) showMsg('Senha muito curta (mínimo 6 caracteres).');
            else showMsg('Não deu para cadastrar agora. Tente novamente.');
            return;
          }
          if (res.data && res.data.access_token) accessToken = res.data.access_token;
          else { mode = 'login'; applyMode(); showMsg('Conta criada! Confira seu e-mail para confirmar antes de entrar.', true); return; }
        } else {
          const res = await supabaseAuth('token?grant_type=password', email, pass);
          if (!res.ok) {
            const code = (res.data && (res.data.error_code || res.data.code)) || '';
            const m = (res.data && (res.data.msg || res.data.error_description)) || '';
            if (code === 'email_not_confirmed' || /not confirmed/i.test(m)) {
              showMsg('Seu e-mail ainda não foi confirmado. Abra o e-mail "Confirm your email address" (veja o spam) e clique no link. Se o link venceu, peça outro abaixo.');
              showResend(email);
            }
            else if (res.status === 429) showMsg('Muitas tentativas. Aguarde alguns minutos e tente de novo.');
            else if (res.status === 400) showMsg('E-mail ou senha incorretos.');
            else showMsg('Não deu para entrar agora. Tente novamente.');
            return;
          }
          accessToken = res.data && res.data.access_token;
        }
        if (!accessToken) { showMsg('Não deu para entrar agora. Tente novamente.'); return; }

        // token do Supabase confirmado pelo nosso servidor -> cria a sessão do painel (cookie de sempre)
        const r = await fetch('/api/painel/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ accessToken }) });
        if (r.ok) { location.href = '/painel/'; return; }
        if (r.status === 429) showMsg('Muitas tentativas. Aguarde alguns minutos e tente de novo.');
        else if (r.status === 503) showMsg('O painel ainda não foi configurado (faltam as credenciais no servidor).');
        else showMsg('Não deu para confirmar a sessão agora. Tente novamente.');
      } catch (e2) { showMsg('Falha de conexão. Verifique a internet e tente de novo.'); }
      finally { btn.disabled = false; }
    });
  }

  /* ------------------------------------------------------------------ *
   * DISPAROS EM MASSA (WhatsApp via Z-API) — a fila roda no servidor; aqui só
   * montamos a lista/mensagem/mídia, iniciamos e acompanhamos o andamento.
   * ------------------------------------------------------------------ */
  const normKey = (s) => String(s).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9_]+/g, '_').replace(/^_+|_+$/g, '');
  const digitsOf = (s) => String(s == null ? '' : s).replace(/\D/g, '');
  const looksPhone = (s) => digitsOf(s).length >= 10 && digitsOf(s).length <= 14;

  function splitCsvLine(line, d) {
    const out = []; let cur = '', q = false;
    for (let i = 0; i < line.length; i++) {
      const c = line[i];
      if (q) { if (c === '"') { if (line[i + 1] === '"') { cur += '"'; i++; } else q = false; } else cur += c; }
      else if (c === '"') q = true;
      else if (c === d) { out.push(cur.trim()); cur = ''; }
      else cur += c;
    }
    out.push(cur.trim());
    return out;
  }

  // texto colado / .csv -> { rows:[{nome,telefone,vars}], extras:[nomes das colunas extras] }
  function parseContacts(text) {
    const lines = String(text || '').replace(/\r/g, '').split('\n').filter((l) => l.trim());
    if (!lines.length) return { rows: [], extras: [] };
    const counts = [';', '\t', ','].map((d) => [d, lines[0].split(d).length - 1]).sort((a, b) => b[1] - a[1])[0];
    const delim = counts[1] > 0 ? counts[0] : null;
    const cells = (l) => {
      if (delim) return splitCsvLine(l, delim);
      const m = /^(.*?)[\s]+(\+?[\d()\-\s.]{10,})$/.exec(l.trim()); // "Maria 31999991111"
      if (m && m[1].trim()) return [m[1].trim(), m[2].trim()];
      return looksPhone(l) ? ['', l.trim()] : [l.trim()]; // só o telefone -> sem nome
    };
    let first = cells(lines[0]);
    const hasHeader = !first.some(looksPhone);
    let header = null, body = lines;
    if (hasHeader) { header = first.map((h, i) => normKey(h) || 'col' + (i + 1)); body = lines.slice(1); }
    const sample = cells(body[0] || '');
    let phoneIdx = header ? header.findIndex((h) => /(tel|cel|whats|fone|phone|numero)/.test(h)) : -1;
    if (phoneIdx < 0) phoneIdx = sample.findIndex(looksPhone);
    if (phoneIdx < 0) phoneIdx = 0;
    let nameIdx = header ? header.findIndex((h, i) => i !== phoneIdx && /(nome|name|cliente)/.test(h)) : -1;
    if (nameIdx < 0) nameIdx = sample.findIndex((c, i) => i !== phoneIdx);
    const names = (header || sample.map((_, i) => 'col' + (i + 1))).map((h, i) => (i === phoneIdx ? 'telefone' : i === nameIdx ? 'nome' : h));
    const extras = names.filter((n) => n !== 'telefone' && n !== 'nome');
    const rows = body.map((l) => {
      const c = cells(l); const vars = {};
      names.forEach((n, i) => { if (n !== 'telefone' && n !== 'nome' && c[i] !== undefined && c[i] !== '') vars[n] = c[i]; });
      return { nome: nameIdx >= 0 ? (c[nameIdx] || '') : '', telefone: c[phoneIdx] || '', vars };
    }).filter((r) => r.telefone);
    return { rows, extras };
  }

  function initDisparos() {
    const $d = (id) => document.getElementById(id);
    const form = $d('dispForm'); if (!form) return { active() {} };
    const msgEl = $d('dMsg'), statusEl = $d('dispStatus'), listaEl = $d('dLista'), msgBox = $d('dMensagem');
    let midia = null, pollTimer = null, openId = null, sending = false;

    const showMsg = (t, ok) => { msgEl.textContent = t; msgEl.className = 'painel-msg ' + (ok ? 'painel-msg--ok' : 'painel-msg--erro'); msgEl.hidden = false; };
    async function call(method, path, body) {
      const r = await fetch('/api/painel/disparos' + path, { method, headers: { 'Content-Type': 'application/json', Accept: 'application/json' }, body: body ? JSON.stringify(body) : undefined });
      if (r.status === 401) { location.href = '/painel/login'; return { ok: false, status: 401, data: {} }; }
      return { ok: r.ok, status: r.status, data: await r.json().catch(() => ({})) };
    }
    const ERR = {
      mensagem_vazia: 'Escreva a mensagem (ou escolha uma foto/vídeo).', lista_vazia: 'A lista de contatos está vazia.', nenhum_telefone_valido: 'Nenhum telefone válido na lista (use DDD + número).',
      lista_grande: 'Lista grande demais. Divida em disparos menores.', mensagem_longa: 'Mensagem longa demais (máximo 4000 caracteres).', not_configured: 'A Z-API ainda não foi configurada no servidor.',
      rate_limited: 'Muitos testes seguidos. Aguarde alguns minutos.', telefone_invalido: 'Telefone de teste inválido (use DDD + número).', envio_falhou: 'A Z-API recusou o envio.',
      midia_invalida: 'Mídia inválida. Envie o arquivo de novo.', intervalo_invalido: 'Intervalo inválido.'
    };
    const errText = (d, fb) => ERR[d && d.error] || fb;

    // ----- lista de contatos -----
    function parsed() { return parseContacts(listaEl.value); }
    function refreshList() {
      const { rows, extras } = parsed();
      const ok = rows.filter((r) => digitsOf(r.telefone).length >= 10).length;
      $d('dListaInfo').textContent = rows.length ? ok + ' contato(s) com telefone' + (rows.length - ok ? ' · ' + (rows.length - ok) + ' inválido(s)' : '') : 'Nenhum contato ainda.';
      const box = $d('dVars'); box.textContent = '';
      for (const v of ['nome', 'primeiro_nome'].concat(extras)) {
        const b = document.createElement('button'); b.type = 'button'; b.textContent = '{' + v + '}';
        b.addEventListener('click', () => { const s = msgBox.selectionStart || msgBox.value.length, e = msgBox.selectionEnd || s; msgBox.value = msgBox.value.slice(0, s) + '{' + v + '}' + msgBox.value.slice(e); msgBox.focus(); msgBox.selectionStart = msgBox.selectionEnd = s + v.length + 2; });
        box.appendChild(b);
      }
      refreshTime(ok);
    }
    function refreshTime(n) {
      const min = Number($d('dMin').value) || 15, max = Number($d('dMax').value) || min;
      const count = n == null ? parsed().rows.length : n;
      const sec = count * ((min + max) / 2), h = Math.floor(sec / 3600), m = Math.round((sec % 3600) / 60);
      $d('dTempo').textContent = count ? 'Tempo estimado: ' + (h ? h + ' h ' : '') + m + ' min (um envio a cada ' + min + '–' + max + ' s, de forma aleatória, para proteger o número).' : '';
    }
    listaEl.addEventListener('input', refreshList);
    $d('dMin').addEventListener('input', () => refreshTime()); $d('dMax').addEventListener('input', () => refreshTime());
    $d('dArquivo').addEventListener('change', async (e) => {
      const f = e.target.files[0]; if (!f) return;
      try { listaEl.value = await f.text(); refreshList(); } catch (e2) { showMsg('Não deu para ler o arquivo.'); }
      e.target.value = '';
    });

    // ----- mídia -----
    function clearMedia() { midia = null; $d('dMidiaPreview').textContent = ''; $d('dMidiaInfo').textContent = ''; $d('dMidiaRemover').hidden = true; }
    $d('dMidiaRemover').addEventListener('click', clearMedia);
    $d('dMidia').addEventListener('change', async (e) => {
      const f = e.target.files[0]; e.target.value = ''; if (!f) return;
      const isVideo = f.type === 'video/mp4', isImg = /^image\/(jpeg|png|webp)$/.test(f.type);
      if (!isVideo && !isImg) { showMsg('Formato não aceito. Use JPG, PNG, WEBP ou MP4.'); return; }
      if (f.size > (isVideo ? 16 : 5) * 1024 * 1024) { showMsg(isVideo ? 'Vídeo acima de 16 MB.' : 'Foto acima de 5 MB.'); return; }
      $d('dMidiaInfo').textContent = 'Enviando arquivo…'; msgEl.hidden = true;
      try {
        const dataUrl = await new Promise((res, rej) => { const fr = new FileReader(); fr.onload = () => res(fr.result); fr.onerror = rej; fr.readAsDataURL(f); });
        const r = await call('POST', '/midia', { contentType: f.type, data: String(dataUrl).split(',')[1] });
        if (!r.ok) { $d('dMidiaInfo').textContent = ''; showMsg(r.status === 413 ? 'Arquivo grande demais.' : 'Não deu para enviar o arquivo. Tente de novo.'); return; }
        midia = { url: r.data.url, tipo: r.data.tipo };
        $d('dMidiaInfo').textContent = f.name; $d('dMidiaRemover').hidden = false;
        const pv = $d('dMidiaPreview'); pv.textContent = '';
        const el = document.createElement(isVideo ? 'video' : 'img'); el.src = URL.createObjectURL(f); if (isVideo) el.controls = true; else el.alt = 'Prévia'; pv.appendChild(el);
      } catch (e2) { $d('dMidiaInfo').textContent = ''; showMsg('Falha ao enviar o arquivo.'); }
    });

    // ----- teste e início -----
    $d('dTesteBtn').addEventListener('click', async () => {
      msgEl.hidden = true; const btn = $d('dTesteBtn'); btn.disabled = true;
      const first = parsed().rows[0] || {};
      try {
        const r = await call('POST', '/teste', { telefone: $d('dTeste').value, mensagem: msgBox.value, nome: first.nome || 'Cliente', vars: first.vars || {}, midia });
        showMsg(r.ok ? 'Teste enviado! Confira no seu WhatsApp.' : errText(r.data, 'Não deu para enviar o teste.'), r.ok);
      } catch (e) { showMsg('Falha de conexão.'); } finally { btn.disabled = false; }
    });
    form.addEventListener('submit', async (e) => {
      e.preventDefault(); if (sending) return; msgEl.hidden = true;
      const { rows } = parsed();
      if (!rows.length) { showMsg(ERR.lista_vazia); return; }
      if (!msgBox.value.trim() && !midia) { showMsg(ERR.mensagem_vazia); return; }
      const min = Number($d('dMin').value) || 15, max = Number($d('dMax').value) || min;
      if (!confirm('Iniciar o disparo para ' + rows.length + ' contato(s), com um envio a cada ' + min + '–' + max + ' segundos?\n\nDepois de iniciado dá para pausar ou cancelar.')) return;
      sending = true; const btn = $d('dIniciar'); btn.disabled = true;
      try {
        const r = await call('POST', '', { nome: $d('dNome').value, mensagem: msgBox.value, midia, intervaloMin: min, intervaloMax: max, destinatarios: rows });
        if (!r.ok) { showMsg(errText(r.data, r.status === 413 ? 'Lista grande demais.' : 'Não deu para iniciar o disparo agora.')); return; }
        const d = r.data; showMsg('Disparo iniciado para ' + d.total + ' contato(s)' + (d.invalidos ? ' · ' + d.invalidos + ' telefone(s) inválido(s) ignorado(s)' : '') + (d.duplicados ? ' · ' + d.duplicados + ' repetido(s) ignorado(s)' : '') + '.', true);
        form.reset(); clearMedia(); refreshList(); refresh();
      } catch (e2) { showMsg('Falha de conexão.'); } finally { sending = false; btn.disabled = false; }
    });

    // ----- acompanhamento -----
    const STATUS = { rodando: 'Enviando', pausado: 'Pausado', concluido: 'Concluído', cancelado: 'Cancelado', pendente: 'Na fila', enviando: 'Enviando', enviado: 'Enviado', falhou: 'Falhou' };
    const badge = (s) => { const sp = document.createElement('span'); sp.className = 'status-badge status-' + s; sp.textContent = STATUS[s] || s; return sp; };
    const txt = (tag, t, cls) => { const el = document.createElement(tag); el.textContent = t; if (cls) el.className = cls; return el; };
    function actionBtn(label, fn) { const b = txt('button', label, 'disp-link'); b.type = 'button'; b.addEventListener('click', async () => { b.disabled = true; try { await fn(); } finally { refresh(); } }); return b; }

    function renderList(camps) {
      const box = $d('dLista2'); box.textContent = '';
      if (!camps.length) { box.appendChild(txt('p', 'Nenhum disparo ainda.', 'disp-hint')); return; }
      for (const c of camps) {
        const item = document.createElement('div'); item.className = 'disp-item';
        const top = document.createElement('div'); top.className = 'disp-item__top';
        top.append(txt('span', c.nome, 'disp-item__name'), badge(c.status));
        const done = c.enviados + c.falhas, pct = c.total ? Math.round((done / c.total) * 100) : 0;
        const bar = document.createElement('div'); bar.className = 'disp-bar'; const fill = document.createElement('i'); fill.style.width = pct + '%'; bar.appendChild(fill);
        const meta = txt('div', c.enviados + ' enviado(s) · ' + c.falhas + ' falha(s) · ' + c.restantes + ' restante(s) de ' + c.total + ' — ' + fmtDate(c.criadoEm), 'disp-item__meta');
        const act = document.createElement('div'); act.className = 'disp-actions';
        if (c.status === 'rodando') act.appendChild(actionBtn('Pausar', () => call('POST', '/' + c.id + '/pausar', {})));
        if (c.status === 'pausado') act.appendChild(actionBtn('Retomar', () => call('POST', '/' + c.id + '/retomar', {})));
        if (c.status === 'rodando' || c.status === 'pausado') act.appendChild(actionBtn('Cancelar', async () => { if (confirm('Cancelar este disparo? Quem ainda não recebeu não receberá.')) await call('POST', '/' + c.id + '/cancelar', {}); }));
        const ver = txt('button', openId === c.id ? 'Ocultar contatos' : 'Ver contatos', 'disp-link'); ver.type = 'button';
        ver.addEventListener('click', () => { openId = openId === c.id ? null : c.id; refresh(); }); act.appendChild(ver);
        item.append(top, bar, meta);
        if (c.motivo && c.status === 'pausado') item.appendChild(txt('div', c.motivo, 'disp-motivo'));
        item.appendChild(act);
        box.appendChild(item);
      }
    }
    async function renderDetail() {
      const box = $d('dDetalhe'); box.hidden = !openId; if (!openId) { box.textContent = ''; return; }
      const r = await call('GET', '/' + openId); if (!r.ok) return;
      const c = r.data.campanha; box.textContent = '';
      box.appendChild(txt('h3', 'Contatos de “' + c.nome + '”', 'disp-hint'));
      const wrap = document.createElement('div'); wrap.className = 'painel-table-wrap disp-detail-table';
      const t = document.createElement('table'); t.className = 'painel-table';
      const head = document.createElement('tr'); ['Nome', 'Telefone', 'Status', 'Detalhe'].forEach((h) => head.appendChild(txt('th', h)));
      const thead = document.createElement('thead'); thead.appendChild(head); t.appendChild(thead);
      const tb = document.createElement('tbody');
      for (const d of c.destinatarios) {
        const tr = document.createElement('tr'); const st = document.createElement('td'); st.appendChild(badge(d.status));
        tr.append(txt('td', d.nome || '—'), txt('td', fmtPhone(d.telefone)), st, txt('td', d.erro || (d.enviadoEm ? fmtDate(d.enviadoEm) : '—')));
        tb.appendChild(tr);
      }
      t.appendChild(tb); wrap.appendChild(t); box.appendChild(wrap);
      if (c.total > c.destinatarios.length) box.appendChild(txt('p', 'Mostrando os primeiros ' + c.destinatarios.length + ' de ' + c.total + '.', 'disp-hint'));
    }
    async function refresh() {
      try {
        const r = await call('GET', ''); if (!r.ok) return;
        const z = r.data.zapi || {};
        statusEl.className = 'disp-status ' + (z.connected ? 'is-ok' : 'is-bad');
        statusEl.textContent = !z.configured ? 'Z-API não configurada no servidor (faltam ZAPI_INSTANCE_ID, ZAPI_TOKEN e ZAPI_CLIENT_TOKEN). Dá para montar o disparo, mas ele só envia depois de configurar.'
          : z.connected ? 'WhatsApp conectado. Limite de ' + r.data.limiteDiario + ' envios por dia (proteção do número).'
          : 'WhatsApp DESCONECTADO na Z-API — reconecte lendo o QR code no painel da Z-API. Os disparos ficam parados até lá.';
        renderList(r.data.campanhas || []); await renderDetail();
      } catch (e) { /* tenta de novo no próximo ciclo */ }
    }
    refreshList();
    return {
      active(on) {
        if (pollTimer) { clearInterval(pollTimer); pollTimer = null; }
        if (on) { refresh(); pollTimer = setInterval(refresh, 5000); }
      }
    };
  }

  /* ------------------------------------------------------------------ *
   * PAINEL (leads + relatórios)
   * ------------------------------------------------------------------ */
  function initPanel() {
    const shell = $('#painelLeads'); if (!shell) return;

    $('#logoutBtn').addEventListener('click', async () => {
      try { await fetch('/api/painel/logout', { method: 'POST' }); } catch (e) { /* segue mesmo assim */ }
      location.href = '/painel/login';
    });

    // ----- abas -----
    const tabs = { leads: $('#tabBtnLeads'), relatorios: $('#tabBtnRelatorios'), disparos: $('#tabBtnDisparos') };
    const panels = { leads: $('#painelLeads'), relatorios: $('#painelRelatorios'), disparos: $('#painelDisparos') };
    const disparos = initDisparos();
    function showTab(name) {
      for (const k of Object.keys(tabs)) { tabs[k].classList.toggle('is-active', k === name); tabs[k].setAttribute('aria-selected', String(k === name)); panels[k].hidden = k !== name; }
      if (name === 'relatorios') loadReports().catch(() => {});
      disparos.active(name === 'disparos');
    }
    tabs.leads.addEventListener('click', () => showTab('leads'));
    tabs.relatorios.addEventListener('click', () => showTab('relatorios'));
    tabs.disparos.addEventListener('click', () => showTab('disparos'));

    async function api(path) {
      const r = await fetch(path, { headers: { Accept: 'application/json' } });
      if (r.status === 401) { location.href = '/painel/login'; return null; }
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return r.json();
    }

    // ----- LEADS -----
    const leadsForm = $('#leadsFilters'), body = $('#leadsBody'), empty = $('#leadsEmpty'), countEl = $('#leadsCount');
    function paramsFrom(form) {
      const p = new URLSearchParams();
      new FormData(form).forEach((v, k) => { if (v) p.set(k, v); });
      return p;
    }
    function cell(text, cls) { const td = document.createElement('td'); td.textContent = text == null || text === '' ? '—' : text; if (cls) td.className = cls; return td; }
    function statusBadge(status) {
      const td = document.createElement('td');
      const span = document.createElement('span');
      span.className = 'status-badge status-' + status;
      span.textContent = STATUS_LABEL[status] || status;
      td.appendChild(span);
      return td;
    }
    // texto longo que não deve alargar a tabela: corta com "…" e mostra inteiro ao passar o mouse
    function truncCell(text, cls, small) {
      const td = document.createElement('td');
      if (cls) td.className = cls;
      if (text == null || text === '') { td.textContent = '—'; td.classList.add('muted'); return td; }
      const s = document.createElement('span'); s.className = 'trunc' + (small ? ' trunc--sm' : ''); s.textContent = text; s.title = text;
      td.appendChild(s);
      return td;
    }

    // --- colunas que vêm da conciliação com o Power CRM ---
    function situacaoOf(l) { return l.crm ? (l.crm.situacao || 'aberto') : (l.negotiationCode ? 'pendente' : null); }
    function situacaoCell(l) {
      const td = document.createElement('td'); td.className = 'col-crm-start';
      const sit = situacaoOf(l);
      if (!sit) { td.textContent = '—'; td.classList.add('muted'); td.title = 'Sem código do CRM: o lead não chegou ao Power CRM.'; return td; }
      const span = document.createElement('span');
      span.className = 'status-badge sit-' + sit;
      span.textContent = SIT_LABEL[sit];
      if (sit === 'pendente') span.title = 'Ainda não conferido no Power CRM. Use "Conciliar com o Power CRM".';
      else if (sit === 'nao_encontrado') span.title = 'O Power CRM não tem mais essa negociação.';
      td.appendChild(span);
      return td;
    }
    function etapaCell(l) {
      const c = l.crm;
      return truncCell(c && c.situacao !== 'nao_encontrado' ? c.etapa : '', '', true);
    }
    function motivoCell(l) {
      const c = l.crm;
      if (!c || c.situacao !== 'perdido') return cell('', 'muted');
      const td = truncCell(c.motivo || 'Sem motivo informado');
      const viaTag = c.perdaVia === 'tag';
      td.title = [c.motivo, c.motivoObs, viaTag ? 'Marcado com a tag PERDIDO (o vendedor não arquivou a negociação)' : 'Arquivado no CRM' + (c.arquivadoEm ? ' em ' + fmtDay(c.arquivadoEm) : '')].filter(Boolean).join(' · ');
      if (viaTag) { const v = document.createElement('span'); v.className = 'crm-via'; v.textContent = 'tag'; td.appendChild(v); }
      return td;
    }
    // valores da cotação: ficam apagados enquanto o lead não foi vendido (não confundir com venda fechada)
    function moneyCell(l, key) {
      const c = l.crm, v = c && c[key];
      if (v == null) return cell('', 'num muted');
      const td = cell(fmtBrl(v), 'num' + (c.situacao === 'ganho' ? '' : ' muted'));
      if (c.situacao !== 'ganho') td.title = 'Valor da cotação (o lead ainda não foi vendido).';
      return td;
    }
    function vendaCell(l) {
      const c = l.crm;
      return c && c.vendaEm ? cell(fmtDay(c.vendaEm), 'crm-venda') : cell('', 'muted');
    }
    // ----- período (De/Até): mês vigente por padrão, atalhos prontos e calendário ao clicar no campo -----
    // "hoje" é o dia em Brasília, o mesmo fuso que o servidor usa para cortar o período
    function hojeBR() {
      const p = {};
      for (const x of new Intl.DateTimeFormat('en-US', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date())) p[x.type] = x.value;
      return { a: Number(p.year), m: Number(p.month), d: Number(p.day) };
    }
    const isoDia = (a, m, d) => new Date(Date.UTC(a, m - 1, d)).toISOString().slice(0, 10); // dia/mês fora da faixa "viram" sozinhos
    const PERIODOS = {
      hoje: ({ a, m, d }) => [isoDia(a, m, d), isoDia(a, m, d)],
      mes: ({ a, m, d }) => [isoDia(a, m, 1), isoDia(a, m, d)],
      mesPassado: ({ a, m }) => [isoDia(a, m - 1, 1), isoDia(a, m, 0)],
      dias90: ({ a, m, d }) => [isoDia(a, m, d - 89), isoDia(a, m, d)],
      tudo: () => ['', '']
    };
    // onSet: roda sempre que um atalho preenche as datas; onPick: só quando a pessoa clica (recarrega os dados)
    function initPeriodo(form, group, onSet, onPick) {
      const de = form.elements.from, ate = form.elements.to;
      const marcar = (nome) => $$('button', group).forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.periodo === nome)));
      const aplicar = (nome) => { [de.value, ate.value] = PERIODOS[nome](hojeBR()); marcar(nome); if (onSet) onSet(); };
      group.addEventListener('click', (e) => {
        const b = e.target.closest('button[data-periodo]'); if (!b) return;
        aplicar(b.dataset.periodo); onPick();
      });
      for (const campo of [de, ate]) {
        campo.addEventListener('input', () => marcar(null)); // data escolhida à mão: nenhum atalho fica marcado
        campo.addEventListener('click', () => { try { campo.showPicker(); } catch (e) { /* sem suporte: o ícone do campo continua abrindo */ } });
      }
      aplicar('mes');
    }

    let leadsPedido = 0, relatorioPedido = 0; // clicando rápido nos atalhos, só a resposta do último pedido vale
    async function loadLeads() {
      const pedido = ++leadsPedido;
      const data = await api('/api/painel/leads?' + paramsFrom(leadsForm).toString());
      if (!data || pedido !== leadsPedido) return;
      body.textContent = '';
      countEl.textContent = data.total + (data.total === 1 ? ' lead encontrado' : ' leads encontrados') + (data.leads.length < data.total ? ' (mostrando os ' + data.leads.length + ' mais recentes)' : '');
      empty.hidden = data.leads.length > 0;
      for (const l of data.leads) {
        const tr = document.createElement('tr');
        tr.append(
          cell(fmtDate(l.ts)), cell(l.nome), cell(fmtPhone(l.telefone)), cell(l.placa), cell(l.veiculo === 'carro' ? 'Carro' : 'Moto'),
          situacaoCell(l), etapaCell(l), motivoCell(l),
          cell(l.origem_form === 'whatsapp' ? 'Pop-up WhatsApp' : l.origem_form === 'meta_form' ? 'Formulário Meta' : 'Site'), cell(l.cta), cell(l.utm_source), cell(l.utm_medium), cell(l.utm_campaign), cell(l.utm_content), cell(l.utm_term), cell(l.placement), cell(l.keyword), cell(l.act_id), cell(l.utm_id), cell(l.gclid), cell(l.fbclid),
          cell(l.seller), statusBadge(l.status),
          truncCell(l.crm && l.crm.plano, 'col-crm-start', true), moneyCell(l, 'mensalidade'), moneyCell(l, 'adesao'), vendaCell(l),
          truncCell(l.crm && l.crm.tags && l.crm.tags.length ? l.crm.tags.join(' · ') : '', '', true)
        );
        body.appendChild(tr);
      }
    }
    // link de exportação acompanha os filtros atuais (baixa os dados brutos, não só os 200 da tela)
    const exportLink = $('#leadsExport');
    const syncExport = () => { const q = paramsFrom(leadsForm).toString(); exportLink.href = '/api/painel/leads.csv' + (q ? '?' + q : ''); };
    leadsForm.addEventListener('input', syncExport); leadsForm.addEventListener('change', syncExport); syncExport();
    const recarregarLeads = () => loadLeads().catch(() => { countEl.textContent = 'Não deu para carregar os leads agora.'; });
    leadsForm.addEventListener('submit', (e) => { e.preventDefault(); recarregarLeads(); });
    initPeriodo(leadsForm, $('#leadsPeriodo'), syncExport, recarregarLeads);

    // ----- RELATÓRIOS -----
    const reportForm = $('#reportFilters');
    function renderList(elId, rows, totalForPct) {
      const el = $(elId); el.textContent = '';
      if (!rows.length) { const p = document.createElement('p'); p.className = 'report-empty'; p.textContent = 'Sem dados ainda.'; el.appendChild(p); return; }
      for (const row of rows.slice(0, 12)) {
        const div = document.createElement('div'); div.className = 'report-row';
        const label = document.createElement('span'); label.textContent = row.label;
        const b = document.createElement('b'); b.textContent = row.count + (totalForPct ? ' (' + Math.round((row.count / totalForPct) * 100) + '%)' : '');
        div.append(label, b); el.appendChild(div);
      }
    }
    async function loadReports() {
      const pedido = ++relatorioPedido;
      const data = await api('/api/painel/relatorios?' + paramsFrom(reportForm).toString());
      if (!data || pedido !== relatorioPedido) return;
      $('#repTotal').firstChild.textContent = data.total;
      $('#repTotalSub').textContent = data.total === 1 ? 'lead no período' : 'leads no período';
      const f1 = (n) => (Math.round(n * 10) / 10).toLocaleString('pt-BR');
      $('#repMediaDia').textContent = f1(data.mediaDia || 0);
      $('#repMediaSemana').textContent = f1(data.mediaSemana || 0);
      $('#repMediaMes').textContent = f1(data.mediaMes || 0);
      $('#repMediaInfo').textContent = 'Base: ' + data.dias + (data.dias === 1 ? ' dia' : ' dias') + ' no período (semana = 7 dias, mês = 30).';
      renderList('#repVeiculo', data.porVeiculo, data.total);
      renderList('#repPlataforma', data.porPlataforma, data.total);
      renderList('#repCampanha', data.porCampanha, data.total);
      renderList('#repCriativo', data.porCriativo, data.total);
      renderList('#repFormulario', data.porFormulario, data.total);
      renderList('#repBotao', data.porBotao);
      renderList('#repMeio', data.porMeio, data.total);
      renderList('#repTermo', data.porTermo, data.total);
      renderList('#repPosicionamento', data.porPosicionamento, data.total);
      renderList('#repPalavraChave', data.porPalavraChave, data.total);
      renderList('#repConta', data.porConta, data.total);
      renderList('#repOrigem', data.porOrigemCrm);
      renderList('#repVendedor', data.porVendedor);
      renderList('#repStatus', data.porStatus, data.total);
      lastReport = data;
      renderInvest(data);
      renderFunil(data);
    }
    reportForm.addEventListener('submit', (e) => { e.preventDefault(); loadReports().catch(() => {}); });
    initPeriodo(reportForm, $('#reportPeriodo'), null, () => loadReports().catch(() => {}));

    /* ---------------------------------------------------------------- *
     * FUNIL DE VENDAS (Power CRM) — aba Relatórios
     * ---------------------------------------------------------------- */
    const DIM_LABEL = { campanha: 'Campanha', criativo: 'Criativo', plataforma: 'Plataforma', veiculo: 'Veículo', vendedor: 'Vendedor' };
    let lastReport = null, funilDim = 'campanha';
    const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; };
    const plural = (n, um, varios) => fmtInt(n) + ' ' + (n === 1 ? um : varios);
    const pctOf = (n, d) => (d ? fmtPct(n / d) : '—');
    function setMoney(id, v) { const n = $(id); n.textContent = ''; n.append(el('small', '', 'R$'), document.createTextNode(' ' + fmtBrl(v).replace(/^R\$\s?/, ''))); }

    function renderFunilRows() {
      if (!lastReport) return;
      const rows = ((lastReport.funilPor && lastReport.funilPor[funilDim]) || []).filter((r) => !r.semLeads); // campanha/anúncio só com gasto aparece em "Investimento"
      $('#funilColLabel').textContent = DIM_LABEL[funilDim];
      const tb = $('#funilBodyRows'); tb.textContent = '';
      for (const r of rows) {
        const tr = document.createElement('tr');
        const lab = el('td', 'sticky-col');
        const txt = funilDim === 'veiculo' ? (r.label === 'carro' ? 'Carro' : r.label === 'moto' ? 'Moto' : r.label) : r.label;
        const s = el('span', 'label', txt); s.title = txt; lab.appendChild(s);
        const num = (text, cls) => el('td', 'num' + (cls ? ' ' + cls : ''), text);
        const count = (v) => num(fmtInt(v), v ? '' : 'is-zero');           // zero fica apagado
        const win = (v, text) => num(text, v ? 'is-win' : 'is-zero');      // vendas em verde
        tr.append(
          lab, num(fmtInt(r.leads)), count(r.abertos), count(r.vistorias), count(r.liberadas), win(r.ganhos, fmtInt(r.ganhos)), count(r.perdidos),
          win(r.ganhos, pctOf(r.ganhos, r.leads)),
          win(r.mensalidades, r.mensalidades ? fmtBrl(r.mensalidades) : '—'), win(r.adesoes, r.adesoes ? fmtBrl(r.adesoes) : '—')
        );
        tb.appendChild(tr);
      }
    }

    function renderFunil(data) {
      const f = data.funil || {};
      const empty = $('#funilEmpty'), bodyEl = $('#funilBody');
      const conc = f.conciliados || 0, leads = f.leads || 0;
      const naoEnc = f.naoEncontrados || 0, pend = Math.max(0, leads - conc - naoEnc);
      // nada para mostrar: ou ninguém chegou ao CRM no período, ou ainda não foi conciliado
      if (!leads || (!conc && !naoEnc)) {
        bodyEl.hidden = true; empty.hidden = false; empty.textContent = '';
        if (!leads) { empty.append(el('b', '', 'Nenhum lead com código do Power CRM neste período.'), document.createTextNode('Só entram aqui leads que foram enviados ao CRM com sucesso.')); }
        else { empty.append(el('b', '', plural(leads, 'lead aguarda', 'leads aguardam') + ' a primeira conciliação.'), document.createTextNode('Clique em "Conciliar com o Power CRM" para trazer a etapa, o descarte (com motivo) e a venda de cada um.')); }
        return;
      }
      empty.hidden = true; bodyEl.hidden = false;

      $('#kLeads').textContent = fmtInt(leads);
      $('#kLeadsSub').textContent = !naoEnc && !pend ? 'todos conciliados' : [fmtInt(conc) + ' conciliados', naoEnc ? fmtInt(naoEnc) + ' não encontrados' : '', pend ? fmtInt(pend) + ' pendentes' : ''].filter(Boolean).join(' · ');
      $('#kAbertos').textContent = fmtInt(f.abertos);
      $('#kAbertosSub').textContent = pctOf(f.abertos, conc) + ' dos conciliados';
      $('#kVistorias').textContent = fmtInt(f.vistorias);
      $('#kVistoriasSub').textContent = pctOf(f.vistorias, conc) + ' dos conciliados';
      $('#kLiberadas').textContent = fmtInt(f.liberadas);
      const libDesc = f.liberadasDescartadas ? '+' + plural(f.liberadasDescartadas, 'descartado', 'descartados') + ' nessa etapa' : '';
      $('#kLiberadasSub').textContent = [f.liberadas ? pctOf(f.liberadas, conc) + ' dos conciliados' : 'nenhum nessa etapa agora', libDesc].filter(Boolean).join(' · ');
      $('#kPerdidos').textContent = fmtInt(f.perdidos);
      $('#kPerdidosSub').textContent = pctOf(f.perdidos, conc) + ' dos conciliados';
      $('#kGanhos').textContent = fmtInt(f.ganhos);
      $('#kGanhosSub').textContent = pctOf(f.ganhos, conc) + ' dos conciliados';
      $('#kTaxa').textContent = fmtPct(f.taxaVenda);
      setMoney('#kMensal', f.mensalidades); setMoney('#kAdesao', f.adesoes);

      // barra de situação (cada trecho com o nome e o número na legenda)
      const parts = [
        ['Vendidos', f.ganhos, '#28be6e'], ['Em andamento', f.abertos, '#789aff'], ['Descartados', f.perdidos, '#e5484d'],
        ['Não encontrados no CRM', naoEnc, '#6d6d75'], ['Ainda não conciliados', pend, '#3a3a40']
      ].filter((p) => p[1] > 0);
      const bar = $('#sitBarBar'), legend = $('#sitBarLegend'); bar.textContent = ''; legend.textContent = '';
      bar.setAttribute('aria-label', 'Situação dos leads no CRM: ' + parts.map((p) => fmtInt(p[1]) + ' ' + p[0].toLowerCase()).join(', '));
      for (const [label, n, color] of parts) {
        const seg = document.createElement('i'); seg.style.flex = n + ' 1 0'; seg.style.setProperty('--c', color); seg.title = label + ': ' + fmtInt(n); bar.appendChild(seg);
        const li = el('span'); li.style.setProperty('--c', color); li.append(document.createTextNode(label + ' '), el('b', '', fmtInt(n))); legend.appendChild(li);
      }

      renderFunilRows();

      // o que ficou de fora das contas, dito com todas as letras
      const notes = [];
      if (f.semCodigo) notes.push(plural(f.semCodigo, 'lead não chegou', 'leads não chegaram') + ' ao Power CRM (sem código: duplicado ou falha de envio) e ficam fora do funil');
      if (pend) notes.push(plural(pend, 'lead ainda não foi conciliado', 'leads ainda não foram conciliados') + ' (clique em Conciliar)');
      if (naoEnc) notes.push(plural(naoEnc, 'lead não foi encontrado', 'leads não foram encontrados') + ' no Power CRM (negociação apagada lá?)');
      $('#funilNota').textContent = notes.length ? notes.join(' · ') + '.' : '';

      renderList('#repEtapaCrm', data.porEtapaCrm || [], conc);
      renderList('#repMotivoCrm', data.porMotivoCrm || [], f.perdidos);
      renderList('#repTagCrm', data.porTagCrm || []);
    }
    $$('#funilDim button').forEach((b) => b.addEventListener('click', () => {
      funilDim = b.getAttribute('data-dim');
      $$('#funilDim button').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
      renderFunilRows();
    }));

    /* ---------------------------------------------------------------- *
     * INVESTIMENTO EM ANÚNCIOS — gasto do Meta/Google (sincronizado por
     * `npm run ads:sync`) cruzado com os leads e, depois da conciliação, as vendas.
     * ---------------------------------------------------------------- */
    let investDim = 'campanha';
    const brDia = (iso) => (iso ? iso.slice(8, 10) + '/' + iso.slice(5, 7) : '');
    const brQuando = (iso) => (iso ? new Date(iso).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }).replace(',', '') : '');
    const brlOrDash = (v) => (v == null || v === 0 ? '—' : fmtBrl(v));

    function renderInvestRows() {
      if (!lastReport) return;
      const conc = (lastReport.funil && lastReport.funil.conciliados) || 0; // sem nenhuma conciliação, "vendidos 0" enganaria: mostra traço
      const rows = ((lastReport.funilPor && lastReport.funilPor[investDim]) || []).filter((r) => r.investimento > 0 || r.leads > 0);
      $('#investColLabel').textContent = DIM_LABEL[investDim];
      const tb = $('#investBodyRows'); tb.textContent = '';
      for (const r of rows) {
        const tr = document.createElement('tr');
        const lab = el('td', 'sticky-col');
        const s = el('span', 'label', r.label); s.title = r.label; lab.appendChild(s);
        if (r.foraDoPainel) { const t = el('span', 'label-tag', 'sem lead no painel'); t.title = 'Tem gasto, mas nenhum lead registrado aqui (ex.: conversa direta no WhatsApp). Não entra no custo por lead.'; lab.appendChild(t); }
        else if (!r.semLeads && !(r.investimento > 0)) { const t = el('span', 'label-tag', 'sem gasto ligado'); t.title = 'Leads sem campanha/anúncio identificado (link sem UTM, parâmetro em branco ou nome que não bate com o gerenciador).'; lab.appendChild(t); }
        const num = (text, cls) => el('td', 'num' + (cls ? ' ' + cls : ''), text);
        tr.append(
          lab, num(brlOrDash(r.investimento), r.investimento ? '' : 'is-zero'), num(r.cliques ? fmtInt(r.cliques) : '—', r.cliques ? '' : 'is-zero'),
          num(fmtInt(r.leads), r.leads ? '' : 'is-zero'), num(r.cpl != null ? fmtBrl(r.cpl) : '—', r.cpl != null ? '' : 'is-zero'),
          num(conc ? fmtInt(r.ganhos) : '—', conc && r.ganhos ? 'is-win' : 'is-zero'), num(r.custoVenda != null ? fmtBrl(r.custoVenda) : '—', r.custoVenda != null ? 'is-win' : 'is-zero')
        );
        tb.appendChild(tr);
      }
    }

    function renderInvest(data) {
      const a = data.anuncios || {}, f = data.funil || {};
      const empty = $('#investEmpty'), bodyEl = $('#investBody');
      if (!a.disponivel) {
        bodyEl.hidden = true; empty.hidden = false; empty.textContent = '';
        const MSG = {
          sem_tabela: ['O gasto dos anúncios ainda não está ligado a este painel.', 'Falta criar a tabela no banco (migration 0006) e rodar a primeira sincronização.'],
          sem_dados: ['O gasto dos anúncios ainda não foi sincronizado.', 'No computador da gestão, rode "npm run ads:sync" para buscar o gasto do Meta e do Google.'],
          erro: ['Não consegui ler o gasto dos anúncios agora.', 'Os leads e o funil continuam funcionando. Tente de novo em instantes.']
        };
        const m = MSG[a.motivo] || MSG.sem_dados;
        empty.append(el('b', '', m[0]), document.createTextNode(m[1]));
        return;
      }
      // período inteiro depois da última sincronização: "R$ 0,00" pareceria que nada foi gasto
      const deFiltro = reportForm.elements.from.value;
      const sincDia = a.atualizadoEm ? new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/Sao_Paulo' }).format(new Date(a.atualizadoEm)) : '';
      if (deFiltro && sincDia && deFiltro > sincDia) {
        bodyEl.hidden = true; empty.hidden = false; empty.textContent = '';
        empty.append(el('b', '', 'O gasto deste período ainda não foi sincronizado.'), document.createTextNode('A última sincronização foi em ' + brDia(sincDia) + '. No computador da gestão, rode "npm run ads:sync" para buscar o gasto do Meta e do Google.'));
        return;
      }
      empty.hidden = true; bodyEl.hidden = false;
      const conc = f.conciliados || 0;

      setMoney('#kInvest', f.investimento || 0);
      $('#kInvestSub').textContent = f.investimentoOutras > 0 ? '+ ' + fmtBrl(f.investimentoOutras) + ' em outras campanhas da conta' : 'campanhas que geram lead no painel';
      if (f.cpl != null) setMoney('#kCpl', f.cpl); else $('#kCpl').textContent = '—';
      $('#kCplSub').textContent = f.leadsPagos ? 'investimento ÷ ' + plural(f.leadsPagos, 'lead de anúncio', 'leads de anúncio') + ' no CRM' : 'nenhum lead de anúncio no período';
      if (f.custoVenda != null) setMoney('#kCac', f.custoVenda); else $('#kCac').textContent = '—';
      $('#kCacSub').textContent = !conc ? 'aguardando a conciliação do CRM' : f.ganhosPagos ? 'investimento ÷ ' + plural(f.ganhosPagos, 'venda', 'vendas') : 'nenhuma venda no período';

      renderInvestRows();

      const notes = [];
      notes.push('Gasto de ' + brDia(a.desde) + ' a ' + brDia(a.ate) + ', atualizado em ' + brQuando(a.atualizadoEm) + (a.atrasoDias >= 1 ? ' — faltam os dias depois de ' + brDia(a.ate) + ' (rode "npm run ads:sync" para atualizar)' : ''));
      notes.push('Custo por lead = investimento ÷ leads de anúncio que chegaram ao CRM');
      if (f.leadsSemCriativo > 0 && investDim === 'criativo') notes.push(plural(f.leadsSemCriativo, 'lead veio', 'leads vieram') + ' sem o criativo identificado (link sem UTM ou com o parâmetro em branco): o custo por criativo fica acima do real');
      $('#investNota').textContent = notes.join(' · ') + '.';

      // conferência: o que a plataforma contou × o que o site registrou
      const tb = $('#confBodyRows'); tb.textContent = '';
      const NOME = { meta: 'Meta Ads', google: 'Google Ads' };
      for (const c of a.conferencia || []) {
        const tr = document.createElement('tr');
        const lab = el('td', '', NOME[c.plataforma] || c.plataforma); lab.style.fontWeight = '700'; lab.style.color = '#fff';
        const num = (text) => el('td', 'num', text);
        tr.append(lab, num(fmtBrl(c.investimento)), num(fmtInt(c.cliques)), num(fmtInt(c.leadsPlataforma)), num(fmtInt(c.contatosPlataforma)), num(fmtInt(c.leadsPainel)));
        tb.appendChild(tr);
      }
      $('#confNota').textContent = '"Leads (plataforma)" = o que o Meta/Google contaram como lead; "Leads no site" = o que o formulário do site registrou. "Outros contatos": conversas no WhatsApp (Meta) e ligações/demais conversões (Google). Diferenças pequenas são normais (bloqueio de rastreio, envios duplicados).';
    }
    $$('#investDim button').forEach((b) => b.addEventListener('click', () => {
      investDim = b.getAttribute('data-dim');
      $$('#investDim button').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
      if (lastReport) renderInvest(lastReport); // refaz a tabela e a nota (o aviso de criativo só aparece em "Criativo")
    }));

    /* ---------------------------------------------------------------- *
     * BOTÃO "Conciliar com o Power CRM" (aparece em Leads e em Relatórios)
     * O servidor busca no CRM a etapa/descarte/venda de cada lead e grava
     * nos leads; aqui só disparamos, mostramos o andamento e o resultado.
     * ------------------------------------------------------------------ */
    const crm = (() => {
      const bars = $$('[data-crm-bar]');
      const results = $$('[data-crm-result]');
      const SYNC_ERR = {
        no_token: 'O token do Power CRM ainda não foi configurado no servidor.',
        em_andamento: 'Já existe uma conciliação rodando agora (talvez iniciada por outra pessoa). Aguarde ela terminar.',
        crm_auth: 'O Power CRM recusou o acesso (token inválido ou expirado). Confira o token no servidor.',
        crm_indisponivel: 'O Power CRM não respondeu agora. Tente de novo em alguns minutos.',
        store_unavailable: 'Não deu para acessar o banco de leads agora. Tente de novo.',
        migration_pendente: 'O banco ainda não tem as colunas da conciliação (migration 0005). Aplique-a antes de conciliar.',
        forbidden: 'O servidor recusou o pedido. Recarregue a página e tente de novo.',
        unsupported_media_type: 'O servidor recusou o pedido. Recarregue a página e tente de novo.'
      };
      let st = null, busy = false;

      function render() {
        const running = busy || (st && st.emAndamento);
        let info;
        if (!st) info = 'Não deu para verificar a última conciliação.';
        else if (!st.configurado) info = 'O token do Power CRM ainda não foi configurado no servidor.';
        else if (running) info = 'Conciliando com o Power CRM… pode levar até 1 minuto.';
        else if (!st.elegiveis) info = 'Nenhum lead com código do CRM ainda.';
        else if (!st.ultima) info = plural(st.elegiveis, 'lead com código do CRM ainda não conciliado.', 'leads com código do CRM ainda não conciliados.');
        else info = 'Última conciliação: ' + fmtDate(st.ultima) + ' · ' + fmtInt(st.conciliados) + ' de ' + fmtInt(st.elegiveis) + ' leads conciliados';
        for (const b of bars) {
          $('[data-crm-info]', b).textContent = info;
          const btn = $('[data-crm-btn]', b);
          btn.disabled = !!running || !st || !st.configurado;
          btn.classList.toggle('is-busy', !!running);
          btn.setAttribute('aria-busy', String(!!running));
          $('[data-crm-label]', b).textContent = running ? 'Conciliando…' : 'Conciliar com o Power CRM';
        }
      }
      function show(kind, parts) { // parts: [{ b?: texto em destaque, t: texto }] ou string
        for (const r of results) {
          r.textContent = ''; r.className = 'crm-result crm-result--' + kind; r.hidden = false;
          const [head, ...items] = Array.isArray(parts) ? parts : [parts];
          r.append(el('b', '', head));
          if (items.length) { const ul = document.createElement('ul'); for (const t of items) ul.appendChild(el('li', '', t)); r.appendChild(ul); }
        }
      }
      const hide = () => results.forEach((r) => { r.hidden = true; });

      async function refresh() {
        try {
          const r = await fetch('/api/painel/crm-sync', { headers: { Accept: 'application/json' } });
          if (r.status === 401) { location.href = '/painel/login'; return; }
          st = r.ok ? await r.json() : null;
          if (!r.ok && r.status === 503) { const d = await r.json().catch(() => ({})); if (d.error === 'migration_pendente') show('erro', SYNC_ERR.migration_pendente); }
        } catch (e) { st = null; }
        render();
        // outra pessoa está conciliando: acompanha até terminar (o botão volta sozinho)
        if (st && st.emAndamento && !busy) setTimeout(refresh, 5000);
      }

      function summary(d) {
        const seg = Math.max(1, Math.round((d.duracaoMs || 0) / 1000));
        // o CRM não respondeu para nada: não é "concluída", é uma falha (os leads ficam como estavam)
        const failedAll = !d.conciliados && !d.naoEncontrados && ((d.diasComFalha && d.diasComFalha.length) || d.semResposta);
        const head = failedAll ? 'Não foi possível conciliar agora' : d.simulacao ? 'Simulação concluída (nada foi gravado)' : 'Conciliação concluída em ' + seg + ' s';
        const m = d.mudancas || {};
        const lines = [];
        if (!failedAll) lines.push(plural(d.conciliados, 'lead conferido', 'leads conferidos') + ' no Power CRM · ' + (d.atualizados ? plural(d.atualizados, 'atualizado', 'atualizados') : 'nenhuma mudança') + (d.inalterados ? ' · ' + plural(d.inalterados, 'sem mudança', 'sem mudança') : ''));
        const news = [];
        if (m.novosGanhos) news.push(plural(m.novosGanhos, 'novo vendido', 'novos vendidos'));
        if (m.novosDescartes) news.push(plural(m.novosDescartes, 'novo descartado', 'novos descartados'));
        if (m.mudaramDeEtapa) news.push(plural(m.mudaramDeEtapa, 'mudou de etapa', 'mudaram de etapa'));
        if (news.length) lines.push('Desde a última vez: ' + news.join(' · '));
        const warn = [];
        if (d.parcial) warn.push('O tempo acabou antes de conferir tudo. Clique em Conciliar de novo para continuar.');
        if (d.diasComFalha && d.diasComFalha.length) warn.push('O Power CRM não respondeu para ' + plural(d.diasComFalha.length, 'dia', 'dias') + ' do período; os leads desses dias ficaram como estavam.');
        if (d.semResposta) warn.push(plural(d.semResposta, 'lead não pôde ser verificado', 'leads não puderam ser verificados') + ' agora. Tente de novo em instantes.');
        if (d.naoEncontrados) warn.push(plural(d.naoEncontrados, 'lead não existe mais', 'leads não existem mais') + ' no Power CRM (aparecem como "Não encontrado").');
        show(failedAll ? 'erro' : warn.length ? 'aviso' : 'ok', [head].concat(lines, warn));
      }

      // a conexão pode cair antes do fim (o servidor continua trabalhando): espera ele terminar e avisa
      async function waitServer(msgIfDone) {
        const until = Date.now() + 150000;
        while (Date.now() < until) {
          await new Promise((r) => setTimeout(r, 4000));
          try {
            const r = await fetch('/api/painel/crm-sync', { headers: { Accept: 'application/json' } });
            if (r.status === 401) { location.href = '/painel/login'; return false; }
            const d = r.ok ? await r.json() : null;
            if (d && !d.emAndamento) { st = d; show('aviso', msgIfDone); return true; }
          } catch (e) { /* tenta de novo */ }
        }
        show('aviso', 'A conciliação ainda está rodando no servidor. Atualize a página em alguns instantes.');
        return false;
      }

      async function run() {
        if (busy || !st || !st.configurado) return;
        busy = true; hide(); render();
        let status = 0, data = null;
        try {
          const r = await fetch('/api/painel/crm-sync', { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json' }, body: '{}' });
          if (r.status === 401) { location.href = '/painel/login'; return; }
          status = r.status; data = await r.json().catch(() => null);
        } catch (e) { /* cai no bloco "sem resposta" abaixo */ }
        let finished = true;
        if (data && data.ok) summary(data);
        else if (data && data.error === 'em_andamento') finished = await waitServer('A conciliação que já estava rodando terminou. Os dados abaixo estão atualizados.');
        else if (data && data.error) show('erro', SYNC_ERR[data.error] || ('Não deu para conciliar agora (erro ' + status + ').'));
        else finished = await waitServer('A conexão caiu antes do fim, mas o servidor terminou a conciliação. Os dados abaixo estão atualizados.');
        busy = false;
        await refresh();
        if (finished) { loadLeads().catch(() => {}); if (!panels.relatorios.hidden) loadReports().catch(() => {}); }
      }

      for (const b of bars) $('[data-crm-btn]', b).addEventListener('click', run);
      render();
      refresh();
      return { refresh };
    })();

    loadLeads().catch(() => { countEl.textContent = 'Não deu para carregar os leads agora.'; });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', () => { initLogin(); initPanel(); });
  else { initLogin(); initPanel(); }
})();
