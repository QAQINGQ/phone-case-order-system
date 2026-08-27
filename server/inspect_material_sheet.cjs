const XLSX = require('xlsx-js-style');

const workbook = XLSX.readFile('D:/Downloads/chrome/各站点信息匹配.xlsx');
const name = workbook.SheetNames[7];
const rows = XLSX.utils.sheet_to_json(workbook.Sheets[name], { header: 1, defval: '', raw: false });
console.log('NAME', name, 'ROWS', rows.length);
for (let index = 0; index < Math.min(rows.length, 20); index += 1) {
  console.log(index + 1, JSON.stringify(rows[index]));
}
