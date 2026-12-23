import test from 'node:test';
import assert from 'node:assert/strict';
import { criarAlocadorLinhaLivre, LINHA_LIVRE_BASE } from './syncFluxoSoInserirPlan.js';

const norm = (s: unknown) => String(s ?? '').trim().toLowerCase();

test('linha livre fica na faixa alta e não repete por aba', () => {
  const alocar = criarAlocadorLinhaLivre(
    [
      { aba: 'PILATES', linha_planilha: 23 },
      { aba: 'PILATES', linha_planilha: LINHA_LIVRE_BASE },
      { aba: 'G.R.', linha_planilha: 7 },
    ],
    norm,
  );
  assert.equal(alocar('PILATES'), LINHA_LIVRE_BASE + 1);
  assert.equal(alocar('PILATES'), LINHA_LIVRE_BASE + 2);
  assert.equal(alocar('G.R.'), LINHA_LIVRE_BASE);
});
