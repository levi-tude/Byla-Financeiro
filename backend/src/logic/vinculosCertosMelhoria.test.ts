import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { BancoItem, PlanilhaItem } from './conciliacaoPagamentoMatch.js';
import { ranquearMatchesProvaveis } from './matchesProvaveisRanking.js';
import { grupoUiParaMatch, planejarConfirmacaoLote, analiseIdParaSeguros } from './matchesProvaveisLote.js';
import { classificarVinculosMelhoria } from './vinculosCertosMelhoria.js';
import { withGruposFamiliaCatalogo } from './gruposFamiliaPagamento.js';
import { normalizeText } from './conciliacaoTexto.js';

const FAMILIA = [{ chave: 'irmaos_demo', rotulo: 'Irmãos Demo', membros: [['ANA', 'DEMO'], ['BRUNO', 'DEMO']] }];

function planilha(partial: Partial<PlanilhaItem> & Pick<PlanilhaItem, 'id' | 'aluno'>): PlanilhaItem {
  return {
    aba: 'DANÇA', modalidade: 'Ballet', linha: 1, data: '2026-11-11', forma: 'PIX', valor: 80,
    mesCompetencia: 11, anoCompetencia: 2026, responsaveis: [], ...partial,
  };
}
function banco(partial: Partial<BancoItem> & Pick<BancoItem, 'id' | 'pessoa'>): BancoItem {
  return { data: '2026-11-11', descricao: null, valor: 240, ...partial };
}
const sticky = (aluno: string, pessoa: string) => normalizeText(aluno) + '::' + normalizeText(pessoa);

describe('melhoria: família / mesmo aluno', () => {
  it('mesmo aluno com três linhas no mesmo dia e soma exata vira grupo certo', () => {
    const pend = ['p1', 'p2', 'p3'].map((id) => planilha({ id, aluno: 'LORRANE DEMO' }));
    const r = ranquearMatchesProvaveis({
      pendentes: pend,
      bancoLivres: [banco({ id: 'b1', pessoa: 'Lorrane Demo Santana' })],
      stickyKeys: new Set([sticky('LORRANE DEMO', 'Lorrane Demo Santana')]),
      flexDays: 7,
    });
    const g = r.n1.find((s) => s.engine === 'melhoria_familia');
    assert.ok(g, 'grupo da melhoria presente');
    assert.equal(g!.pode_confirmar, true);
    assert.deepEqual([...g!.planilha_ids].sort(), ['fluxo::p1', 'fluxo::p2', 'fluxo::p3']);
    assert.equal(g!.grupo_certo, true);
    assert.equal(grupoUiParaMatch(g!), 'seguro');
  });

  it('não junta alunos diferentes fora de família cadastrada', () => {
    const pend = [
      planilha({ id: 'p1', aluno: 'LORRANE DEMO' }),
      planilha({ id: 'p2', aluno: 'LORRANE DEMO' }),
      planilha({ id: 'p3', aluno: 'ANANDA DEMO', valor: 160 }),
    ];
    const r = ranquearMatchesProvaveis({
      pendentes: pend,
      bancoLivres: [banco({ id: 'b1', pessoa: 'Lorrane Demo Santana' })],
      stickyKeys: new Set([sticky('LORRANE DEMO', 'Lorrane Demo Santana'), sticky('ANANDA DEMO', 'Lorrane Demo Santana')]),
      flexDays: 7,
    });
    assert.equal(r.n1.filter((s) => s.engine.startsWith('melhoria')).length, 0);
  });

  it('família cadastrada com soma exata vira grupo certo; soma diferente não', () => {
    withGruposFamiliaCatalogo(FAMILIA, () => {
      const pend = [
        planilha({ id: 'p1', aluno: 'ANA DEMO SILVA', valor: 220 }),
        planilha({ id: 'p2', aluno: 'BRUNO DEMO SOUZA', valor: 220 }),
      ];
      const ok = ranquearMatchesProvaveis({
        pendentes: pend,
        bancoLivres: [banco({ id: 'b1', pessoa: 'Responsavel Demo', valor: 440 })],
        stickyKeys: new Set([sticky('ANA DEMO SILVA', 'Responsavel Demo')]),
        flexDays: 7,
      });
      const g = ok.n1.find((s) => s.engine === 'melhoria_familia');
      assert.ok(g);
      assert.equal(g!.planilha_ids.length, 2);

      const nao = ranquearMatchesProvaveis({
        pendentes: pend,
        bancoLivres: [banco({ id: 'b1', pessoa: 'Responsavel Demo', valor: 430 })],
        stickyKeys: new Set([sticky('ANA DEMO SILVA', 'Responsavel Demo')]),
        flexDays: 7,
      });
      assert.equal(nao.n1.filter((s) => s.engine.startsWith('melhoria')).length, 0);
    });
  });

  it('lote confirma todos os pagamentos do grupo', () => {
    const item = {
      pode_confirmar: true, ambiguo: false, n_para_1: true, grupo_certo: true,
      planilha_ids: ['fluxo::p1', 'fluxo::p2', 'fluxo::p3'], banco_id: 'b1', data_fluxo: '2026-11-11', score: 90,
    };
    const plano = planejarConfirmacaoLote({ itensAtuais: [item], analiseId: analiseIdParaSeguros([item]), vinculosExistentes: [] });
    assert.equal(plano.status, 'ok');
    assert.deepEqual(plano.pares[0].planilhaIds, ['fluxo::p1', 'fluxo::p2', 'fluxo::p3']);
  });
});

describe('melhoria: cartão', () => {
  const base = {
    mapas: [],
    familias: [],
    bancosVinculados: new Set<string>(),
    pagamentosVinculados: new Set<string>(),
  };
  it('liquidação líquida dias depois com candidato único é certa', () => {
    const r = classificarVinculosMelhoria({
      ...base,
      entradas: [{ id: 'b1', data: '2026-11-15', pessoa: 'Disponivel CREDITO ELO', valor: 217.82 }],
      pagamentos: [{ id: 'p1', aba: 'DANÇA', aluno: 'AYLLA DEMO', data: '2026-11-10', forma: 'Recorrente', valor: 225 }],
    });
    assert.equal(r[0].classe, 'certo');
    assert.equal(r[0].tipo, 'cartao');
  });

  it('mesmo valor líquido para mais de um aluno fica duvidoso', () => {
    const r = classificarVinculosMelhoria({
      ...base,
      entradas: [{ id: 'b1', data: '2026-11-10', pessoa: 'Disponivel CREDITO MASTERCARD', valor: 240.02 }],
      pagamentos: [
        { id: 'p1', aba: 'PILATES', aluno: 'MARCELE DEMO', data: '2026-11-05', forma: 'Recorrente', valor: 250 },
        { id: 'p2', aba: 'PILATES', aluno: 'CINTIA DEMO', data: '2026-11-05', forma: 'Recorrente', valor: 250 },
      ],
    });
    assert.equal(r[0].classe, 'duvidoso');
  });

  it('ranking: cartão único vira seguro; ambíguo não', () => {
    const unico = ranquearMatchesProvaveis({
      pendentes: [planilha({ id: 'p1', aluno: 'AYLLA DEMO', data: '2026-11-10', forma: 'Recorrente', valor: 225 })],
      bancoLivres: [banco({ id: 'b1', pessoa: 'Disponivel CREDITO ELO', data: '2026-11-15', valor: 217.82 })],
      stickyKeys: new Set(),
      flexDays: 7,
    });
    const s = unico.sugestoes.find((x) => x.planilha_ids[0] === 'fluxo::p1');
    assert.ok(s);
    assert.equal(s!.pode_confirmar, true);
    assert.equal(grupoUiParaMatch(s!), 'seguro');

    const amb = ranquearMatchesProvaveis({
      pendentes: [
        planilha({ id: 'p1', aluno: 'MARCELE DEMO', data: '2026-11-05', forma: 'Recorrente', valor: 250 }),
        planilha({ id: 'p2', aluno: 'CINTIA DEMO', data: '2026-11-05', forma: 'Recorrente', valor: 250 }),
      ],
      bancoLivres: [banco({ id: 'b1', pessoa: 'Disponivel CREDITO MASTERCARD', data: '2026-11-10', valor: 240.02 })],
      stickyKeys: new Set(),
      flexDays: 7,
    });
    assert.equal([...amb.sugestoes, ...amb.n1].filter((x) => x.pode_confirmar).length, 0);
  });
});
