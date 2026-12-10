'use strict';
/*
  Leads do formulário nativo do Meta que caem numa planilha Google. Um script dentro da planilha (scripts/planilha/apps-script.gs)
  manda cada linha nova para POST /api/lead-planilha; daqui em diante é o mesmo caminho do site: rodízio -> Supabase (painel) ->
  Power CRM (Edge Function send-lead).

  O repositório guarda só o SHA-256 do segredo (config/planilha.json); o segredo em si fica apenas no script da planilha.
*/
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { normPhone } = require('./lead');
const { sendLead, classifyOrigin } = require('./powercrm');
const store = require('./store');

const CFG_PATH = process.env.PLANILHA_CONFIG || path.join(__dirname, '..', '..', 'config', 'planilha.json'); // PLANILHA_CONFIG: só testes
const PLATE = /^[A-Z]{3}[0-9][A-Z0-9][0-9]{2}$/; // AAA0000 e AAA0A00
const PLATAFORMAS = { ig: 'Instagram', instagram: 'Instagram', fb: 'Facebook', facebook: 'Facebook', wa: 'WhatsApp', whatsapp: 'WhatsApp', msg: 'Messenger', messenger: 'Messenger', an: 'Audience Network' };

const clean = (s, max) => String(s == null ? '' : s).replace(/[\u0000-\u001f\u007f<>]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
// o Meta prefixa os códigos na planilha: "l:123" (lead), "c:123" (campanha)…
const idOf = (s) => String(s == null ? '' : s).trim().replace(/^[a-z]{1,2}:/i, '').replace(/[^0-9A-Za-z_-]/g, '').slice(0, 40);

function authorized(secret) {
  let want = '';
  try { want = JSON.parse(fs.readFileSync(CFG_PATH, 'utf8')).segredoSha256 || ''; } catch (e) { return false; }
  if (!/^[0-9a-f]{64}$/.test(want) || !secret) return false;
  const got = crypto.createHash('sha256').update(String(secret)).digest('hex');
  return crypto.timingSafeEqual(Buffer.from(got), Buffer.from(want));
}

// linha da planilha (nomes de coluna da exportação do Meta) -> lead
function parseRow(row) {
  const leadId = idOf(row.id);
  if (!leadId) return { error: 'sem_id' };
  // a ferramenta de teste do Meta preenche "<test lead: dummy data for …>": não vai para o CRM
  if ([row.full_name, row.phone_number, row.placa, row.tipo_veiculo].some((v) => /<test lead/i.test(String(v || '')))) return { skip: true };
  const nome = clean(row.full_name, 80);
  const telefone = normPhone(row.phone_number);
  if (nome.length < 2) return { error: 'nome' };
  if (!telefone) return { error: 'telefone' };
  const digitada = String(row.placa || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  const tipo = String(row.tipo_veiculo || '').trim() || String(row.campaign_name || '') + ' ' + String(row.form_name || '');
  // coluna "platform" da planilha: onde o formulário foi preenchido (ig, fb, wa…) -> "Posicionamento" do painel
  const plataforma = PLATAFORMAS[String(row.platform || '').trim().toLowerCase()] || clean(row.platform, 40);
  const lead = {
    tipo: 'cotacao',
    veiculo: /carro|autom[óo]vel|caminhonete|pick|utilit/i.test(tipo) ? 'carro' : 'moto',
    nome, telefone,
    placa: PLATE.test(digitada) ? digitada : '',
    origem_form: 'meta_form',
    pagina: 'formulario-meta/' + leadId, // identifica a linha: a mesma não entra duas vezes
    utm_source: 'META', // o mesmo valor dos links dos anúncios do site: os relatórios juntam tudo em "Meta"
    utm_medium: /^true$/i.test(String(row.is_organic)) ? 'formulario_organico' : 'formulario_meta'
  };
  if (plataforma) lead.placement = plataforma;
  // mesmos campos que os links dos anúncios usam: o painel cruza com o gasto por campanha/anúncio
  const extras = { utm_campaign: clean(row.campaign_name, 100), utm_id: idOf(row.campaign_id), utm_content: clean(row.ad_name, 100), utm_term: clean(row.adset_name, 100) };
  for (const k of Object.keys(extras)) if (extras[k]) lead[k] = extras[k];
  return { lead };
}

async function processRow(row) {
  if (!row || typeof row !== 'object') return { status: 400, body: { ok: false, error: 'invalid' } };
  const p = parseRow(row);
  if (p.skip) return { status: 200, body: { ok: true, situacao: 'teste_ignorado' } };
  if (p.error) return { status: 400, body: { ok: false, error: p.error } };
  const lead = p.lead;
  const antes = await store.findByPagina(lead.pagina);
  if (antes) return { status: 200, body: { ok: true, situacao: 'ja_estava', vendedor: antes.vendedor || null } };
  lead.crmOrigin = classifyOrigin(lead);
  const contact = await sendLead(lead); // sorteia o vendedor; o envio ao CRM é feito pelo Supabase depois do INSERT
  await store.recordCreated(lead, contact && contact.seller, contact && contact.state);
  return { status: 200, body: { ok: true, situacao: 'recebido', vendedor: (contact && contact.seller) || null, semPlaca: !lead.placa } };
}

module.exports = { authorized, parseRow, processRow };
