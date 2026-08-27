const XLSX = require('xlsx-js-style');

const workbook = XLSX.readFile('D:/Downloads/chrome/各站点信息匹配.xlsx');
for (const name of workbook.SheetNames.slice(4)) {
  const rows = XLSX.utils.sheet_to_json(workbook.Sheets[name], { header: 1, defval: '', raw: false });
  const ids = [...new Set(rows.slice(1).map((row) => String(row[1]).trim()).filter(Boolean))];
  const materials = [...new Set(rows.slice(1).map((row) => String(row[2]).trim()).filter(Boolean))];
  console.log(JSON.stringify({ name, rows: rows.length, ids, materialCount: materials.length, materials: materials.slice(0, 20), header: rows[0] }));
}
