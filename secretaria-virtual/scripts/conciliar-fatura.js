// Conciliação da fatura: casa cada linha da fatura exportada do banco com o que
// vocês descreveram no WhatsApp, para saber o que foi cada compra e em que categoria entra.
//
// Uso: npm run conciliar-fatura -- caminho/da/fatura.csv [AAAA-MM]
//   AAAA-MM = mês do vencimento da fatura (padrão: a fatura que acabou de fechar).
// Gera "<arquivo>-classificada.csv" ao lado do original, pronto para o painel financeiro.
import fs from "node:fs";
import { lerLancamentos, lerCategorias, lerConfigCartao, lerRegras } from "../src/cartao/index.js";
import { lerCsvFatura, conciliar, faturaDaCompra, somarMeses, mapaDeGrupos, grupoDa, reais } from "../src/cartao/regras.js";
import { hoje } from "../src/util/datas.js";

const [arquivo, faturaArg] = process.argv.slice(2);
if (!arquivo) {
  console.error("Uso: npm run conciliar-fatura -- fatura.csv [AAAA-MM]");
  process.exit(1);
}

const [cfg, lancamentos, categorias, regras] = await Promise.all([lerConfigCartao(), lerLancamentos(), lerCategorias(), lerRegras()]);
const cartao = { melhorDia: Number(cfg.melhor_dia_compra) || 8, diaVencimento: Number(cfg.dia_vencimento) || 15 };
const fatura = faturaArg || somarMeses(faturaDaCompra(hoje(), cartao), -1);
const linhas = lerCsvFatura(fs.readFileSync(arquivo, "utf8"));
const { linhas: resultado, naoEncontrados } = conciliar(linhas, lancamentos, fatura, categorias, regras);
const mapa = mapaDeGrupos(categorias);

const csv = (v) => `"${String(v ?? "").replace(/"/g, '""')}"`;
const saida = [["data", "descricao_na_fatura", "valor", "o_que_foi", "quem", "categoria", "grupo", "situacao", "lancamento"].join(";")];
for (const r of resultado) {
  saida.push([
    r.data, r.descricao, r.valor.toFixed(2).replace(".", ","),
    r.lancamento ? (r.lancamento.descricao || r.lancamento.estabelecimento) : "",
    r.lancamento?.quem || "", r.categoria || "", r.categoria ? grupoDa(r.categoria, mapa) : "",
    r.situacao, r.lancamento?.id || "",
  ].map(csv).join(";"));
}
const destino = arquivo.replace(/\.csv$/i, "") + "-classificada.csv";
fs.writeFileSync(destino, "﻿" + saida.join("\n"));

const conta = (s) => resultado.filter((r) => r.situacao === s).length;
console.log(`Fatura ${fatura}: ${resultado.length} linhas, total ${reais(resultado.reduce((s, r) => s + r.valor, 0))}`);
console.log(`  conciliadas com o WhatsApp: ${conta("conciliado")}`);
console.log(`  categoria sugerida pelas palavras-chave: ${conta("sugerido")}`);
console.log(`  a classificar: ${conta("a classificar")}`);
if (naoEncontrados.length) {
  console.log(`\nLançados no WhatsApp e não achados na fatura (${naoEncontrados.length}):`);
  for (const l of naoEncontrados) console.log(`  [${l.id}] ${l.data_compra} ${l.descricao} ${reais(l.valor)} ${l.parcela}`);
}
console.log(`\nArquivo gerado: ${destino}`);
