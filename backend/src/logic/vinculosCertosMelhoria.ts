/**
 * Melhoria dos vínculos: família/mesmo aluno e liquidação de cartão.
 * Só marca "certo" quando há um único candidato possível dos dois lados.
 * - Família / mesmo aluno: junta pagamentos só quando o grupo já está cadastrado
 *   (mesmo aluno com várias linhas, ou grupo familiar cadastrado), no mesmo dia,
 *   e a soma bate exatamente com a entrada do banco.
 * - Cartão: a liquidação ("Disponivel ...") chega líquida de taxa e às vezes dias depois.
 *   Se mais de um pagamento de cartão puder explicar a liquidação, fica duvidoso.
 * Não grava nada.
 */
import { alunoNormKey } from './alunoPagadorMatch.js';
import { normalizeText } from './conciliacaoTexto.js';
import { getGruposFamiliaCatalogo } from './gruposFamiliaPagamento.js';

export type MelhoriaEntradaBanco = { id: string; data: string; pessoa: string; descricao?: string | null; valor: number };
export type MelhoriaPagamentoFluxo = {
  id: string;
  aba: string;
  aluno: string;
  data: string;
  forma: string;
  valor: number;
};
export type MelhoriaMapaPagador = { aluno: string; pessoa: string };
export type MelhoriaGrupoFamilia = { chave: string; membros: string[][] };

export type MelhoriaResultado = {
  banco_id: string;
  data_banco: string;
  pessoa_banco: string;
  valor_banco: number;
  classe: 'certo' | 'duvidoso' | 'sem_candidato';
  tipo: 'simples' | 'grupo' | 'cartao' | null;
  /** IDs canônicos fluxo::<uuid>. */
  planilha_ids: string[];
  alunos: string[];
  motivo: string;
};

export const MELHORIA_CARTAO_TAXA_MAX = 0.055;
export const MELHORIA_CARTAO_DIAS_DEPOIS = 10;
const JANELA_PIX_ANTES = 5;
const JANELA_PIX_DEPOIS = 10;

function dias(a: string, b: string): number {
  return Math.round((Date.parse(`${b.slice(0, 10)}T00:00:00Z`) - Date.parse(`${a.slice(0, 10)}T00:00:00Z`)) / 86400000);
}
function norm(s: string | null | undefined): string {
  return normalizeText(String(s ?? ''));
}
export function melhoriaEhLiquidacaoCartao(pessoa: string, descricao?: string | null): boolean {
  return norm(pessoa).startsWith('DISPONIVEL') || norm(descricao).startsWith('DISPONIVEL');
}
function ehCartaoFluxo(f: string): boolean {
  const n = norm(f);
  return /CREDITO|DEBITO|RECORR/.test(n) && !/PIX/.test(n);
}
function centavos(v: number): number {
  return Math.round(Number(v || 0) * 100);
}

type Cand = {
  tipo: 'simples' | 'grupo' | 'cartao';
  ids: string[];
  alunos: string[];
  motivo: string;
  /** false = só alternativa fraca (valor igual sem pagador conhecido), nunca vira certo. */
  forte: boolean;
};

export function classificarVinculosMelhoria(input: {
  entradas: MelhoriaEntradaBanco[];
  pagamentos: MelhoriaPagamentoFluxo[];
  /** Pares aluno↔pagador conhecidos (mapeamento + sticky). */
  mapas: MelhoriaMapaPagador[];
  familias?: MelhoriaGrupoFamilia[];
  bancosVinculados: Set<string>;
  pagamentosVinculados: Set<string>;
  desde?: string;
}): MelhoriaResultado[] {
  const familias = input.familias ?? getGruposFamiliaCatalogo();
  const pags = input.pagamentos.filter(
    (p) => !input.pagamentosVinculados.has(p.id) && !/DINHEIRO/.test(norm(p.forma)),
  );
  const entradas = input.entradas.filter(
    (e) => (!input.desde || e.data >= input.desde) && !input.bancosVinculados.has(e.id),
  );

  const alunosDoPagador = new Map<string, Set<string>>();
  for (const m of input.mapas) {
    const k = norm(m.pessoa);
    if (!k) continue;
    if (!alunosDoPagador.has(k)) alunosDoPagador.set(k, new Set());
    alunosDoPagador.get(k)!.add(alunoNormKey(m.aluno));
  }
  const familiaDoAluno = (aluno: string): string | null => {
    const n = alunoNormKey(aluno);
    for (const g of familias) {
      if (g.membros.some((toks) => toks.length > 0 && toks.every((t) => n.includes(alunoNormKey(t))))) return g.chave;
    }
    return null;
  };
  const pagadorConhecido = (pessoa: string, p: MelhoriaPagamentoFluxo): boolean => {
    const pn = norm(pessoa);
    if (!pn) return false;
    if (alunosDoPagador.get(pn)?.has(alunoNormKey(p.aluno))) return true;
    return pn === alunoNormKey(p.aluno);
  };

  const candsPorBanco = new Map<string, Cand[]>();
  const bancosPorPagamento = new Map<string, Set<string>>();

  for (const e of entradas) {
    const cands: Cand[] = [];
    const alvo = centavos(e.valor);
    if (melhoriaEhLiquidacaoCartao(e.pessoa, e.descricao)) {
      for (const p of pags) {
        if (!ehCartaoFluxo(p.forma)) continue;
        const dd = dias(p.data, e.data);
        if (dd < -1 || dd > MELHORIA_CARTAO_DIAS_DEPOIS) continue;
        const bruto = centavos(p.valor);
        if (bruto < alvo || bruto <= 0) continue;
        if ((bruto - alvo) / bruto > MELHORIA_CARTAO_TAXA_MAX) continue;
        cands.push({
          tipo: 'cartao',
          ids: [p.id],
          alunos: [p.aluno],
          motivo: `Cartão: bruto ${Number(p.valor).toFixed(2)} → líquido ${Number(e.valor).toFixed(2)}`,
          forte: true,
        });
      }
      // Grupo familiar pago no cartão: soma dos membros no mesmo dia, líquida de taxa.
      const gruposCartao = montarGrupos(pags.filter((p) => ehCartaoFluxo(p.forma)), familiaDoAluno);
      for (const g of gruposCartao) {
        const dd = dias(g[0].data, e.data);
        if (dd < -1 || dd > MELHORIA_CARTAO_DIAS_DEPOIS) continue;
        const bruto = g.reduce((s, p) => s + centavos(p.valor), 0);
        if (bruto < alvo || bruto <= 0) continue;
        if ((bruto - alvo) / bruto > MELHORIA_CARTAO_TAXA_MAX) continue;
        cands.push({ tipo: 'cartao', ids: g.map((p) => p.id), alunos: g.map((p) => p.aluno), motivo: 'Cartão: grupo com soma líquida compatível', forte: true });
      }
    } else {
      const perto = pags.filter((p) => {
        const dd = dias(p.data, e.data);
        return dd >= -JANELA_PIX_DEPOIS && dd <= JANELA_PIX_ANTES && !ehCartaoFluxo(p.forma);
      });
      for (const p of perto) {
        if (centavos(p.valor) === alvo && pagadorConhecido(e.pessoa, p)) {
          cands.push({ tipo: 'simples', ids: [p.id], alunos: [p.aluno], motivo: 'Pagador conhecido, valor igual', forte: true });
        }
      }
      for (const g of montarGrupos(perto, familiaDoAluno)) {
        const soma = g.reduce((s, p) => s + centavos(p.valor), 0);
        if (soma !== alvo) continue;
        if (!g.some((p) => pagadorConhecido(e.pessoa, p))) continue;
        const mesmaPessoa = new Set(g.map((p) => alunoNormKey(p.aluno))).size === 1;
        cands.push({
          tipo: 'grupo',
          ids: g.map((p) => p.id),
          alunos: g.map((p) => p.aluno),
          motivo: mesmaPessoa ? 'Mesmo aluno, várias linhas, soma exata' : 'Família cadastrada, soma exata',
          forte: true,
        });
      }
      for (const p of perto) {
        if (centavos(p.valor) === alvo && !pagadorConhecido(e.pessoa, p) && Math.abs(dias(p.data, e.data)) <= 3) {
          cands.push({ tipo: 'simples', ids: [p.id], alunos: [p.aluno], motivo: 'Valor igual, mas pagador não conhecido', forte: false });
        }
      }
    }
    const vistos = new Set<string>();
    const unicos = cands.filter((c) => {
      const key = [...c.ids].sort().join('|');
      if (vistos.has(key)) return false;
      vistos.add(key);
      return true;
    });
    candsPorBanco.set(e.id, unicos);
    for (const c of unicos) {
      for (const id of c.ids) {
        if (!bancosPorPagamento.has(id)) bancosPorPagamento.set(id, new Set());
        bancosPorPagamento.get(id)!.add(e.id);
      }
    }
  }

  const out: MelhoriaResultado[] = [];
  for (const e of entradas) {
    const cands = candsPorBanco.get(e.id) ?? [];
    const base = { banco_id: e.id, data_banco: e.data, pessoa_banco: e.pessoa, valor_banco: Number(e.valor) };
    if (cands.length === 0) {
      out.push({ ...base, classe: 'sem_candidato', tipo: null, planilha_ids: [], alunos: [], motivo: 'Nenhum pagamento compatível' });
      continue;
    }
    const desc = cands.map((c) => `${c.alunos.join(' + ')} (${c.motivo})`).join('; ');
    if (cands.length > 1) {
      out.push({ ...base, classe: 'duvidoso', tipo: null, planilha_ids: [], alunos: [], motivo: `Mais de um candidato: ${desc}` });
      continue;
    }
    const c = cands[0];
    const ids = c.ids.map((id) => `fluxo::${id}`);
    if (!c.forte) {
      out.push({ ...base, classe: 'duvidoso', tipo: c.tipo, planilha_ids: ids, alunos: c.alunos, motivo: c.motivo });
      continue;
    }
    if (c.ids.some((id) => (bancosPorPagamento.get(id)?.size ?? 0) > 1)) {
      out.push({
        ...base,
        classe: 'duvidoso',
        tipo: c.tipo,
        planilha_ids: ids,
        alunos: c.alunos,
        motivo: `O pagamento também pode ser de outra entrada do banco: ${desc}`,
      });
      continue;
    }
    out.push({ ...base, classe: 'certo', tipo: c.tipo, planilha_ids: ids, alunos: c.alunos, motivo: c.motivo });
  }
  return out;
}

/** Grupos candidatos: todas as linhas do mesmo aluno no mesmo dia, ou membros de família cadastrada no mesmo dia. */
function montarGrupos(
  lista: MelhoriaPagamentoFluxo[],
  familiaDoAluno: (aluno: string) => string | null,
): MelhoriaPagamentoFluxo[][] {
  const grupos = new Map<string, MelhoriaPagamentoFluxo[]>();
  for (const p of lista) {
    const d = p.data.slice(0, 10);
    const k1 = `aluno::${norm(p.aba)}::${alunoNormKey(p.aluno)}::${d}`;
    grupos.set(k1, [...(grupos.get(k1) ?? []), p]);
    const fam = familiaDoAluno(p.aluno);
    if (fam) {
      const k2 = `fam::${fam}::${d}`;
      grupos.set(k2, [...(grupos.get(k2) ?? []), p]);
    }
  }
  const out: MelhoriaPagamentoFluxo[][] = [];
  const vistos = new Set<string>();
  for (const [k, g] of grupos) {
    if (g.length < 2) continue;
    if (k.startsWith('fam::') && new Set(g.map((p) => alunoNormKey(p.aluno))).size < 2) continue;
    const key = g.map((p) => p.id).sort().join('|');
    if (vistos.has(key)) continue;
    vistos.add(key);
    out.push(g);
  }
  return out;
}
