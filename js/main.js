/* ==========================================================================
   UNIMOTOS · comportamento da landing page
   1) configuração/rastreamento  2) formulário/FAQ/sticky (sem GSAP)
   3) animações premium (GSAP + ScrollTrigger + Lenis)
   ========================================================================== */
(() => {
  'use strict';

  const cfg = window.UNI_CONFIG || {};
  const root = document.documentElement;
  const $ = (s, c = document) => c.querySelector(s);
  const $$ = (s, c = document) => Array.from(c.querySelectorAll(s));
  const digits = (s) => String(s || '').replace(/\D/g, '');
  const formatPhone = (raw) => {
    const v = digits(raw).slice(0, 11);
    if (v.length > 10) return v.replace(/(\d{2})(\d{5})(\d{4})/, '($1) $2-$3');
    if (v.length > 6) return v.replace(/(\d{2})(\d{4})(\d{0,4})/, '($1) $2-$3');
    if (v.length > 2) return v.replace(/(\d{2})(\d{0,5})/, '($1) $2');
    return v ? '(' + v : '';
  };
  const phoneValid = (raw) => { const d = digits(raw); return (d.length === 10 || d.length === 11) && d[0] !== '0'; };
  const normPlate = (v) => String(v || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 7);
  // antiga: ABC1234 · Mercosul: ABC1D23
  const plateOk = (p) => /^[A-Z]{3}[0-9]{4}$/.test(p) || /^[A-Z]{3}[0-9][A-Z][0-9]{2}$/.test(p);
  // WhatsApp do vendedor sorteado, depois que um lead foi aceito (formulário OU pop-up): os próximos
  // cliques em "WhatsApp" vão direto pra ele, sem pedir os dados de novo (e sem criar lead duplicado).
  let lastWaUrl = '';
  const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const fine = window.matchMedia('(hover: hover) and (pointer: fine)').matches;
  const hasGsap = !!(window.gsap && window.ScrollTrigger);
  // cada página declara seu veículo: <body data-vehicle="moto|carro">.
  // A página /black/ (campanha única para os dois) declara também data-vehicle-switch: aí o visitante troca
  // entre moto e carro (botões [data-vehicle-pick], ou ?v=carro na URL) e tudo acompanha a escolha:
  // preço, textos, mensagem do WhatsApp e o veículo do lead enviado.
  const SWITCHABLE = document.body.hasAttribute('data-vehicle-switch');
  const nounFor = (v) => (v === 'carro' ? { de: 'do carro', seu: 'o seu carro' } : { de: 'da moto', seu: 'a sua moto' });
  let VEHICLE = document.body.getAttribute('data-vehicle') === 'carro' ? 'carro' : 'moto';
  if (SWITCHABLE) {
    try {
      const qs = new URLSearchParams(location.search);
      const want = qs.get('v') || qs.get('veiculo') || sessionStorage.getItem('uni_vehicle'); // a URL (anúncio) vale mais que a última escolha
      if (want === 'carro' || want === 'moto') VEHICLE = want;
    } catch (e) { /* storage indisponível: fica com o padrão da página */ }
  }
  let NOUN = nounFor(VEHICLE);

  /* ------------------------------------------------------------------ *
   * 1. RASTREAMENTO + CONFIG
   * ------------------------------------------------------------------ */
  window.dataLayer = window.dataLayer || [];

  // UTMs / click ids: guardados na sessão para irem junto com o lead
  const utm = (() => {
    const found = {};
    try {
      const p = new URLSearchParams(location.search);
      ['utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term', 'utm_id', 'act_id', 'placement', 'keyword', 'fbclid', 'gclid'].forEach((k) => {
        if (p.get(k)) found[k] = p.get(k);
      });
      if (Object.keys(found).length) sessionStorage.setItem('uni_utm', JSON.stringify(found));
      else return JSON.parse(sessionStorage.getItem('uni_utm') || '{}');
    } catch (e) { /* storage indisponível */ }
    return found;
  })();

  function injectScript(src, attrs) {
    const s = document.createElement('script');
    s.async = true; s.src = src;
    Object.assign(s, attrs || {});
    document.head.appendChild(s);
  }

  function loadTracking() {
    if (window.__uniPv) return; // o <head> da página já subiu GTM + Pixel + PageView (e o espelho no servidor)
    if (cfg.gtmId) {
      window.dataLayer.push({ 'gtm.start': Date.now(), event: 'gtm.js' });
      injectScript('https://www.googletagmanager.com/gtm.js?id=' + encodeURIComponent(cfg.gtmId));
    }
    if (cfg.ga4Id) {
      window.gtag = function () { window.dataLayer.push(arguments); };
      injectScript('https://www.googletagmanager.com/gtag/js?id=' + encodeURIComponent(cfg.ga4Id));
      window.gtag('js', new Date());
      window.gtag('config', cfg.ga4Id);
    }
    if (cfg.metaPixelId) {
      /* eslint-disable */
      !function (f, b, e, v, n, t, s) {
        if (f.fbq) return; n = f.fbq = function () { n.callMethod ? n.callMethod.apply(n, arguments) : n.queue.push(arguments); };
        if (!f._fbq) f._fbq = n; n.push = n; n.loaded = !0; n.version = '2.0'; n.queue = [];
        t = b.createElement(e); t.async = !0; t.src = v; s = b.getElementsByTagName(e)[0]; s.parentNode.insertBefore(t, s);
      }(window, document, 'script', 'https://connect.facebook.net/en_US/fbevents.js');
      /* eslint-enable */
      window.fbq('init', cfg.metaPixelId);
      const pvId = genEventId();
      window.fbq('track', 'PageView', {}, { eventID: pvId }); // mesmo eventId do servidor -> deduplicação
      postPageView(pvId);
    }
  }

  // manda o MESMO evento de PageView pro servidor (Conversions API) — em toda carga de página,
  // pra funcionar mesmo com bloqueador de anúncio/ITP reduzindo o alcance do pixel no navegador.
  function postPageView(eventId) {
    try {
      const body = { eventId: eventId, pagina: location.origin + location.pathname };
      const fbp = getCookie('_fbp'); if (fbp) body.fbp = fbp;
      const fbc = getFbc(); if (fbc) body.fbc = fbc;
      fetch('/api/pageview', { method: 'POST', keepalive: true, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).catch(() => {});
    } catch (e) { /* nunca quebra a página por causa de tracking */ }
  }

  // name: 'Contact' (clique no WhatsApp) | 'Lead' (formulário ACEITO pelo servidor — nunca antes disso)
  // opts.eventId: mesmo id mandado ao servidor (Conversions API) -> Meta deduplica os dois lados.
  function track(name, params, opts) {
    const data = Object.assign({ veiculo: VEHICLE }, params || {}, utm);
    try {
      window.dataLayer.push(Object.assign({ event: name === 'Lead' ? 'generate_lead' : 'whatsapp_click' }, data));
      if (window.fbq) { if (opts && opts.eventId) window.fbq('track', name, data, { eventID: opts.eventId }); else window.fbq('track', name, data); }
      if (window.gtag) window.gtag('event', name === 'Lead' ? 'generate_lead' : 'whatsapp_click', data);
    } catch (e) { /* nunca quebrar a página por causa de tracking */ }
  }

  // cookies do próprio Pixel do Meta (_fbp sempre; _fbc só existe se veio de um clique de anúncio).
  // Servem pra Conversions API (servidor) casar com o mesmo visitante que o pixel do navegador viu.
  function getCookie(name) {
    const m = document.cookie.match('(?:^|; )' + name + '=([^;]*)');
    return m ? decodeURIComponent(m[1]) : '';
  }
  function getFbc() {
    const c = getCookie('_fbc');
    if (c) return c;
    // pixel ainda não gravou o cookie (ex.: bloqueador) -> reconstrói a partir do fbclid da URL
    return utm.fbclid ? 'fb.1.' + Date.now() + '.' + utm.fbclid : '';
  }
  const genEventId = () => (window.crypto && crypto.randomUUID) ? crypto.randomUUID() : 'ev-' + Date.now() + '-' + Math.random().toString(36).slice(2);

  function waUrl(kind, extra) {
    const msgs = cfg.messages || {};
    let text = msgs[kind] || msgs.default || '';
    if (text && typeof text === 'object') text = text[VEHICLE] || ''; // mensagens podem ser { moto, carro }
    if (extra && extra.append) text += '\n\n' + extra.append;
    const phone = (extra && extra.phone) || cfg.whatsapp; // extra.phone = vendedor sorteado no rodízio
    return 'https://wa.me/' + digits(phone) + '?text=' + encodeURIComponent(text);
  }

  // endereço (e mensagem) dos botões de WhatsApp: refeito quando o visitante troca de veículo
  function refreshWaLinks() { $$('[data-wa]').forEach((a) => { a.href = waUrl('default'); }); }

  // selo "a partir de R$ X/mês" (config.js -> price.moto / price.carro). Vazio = não mostra.
  // Também preenche [data-price="moto|carro"] (cartões de veículo da página /black/).
  function applyPrice() {
    const price = (cfg.price || {})[VEHICLE];
    if (price) {
      const txt = String(price).replace('.', ',');
      // "55,36" -> 55.36 (vírgula decimal; ponto só como milhar quando há vírgula)
      const num = /,/.test(String(price)) ? parseFloat(String(price).replace(/\./g, '').replace(',', '.')) : parseFloat(price);
      const val = $('#priceValue'); if (val) val.textContent = txt;
      const day = $('#priceDay');
      if (day) { if (num > 0) day.textContent = 'Menos de R$ ' + (Math.floor(num / 30) + 1) + ',00 por dia'; day.hidden = !(num > 0); }
      const box = $('#heroPrice'); if (box) box.hidden = false;
      const note = $('#priceNote');
      if (note) { note.textContent = 'Valor a partir de R$ ' + txt + '/mês, sujeito ao modelo, ano e valor FIPE do veículo. Consulte condições.'; note.hidden = false; }
    }
    $$('[data-price]').forEach((el) => {
      const p = (cfg.price || {})[el.getAttribute('data-price')];
      if (p) el.textContent = String(p).replace('.', ',');
    });
  }

  // troca de veículo (só nas páginas com data-vehicle-switch)
  function setVehicle(v, from) {
    const next = v === 'carro' ? 'carro' : 'moto';
    const changed = next !== VEHICLE;
    VEHICLE = next; NOUN = nounFor(next);
    document.body.setAttribute('data-vehicle', next);
    $$('[data-vehicle-pick]').forEach((b) => {
      const on = b.getAttribute('data-vehicle-pick') === next;
      b.classList.toggle('is-on', on);
      b.setAttribute('aria-pressed', String(on));
    });
    applyPrice();
    refreshWaLinks();
    if (changed) {
      const r = $('#plateResult'); if (r) { r.hidden = true; r.textContent = ''; } // era a consulta de outra placa/veículo
      try { window.dataLayer.push({ event: 'vehicle_select', veiculo: next, origem: from || '' }); } catch (e) { /* tracking nunca quebra a página */ }
    }
  }
  function initVehicle() {
    if (!SWITCHABLE) return;
    $$('[data-vehicle-pick]').forEach((b) => b.addEventListener('click', () => {
      const v = b.getAttribute('data-vehicle-pick');
      try { sessionStorage.setItem('uni_vehicle', v === 'carro' ? 'carro' : 'moto'); } catch (e) { /* ok */ }
      setVehicle(v, b.getAttribute('data-cta') || 'pick');
    }));
    setVehicle(VEHICLE, 'init'); // estado inicial dos botões, preço e links (URL ?v= ou última escolha)
  }

  function applyConfig() {
    // todos os botões de WhatsApp
    $$('[data-wa]').forEach((a) => {
      a.target = '_blank';
      a.rel = 'noopener';
      a.addEventListener('click', () => track('Contact', { cta: a.getAttribute('data-cta') || 'wa' }));
    });
    refreshWaLinks();

    // fotos opcionais dos cards de estilo
    $$('.scard[data-cta]').forEach((card) => {
      const src = (cfg.photos || {})[card.getAttribute('data-cta').replace('estilo-', '')];
      if (src) card.style.setProperty('--img', 'url("' + src + '")');
    });

    // ligar (mobile)
    if (cfg.phone) {
      const call = $('#stickyCall');
      call.href = 'tel:+' + digits(cfg.phone);
      call.hidden = false;
      call.addEventListener('click', () => track('Contact', { cta: 'ligar' }));
    }

    // rodapé
    const f = cfg.footer || {};
    if (f.address) $('#footAddress').textContent = f.address;
    if (f.hours) { $('#footHours').textContent = f.hours; $('#finalHours').textContent = 'Atendimento: ' + f.hours; }
    if (f.instagram) { const a = $('#footIg'); a.href = f.instagram; a.hidden = false; }
    if (f.facebook) { const a = $('#footFb'); a.href = f.facebook; a.hidden = false; }
    $('#year').textContent = new Date().getFullYear();

    applyPrice();

    // números institucionais (config.js -> stats). Só aparece se houver itens.
    const stats = Array.isArray(cfg.stats) ? cfg.stats : [];
    if (stats.length) {
      const grid = $('#statsGrid');
      stats.forEach((st) => {
        const val = Number(st.value) || 0;
        const card = document.createElement('div'); card.className = 'stat'; card.setAttribute('data-reveal', '');
        const n = document.createElement('span'); n.className = 'stat__n';
        const pre = document.createElement('em'); pre.textContent = st.prefix || '';
        const num = document.createElement('span'); num.className = 'stat__num'; num.setAttribute('data-to', String(val)); num.textContent = val.toLocaleString('pt-BR');
        const suf = document.createElement('em'); suf.textContent = st.suffix || '';
        n.append(pre, num, suf);
        const l = document.createElement('span'); l.className = 'stat__l'; l.textContent = st.label || '';
        card.append(n, l); grid.appendChild(card);
      });
      $('#numeros').hidden = false;
    }

    // avaliações reais (opcional)
    const list = Array.isArray(cfg.reviews) ? cfg.reviews : [];
    if (list.length) {
      const grid = $('#reviewsGrid');
      list.forEach((r) => {
        const el = document.createElement('article');
        el.className = 'rcard';
        el.setAttribute('data-reveal', '');
        const stars = document.createElement('div');
        stars.className = 'rcard__stars';
        stars.textContent = '★'.repeat(Math.max(1, Math.min(5, r.stars || 5)));
        const p = document.createElement('p');
        p.textContent = '“' + (r.text || '') + '”';
        const n = document.createElement('strong');
        n.textContent = r.name || '';
        el.append(stars, p, n);
        grid.appendChild(el);
      });
      if (cfg.reviewsLink) { const a = $('#reviewsAll'); a.href = cfg.reviewsLink; a.hidden = false; }
      $('#avaliacoes').hidden = false;
    }
  }

  /* ------------------------------------------------------------------ *
   * COTAÇÃO PELA PLACA (nome + WhatsApp + placa)  ->  /api/lead (servidor) -> Power CRM
   * O navegador NUNCA fala com o CRM nem vê o token: só envia o lead ao próprio servidor do site.
   * A consulta automática da placa é opcional: só roda se cfg.plateLookupUrl estiver preenchida.
   * ------------------------------------------------------------------ */
  // Devolve uma Promise com { seller, whatsapp } (vendedor sorteado no rodízio do servidor), pra
  // abrir o WhatsApp já na conversa certa. Se der qualquer problema (rede, servidor, webhook
  // externo sem resposta), devolve null — quem chama cai no número padrão, o WhatsApp nunca falha.
  function postLead(lead) {
    const url = cfg.leadWebhook;
    if (!url) return Promise.resolve(null);
    if (url.charAt(0) === '/') { // mesma origem: servidor do próprio site (guarda o token do CRM)
      return fetch(url, { method: 'POST', keepalive: true, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(lead) })
        .then((r) => (r.ok ? r.json() : null))
        .catch(() => null);
    }
    // webhook externo (Make, n8n…): text/plain evita preflight de CORS, mas não dá resposta legível
    fetch(url, { method: 'POST', mode: 'no-cors', keepalive: true, headers: { 'Content-Type': 'text/plain;charset=UTF-8' }, body: JSON.stringify(lead) }).catch(() => {});
    return Promise.resolve(null);
  }

  function initQuote() {
    const form = $('#quoteForm');
    if (!form) return;
    const nameEl = $('#qName'), phoneEl = $('#qPhone'), plateEl = $('#qPlate'), trap = $('#qWebsite');
    const result = $('#plateResult'), success = $('#qSuccess'), fields = $('#qFields');
    const cache = new Map();
    let found = null; // dados do veículo vindos da consulta (se houver)
    let sent = false;
    let seq = 0;

    const setErr = (el, on) => el.closest('.field').classList.toggle('has-err', on);
    const clip = (v) => String(v == null ? '' : v).trim().slice(0, 60);

    function showResult(kind, c) {
      result.textContent = '';
      if (kind === 'none') { result.hidden = true; return; }
      result.hidden = false;
      if (kind === 'loading') { result.textContent = 'Buscando os dados ' + NOUN.de + '…'; return; }
      if (kind === 'miss') { result.textContent = 'Não conseguimos confirmar os dados agora. Sem problema: a equipe confere no atendimento.'; return; }
      // textContent (nunca innerHTML): a resposta da API não é confiável
      const t = document.createElement('strong'); t.textContent = [c.marca, c.modelo].filter(Boolean).join(' ');
      const s = document.createElement('span'); s.textContent = [c.ano, c.cor].filter(Boolean).join(' · ');
      const n = document.createElement('em'); n.textContent = 'Confira se é ' + NOUN.seu + '.';
      result.append(t); if (s.textContent) result.append(s); result.append(n);
    }

    async function lookup(plate) {
      if (cache.has(plate)) return cache.get(plate);
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 7000);
      try {
        const sep = cfg.plateLookupUrl.indexOf('?') > -1 ? '&' : '?';
        const r = await fetch(cfg.plateLookupUrl + sep + 'placa=' + encodeURIComponent(plate), { signal: ctrl.signal, headers: { Accept: 'application/json' } });
        if (!r.ok) throw new Error('http ' + r.status);
        const j = await r.json();
        const out = j && (j.marca || j.modelo)
          ? { marca: clip(j.marca), modelo: clip(j.modelo), ano: clip(j.ano || j.anoModelo), cor: clip(j.cor) }
          : null;
        cache.set(plate, out);
        return out;
      } catch (e) {
        return null; // falha de rede/API nunca bloqueia o envio
      } finally { clearTimeout(timer); }
    }

    plateEl.addEventListener('input', () => {
      const p = normPlate(plateEl.value);
      plateEl.value = p;
      setErr(plateEl, false);
      found = null; showResult('none'); seq++;
      clearTimeout(plateEl._t);
      if (!cfg.plateLookupUrl || !plateOk(p)) return;
      const mine = seq;
      plateEl._t = setTimeout(async () => {
        showResult('loading');
        const r = await lookup(p);
        if (mine !== seq) return; // digitou outra placa enquanto buscava
        found = r;
        showResult(r ? 'ok' : 'miss', r);
      }, 350);
    });
    phoneEl.addEventListener('input', () => { phoneEl.value = formatPhone(phoneEl.value); setErr(phoneEl, false); });
    nameEl.addEventListener('input', () => setErr(nameEl, false));

    form.addEventListener('submit', (e) => {
      e.preventDefault();
      const plate = normPlate(plateEl.value);
      const okName = nameEl.value.trim().length >= 2, okPhone = phoneValid(phoneEl.value), okPlate = plateOk(plate);
      setErr(nameEl, !okName); setErr(phoneEl, !okPhone); setErr(plateEl, !okPlate);
      if (!okName || !okPhone || !okPlate || sent) { (!okName ? nameEl : !okPhone ? phoneEl : plateEl).focus(); return; }
      sent = true;

      dispatchLead({
        nome: nameEl.value.trim(), telefone: phoneEl.value, placa: plate, trap: trap ? trap.value : '',
        found, origem: 'site', cta: 'form',
        onOpen: (fallbackUrl) => { // formulário: troca os campos pela mensagem de sucesso
          fields.hidden = true;
          success.hidden = false;
          $('#qSuccessCta').href = fallbackUrl;
          if (window.gsap && !reduce) {
            gsap.fromTo(success, { opacity: 0, y: 20 }, { opacity: 1, y: 0, duration: .7, ease: 'power3.out' });
            gsap.fromTo($('.fsuccess__ring', success), { scale: .4 }, { scale: 1, duration: .9, ease: 'elastic.out(1,.5)' });
          }
        },
        onUrl: (url) => { $('#qSuccessCta').href = url; }
      });
    });
  }

  /* ------------------------------------------------------------------ *
   * ENVIO DO LEAD + ABERTURA DO WHATSAPP — usado pelo formulário do site e pelo pop-up do WhatsApp.
   * Mesma lógica nos dois: /api/lead -> Supabase -> rodízio -> Power CRM, e o WhatsApp abre no
   * vendedor sorteado. ctx.origem ('site'|'whatsapp') e ctx.cta ficam gravados no lead pra relatório.
   * Precisa ser chamado DENTRO do clique/submit do usuário (a aba do WhatsApp abre aqui, síncrono).
   * ------------------------------------------------------------------ */
  function dispatchLead(ctx) {
    const found = ctx.found || null;
    const eventId = genEventId(); // mesmo id no pixel do navegador e na Conversions API do servidor
    const lead = {
      veiculo: VEHICLE,
      nome: ctx.nome,
      telefone: '55' + digits(ctx.telefone),
      placa: ctx.placa,
      website: ctx.trap || '', // isca anti-robô: pessoas deixam vazio
      pagina: location.origin + location.pathname,
      data: new Date().toISOString(),
      eventId: eventId,
      origem_form: ctx.origem || 'site',
      cta: ctx.cta || ''
    };
    const fbp = getCookie('_fbp'); if (fbp) lead.fbp = fbp;
    const fbc = getFbc(); if (fbc) lead.fbc = fbc;
    if (found) Object.assign(lead, { marca: found.marca, modelo: found.modelo, ano: found.ano, cor: found.cor });
    Object.assign(lead, utm);

    const linhas = ['Nome: ' + lead.nome, 'Placa: ' + lead.placa];
    if (found) linhas.push('Veículo (consulta): ' + [found.marca, found.modelo, found.ano].filter(Boolean).join(' '));
    const fallbackUrl = waUrl('quote', { append: linhas.join('\n') });

    // abre a aba JÁ, dentro do clique do usuário (senão o navegador bloqueia como pop-up).
    // o endereço final (WhatsApp do vendedor sorteado no rodízio, com o número padrão como
    // reserva se demorar ou falhar) é decidido a seguir, sem travar a abertura da aba.
    // (sem 'noopener' aqui: precisamos guardar a referência pra redirecionar a aba depois)
    const waTab = window.open('', '_blank');
    if (waTab) { try { waTab.document.write('<!doctype html><meta charset="utf-8"><title>Abrindo o WhatsApp…</title><body style="margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;background:#050505;color:#a5a5ad;font:15px system-ui,sans-serif">Abrindo o WhatsApp…</body>'); } catch (err) { /* ok */ } }

    if (ctx.onOpen) ctx.onOpen(fallbackUrl);

    let done = false;
    const goToWhatsApp = (url) => {
      if (done) return; done = true;
      if (ctx.onUrl) ctx.onUrl(url);
      if (waTab && !waTab.closed) {
        waTab.location.href = url;
        try { waTab.opener = null; } catch (err) { /* fecha o vínculo assim que não precisamos mais dele */ }
      } else { const w2 = window.open(url, '_blank', 'noopener'); if (!w2) location.href = url; }
    };
    const timer = setTimeout(() => goToWhatsApp(fallbackUrl), 2500); // nunca deixa o cliente esperando o WhatsApp
    postLead(lead).then((res) => {
      clearTimeout(timer);
      const sellerUrl = res && res.whatsapp ? waUrl('quote', { append: linhas.join('\n'), phone: res.whatsapp }) : '';
      if (sellerUrl && res.ok) lastWaUrl = sellerUrl; // próximos cliques em "WhatsApp" vão direto pra esse vendedor
      goToWhatsApp(sellerUrl || fallbackUrl);
      // o evento de conversão (Meta Pixel) só dispara DEPOIS de confirmar que o servidor aceitou o
      // lead de verdade — nunca antes, e nunca em duplicado (não é uma nova conversão de anúncio).
      // Sem timeout aqui: dados pessoais (nome, telefone, placa) NÃO vão para Meta/GA — só o tipo.
      if (res && res.ok && !res.duplicate) track('Lead', { lead_type: ctx.origem === 'whatsapp' ? 'whatsapp_popup' : 'cotacao', cta: ctx.cta || '', placa_consultada: !!found }, { eventId: eventId });
    });
  }

  /* ------------------------------------------------------------------ *
   * POP-UP DO WHATSAPP: qualquer botão [data-wa] abre um formulário (nome, telefone, placa) que segue
   * a mesma lógica do formulário do site; só depois a pessoa é levada ao WhatsApp do vendedor.
   * ------------------------------------------------------------------ */
  function initWaModal() {
    const modal = $('#waModal'); if (!modal) return; // sem o HTML do pop-up: os botões seguem abrindo o WhatsApp direto
    const form = $('#waForm'), nameEl = $('#wName'), phoneEl = $('#wPhone'), plateEl = $('#wPlate'), trap = $('#wWebsite');
    const fields = $('#waFields'), success = $('#waSuccess'), cta = $('#waSuccessCta');
    const setErr = (el, on) => el.closest('.field').classList.toggle('has-err', on);
    let opener = null, currentCta = 'wa', busy = false;

    const focusables = () => $$('button, input, a[href]', modal).filter((el) => !el.closest('[hidden]') && !el.closest('.hp') && el.tabIndex !== -1);
    function open(from, ctaName) {
      opener = from || null; currentCta = ctaName || 'wa';
      fields.hidden = false; success.hidden = true; busy = false;
      modal.hidden = false; document.body.classList.add('is-modal');
      setTimeout(() => nameEl.focus(), 30); // (o evento Contact do clique já é disparado em applyConfig)
    }
    function close() {
      modal.hidden = true; document.body.classList.remove('is-modal');
      if (opener && opener.focus) { try { opener.focus(); } catch (e) { /* ok */ } }
    }

    // todos os botões de WhatsApp da página
    $$('[data-wa]').forEach((a) => a.addEventListener('click', (e) => {
      e.preventDefault();
      if (lastWaUrl) { window.open(lastWaUrl, '_blank', 'noopener'); return; } // já mandou os dados: vai direto
      open(a, a.getAttribute('data-cta') || 'wa');
    }));
    $$('[data-wa-close]', modal).forEach((el) => el.addEventListener('click', close));
    document.addEventListener('keydown', (e) => {
      if (modal.hidden) return;
      if (e.key === 'Escape') { close(); return; }
      if (e.key === 'Tab') { // mantém o foco dentro do pop-up
        const f = focusables(); if (!f.length) return;
        const first = f[0], last = f[f.length - 1];
        if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
        else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
      }
    });

    plateEl.addEventListener('input', () => { plateEl.value = normPlate(plateEl.value); setErr(plateEl, false); });
    phoneEl.addEventListener('input', () => { phoneEl.value = formatPhone(phoneEl.value); setErr(phoneEl, false); });
    nameEl.addEventListener('input', () => setErr(nameEl, false));

    form.addEventListener('submit', (e) => {
      e.preventDefault();
      const plate = normPlate(plateEl.value);
      const okName = nameEl.value.trim().length >= 2, okPhone = phoneValid(phoneEl.value), okPlate = plateOk(plate);
      setErr(nameEl, !okName); setErr(phoneEl, !okPhone); setErr(plateEl, !okPlate);
      if (!okName || !okPhone || !okPlate || busy) { (!okName ? nameEl : !okPhone ? phoneEl : plateEl).focus(); return; }
      busy = true;
      dispatchLead({
        nome: nameEl.value.trim(), telefone: phoneEl.value, placa: plate, trap: trap ? trap.value : '',
        origem: 'whatsapp', cta: currentCta,
        onOpen: (fallbackUrl) => { fields.hidden = true; success.hidden = false; cta.href = fallbackUrl; },
        onUrl: (url) => { cta.href = url; setTimeout(close, 2500); }
      });
    });
  }

  /* ------------------------------------------------------------------ *
   * FAQ
   * ------------------------------------------------------------------ */
  function initFaq() {
    const items = $$('.acc__item');
    items.forEach((it) => {
      const btn = $('.acc__q', it);
      btn.addEventListener('click', () => {
        const open = !it.classList.contains('is-open');
        items.forEach((o) => { o.classList.remove('is-open'); $('.acc__q', o).setAttribute('aria-expanded', 'false'); });
        if (open) { it.classList.add('is-open'); btn.setAttribute('aria-expanded', 'true'); }
      });
    });
  }

  /* ------------------------------------------------------------------ *
   * Barra fixa mobile / botão flutuante / progresso / nav
   * ------------------------------------------------------------------ */
  function initChrome() {
    const nav = $('#nav');
    const bar = $('#progressBar');
    const sticky = $('#sticky');
    const float = $('#waFloat');
    const hero = $('#hero');
    let hideZone = 0; // >0 = form ou CTA final visíveis (já têm CTA próprio)

    const io = new IntersectionObserver((entries) => {
      entries.forEach((e) => { hideZone += e.isIntersecting ? 1 : -1; });
      hideZone = Math.max(0, hideZone);
      update();
    }, { threshold: .25 });
    ['#cotacao', '#final'].forEach((sel) => io.observe($(sel)));

    function update() {
      const y = window.scrollY || 0;
      const h = document.documentElement.scrollHeight - window.innerHeight;
      bar.style.transform = 'scaleX(' + (h > 0 ? Math.min(1, y / h) : 0) + ')';
      nav.classList.toggle('is-solid', y > 24);
      const on = y > hero.offsetHeight * .55 && hideZone === 0;
      sticky.classList.toggle('is-on', on);
      float.classList.toggle('is-on', y > hero.offsetHeight * .35);
    }
    window.addEventListener('scroll', update, { passive: true });
    window.addEventListener('resize', update);
    update();
  }

  /* ------------------------------------------------------------------ *
   * 3. ANIMAÇÕES
   * ------------------------------------------------------------------ */
  // ----- utilidades de texto -----
  function splitWords(el) {
    const walk = (node) => {
      Array.from(node.childNodes).forEach((n) => {
        if (n.nodeType === 3) {
          const frag = document.createDocumentFragment();
          n.textContent.split(/(\s+)/).forEach((p) => {
            if (!p) return;
            if (/^\s+$/.test(p)) { frag.appendChild(document.createTextNode(' ')); return; }
            const w = document.createElement('span'); w.className = 'w';
            const i = document.createElement('span'); i.textContent = p;
            w.appendChild(i); frag.appendChild(w);
          });
          n.replaceWith(frag);
        } else if (n.nodeType === 1) walk(n);
      });
    };
    walk(el);
  }

  function initMotion() {
    gsap.registerPlugin(ScrollTrigger);

    // ----- rolagem suave -----
    let lenis = null;
    if (window.Lenis) {
      lenis = new Lenis({ lerp: .085, smoothWheel: true });
      lenis.on('scroll', ScrollTrigger.update);
      gsap.ticker.add((t) => lenis.raf(t * 1000));
      gsap.ticker.lagSmoothing(0);
    }
    const scrollToEl = (target) => {
      if (!target) return;
      if (lenis) lenis.scrollTo(target, { offset: -72, duration: 1.5 });
      else target.scrollIntoView({ behavior: 'smooth' });
    };
    $$('a[href^="#"]').forEach((a) => {
      if (a.hasAttribute('data-wa')) return;
      a.addEventListener('click', (e) => {
        const id = a.getAttribute('href');
        const t = id === '#top' ? document.body : $(id);
        if (!t) return;
        e.preventDefault();
        if (id === '#top') { lenis ? lenis.scrollTo(0, { duration: 1.4 }) : window.scrollTo({ top: 0, behavior: 'smooth' }); } else scrollToEl(t);
      });
    });

    // ----- títulos: revelação por palavra -----
    $$('[data-split]').forEach((el) => {
      splitWords(el);
      const spans = $$('.w > span', el);
      gsap.set(spans, { yPercent: 115, y: 0 }); // y:0 zera o translateY(px) que o GSAP lê do CSS inicial
      ScrollTrigger.create({
        trigger: el, start: 'top 90%', once: true,
        onEnter: () => gsap.to(spans, { yPercent: 0, duration: 1.05, ease: 'power4.out', stagger: .055 })
      });
    });

    // ----- blocos: fade + sobe, em lote (stagger natural em grids) -----
    const reveals = $$('[data-reveal]');
    gsap.set(reveals, { opacity: 0, y: 34 });
    ScrollTrigger.batch(reveals, {
      start: 'top 90%', once: true,
      onEnter: (batch) => gsap.to(batch, { opacity: 1, y: 0, duration: 1, ease: 'power3.out', stagger: .1, overwrite: 'auto' })
    });

    // ----- HERO: entrada (títulos, formulário, escudo neon, selo de preço, cartão de benefícios) -----
    const shieldPaths = $$('.formscene__shield path');
    gsap.set(shieldPaths, { strokeDashoffset: 1 });
    const priceBadge = $('.price'); // selo de preço do herói (hoje removido das páginas; se voltar, a entrada animada volta junto)
    if (priceBadge) gsap.set(priceBadge, { scale: .6, rotation: -8 });
    const perks = $$('.perk');
    const heroTl = gsap.timeline({ defaults: { ease: 'power4.out' } })
      .fromTo('.hero__fx', { opacity: 0 }, { opacity: 1, duration: 1.6, ease: 'power2.out' }, 0)
      .fromTo('[data-hero="title"]', { opacity: 0, y: 34, scale: .94 }, { opacity: 1, y: 0, scale: 1, duration: 1.3, ease: 'expo.out' }, .05)
      .fromTo('[data-hero="pill"]', { opacity: 0, y: 18 }, { opacity: 1, y: 0, duration: .8 }, 0)
      .fromTo('[data-hero="sub"]', { opacity: 0, y: 22 }, { opacity: 1, y: 0, duration: .9 }, .5)
      .fromTo('[data-hero="form"]', { opacity: 0, y: 46, scale: .97 }, { opacity: 1, y: 0, scale: 1, duration: 1.1 }, .3)
      .to(shieldPaths, { strokeDashoffset: 0, duration: 1.4, stagger: .25, ease: 'power2.inOut' }, .6)
      .fromTo('[data-hero="perks"]', { opacity: 0, y: 30 }, { opacity: 1, y: 0, duration: .9 }, .7)
      .fromTo(perks, { opacity: 0, y: 14 }, { opacity: 1, y: 0, duration: .6, stagger: .1 }, 1.0);
    if (priceBadge) heroTl.to(priceBadge, { scale: 1, rotation: 2, duration: .9, ease: 'back.out(2)' }, 1.1);

    // ----- SELO (calendário): um clique/toque rasga dezembro de novo (a animação é só CSS, ligada pela classe .is-go) -----
    const replayCal = (cal) => {
      cal.classList.remove('is-go');
      void cal.offsetWidth; // força o navegador a "zerar" as animações antes de religar
      cal.classList.add('is-go');
    };
    $$('.bcal').forEach((cal) => cal.addEventListener('click', () => replayCal(cal)));
    $$('.hcal__replay').forEach((btn) => btn.addEventListener('click', () => { const cal = btn.closest('.hcal').querySelector('.bcal'); if (cal) replayCal(cal); }));

    // ----- FUNDO DO HERO: luz (branco + vermelho) que segue o cursor; no toque ela passeia sozinha -----
    const fx = $('#heroFx');
    if (fx) {
      const hh = $('#hero');
      const pos = { x: hh.offsetWidth * .32, y: hh.offsetHeight * .3 };
      const paint = () => { fx.style.setProperty('--mx', pos.x + 'px'); fx.style.setProperty('--my', pos.y + 'px'); };
      paint();
      if (!reduce) {
        if (fine) {
          hh.addEventListener('pointermove', (e) => {
            const r = hh.getBoundingClientRect();
            gsap.to(pos, { x: e.clientX - r.left, y: e.clientY - r.top, duration: .7, ease: 'power3.out', overwrite: 'auto', onUpdate: paint });
          });
        } else {
          const wander = () => gsap.to(pos, { x: gsap.utils.random(.15, .9) * hh.offsetWidth, y: gsap.utils.random(.1, .7) * hh.offsetHeight, duration: gsap.utils.random(3.5, 5.5), ease: 'sine.inOut', onUpdate: paint, onComplete: wander });
          wander();
        }
      }
    }

    // ----- parallax de mouse no hero + cursor + botões magnéticos -----
    if (fine) {
      root.classList.add('has-cursor');
      const cur = $('#cursor');
      const cx = gsap.quickTo(cur, 'x', { duration: .35, ease: 'power3' });
      const cy = gsap.quickTo(cur, 'y', { duration: .35, ease: 'power3' });
      window.addEventListener('pointermove', (e) => { cx(e.clientX); cy(e.clientY); cur.classList.add('is-on'); }, { passive: true });
      document.addEventListener('pointerleave', () => cur.classList.remove('is-on'));
      $$('a, button, label, .acc__q, [data-tilt]').forEach((el) => {
        el.addEventListener('pointerenter', () => cur.classList.add('is-hover'));
        el.addEventListener('pointerleave', () => cur.classList.remove('is-hover'));
      });

      const hero = $('#hero');
      const shield = $('.formscene__shield');
      const seals = $$('.bcal');
      hero.addEventListener('pointermove', (e) => {
        const r = hero.getBoundingClientRect();
        const nx = (e.clientX - r.left) / r.width - .5;
        const ny = (e.clientY - r.top) / r.height - .5;
        if (shield) gsap.to(shield, { x: nx * -26, y: ny * -18, duration: 1, ease: 'power3.out', overwrite: 'auto' });
        if (seals.length) gsap.to(seals, { rotationY: nx * 16, rotationX: ny * -12, transformPerspective: 900, duration: .9, ease: 'power3.out', overwrite: 'auto' });
      });
      hero.addEventListener('pointerleave', () => {
        if (shield) gsap.to(shield, { x: 0, y: 0, duration: 1.2, ease: 'power3.out' });
        if (seals.length) gsap.to(seals, { rotationY: 0, rotationX: 0, duration: 1.2, ease: 'power3.out' });
      });

      $$('[data-magnetic]').forEach((el) => {
        el.addEventListener('pointermove', (e) => {
          const r = el.getBoundingClientRect();
          gsap.to(el, { x: (e.clientX - (r.left + r.width / 2)) * .28, y: (e.clientY - (r.top + r.height / 2)) * .38, duration: .45, ease: 'power3.out' });
        });
        el.addEventListener('pointerleave', () => gsap.to(el, { x: 0, y: 0, duration: .9, ease: 'elastic.out(1,.4)' }));
      });

      // cards: spotlight + tilt 3D
      $$('[data-tilt]').forEach((el) => {
        el.addEventListener('pointermove', (e) => {
          const r = el.getBoundingClientRect();
          const px = (e.clientX - r.left) / r.width, py = (e.clientY - r.top) / r.height;
          el.style.setProperty('--mx', (px * 100) + '%');
          el.style.setProperty('--my', (py * 100) + '%');
          gsap.to(el, { rotationY: (px - .5) * 8, rotationX: -(py - .5) * 8, transformPerspective: 1000, duration: .6, ease: 'power2.out' });
        });
        el.addEventListener('pointerleave', () => gsap.to(el, { rotationX: 0, rotationY: 0, duration: .9, ease: 'power3.out' }));
      });
    }

    // ----- marquee: acelera com a velocidade do scroll -----
    const track = $('#marqueeTrack');
    const loop = gsap.to(track, { xPercent: -25, ease: 'none', duration: 46, repeat: -1 }); // a duração acompanha a largura do grupo (linha da oferta + benefícios): se o texto do letreiro crescer/encolher, escale p/ manter a mesma velocidade (~129 px/s em tela de 1440: 46 s com "Esquenta Black · 75% OFF · De/Por · boleto em dezembro · 16/11"; 33,4 s com "Black Friday · Adesão zero · boleto em janeiro"; 39,7 s sem o prazo; 43,7 s com "Black Friday · 75% OFF na adesão · De/Por · boleto em janeiro · Válido até 30/11"; 46 s com "Comece 2027 protegido · 75% OFF na adesão · De/Por · boleto em janeiro · Válido até 31/12")
    let ts = 1, dir = 1;
    ScrollTrigger.create({
      onUpdate: (self) => {
        const v = self.getVelocity();
        if (Math.abs(v) > 30) { dir = v > 0 ? 1 : -1; ts = dir * (1 + Math.min(Math.abs(v) / 240, 9)); }
      }
    });
    gsap.ticker.add(() => { ts += (dir - ts) * .06; loop.timeScale(ts); });

    // ----- ESTILOS: scroll horizontal com pin (desktop) -----
    const mm = gsap.matchMedia();
    mm.add('(min-width: 980px) and (min-height: 620px)', () => {
      const section = $('#estilos'), pin = $('#stylesPin'), rail = $('#stylesRail'), trackEl = $('#stylesTrack'), progress = $('#stylesBar');
      if (!section) return; // página sem a seção de estilos (ex.: /black/)
      if (document.body.classList.contains('v3')) return; // visual V3: a faixa de modelos rola na horizontal sozinha (sem fixar a tela)
      section.classList.add('is-hpin');
      const cs = () => getComputedStyle(rail);
      const dist = () => Math.max(0, trackEl.offsetWidth + parseFloat(cs().paddingLeft) + parseFloat(cs().paddingRight) - window.innerWidth);
      gsap.to(trackEl, {
        x: () => -dist(), ease: 'none',
        scrollTrigger: {
          trigger: pin, start: 'top top', end: () => '+=' + dist(), pin: true, scrub: .7,
          anticipatePin: 1, invalidateOnRefresh: true,
          onUpdate: (s) => { progress.style.transform = 'scaleX(' + s.progress + ')'; }
        }
      });
      return () => { section.classList.remove('is-hpin'); gsap.set(trackEl, { clearProps: 'transform' }); };
    });

    // ----- COMO FUNCIONA: a moto "roda" pela estrada conforme o scroll -----
    const stepEls = $$('.step');
    mm.add('(min-width: 900px)', () => {
      const road = $('#road'), bike = $('#bike'), lane = $('.road__lane i');
      if (!road) return; // sem a estrada animada: os passos acendem pelo scroll (bloco abaixo)
      const draw = $$('.b-body path, .b-body circle, .b-tank-hi');
      gsap.set(draw, { strokeDashoffset: 1 });
      gsap.set(['.b-tank', '.b-seat'], { opacity: 0 });
      const wheels = $$('.b-wheel');
      gsap.set(wheels, { opacity: 0 });

      // 1) desenha a moto quando a estrada entra na tela
      gsap.timeline({ scrollTrigger: { trigger: road, start: 'top 88%', end: 'top 55%', scrub: .6 } })
        .to(draw, { strokeDashoffset: 0, duration: 1, stagger: .05, ease: 'none' })
        .to(['.b-tank', '.b-seat'].concat(wheels), { opacity: 1, duration: .6, stagger: .08 }, '-=.6');

      // 2) ela anda; rodas giram junto; passos acendem
      const maxX = () => road.offsetWidth - bike.getBoundingClientRect().width;
      const state = { p: 0 };
      gsap.timeline({
        scrollTrigger: {
          trigger: road, start: 'top 78%', end: 'top 12%', scrub: .5, invalidateOnRefresh: true,
          onUpdate: (s) => {
            const f = Math.min(1, (s.progress * maxX() + bike.getBoundingClientRect().width * .5) / road.offsetWidth);
            state.p = f;
            stepEls.forEach((el, i) => el.classList.toggle('is-on', f >= (i + .3) / 4));
            gsap.set(lane, { scaleX: f });
          }
        }
      })
        .to(bike, { x: () => maxX(), ease: 'none' }, 0)
        .to(wheels, { rotation: 1500, svgOrigin: (i, el) => el.getAttribute('data-origin'), ease: 'none' }, 0);

      return () => { stepEls.forEach((el) => el.classList.remove('is-on')); };
    });
    mm.add($('#road') ? '(max-width: 899px)' : 'all', () => {
      const triggers = stepEls.map((el) => ScrollTrigger.create({
        trigger: el, start: 'top 68%', end: 'bottom 32%',
        onToggle: (s) => el.classList.toggle('is-on', s.isActive || s.progress === 1)
      }));
      return () => { triggers.forEach((t) => t.kill()); stepEls.forEach((el) => el.classList.remove('is-on')); };
    });

    // ----- números institucionais: contagem ao entrar na tela -----
    $$('.stat__num').forEach((num) => {
      const to = Number(num.getAttribute('data-to')) || 0;
      const o = { v: 0 };
      num.textContent = '0';
      ScrollTrigger.create({
        trigger: num, start: 'top 90%', once: true,
        onEnter: () => gsap.to(o, { v: to, duration: 1.9, ease: 'power2.out', onUpdate: () => { num.textContent = Math.round(o.v).toLocaleString('pt-BR'); } })
      });
    });

    // ----- CTA final -----
    gsap.fromTo('.final__rings i', { scale: .3 }, { scale: 1, duration: 0 });
    gsap.from('.final__inner .btn', { scale: .85, opacity: 0, duration: 1.1, ease: 'elastic.out(1,.55)', scrollTrigger: { trigger: '.final__inner .btn', start: 'top 92%', once: true } });

    // depois que fontes/imagens carregam, recalcula posições
    const refresh = () => ScrollTrigger.refresh();
    window.addEventListener('load', refresh);
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(refresh);
  }

  /* ------------------------------------------------------------------ *
   * BOOT
   * ------------------------------------------------------------------ */
  function boot() {
    loadTracking();
    applyConfig();
    initVehicle();
    initQuote();
    initWaModal();
    initFaq();
    initChrome();

    if (!hasGsap || reduce) {
      // sem animações: tudo visível, painel estático
      if (!hasGsap) { root.classList.remove('js'); root.classList.add('no-js'); }
      $$('.step').forEach((s) => s.classList.add('is-on'));
      $$('#stylesRail').forEach((r) => r.setAttribute('tabindex', '0'));
      return;
    }
    // espera as fontes (máx. 900ms) para não "pular" o texto durante a animação
    const fontsReady = document.fonts && document.fonts.ready ? Promise.race([document.fonts.ready, new Promise((r) => setTimeout(r, 900))]) : Promise.resolve();
    fontsReady.then(initMotion).catch(() => { root.classList.remove('js'); root.classList.add('no-js'); });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
