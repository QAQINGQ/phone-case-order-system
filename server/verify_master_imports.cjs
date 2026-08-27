const path = require('path');
const XLSX = require('xlsx-js-style');

const directory = 'C:/Users/1/.codex/visualizations/2026/08/25/01a038ed-84a7-7cc3-9b4c-8e3a0b4e0a59/outputs';
const expected = [
  ['01-站点工厂关系导入.xlsx', '站点工厂', ['站点名称', '工厂编码', '工厂名称', '状态', '备注']],
  ['02-材质编码导入.xlsx', '材质编码', ['材质名称', '材质编码', '状态', '备注']],
  ['03-工厂产品规格-巴西工厂-511181.xlsx', '工厂产品规格', ['工厂编码', '材质编码', '材质名称', '机型', '兼容机型', '颜色', '是否在售', '备注']],
  ['03-工厂产品规格-美国工厂-G10203.xlsx', '工厂产品规格', ['工厂编码', '材质编码', '材质名称', '机型', '兼容机型', '颜色', '是否在售', '备注']],
  ['03-工厂产品规格-墨西哥工厂-520005.xlsx', '工厂产品规格', ['工厂编码', '材质编码', '材质名称', '机型', '兼容机型', '颜色', '是否在售', '备注']],
  ['03-工厂产品规格-欧洲工厂-520003.xlsx', '工厂产品规格', ['工厂编码', '材质编码', '材质名称', '机型', '兼容机型', '颜色', '是否在售', '备注']],
  ['03-工厂产品规格-日本工厂-G10830.xlsx', '工厂产品规格', ['工厂编码', '材质编码', '材质名称', '机型', '兼容机型', '颜色', '是否在售', '备注']],
  ['03-工厂产品规格-英国工厂-511058.xlsx', '工厂产品规格', ['工厂编码', '材质编码', '材质名称', '机型', '兼容机型', '颜色', '是否在售', '备注']],
];
const materialBook = XLSX.readFile(path.join(directory, expected[1][0]));
const materialRows = XLSX.utils.sheet_to_json(materialBook.Sheets['材质编码'], { defval: '' });
const materialCodes = new Set(materialRows.map((row) => String(row['材质编码']).trim()));
const codePattern = /^(?!.*\.\.)(?!\.)(?!.*\.$)[A-Z0-9.]+$/;
const output = [];
for (const [file, sheet, headers] of expected) {
  const workbook = XLSX.readFile(path.join(directory, file));
  if (!workbook.Sheets[sheet]) throw new Error(`${file}: 缺少工作表 ${sheet}`);
  const rows = XLSX.utils.sheet_to_json(workbook.Sheets[sheet], { defval: '' });
  const actualHeaders = rows.length ? Object.keys(rows[0]) : [];
  if (headers.join('|') !== actualHeaders.join('|')) throw new Error(`${file}: 表头不匹配`);
  if (sheet === '材质编码') {
    const invalid = rows.filter((row) => !codePattern.test(String(row['材质编码']).trim()));
    if (invalid.length) throw new Error(`${file}: 存在 ${invalid.length} 个不合规编码`);
  }
  if (sheet === '工厂产品规格') {
    const missing = rows.filter((row) => !materialCodes.has(String(row['材质编码']).trim()));
    if (missing.length) throw new Error(`${file}: 存在 ${missing.length} 条材质引用缺失`);
  }
  output.push({ file, dataRows: rows.length });
}
console.log(JSON.stringify(output, null, 2));
