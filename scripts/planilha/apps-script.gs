// Unimotos: envia para o sistema os leads NOVOS desta planilha (formulário do Meta).
//
// COMO LIGAR (uma vez só)
//   1. Na planilha: Extensões > Apps Script. Apague o que estiver lá, cole este código e salve.
//   2. No topo, escolha a função "ativar" e clique em Executar. Autorize quando o Google pedir.
// A partir daí ele roda sozinho a cada 5 minutos. As linhas que já existiam NÃO são enviadas.
// Para desligar: execute "desativar".
//
// Não compartilhe este código: a linha SEGREDO é a senha do sistema.

var ENDERECO = 'https://campanhas.unimotoscarbrasil.com.br/api/lead-planilha';
var SEGREDO = '__SEGREDO__';
var COL_SITUACAO = 'sistema_situacao';
var COL_VENDEDOR = 'sistema_vendedor';
var COL_QUANDO = 'sistema_enviado_em';
var CAMPOS = ['id', 'ad_name', 'adset_name', 'campaign_id', 'campaign_name', 'form_name', 'is_organic', 'platform', 'tipo_veiculo', 'placa', 'full_name', 'phone_number'];

function ativar() {
  testarConexao_();
  if (!ligado_()) {
    // primeira ativação: marca o que já está na planilha como antigo, para não ir ao CRM
    abas_().forEach(function (aba) {
      var cab = colunas_(aba), n = aba.getLastRow() - 1;
      if (n < 1) return;
      var faixa = aba.getRange(2, cab.indexOf(COL_SITUACAO) + 1, n, 1);
      faixa.setValues(faixa.getValues().map(function (v) { return [v[0] || 'antigo (não enviado)']; }));
    });
    ScriptApp.newTrigger('enviarLeadsNovos').timeBased().everyMinutes(5).create();
  }
}

function desativar() {
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (t.getHandlerFunction() === 'enviarLeadsNovos') ScriptApp.deleteTrigger(t);
  });
}

function enviarLeadsNovos() {
  var trava = LockService.getScriptLock();
  if (!trava.tryLock(1000)) return; // a rodada anterior ainda está enviando
  try {
    var enviados = 0;
    abas_().forEach(function (aba) {
      var cab = colunas_(aba), n = aba.getLastRow() - 1;
      if (n < 1) return;
      var linhas = aba.getRange(2, 1, n, cab.length).getDisplayValues();
      var iSit = cab.indexOf(COL_SITUACAO), iId = cab.indexOf('id');
      for (var i = 0; i < linhas.length && enviados < 40; i++) {
        var linha = linhas[i];
        if (linha[iSit] || !linha[iId]) continue;
        var dados = {};
        CAMPOS.forEach(function (c) { var j = cab.indexOf(c); if (j >= 0) dados[c] = linha[j]; });
        enviados++;
        var r = enviar_(dados);
        if (!r) continue; // falha passageira: tenta de novo na próxima rodada
        aba.getRange(i + 2, iSit + 1).setValue(r.situacao);
        aba.getRange(i + 2, cab.indexOf(COL_VENDEDOR) + 1).setValue(r.vendedor || '');
        aba.getRange(i + 2, cab.indexOf(COL_QUANDO) + 1).setValue(new Date());
      }
    });
  } finally {
    trava.releaseLock();
  }
}

function chamar_(dados) {
  return UrlFetchApp.fetch(ENDERECO, { method: 'post', contentType: 'application/json', headers: { 'x-planilha-segredo': SEGREDO }, payload: JSON.stringify(dados), muteHttpExceptions: true });
}

function testarConexao_() {
  var codigo = chamar_({}).getResponseCode(); // pedido vazio: o sistema reconhece a senha e responde 400, sem criar nada
  if (codigo !== 400) throw new Error('O sistema respondeu ' + codigo + '. Nada foi ligado. Avise quem cuida do site.');
}

function enviar_(dados) {
  var resp, corpo = {};
  try { resp = chamar_(dados); } catch (e) { console.warn('sem conexão: ' + e); return null; }
  var codigo = resp.getResponseCode();
  try { corpo = JSON.parse(resp.getContentText()); } catch (e) { /* resposta sem JSON */ }
  if (codigo === 200) {
    if (corpo.situacao === 'teste_ignorado') return { situacao: 'lead de teste (não enviado)' };
    if (corpo.situacao === 'ja_estava') return { situacao: 'já estava no sistema', vendedor: corpo.vendedor };
    return { situacao: corpo.semPlaca ? 'enviado sem placa (confira no painel)' : 'enviado', vendedor: corpo.vendedor };
  }
  if (codigo === 400) return { situacao: 'não enviado: ' + (corpo.error === 'telefone' ? 'telefone inválido' : corpo.error === 'nome' ? 'sem nome' : 'dados inválidos') };
  console.warn('o sistema respondeu ' + codigo);
  return null;
}

function ligado_() {
  return ScriptApp.getProjectTriggers().some(function (t) { return t.getHandlerFunction() === 'enviarLeadsNovos'; });
}

// toda aba que tenha as colunas "id" e "phone_number"
function abas_() {
  return SpreadsheetApp.getActive().getSheets().filter(function (aba) {
    if (!aba.getLastColumn()) return false;
    var cab = aba.getRange(1, 1, 1, aba.getLastColumn()).getValues()[0];
    return cab.indexOf('id') >= 0 && cab.indexOf('phone_number') >= 0;
  });
}

// cabeçalho da aba, criando à direita as 3 colunas de controle se faltarem
function colunas_(aba) {
  var cab = aba.getRange(1, 1, 1, aba.getLastColumn()).getValues()[0].map(String);
  [COL_SITUACAO, COL_VENDEDOR, COL_QUANDO].forEach(function (c) {
    if (cab.indexOf(c) < 0) { aba.getRange(1, cab.length + 1).setValue(c); cab.push(c); }
  });
  return cab;
}
