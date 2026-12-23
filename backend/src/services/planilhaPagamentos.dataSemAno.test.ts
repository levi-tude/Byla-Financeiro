import test from 'node:test';
import assert from 'node:assert/strict';
import { parseDateCellSmart } from './planilhaPagamentos.js';

test('data dd/mm sem ano usa o ano do bloco do mês', () => {
  assert.deepEqual(parseDateCellSmart('16/11', { year: 2026, month: 11 }), {
    iso: '2026-11-16', year: 2026, month: 11, day: 16,
  });
  assert.equal(parseDateCellSmart('16-11', { year: 2025, month: 11 })?.iso, '2025-11-16');
  assert.equal(parseDateCellSmart('05/12', { year: 2026, month: 11 })?.iso, '2026-12-05');
});

test('data sem ano inválida continua descartada; formatos antigos seguem iguais', () => {
  assert.equal(parseDateCellSmart('16/13', { year: 2026, month: 11 }), null);
  assert.equal(parseDateCellSmart('16/11', { year: 2026, month: 11 })?.year, 2026);
  assert.equal(parseDateCellSmart('16/11/2026', { year: 2026, month: 11 })?.iso, '2026-11-16');
  assert.equal(parseDateCellSmart('10', { year: 2026, month: 11 })?.iso, '2026-11-10');
});
